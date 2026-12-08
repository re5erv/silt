'use strict';

/**
 * Runs a probe script inside an AI page. Prefers an isolated world so the page
 * cannot tamper with the probe; falls back to plain executeJavaScript.
 */

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label + ' (' + ms + ' ms)')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Create a script runner.
 * @param {{isolatedWorldId: number, scoutTimeoutMs: number}} config layout config
 * @returns {function(object, string): Promise<any>} run(webContents, script)
 */
function createRunner(config) {
  return async function run(wc, script) {
    if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) {
      throw new Error('Probe target is gone (webContents destroyed)');
    }
    const exec = typeof wc.executeJavaScriptInIsolatedWorld === 'function'
      ? wc.executeJavaScriptInIsolatedWorld(config.isolatedWorldId, [{ code: script }])
      : wc.executeJavaScript(script);
    return withTimeout(Promise.resolve(exec), config.scoutTimeoutMs, 'Probe timed out');
  };
}

module.exports = { createRunner };
