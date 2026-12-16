'use strict';
/**
 * Finds the Godot 4 executable: user-selected executorPath, GODOT_BIN, PATH,
 * then the usual Windows install and download folders.
 */
const fs = require('fs');
const path = require('path');

const NAMES = { win32: ['godot.exe', 'godot4.exe', 'Godot.exe'], other: ['godot', 'godot4', 'Godot'] };
const EXE = /^godot.*\.exe$/i;

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch (err) { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (err) { return false; } };

/** Version from a file name like Godot_v4.3-stable_win64.exe -> 4.3 (0 when unknown, -1 for Godot 3). */
function versionScore(file) {
  const m = /v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(path.basename(file));
  if (!m) return 0;
  const major = Number(m[1]);
  return major < 4 ? -1 : major * 10000 + Number(m[2]) * 100 + Number(m[3] || 0);
}

function windowsFolders(env) {
  const home = env.USERPROFILE || '';
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs'), env.ProgramData && path.join(env.ProgramData, 'chocolatey', 'bin'),
    home && path.join(home, 'scoop', 'apps', 'godot', 'current'), home && path.join(home, 'Godot'), home && path.join(home, 'Downloads'), home && path.join(home, 'Desktop'), 'C:\\Godot', 'C:\\Tools'];
  return roots.filter(Boolean);
}

/** Godot executables directly in a folder, and one level down inside folders that have "godot" in their name. */
function scanFolder(dir) {
  if (!isDir(dir)) return [];
  const found = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isFile() && EXE.test(e.name)) found.push(full);
    else if (e.isDirectory() && /godot/i.test(e.name)) for (const f of fs.readdirSync(full, { withFileTypes: true })) if (f.isFile() && EXE.test(f.name)) found.push(path.join(full, f.name));
  }
  return found;
}

/**
 * Looks for Godot.
 * @param {{console?: boolean, env?: NodeJS.ProcessEnv, platform?: string, executorPath?: string|null}} [opts]
 * @returns {string|null} Path of the executable, or null when none was found.
 */
function findGodot(opts = {}) {
  if (opts.executorPath && isFile(opts.executorPath)) return opts.executorPath;
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  if (env.GODOT_BIN && isFile(env.GODOT_BIN)) return env.GODOT_BIN;
  const names = platform === 'win32' ? NAMES.win32 : NAMES.other;
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)) for (const n of names) if (isFile(path.join(dir, n))) return path.join(dir, n);
  const candidates = platform === 'win32' ? windowsFolders(env).flatMap(scanFolder)
    : ['/Applications/Godot.app/Contents/MacOS/Godot', '/usr/bin/godot', '/usr/local/bin/godot', '/usr/games/godot'].filter(isFile);
  const usable = candidates.filter((f) => versionScore(f) >= 0);
  if (!usable.length) return null;
  const rank = (f) => versionScore(f) * 10 + (/console/i.test(f) === Boolean(opts.console) ? 1 : 0);
  return usable.sort((a, b) => rank(b) - rank(a))[0];
}

module.exports = { findGodot, versionScore };
