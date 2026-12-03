'use strict';
/**
 * @module mcp/tools/check
 * A quick syntax check of a file the AI just wrote, so a broken file is reported in the same reply.
 * JSON is parsed; JavaScript is checked with `node --check` (works for CommonJS and .mjs). Other types are not checked.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

/**
 * @typedef {{checked: false} | {checked: true, ok: boolean, message: string}} CheckResult
 */

/**
 * Checks one file.
 * @param {string} absPath
 * @returns {CheckResult}
 */
function checkSyntax(absPath) {
  const ext = path.extname(absPath).toLowerCase();
  if (ext === '.json') {
    try { JSON.parse(fs.readFileSync(absPath, 'utf8')); return { checked: true, ok: true, message: 'valid JSON' }; } catch (err) { return { checked: true, ok: false, message: err.message }; }
  }
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    const r = spawnSync(process.execPath, ['--check', absPath], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 20000, windowsHide: true,
    });
    if (r.error) return { checked: true, ok: false, message: `could not run the check: ${r.error.message}` };
    if (r.status === 0) return { checked: true, ok: true, message: 'syntax OK' };
    const lines = String(r.stderr || '').split('\n').map((l) => l.trim()).filter(Boolean);
    return { checked: true, ok: false, message: lines.filter((l) => !l.startsWith('at ') && !l.startsWith('Node.js')).slice(0, 4).join(' | ') || 'syntax error' };
  }
  return { checked: false };
}

module.exports = { checkSyntax };
