'use strict';
/**
 * @module layout/adapter-bridge
 * Bridges SILT adapter definitions (editor, send, replies, stopButton) with the layout self-healing module
 * (input, send, reply, stop) and repairs broken selectors silently in the background.
 */

const USER_SAMPLE = 'You are connected to SILT';
const AUTH_URL_RE = /\/(login|signin|sign-in|auth|oauth|register|welcome)(\/|$|\?)/i;

/**
 * Converts a SILT adapter into the role map expected by core/layout.
 * @param {object} adapter
 * @returns {{input?: string, send?: string, reply?: string, stop?: string}}
 */
function adapterToBase(adapter) {
  const base = {};
  if (Array.isArray(adapter.editor) && adapter.editor[0]) base.input = adapter.editor[0];
  if (Array.isArray(adapter.send) && adapter.send[0]) base.send = adapter.send[0];
  if (adapter.replies) base.reply = adapter.replies;
  if (adapter.stopButton) base.stop = adapter.stopButton;
  return base;
}

/**
 * Applies healed or cached role selectors on top of a SILT adapter.
 * @param {object} adapter
 * @param {{input?: string, send?: string, reply?: string, stop?: string}} selectors
 * @returns {object}
 */
function applySelectors(adapter, selectors) {
  const out = { ...adapter };
  if (selectors.input) out.editor = [selectors.input, ...(adapter.editor || []).filter((s) => s !== selectors.input)];
  if (selectors.send) out.send = [selectors.send, ...(adapter.send || []).filter((s) => s !== selectors.send)];
  if (selectors.reply) out.replies = selectors.reply;
  if (selectors.stop) out.stopButton = selectors.stop;
  return out;
}

/**
 * Inspects page state to skip login/landing pages and detect whether a conversation has started.
 * @param {object} wc
 * @param {string} replySelector
 * @returns {Promise<{skip: boolean, hasMessages: boolean}>}
 */
async function inspectPageState(wc, replySelector) {
  if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) return { skip: true, hasMessages: false };
  const url = typeof wc.getURL === 'function' ? wc.getURL() : '';
  if (AUTH_URL_RE.test(url)) return { skip: true, hasMessages: false };
  if (typeof wc.executeJavaScript !== 'function') return { skip: false, hasMessages: true };
  try {
    const script = `(() => {
      const hasAuth = Boolean(document.querySelector('input[type="password"], form[action*="login"], form[action*="auth"]'));
      const hasInput = Boolean(document.querySelector('textarea, [contenteditable="true"], input[type="text"]'));
      const replies = ${JSON.stringify(replySelector || '')};
      const hasMessages = replies ? document.querySelectorAll(replies).length > 0 : false;
      return { skip: hasAuth && !hasInput, hasMessages };
    })()`;
    return await wc.executeJavaScript(script);
  } catch {
    return { skip: false, hasMessages: false };
  }
}

/**
 * Creates a manager that silently checks and heals AI page layouts on load and serves updated adapters.
 * @param {{layout: object, getBaseAdapter: (id: string) => object|null, onStatus?: (text: string) => void, logger: import('../logger').Logger}} deps
 * @returns {{getAdapter: (id: string) => object|null, checkView: (ai: {id: string, name: string, url: string}, wc: object) => Promise<void>}}
 */
function createLayoutGuard({ layout, getBaseAdapter, onStatus, logger }) {
  const overrides = new Map();
  const attempted = new Set();

  function getAdapter(id) {
    const base = getBaseAdapter(id);
    if (!base) return null;
    const patch = overrides.get(id);
    return patch ? applySelectors(base, patch) : base;
  }

  async function checkView(ai, wc) {
    const rawAdapter = getBaseAdapter(ai.id);
    if (!rawAdapter) return;
    const state = await inspectPageState(wc, rawAdapter.replies);
    if (state.skip) return;

    const liveUrl = typeof wc.getURL === 'function' && wc.getURL().startsWith('http') ? wc.getURL() : ai.url;
    const site = new URL(liveUrl).hostname;
    const fullBase = adapterToBase(rawAdapter);
    const checkBase = state.hasMessages ? fullBase : (fullBase.input ? { input: fullBase.input } : fullBase);

    const res = await layout.resolve(wc, site, checkBase, { userSample: USER_SAMPLE });
    if (res.ok) {
      if (res.source === 'cache') overrides.set(ai.id, { ...(overrides.get(ai.id) || {}), ...res.selectors });
      return;
    }
    if (!res.needsHeal) return;

    const attemptKey = `${ai.id}:${state.hasMessages ? 'chat' : 'welcome'}`;
    if (attempted.has(attemptKey)) return;
    attempted.add(attemptKey);

    const healed = await layout.heal(wc, site, fullBase, { userSample: USER_SAMPLE });
    if (healed.healed && healed.healed.length) {
      const updated = applySelectors(rawAdapter, healed.selectors);
      overrides.set(ai.id, healed.selectors);
      if (typeof onStatus === 'function') onStatus(`${ai.name}: layout auto-repaired`);
      if (!wc.isDestroyed() && typeof wc.send === 'function') wc.send('silt:update-adapter', updated);
      logger.info(`layout: ${ai.id} auto-healed (${healed.healed.join(', ')})`);
    }
  }

  return { getAdapter, checkView };
}

module.exports = { adapterToBase, applySelectors, createLayoutGuard };
