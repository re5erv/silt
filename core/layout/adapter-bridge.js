'use strict';
/**
 * @module layout/adapter-bridge
 * Bridges SILT adapter definitions (editor, send, replies, stopButton) with the layout self-healing module
 * (input, send, reply, stop) and supports both silent background repair and manual re-detection.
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
  if (selectors.reply) {
    out.replies = selectors.reply;
    out.stopIcon = null;
    out.exclude = null;
  }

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
 * Creates a manager that checks and heals AI page layouts on load and via manual trigger.
 * @param {{layout: object, getBaseAdapter: (id: string) => object|null, onStatus?: (text: string) => void, logger: import('../logger').Logger}} deps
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

  function applyHealed(ai, wc, rawAdapter, healed) {
    if (!healed || !healed.healed || !healed.healed.length) return false;
    const merged = { ...(overrides.get(ai.id) || {}), ...healed.selectors };
    const updated = applySelectors(rawAdapter, merged);
    overrides.set(ai.id, merged);
    if (typeof onStatus === 'function') onStatus(`${ai.name}: layout repaired (${healed.healed.join(', ')})`);
    if (!wc.isDestroyed() && typeof wc.send === 'function') wc.send('silt:update-adapter', updated);
    logger.info(`layout: ${ai.id} healed (${healed.healed.join(', ')})`);
    return true;
  }
  
  /**
   * Re-scans reply/send selectors once a chat actually has messages (called after first paste/send).
   * @param {object} ai
   * @param {object} wc
   */
  async function healAfterSend(ai, wc) {
    const rawAdapter = getBaseAdapter(ai.id);
    if (!rawAdapter || !wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) return;
    if (['deepseek', 'qwen', 'kimi'].includes(rawAdapter.id)) return;
    const liveUrl = typeof wc.getURL === 'function' && wc.getURL().startsWith('http') ? wc.getURL() : ai.url;
    const site = new URL(liveUrl).hostname;
    const current = getAdapter(ai.id);
    const fullBase = adapterToBase(current);
    const healed = await layout.heal(wc, site, fullBase, { userSample: USER_SAMPLE, force: ['reply'] });
    applyHealed(ai, wc, rawAdapter, healed);
  }

  async function checkView(ai, wc) {
    const rawAdapter = getBaseAdapter(ai.id);
    if (!rawAdapter) return;
    const state = await inspectPageState(wc, getAdapter(ai.id).replies);
    if (state.skip) return;

    const liveUrl = typeof wc.getURL === 'function' && wc.getURL().startsWith('http') ? wc.getURL() : ai.url;
    const site = new URL(liveUrl).hostname;
    const fullBase = adapterToBase(getAdapter(ai.id));

    const res = await layout.resolve(wc, site, fullBase, { userSample: USER_SAMPLE });
    if (res.ok) {
      if (res.source === 'cache') {
        const merged = { ...(overrides.get(ai.id) || {}), ...res.selectors };
        overrides.set(ai.id, merged);
        if (!wc.isDestroyed() && typeof wc.send === 'function') wc.send('silt:update-adapter', applySelectors(rawAdapter, merged));
      }
      return;
    }
    if (!res.needsHeal) return;

    const attemptKey = `${ai.id}:${state.hasMessages ? 'chat' : 'welcome'}`;
    if (attempted.has(attemptKey)) return;
    attempted.add(attemptKey);

    const healed = await layout.heal(wc, site, fullBase, { userSample: USER_SAMPLE });
    applyHealed(ai, wc, rawAdapter, healed);
  }


  async function forceHealView(ai, wc) {
    const rawAdapter = getBaseAdapter(ai.id);
    if (!rawAdapter || !wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) return;
    const liveUrl = typeof wc.getURL === 'function' && wc.getURL().startsWith('http') ? wc.getURL() : ai.url;
    const site = new URL(liveUrl).hostname;
    const fullBase = adapterToBase(rawAdapter);
    if (typeof onStatus === 'function') onStatus(`${ai.name}: scanning layout...`);
    const healed = await layout.heal(wc, site, fullBase, { userSample: USER_SAMPLE, force: ['input', 'send', 'reply'] });
    if (!applyHealed(ai, wc, rawAdapter, healed) && typeof onStatus === 'function') {
      onStatus(`${ai.name}: layout scan finished (no changes)`);
    }
  }

  return { getAdapter, checkView, forceHealView, healAfterSend };

}

module.exports = { adapterToBase, applySelectors, createLayoutGuard };
