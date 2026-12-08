'use strict';

/**
 * Public API of the layout module (self-healing selectors for AI chat sites).
 * Main process only. Read-only toward the page: it never types or clicks.
 * Flow: resolve() checks -> if needsHeal, ask the user -> on "yes" call heal().
 */

const path = require('path');
const { createRunner } = require('./runner');
const { createStore } = require('./store');
const { createResolver } = require('./resolver');
const { buildScript } = require('./inject');
const defaults = require('../config/layout.json');

/**
 * @param {{config?: object, log?: object, storeDir: string, now?: function(): number}} opts
 *   config: layout config (defaults to core/config/layout.json)
 *   log: SILT logger ({info, warn, error})
 *   storeDir: runtime cache folder, e.g. <root>/.silt/layout
 * @returns {{resolve: function, heal: function, diagnose: function, invalidate: function, probeScript: function}}
 */
function createLayout(opts) {
  if (!opts || !opts.storeDir) throw new Error('createLayout: storeDir is required');
  const config = Object.assign({}, defaults, opts.config || {});
  const store = createStore({ dir: path.resolve(opts.storeDir), ttlMs: config.cacheTtlMs, log: opts.log, now: opts.now });
  const resolver = createResolver({ run: createRunner(config), store, config, log: opts.log });
  return {
    resolve: resolver.resolve,
    heal: resolver.heal,
    diagnose: resolver.diagnose,
    /** Forget the cached selectors of a site. */
    invalidate: (site) => store.drop(site),
    /** Probe script source, to paste into DevTools of an AI view for debugging. */
    probeScript: (name, payload) => buildScript(name, payload || {}, config)
  };
}

module.exports = { createLayout };
