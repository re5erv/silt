'use strict';

/**
 * Persistent cache of healed selector maps, one JSON file per site.
 * Lives in the runtime folder (.silt/layout), never in core/. Never throws:
 * a broken cache must not take the app down, it just means "no cache".
 */

const fs = require('fs');
const path = require('path');

const noop = () => {};
const silent = { info: noop, warn: noop, error: noop };

/**
 * @param {{dir: string, ttlMs: number, log?: object, now?: function(): number}} opts
 * @returns {{get: function, set: function, drop: function}}
 */
function createStore(opts) {
  const log = opts.log || silent;
  const now = opts.now || Date.now;
  const fileOf = (site) => path.join(opts.dir, String(site).toLowerCase().replace(/[^a-z0-9.-]/g, '_').slice(0, 80) + '.json');

  /**
   * @param {string} site site key, e.g. "chat.deepseek.com"
   * @returns {object|null} {savedAt, selectors:{role:{selector,confidence}}} or null
   */
  function get(site) {
    const file = fileOf(site);
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || data.v !== 1 || typeof data.selectors !== 'object') return null;
      if (now() - data.savedAt > opts.ttlMs) return null;
      return data;
    } catch (e) {
      if (e.code !== 'ENOENT') log.warn('layout store: cannot read ' + file + ': ' + e.message);
      return null;
    }
  }

  /**
   * @param {string} site
   * @param {object} selectors role -> {selector, confidence}
   * @returns {boolean} true when saved
   */
  function set(site, selectors) {
    const file = fileOf(site);
    const tmp = file + '.tmp';
    try {
      fs.mkdirSync(opts.dir, { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, savedAt: now(), selectors }, null, 2));
      fs.renameSync(tmp, file);
      return true;
    } catch (e) {
      log.error('layout store: cannot write ' + file + ': ' + e.message);
      return false;
    }
  }

  /** @param {string} site @returns {boolean} true when a file was removed */
  function drop(site) {
    try {
      fs.unlinkSync(fileOf(site));
      return true;
    } catch (e) {
      if (e.code !== 'ENOENT') log.warn('layout store: cannot delete cache: ' + e.message);
      return false;
    }
  }

  return { get, set, drop };
}

module.exports = { createStore };
