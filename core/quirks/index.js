'use strict';
/**
 * @module quirks
 * Registry of site-specific browser workarounds injected into AI views without cluttering page-preload.js.
 */
const qwen = require('./qwen');

const QUIRKS = new Map([
  ['qwen', qwen.getQuirkScript],
]);

/**
 * Injects site-specific quirk scripts into an AI WebContents if registered.
 * @param {string} aiId
 * @param {object} wc
 * @param {import('../logger').Logger} [logger]
 */
function attachQuirks(aiId, wc, logger) {
  const factory = QUIRKS.get(aiId);
  if (!factory || !wc || typeof wc.executeJavaScript !== 'function') return;
  if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return;
  wc.executeJavaScript(factory()).catch((err) => {
    if (logger) logger.warn(`${aiId}: quirk script failed: ${err && err.message}`);
  });
}

module.exports = { attachQuirks };
