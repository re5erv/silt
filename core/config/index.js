'use strict';
/**
 * @module config
 * Loads and validates the only configuration files of SILT (they all live in this folder)
 * and computes the absolute paths the rest of the code uses.
 */
const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, 'silt.config.json');
const AIS_FILE = path.join(__dirname, 'ais.json');

/** Every expected key: [type, min, max]. A missing or wrong key is an error, there are no silent defaults. */
const SPEC = {
  'paths.roof': ['string'], 'paths.runtime': ['string'],
  'mcp.requestTimeoutMs': ['int', 1000, 600000],
  'limits.maxReadBytes': ['int', 1024, 10000000], 'limits.maxWriteBytes': ['int', 1024, 50000000],
  'limits.maxFileBytes': ['int', 1024, 200000000], 'limits.maxListEntries': ['int', 10, 100000],
  'limits.maxOutputBytes': ['int', 1024, 10000000],
  'commands.enabled': ['bool'], 'commands.defaultTimeoutMs': ['int', 1000, 3600000],
  'commands.maxTimeoutMs': ['int', 1000, 3600000], 'commands.autoAllow': ['strings'],
  'snapshots.exclude': ['strings'], 'snapshots.keep': ['int', 1, 1000], 'snapshots.maxBytes': ['int', 1000000, 100000000000],
  'snapshots.autoBeforeChange': ['bool'], 'snapshots.autoWindowMs': ['int', 0, 86400000],
  'pacing.minIntervalMs': ['int', 0, 600000], 'pacing.maxPerHour': ['int', 1, 100000],
  'pipeline.maxResultChars': ['int', 500, 1000000], 'pipeline.ledgerSize': ['int', 10, 100000],
  'plugins.toolTimeoutMs': ['int', 1000, 600000], 'plugins.maxPromptChars': ['int', 500, 200000], 'plugins.maxQuickActions': ['int', 1, 50],
  'logging.level': ['enum', 'debug', 'info', 'warn', 'error'],
};

/**
 * Error thrown for an invalid configuration file; the message lists every problem.
 */
class ConfigError extends Error {}

/**
 * Reads a JSON file and reports a readable error for a missing or broken file.
 * @param {string} file
 * @returns {unknown}
 */
function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (err) { throw new ConfigError(`Cannot read ${file}: ${err.message}`); }
  try { return JSON.parse(text); } catch (err) { throw new ConfigError(`${file} is not valid JSON: ${err.message}`); }
}

/**
 * Looks a dotted key up in an object.
 * @param {object} obj
 * @param {string} dotted
 * @returns {unknown}
 */
function pick(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

/**
 * Checks a parsed configuration object against SPEC.
 * @param {object} cfg
 * @returns {object} The same object when valid.
 * @throws {ConfigError} Listing every invalid key.
 */
/**
 * Checks a parsed configuration object against SPEC.
 * @param {object} cfg
 * @returns {object} The same object when valid.
 * @throws {ConfigError} Listing every invalid key.
 */
function validateConfig(cfg) {
  const problems = [];
  for (const [key, [type, a, b]] of Object.entries(SPEC)) {
    const v = pick(cfg, key);
    if (v === undefined) { problems.push(`${key}: missing`); continue; }
    if (type === 'string' && (typeof v !== 'string' || !v)) problems.push(`${key}: must be a non-empty string`);
    else if (type === 'bool' && typeof v !== 'boolean') problems.push(`${key}: must be true or false`);
    else if (type === 'int' && !(Number.isInteger(v) && v >= a && v <= b)) problems.push(`${key}: must be an integer from ${a} to ${b}`);
    else if (type === 'strings' && !(Array.isArray(v) && v.every((s) => typeof s === 'string' && s))) problems.push(`${key}: must be a list of non-empty strings`);
    else if (type === 'enum' && !SPEC[key].slice(1).includes(v)) problems.push(`${key}: must be one of ${SPEC[key].slice(1).join(', ')}`);
  }
  if (cfg.pacing && cfg.pacing.jitterMs !== undefined && !(Number.isInteger(cfg.pacing.jitterMs) && cfg.pacing.jitterMs >= 0 && cfg.pacing.jitterMs <= 60000)) {
    problems.push('pacing.jitterMs: must be an integer from 0 to 60000');
  }
  if (cfg.commands && cfg.commands.defaultTimeoutMs > cfg.commands.maxTimeoutMs) problems.push('commands.defaultTimeoutMs must not exceed commands.maxTimeoutMs');
  if (problems.length) throw new ConfigError(`Invalid configuration:\n- ${problems.join('\n- ')}`);
  return cfg;
}


/**
 * Loads and validates silt.config.json.
 * @param {string} [file] Alternative file, used by tests.
 * @returns {object}
 */
function loadConfig(file = CONFIG_FILE) {
  return validateConfig(readJson(file));
}

/**
 * Loads and validates the list of supported browser AIs.
 * @param {string} [file] Alternative file, used by tests.
 * @returns {{id: string, name: string, url: string, hosts: string[]}[]}
 */
function loadAIs(file = AIS_FILE) {
  const list = readJson(file);
  if (!Array.isArray(list) || !list.length) throw new ConfigError(`${file} must be a non-empty list`);
  const seen = new Set();
  for (const ai of list) {
    const ok = ai && /^[a-z][a-z0-9-]{0,23}$/.test(ai.id) && typeof ai.name === 'string' && ai.name &&
      typeof ai.url === 'string' && /^https:\/\//.test(ai.url) && Array.isArray(ai.hosts) && ai.hosts.length && ai.hosts.every((h) => typeof h === 'string' && h);
    if (!ok) throw new ConfigError(`${file}: every AI needs id, name, an https url and a non-empty hosts list (${JSON.stringify(ai)})`);
    if (seen.has(ai.id)) throw new ConfigError(`${file}: duplicate AI id "${ai.id}"`);
    seen.add(ai.id);
  }
  return list;
}

/**
 * Computes the absolute folders SILT uses.
 * @param {string} rootDir The SILT project folder.
 * @param {object} config A validated configuration.
 * @returns {{root: string, roof: string, runtime: string, snapshots: string, logs: string, tmp: string}}
 */
function resolvePaths(rootDir, config) {
  const root = path.resolve(rootDir);
  const runtime = path.resolve(root, config.paths.runtime);
  return {
    root, roof: path.resolve(root, config.paths.roof), runtime,
    snapshots: path.join(runtime, 'snapshots'), logs: path.join(runtime, 'logs'), tmp: path.join(runtime, 'tmp'),
  };
}

module.exports = { loadConfig, loadAIs, validateConfig, resolvePaths, ConfigError };
