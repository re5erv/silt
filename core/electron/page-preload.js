'use strict';
/**
 * @module electron/page-preload
 * Preload of every AI chat view. It reads the AI's replies from the page and pastes results into the chat,
 * driven by the adapter (selectors) the main process hands over.
 */

const BLOCK = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TABLE', 'TR', 'HR', 'SECTION']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT']);

/**
 * Reads the visible text of an element and keeps the line breaks of blocks, <br> and code blocks.
 * @param {Node} root
 * @param {string|null} exclude CSS selector of parts that are not read.
 * @returns {string}
 */
function textOf(root, exclude) {
  let out = '';
  const newline = () => { if (out && !out.endsWith('\n')) out += '\n'; };
  const walk = (node) => {
    if (node.nodeType === 3) { out += node.nodeValue; return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toUpperCase();
    if (SKIP.has(tag) || (exclude && node.matches(exclude))) return;
    if (tag.includes('DSML')) {
      const attrs = Array.from(node.attributes || []).map((a) => ` ${a.name}="${a.value}"`).join('');
      newline();
      out += `<${tag}${attrs}>`;
      for (const child of node.childNodes) walk(child);
      out += `</${tag}>`;
      newline();
      return;
    }
    if (tag === 'BR') { out += '\n'; return; }
    if (tag === 'PRE') { newline(); out += node.textContent; newline(); return; }
    const block = BLOCK.has(tag);
    if (block) newline();
    for (const child of node.childNodes) walk(child);
    if (block) newline();
  };
  walk(root);
  return out.trim();
}

/**
 * Decides when a reply is finished and new. A reply is reported once, after the AI stopped writing and the text
 * stayed unchanged for settleMs. History scrolling without active generation is ignored.
 * @param {{settleMs: number, catchCommand?: boolean}} options
 * @returns {{step: (snap: {path: string, count: number, text: string, generating: boolean, scrolling?: boolean}, now: number) => ({path: string, index: number, count: number, text: string}|null)}}
 */
function createReader({ settleMs, catchCommand = false }) {
  let path = null, baseline = null, lastCount = 0, lastText = '', changedAt = 0, sawWriting = false, reported = false;
  let tryCatch = catchCommand;

  return {
    step(snap, now) {
      if (snap.path !== path) {
        path = snap.path;
        lastCount = snap.count;
        lastText = snap.text;
        changedAt = now;
        const hasCmd = tryCatch && /"tool"\s*:|<DSML/i.test(snap.text || '');
        tryCatch = false;
        sawWriting = snap.generating || hasCmd;
        reported = !sawWriting;
        baseline = sawWriting ? null : { count: snap.count, text: snap.text };
        return null;
      }
      if (snap.generating) {
        sawWriting = true;
        reported = false;
      }
      if (snap.scrolling && !sawWriting) {
        lastCount = snap.count;
        lastText = snap.text;
        changedAt = now;
        return null;
      }
      if (snap.generating || snap.count !== lastCount || snap.text !== lastText) {
        if (snap.count !== lastCount || snap.text !== lastText) reported = false;
        lastCount = snap.count;
        lastText = snap.text;
        changedAt = now;
        return null;
      }
      if (!snap.text || reported || now - changedAt < settleMs) return null;
      if (baseline && baseline.count === snap.count && baseline.text === snap.text && !sawWriting) {
        reported = true;
        return null;
      }
      reported = true;
      sawWriting = false;
      return { path: snap.path, index: snap.count - 1, count: snap.count, text: snap.text };
    },
  };
}


const isSelector = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * Checks an adapter that arrives from the main process (after layout healing) before it replaces the current one.
 * @param {*} a
 * @returns {boolean}
 */
function isAdapter(a) {
  if (!a || typeof a !== 'object') return false;
  const list = (v) => Array.isArray(v) && v.length > 0 && v.every(isSelector);
  const optional = (v) => v === null || v === undefined || isSelector(v);
  return isSelector(a.replies) && list(a.editor) && list(a.send)
    && optional(a.stopIcon) && optional(a.stopButton) && optional(a.exclude);
}

/**
 * Builds the page engine for one adapter.
 * @param {object} initialAdapter From core/adapters.
 * @param {{document: Document, location: Location, window: Window, setInterval: Function, clearInterval: Function, now: () => number, sleep: (ms: number) => Promise<void>}} env
 * @returns {{snapshot: () => object, watch: (report: Function) => (() => void), setAdapter: (next: object) => boolean, setAutoSend: (enabled: boolean) => void, sendText: (text: string, opts?: {autoSend?: boolean}) => Promise<{ok: boolean, pastedOnly?: boolean, error?: string}>}}
 */
function createEngine(initialAdapter, env) {
  const { document } = env;
  let adapter = initialAdapter;
  let readerReset = false;
  let autoSend = false;
  let lastScrollAt = 0;

  if (document && typeof document.addEventListener === 'function') {
    document.addEventListener('wheel', () => { lastScrollAt = env.now(); }, { passive: true, capture: true });
  }

  const first = (selectors) => { for (const s of selectors) { const el = document.querySelector(s); if (el) return el; } return null; };
  const replies = () => Array.from(document.querySelectorAll(adapter.replies)).filter((el) => !adapter.exclude || !el.closest(adapter.exclude));
  const writing = () => {
    const button = first(adapter.send);
    if (adapter.stopIcon && button && button.querySelector(adapter.stopIcon)) return true;
    return Boolean(adapter.stopButton && document.querySelector(adapter.stopButton));
  };
  const clickable = (b) => Boolean(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !(adapter.stopIcon && b.querySelector(adapter.stopIcon));
  const emptyEditor = (e) => (e.value !== undefined ? e.value === '' : e.textContent.trim() === '');

  function snapshot() {
    const nonEmpty = replies()
      .map((el) => textOf(el, adapter.exclude))
      .filter(Boolean);
    const isWriting = writing();
    const isScrolling = !isWriting && lastScrollAt > 0 && (env.now() - lastScrollAt < 2500);
    return {
      path: env.location.pathname,
      count: nonEmpty.length,
      text: nonEmpty.length ? nonEmpty[nonEmpty.length - 1] : '',
      generating: isWriting,
      scrolling: isScrolling,
    };
  }

  function watch(report) {
    let reader = createReader({ settleMs: adapter.settleMs, catchCommand: false });
    const timer = env.setInterval(() => {
      if (readerReset) {
        reader = createReader({ settleMs: adapter.settleMs, catchCommand: true });
        readerReset = false;
      }
      const reply = reader.step(snapshot(), env.now());
      if (reply) report(reply);
    }, adapter.pollMs);
    return () => env.clearInterval(timer);
  }


  /**
   * Swaps in healed selectors. The reader restarts and reads the latest visible reply if it hasn't been handled yet.
   * @param {object} next
   * @returns {boolean} False when the adapter was refused.
   */
  function setAdapter(next) {
    if (!isAdapter(next)) return false;
    try { document.querySelector(next.replies); } catch (_err) { return false; }
    adapter = { ...adapter, ...next };
    readerReset = true;
    return true;
  }

  function setAutoSend(enabled) {
    autoSend = Boolean(enabled);
  }

  async function sendText(text, opts = {}) {
    if (opts.autoSend !== undefined) autoSend = Boolean(opts.autoSend);

    const editor = first(adapter.editor);
    if (!editor) return { ok: false, error: 'the chat input was not found on the page' };
    editor.focus();

    if (editor.tagName === 'TEXTAREA' || editor.tagName === 'INPUT') {
      const proto = editor.tagName === 'TEXTAREA' ? env.window.HTMLTextAreaElement.prototype : env.window.HTMLInputElement.prototype;
      const current = editor.value || '';
      const nextValue = current.trim() ? `${current.replace(/\s+$/, '')}\n\n${text}` : text;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(editor, nextValue);
      editor.dispatchEvent(new env.window.Event('input', { bubbles: true }));
    } else {
      if (emptyEditor(editor)) {
        document.execCommand('selectAll', false);
      } else {
        document.execCommand('insertText', false, '\n\n');
      }
      document.execCommand('insertText', false, text);
    }

    if (!autoSend) return { ok: true, pastedOnly: true };

    const pressEnter = () => {
      editor.focus();
      editor.dispatchEvent(new env.window.KeyboardEvent('keydown', {
        key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true,
      }));
    };

    const deadline = env.now() + adapter.sendWaitMs;
    let button = first(adapter.send);
    while (!clickable(button) && env.now() < deadline) {
      if (!autoSend) return { ok: true, pastedOnly: true };
      await env.sleep(150);
      button = first(adapter.send);
    }

    if (!autoSend) return { ok: true, pastedOnly: true };
    await env.sleep(120 + Math.round(Math.random() * 380));
    if (!autoSend) return { ok: true, pastedOnly: true };

    if (clickable(button)) {
      button.click();
    } else {
      pressEnter();
    }

    const until = env.now() + 3000;
    let triedEnter = !clickable(button);
    while (env.now() < until) {
      if (writing() || emptyEditor(editor)) return { ok: true };
      if (!triedEnter && env.now() > until - 2400) {
        triedEnter = true;
        pressEnter();
      }
      await env.sleep(100);
    }
    return { ok: false, error: 'the message was typed but the chat did not take it' };
  }

  return { snapshot, watch, setAdapter, setAutoSend, sendText };
}

if (typeof process !== 'undefined' && process.type === 'renderer' && typeof require === 'function') {
  const { ipcRenderer } = require('electron');
  let engine = null;
  let queued = null;

  ipcRenderer.on('silt:update-adapter', (_event, next) => {
    if (engine) engine.setAdapter(next);
    else queued = next;
  });

  ipcRenderer.invoke('silt:page-adapter').then((adapter) => {
    if (!adapter) return;
    engine = createEngine(adapter, {
      document,
      location,
      window,
      now: () => Date.now(),
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (id) => clearInterval(id),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    if (queued) engine.setAdapter(queued);
    engine.watch((reply) => ipcRenderer.send('silt:reply', reply));
    ipcRenderer.on('silt:autosend', (_event, enabled) => engine.setAutoSend(enabled));
    ipcRenderer.on('silt:send', async (_event, message) => {
      const result = await engine.sendText(message.text, { autoSend: message.autoSend })
        .catch((err) => ({ ok: false, error: String(err && err.message) }));
      ipcRenderer.send('silt:send-result', { id: message.id, ...result });
    });
  }).catch((err) => ipcRenderer.send('silt:page-error', String(err && err.message)));
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { textOf, createReader, createEngine, isAdapter };
}
