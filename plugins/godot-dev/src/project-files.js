'use strict';
/**
 * Safe file access inside the Godot project folder (ctx.inputDir). Node built-ins only.
 * Every path from the AI goes through resolveInside(): no "..", no absolute paths, no hidden folders
 * (.godot, .git), no symlinks that lead out of the project.
 */
const fs = require('fs');
const path = require('path');

const WRITABLE = new Set(['.gd', '.tscn', '.tres', '.gdextension', '.cfg', '.json', '.md', '.txt', '.glsl', '.gdshader', '.godot']);

const SKIP_IN_LIST = /\.(import|uid)$/;          // Godot bookkeeping next to every resource: noise for the AI
const MAX_READ = 400 * 1024;
const MAX_WRITE = 300 * 1024;
const MAX_LIST = 800;

/**
 * Turns an AI-supplied path into an absolute path inside the project.
 * @param {string} root Real, absolute project folder.
 * @param {unknown} rel Path relative to the project (an optional "res://" prefix is accepted).
 * @returns {{ok: true, abs: string, rel: string} | {ok: false, error: string}}
 */
function resolveInside(root, rel) {
  if (typeof rel !== 'string' || !rel.trim()) return { ok: false, error: 'a path is required' };
  const clean = rel.trim().replace(/^res:\/\//i, '').replace(/\\/g, '/');
  if (clean.includes('\0') || path.isAbsolute(clean) || /^[a-z]:/i.test(clean)) return { ok: false, error: 'use a path relative to the project folder (for example "scripts/player.gd")' };
  const parts = clean.split('/').filter((p) => p && p !== '.');
  if (parts.includes('..')) return { ok: false, error: 'the path leaves the project folder' };
  if (parts.some((p) => p.startsWith('.'))) return { ok: false, error: 'hidden folders and files (.godot, .git, ...) are not available' };
  const abs = path.join(root, ...parts);
  let probe = abs;
  while (!fs.existsSync(probe) && probe !== root) probe = path.dirname(probe);
  const real = fs.realpathSync(probe);
  const rr = path.relative(root, real);
  if (rr.startsWith('..') || path.isAbsolute(rr)) return { ok: false, error: 'the path leads out of the project folder through a link' };
  return { ok: true, abs, rel: parts.join('/') };
}

/**
 * Recursive listing of the project, hidden folders skipped.
 * @param {string} root
 * @param {string} [dir] Sub-folder to start from.
 * @returns {{ok: true, text: string} | {ok: false, error: string}}
 */
function listProject(root, dir) {
  let start = root;
  let base = '';
  if (dir && dir.trim() && dir.trim() !== '.' && dir.trim() !== 'res://') {
    const r = resolveInside(root, dir);
    if (!r.ok) return r;
    if (!fs.existsSync(r.abs) || !fs.statSync(r.abs).isDirectory()) return { ok: false, error: `"${dir}" is not a folder in the project` };
    start = r.abs; base = r.rel;
  }
  const lines = []; let count = 0; let hidden = 0; let cut = false;
  (function walk(abs, depth) {
    const entries = fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
      if (SKIP_IN_LIST.test(e.name)) { hidden++; continue; }
      if (count >= MAX_LIST) { cut = true; return; }
      count++;
      const full = path.join(abs, e.name);
      if (e.isDirectory()) { lines.push(`${'  '.repeat(depth)}${e.name}/`); walk(full, depth + 1); } else lines.push(`${'  '.repeat(depth)}${e.name} (${fs.statSync(full).size} bytes)`);
    }
  })(start, 0);
  const head = `res://${base}${base ? '/' : ''}`;
  const tail = [cut ? `... list cut after ${MAX_LIST} entries; pass "dir" to look into a folder.` : '', hidden ? `(${hidden} .import/.uid bookkeeping files hidden)` : ''].filter(Boolean);
  return { ok: true, text: [head, ...(lines.length ? lines : ['(empty)']), ...tail].join('\n') };
}

/**
 * Reads a text file, optionally a line range.
 * @param {string} root
 * @param {string} rel
 * @param {number} [from] 1-based first line.
 * @param {number} [to] 1-based last line.
 * @returns {{ok: true, text: string} | {ok: false, error: string}}
 */
function readText(root, rel, from, to) {
  const r = resolveInside(root, rel);
  if (!r.ok) return r;
  if (!fs.existsSync(r.abs)) return { ok: false, error: `"${rel}" does not exist. Use godot_list to see the project.` };
  const st = fs.statSync(r.abs);
  if (!st.isFile()) return { ok: false, error: `"${rel}" is a folder. Use godot_list.` };
  if (st.size > MAX_READ) return { ok: false, error: `"${rel}" is ${st.size} bytes; read a part with startLine/endLine (limit ${MAX_READ} bytes for a whole file).` };
  const buf = fs.readFileSync(r.abs);
  if (buf.subarray(0, 8000).includes(0)) return { ok: false, error: `"${rel}" is a binary file, not text.` };
  const text = buf.toString('utf8');
  if (from === undefined && to === undefined) return { ok: true, text };
  const lines = text.split(/\r?\n/);
  const a = Math.max(1, from || 1); const b = Math.min(lines.length, to || lines.length);
  return { ok: true, text: lines.slice(a - 1, b).map((l, i) => `${a + i}: ${l}`).join('\n') };
}

/**
 * Checks that a project path may be written (text file types only).
 * @param {string} root
 * @param {string} rel
 * @returns {{ok: true, abs: string, rel: string} | {ok: false, error: string}}
 */
function writableTarget(root, rel) {
  const r = resolveInside(root, rel);
  if (!r.ok) return r;
  const ext = path.extname(r.abs).toLowerCase();
  if (!WRITABLE.has(ext)) return { ok: false, error: `"${rel}": only ${[...WRITABLE].join(', ')} files can be written (project.godot is read-only here: ask the user to change project settings in the Godot editor).` };
  return r;
}

module.exports = { resolveInside, listProject, readText, writableTarget, MAX_WRITE };
