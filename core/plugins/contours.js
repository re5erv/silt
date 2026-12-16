'use strict';
/**
 * @module plugins/contours
 * Keeps the plugin contours apart. The AI may WRITE only in roof/. It may READ the user's input folder
 * (read-only tools) and copy FROM the plugin lib/ into roof/. This module decides which folders are allowed
 * to be an input folder, so a read-only folder can never be (or contain) roof/, the snapshots or the runtime data.
 */
const fs = require('fs');
const path = require('path');

const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

/**
 * True when child is the same folder as parent or lies inside it.
 * @param {string} parent Absolute path.
 * @param {string} child Absolute path.
 * @returns {boolean}
 */
function isInside(parent, child) {
  const rel = path.relative(fold(parent), fold(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Resolves symlinks of a path that may not exist yet (the nearest existing ancestor is resolved).
 * @param {string} p
 * @returns {string}
 */
function realish(p) {
  let probe = path.resolve(p);
  const tail = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  return path.join(fs.realpathSync(probe), ...tail);
}

/**
 * Checks a folder the user picked as the input folder of a plugin.
 * @param {unknown} dir
 * @param {{roofDir: string, runtimeDir: string}} protectedDirs Folders the input may neither be nor contain nor lie inside.
 * @returns {{ok: true, dir: string} | {ok: false, error: string}} dir is the real, absolute path.
 */
function validateInputDir(dir, protectedDirs) {
  if (typeof dir !== 'string' || !dir.trim()) return { ok: false, error: 'the input folder path is empty' };
  if (dir.includes('\0') || !path.isAbsolute(dir)) return { ok: false, error: 'the input folder must be an absolute path' };
  let real;
  try {
    if (!fs.statSync(dir).isDirectory()) return { ok: false, error: `"${dir}" is not a folder` };
    real = fs.realpathSync(dir);
  } catch (err) {
    return { ok: false, error: `"${dir}" cannot be opened (${err.code || err.message})` };
  }
  for (const [label, other] of [['the roof/ work folder', protectedDirs.roofDir], ['the SILT runtime folder (.silt: snapshots, logs, logins)', protectedDirs.runtimeDir]]) {
    const o = realish(other);
    if (isInside(o, real) || isInside(real, o)) return { ok: false, error: `the input folder must not be, contain or lie inside ${label}` };
  }
  return { ok: true, dir: real };
}

module.exports = { isInside, validateInputDir, realish };
