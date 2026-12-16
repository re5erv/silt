'use strict';
/**
 * Writing into the Godot project without losing work: a backup of the old file in ctx.roofDir/.backups/<time>/,
 * the same line endings as before, an atomic replace, and a way back (restoreLatest).
 */
const fs = require('fs');
const path = require('path');

const KEEP_BACKUPS = 200;
const APPEND_WINDOW_MS = 5 * 60 * 1000;
const recent = new Map();

const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').replace('Z', '');
const backupsDir = (roofDir) => path.join(roofDir, '.backups');

/** Keeps the line-ending style of the file that is being changed (Godot on Windows may use CRLF). */
function matchEol(oldText, text) {
  const crlf = oldText && oldText.includes('\r\n');
  const lf = text.replace(/\r\n/g, '\n');
  return crlf ? lf.replace(/\n/g, '\r\n') : lf;
}

function prune(dir) {
  const names = fs.readdirSync(dir).sort();
  for (const name of names.slice(0, Math.max(0, names.length - KEEP_BACKUPS))) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
}

/**
 * Copies the current file into the backup folder.
 * @param {string} roofDir
 * @param {string} abs Absolute path of the file in the project.
 * @param {string} rel Project-relative path.
 * @param {{append?: boolean, now?: () => number}} [opts] Appends reuse a backup made in the last 5 minutes.
 * @returns {string|null} The backup path relative to roofDir, or null when there was nothing to back up.
 */
function backupFile(roofDir, abs, rel, opts = {}) {
  if (!fs.existsSync(abs)) return null;
  const now = (opts.now || Date.now)();
  if (opts.append && recent.has(abs) && now - recent.get(abs) < APPEND_WINDOW_MS) return null;
  const dir = backupsDir(roofDir);
  const target = path.join(dir, stamp(new Date(now)), rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(abs, target);
  recent.set(abs, now);
  prune(dir);
  return path.relative(roofDir, target).replace(/\\/g, '/');
}

/**
 * Replaces a file atomically (temporary hidden file in the same folder, then rename).
 * @param {string} abs
 * @param {string} text
 */
function writeAtomic(abs, text) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.silt-tmp`);
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, abs); } catch (err) { try { fs.unlinkSync(tmp); } catch (e) { /* nothing to clean up */ } throw err; }
}

/**
 * Brings back the newest backup of a file (the current state is backed up first, so this can be undone too).
 * @param {string} roofDir
 * @param {string} abs
 * @param {string} rel
 * @returns {{ok: true, from: string} | {ok: false, error: string}}
 */
function restoreLatest(roofDir, abs, rel) {
  const dir = backupsDir(roofDir);
  if (!fs.existsSync(dir)) return { ok: false, error: `there is no backup of "${rel}" yet.` };
  const found = fs.readdirSync(dir).sort().reverse().find((name) => fs.existsSync(path.join(dir, name, rel)));
  if (!found) return { ok: false, error: `there is no backup of "${rel}" yet.` };
  const source = path.join(dir, found, rel);
  const text = fs.readFileSync(source);
  backupFile(roofDir, abs, rel, { now: () => Date.now() + 1 });
  writeAtomic(abs, text);
  return { ok: true, from: found };
}

module.exports = { backupFile, writeAtomic, matchEol, restoreLatest };
