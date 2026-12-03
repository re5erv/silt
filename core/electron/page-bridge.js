'use strict';
/**
 * @module electron/page-bridge
 * The main-process side of the page preload: tells each AI view which adapter to use, receives finished replies,
 * and sends or pastes text into a chat. Only views registered here are listened to, and every message is checked.
 */

const MAX_TEXT = 500000;

/**
 * Creates the bridge.
 * @param {{ipcMain: object, getAdapter: (id: string) => object|null, logger: import('../logger').Logger,
 *          onReply: (reply: {aiId: string, path: string, index: number, count: number, text: string}) => void, sendTimeoutMs?: number}} deps
 * @returns {{register: (contents: object, aiId: string) => void, setAutoSend: (enabled: boolean) => void, send: (aiId: string, text: string, opts?: {autoSend?: boolean}) => Promise<{ok: boolean, pastedOnly?: boolean, error?: string}>}}
 */
function createPageBridge({ ipcMain, getAdapter, logger, onReply, sendTimeoutMs = 30000 }) {
  const byContents = new Map();
  const byAi = new Map();
  const pending = new Map();
  let nextId = 1;
  let autoSend = false;

  const known = (event) => byContents.get(event.sender.id) || null;
  const validReply = (p) => p && typeof p.text === 'string' && p.text.length <= MAX_TEXT && typeof p.path === 'string' && p.path.length <= 500
    && Number.isInteger(p.index) && p.index >= 0 && Number.isInteger(p.count) && p.count > p.index;

  ipcMain.handle('silt:page-adapter', (event) => { const view = known(event); return view ? getAdapter(view.aiId) : null; });
  ipcMain.on('silt:reply', (event, payload) => {
    const view = known(event);
    if (!view) { logger.warn('a reply came from a window that is not an AI chat; ignored'); return; }
    if (!validReply(payload)) { logger.warn(`${view.aiId}: a malformed reply message was ignored`); return; }
    onReply({ aiId: view.aiId, path: payload.path, index: payload.index, count: payload.count, text: payload.text });
  });
  ipcMain.on('silt:send-result', (event, payload) => {
    const view = known(event);
    const entry = payload && pending.get(payload.id);
    if (!view || !entry || entry.contents !== event.sender) return;
    pending.delete(payload.id);
    clearTimeout(entry.timer);
    entry.resolve({ ok: payload.ok === true, ...(typeof payload.error === 'string' ? { error: payload.error } : {}) });
  });
  ipcMain.on('silt:page-error', (event, message) => { const view = known(event); if (view) logger.error(`${view.aiId}: the page script failed: ${String(message).slice(0, 300)}`); });

  return {
    register(contents, aiId) {
      byContents.set(contents.id, { aiId });
      byAi.set(aiId, contents);
      if (!getAdapter(aiId)) logger.warn(`${aiId}: there is no adapter for this site yet, SILT cannot read its replies`);
    },
    setAutoSend(enabled) {
      autoSend = Boolean(enabled);
      for (const contents of byAi.values()) {
        if (!contents.isDestroyed()) contents.send('silt:autosend', autoSend);
      }
    },
    send(aiId, text, opts = {}) {
      const contents = byAi.get(aiId);
      if (!contents || contents.isDestroyed()) return Promise.resolve({ ok: false, error: 'the chat is not open' });
      if (!getAdapter(aiId)) return Promise.resolve({ ok: false, error: 'there is no adapter for this site' });
      const id = nextId++;
      const effectiveAutoSend = opts.autoSend !== undefined ? Boolean(opts.autoSend) : autoSend;
      return new Promise((resolve) => {
        const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, error: 'the page did not answer in time' }); }, sendTimeoutMs);
        pending.set(id, { resolve, timer, contents });
        contents.send('silt:send', { id, text, autoSend: effectiveAutoSend });
      });
    },
  };
}

module.exports = { createPageBridge };
