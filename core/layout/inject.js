'use strict';

/**
 * Builds the self-contained probe script that the main process runs inside an AI
 * page. The probe modules in ./probe are serialized with Function#toString, so
 * they must not reference anything outside their own function body (shared
 * helpers are serialized next to them and passed as arguments).
 */

const { geometry } = require('./probe/geometry');
const { selectors } = require('./probe/selectors');
const { roles } = require('./probe/roles');
const entry = require('./probe/entry');

const ENTRIES = ['discover', 'check'];

/**
 * Pick the config keys the page-side code needs.
 * @param {object} config layout config (core/config/layout.json)
 * @returns {object} probe config, JSON-serializable
 */
function probeConfig(config) {
  const keys = ['stableAttrs', 'groupAttrs', 'hints', 'maxScanNodes', 'maxSelectorDepth', 'buttonSizePx', 'minConfidence'];
  const out = {};
  for (const k of keys) out[k] = config[k];
  return out;
}

/**
 * Build a script string that runs one probe entry point and returns its JSON result.
 * @param {'discover'|'check'} name probe entry point
 * @param {object} payload entry payload (userSample, mode, selectors); cfg is added
 * @param {object} config layout config
 * @returns {string} script source for executeJavaScript or an isolated world
 * @throws {Error} on unknown entry name
 */
function buildScript(name, payload, config) {
  if (ENTRIES.indexOf(name) === -1) throw new Error('Unknown probe entry: ' + name);
  const data = Object.assign({}, payload, { cfg: probeConfig(config) });
  return [
    '(function () {',
    "'use strict';",
    'const geometry = ' + geometry.toString() + ';',
    'const selectors = ' + selectors.toString() + ';',
    'const roles = ' + roles.toString() + ';',
    'const build = ' + entry.build.toString() + ';',
    'const pack = ' + entry.pack.toString() + ';',
    'const discover = ' + entry.discover.toString() + ';',
    'const check = ' + entry.check.toString() + ';',
    'return ' + name + '(' + JSON.stringify(data) + ', geometry, selectors, roles);',
    '})()'
  ].join('\n');
}

module.exports = { buildScript, probeConfig };
