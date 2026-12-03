'use strict';
/**
 * @module logger
 * The single logging entry point of SILT. Lines go to a size-rotated file and, on request, to stderr.
 * Nothing is ever written to stdout: the MCP server uses stdout as its protocol channel.
 */
const fs = require('fs');
const path = require('path');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX_FILE_BYTES = 1024 * 1024;

/**
 * @typedef {object} Logger
 * @property {(...args: unknown[]) => void} debug
 * @property {(...args: unknown[]) => void} info
 * @property {(...args: unknown[]) => void} warn
 * @property {(...args: unknown[]) => void} error
 */

/**
 * Turns any value into a log-safe string.
 * @param {unknown} value
 * @returns {string}
 */
function format(value) {
  if (value instanceof Error) return value.stack || value.message;
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch (err) { return `[unserializable: ${err.message}]`; }
}

/**
 * Creates a logger for one module.
 * @param {string} scope Short name printed in every line, for example "mcp".
 * @param {{file?: string, level?: 'debug'|'info'|'warn'|'error', stderr?: boolean}} [options]
 * @returns {Logger}
 */
function createLogger(scope, options = {}) {
  const threshold = LEVELS[options.level || 'info'];
  if (threshold === undefined) throw new Error(`Unknown log level: ${options.level}`);
  let dirReady = false;
  let failed = false;

  function toFile(line) {
    try {
      if (!dirReady) { fs.mkdirSync(path.dirname(options.file), { recursive: true }); dirReady = true; }
      if (fs.existsSync(options.file) && fs.statSync(options.file).size > MAX_FILE_BYTES) fs.renameSync(options.file, `${options.file}.1`);
      fs.appendFileSync(options.file, line);
    } catch (err) {
      if (!failed) { failed = true; process.stderr.write(`[logger] cannot write ${options.file}: ${err.message}\n`); }
    }
  }

  function write(level, args) {
    if (LEVELS[level] < threshold) return;
    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${args.map(format).join(' ')}\n`;
    if (options.file) toFile(line);
    if (options.stderr) process.stderr.write(line);
  }

  return {
    debug: (...a) => write('debug', a),
    info: (...a) => write('info', a),
    warn: (...a) => write('warn', a),
    error: (...a) => write('error', a),
  };
}

module.exports = { createLogger };
