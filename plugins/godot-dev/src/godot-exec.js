'use strict';
/**
 * Runs Godot for the plugin: a headless syntax check of .gd scripts and launching the project.
 * The process functions and the finder are injected, so tests never start a real Godot.
 */
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { findGodot } = require('./godot-bin');

const NOT_FOUND = 'Godot 4 was not found. Ask the user to select Godot.exe via the "Set Godot.exe" button in the SILT sidebar (or set GODOT_BIN / PATH), then try again. The files themselves are fine to edit without it.';
const CHECK_TIMEOUT_MS = 30000;
const MAX_FILES = 40;

/**
 * @param {{execFile?: Function, spawn?: Function, find?: Function}} [deps]
 */
function createGodotRunner(deps = {}) {
  const execFile = deps.execFile || cp.execFile;
  const spawn = deps.spawn || cp.spawn;
  const find = deps.find || findGodot;

  function runCheck(bin, root, abs) {
    return new Promise((resolve) => {
      execFile(bin, ['--headless', '--path', root, '--check-only', '--script', abs], { timeout: CHECK_TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
        if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) return resolve({ error: `cannot start Godot (${err.code}): ${bin}` });
        if (err && err.killed) return resolve({ error: `Godot did not finish within ${CHECK_TIMEOUT_MS / 1000} s` });
        const lines = `${stdout || ''}\n${stderr || ''}`.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^Godot Engine v/i.test(l));
        const bad = lines.some((l) => /(SCRIPT ERROR|Parse Error|^ERROR:)/i.test(l));
        resolve({ ok: !err && !bad, code: err ? err.code : 0, output: lines.join('\n').slice(0, 2500) });
      });
    });
  }

  /**
   * Syntax-checks .gd files.
   * @param {string} root Project folder.
   * @param {{abs: string, rel: string}[]} files
   * @param {number} [budgetMs] Stop starting new checks after this time.
   * @param {string|null} [executorPath] User-selected Godot executable path from SILT sidebar.
   * @returns {Promise<{ok: boolean, text?: string, error?: string}>}
   */
  async function check(root, files, budgetMs = 50000, executorPath = null) {
    const bin = find({ console: true, executorPath });
    if (!bin) return { ok: false, error: NOT_FOUND };
    const started = Date.now();
    const good = []; const problems = []; let skipped = 0;
    for (const f of files.slice(0, MAX_FILES)) {
      if (Date.now() - started > budgetMs) { skipped++; continue; }
      const r = await runCheck(bin, root, f.abs);
      if (r.error) return { ok: false, error: r.error };
      if (r.ok) good.push(f.rel); else problems.push(`res://${f.rel} (exit code ${r.code}):\n${r.output || '(no output)'}`);
    }
    skipped += Math.max(0, files.length - MAX_FILES);
    const parts = [problems.length ? `PROBLEMS in ${problems.length} script(s):\n${problems.join('\n\n')}` : `OK: ${good.length} script(s) checked, no syntax errors.`];
    if (problems.length && good.length) parts.push(`No syntax errors: ${good.map((g) => `res://${g}`).join(', ')}`);
    if (skipped) parts.push(`${skipped} script(s) were not checked (time or count limit); check them with a "path".`);
    return { ok: true, text: parts.join('\n\n') };
  }

  /**
   * Starts the project in the Godot player window (detached; SILT does not wait for it).
   * @param {string} root
   * @param {string|null} [executorPath] User-selected Godot executable path from SILT sidebar.
   * @returns {Promise<{ok: boolean, text?: string, error?: string}>}
   */
  async function run(root, executorPath = null) {
    const bin = find({ console: false, executorPath });
    if (!bin) return { ok: false, error: NOT_FOUND };
    const child = spawn(bin, ['--path', root], { detached: true, stdio: 'ignore' });
    const err = await new Promise((resolve) => { child.once('error', resolve); child.once('spawn', () => resolve(null)); });
    if (err) return { ok: false, error: `cannot start Godot (${err.code || err.message}): ${bin}` };
    child.unref();
    return { ok: true, text: `Started ${path.basename(bin)} with the project ${root}. A game window should open; SILT does not see its output.` };
  }

  /** All .gd files under a folder of the project (hidden folders skipped). */
  function collectScripts(root, start) {
    const out = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full); else if (e.name.endsWith('.gd')) out.push({ abs: full, rel: path.relative(root, full).replace(/\\/g, '/') });
      }
    })(start);
    return out.sort((a, b) => a.rel.localeCompare(b.rel));
  }

  return { check, run, collectScripts };
}

module.exports = { createGodotRunner, NOT_FOUND };
