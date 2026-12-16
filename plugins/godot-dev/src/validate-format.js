'use strict';
/**
 * Format checks run before a Godot file is written, so the AI cannot save a scene or resource that Godot
 * refuses to load: .tscn/.tres headers, load_steps, unique ids, resource and node references,
 * kept UIDs, .gdextension sections and platform libraries, and Godot 3 syntax in .gd files.
 */
const path = require('path');

const SECTION = /^\[(gd_scene|gd_resource|ext_resource|sub_resource|node|connection|editable|resource)\b([^\]\n]*)\]/gm;
const ATTR = /(\w+)\s*=\s*("(?:[^"\\]|\\.)*"|[^\s\]]+)/g;
const unquote = (v) => (v.startsWith('"') ? v.slice(1, -1) : v);

/**
 * Reads the section headers of a .tscn/.tres file.
 * @param {string} text
 * @returns {{name: string, attrs: Record<string, string>}[]}
 */
function sections(text) {
  return [...text.matchAll(SECTION)].map((m) => {
    const attrs = {};
    for (const a of m[2].matchAll(ATTR)) attrs[a[1]] = unquote(a[2]);
    return { name: m[1], attrs };
  });
}

function resourceChecks(text, kind, errors) {
  const all = sections(text);
  const head = all[0];
  const want = kind === 'tscn' ? 'gd_scene' : 'gd_resource';
  if (!head || head.name !== want) { errors.push(`the first line must be a [${want} ...] header`); return all; }
  if (head.attrs.format !== '3') errors.push(`the header needs format=3 (Godot 4), found format=${head.attrs.format}`);
  if (kind === 'tres' && !head.attrs.type) errors.push('[gd_resource] needs type="..."');
  const ext = all.filter((s) => s.name === 'ext_resource');
  const sub = all.filter((s) => s.name === 'sub_resource');
  if (head.attrs.load_steps !== undefined && Number(head.attrs.load_steps) !== 1 + ext.length + sub.length) {
    errors.push(`load_steps=${head.attrs.load_steps} is wrong: 1 + ${ext.length} ext_resource + ${sub.length} sub_resource = ${1 + ext.length + sub.length}`);
  }
  for (const [label, list] of [['ext_resource', ext], ['sub_resource', sub]]) {
    const ids = new Set();
    for (const s of list) {
      if (!s.attrs.id) errors.push(`a ${label} has no id`); else if (ids.has(s.attrs.id)) errors.push(`${label} id "${s.attrs.id}" is used twice`); else ids.add(s.attrs.id);
    }
  }
  const extIds = new Set(ext.map((s) => s.attrs.id));
  const subIds = new Set(sub.map((s) => s.attrs.id));
  for (const m of text.matchAll(/ExtResource\(\s*"([^"]+)"\s*\)/g)) if (!extIds.has(m[1])) errors.push(`ExtResource("${m[1]}") is used but no [ext_resource id="${m[1]}"] exists`);
  for (const m of text.matchAll(/SubResource\(\s*"([^"]+)"\s*\)/g)) if (!subIds.has(m[1])) errors.push(`SubResource("${m[1]}") is used but no [sub_resource id="${m[1]}"] exists`);
  return all;
}

function sceneChecks(all, errors) {
  const nodes = all.filter((s) => s.name === 'node');
  if (!nodes.length) { errors.push('a scene needs at least one [node] (the root)'); return; }
  const paths = new Set(['.']);
  const instanced = [];
  nodes.forEach((n, i) => {
    const name = n.attrs.name;
    if (!name) { errors.push('a [node] has no name'); return; }
    const parent = n.attrs.parent;
    if (i === 0) { if (parent !== undefined) errors.push('the first [node] is the root and must not have parent="..."'); } else {
      if (parent === undefined) { errors.push(`node "${name}" has no parent="..." (only the root has none)`); return; }
      const inside = instanced.some((p) => parent === p || parent.startsWith(`${p}/`));
      if (!paths.has(parent) && !inside) { errors.push(`node "${name}": parent="${parent}" is not defined above it`); return; }
    }
    const self = i === 0 ? '.' : (parent === '.' ? name : `${parent}/${name}`);
    if (i > 0 && paths.has(self)) errors.push(`two nodes have the path "${self}"`);
    paths.add(self);
    if (n.attrs.instance !== undefined) instanced.push(self);
  });
  for (const c of all.filter((s) => s.name === 'connection')) {
    for (const key of ['from', 'to']) {
      const p = c.attrs[key];
      if (p !== undefined && !paths.has(p) && !instanced.some((i) => p === i || p.startsWith(`${i}/`))) errors.push(`[connection] ${key}="${p}" is not a node of this scene`);
    }
  }
}

function keepUids(oldText, newAll, kind, errors) {
  const oldAll = sections(oldText);
  const oldUid = oldAll[0] && oldAll[0].attrs.uid;
  if (oldUid && (newAll[0] || { attrs: {} }).attrs.uid !== oldUid) errors.push(`the header uid="${oldUid}" must stay unchanged (other files refer to it)`);
  const newByPath = new Map(newAll.filter((s) => s.name === 'ext_resource' && s.attrs.path).map((s) => [s.attrs.path, s.attrs.uid]));
  for (const s of oldAll.filter((x) => x.name === 'ext_resource' && x.attrs.uid && x.attrs.path)) {
    if (newByPath.has(s.attrs.path) && newByPath.get(s.attrs.path) !== s.attrs.uid) errors.push(`ext_resource "${s.attrs.path}" must keep uid="${s.attrs.uid}"`);
  }
}

function ini(text) {
  const out = {}; let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const sec = /^\[([^\]]+)\]$/.exec(line);
    if (sec) { cur = sec[1]; out[cur] = out[cur] || {}; continue; }
    const kv = /^([^=]+?)\s*=\s*(.*)$/.exec(line);
    if (kv && cur) out[cur][kv[1]] = kv[2];
  }
  return out;
}

function extensionChecks(text, oldText, errors) {
  const cfg = ini(text);
  if (!cfg.configuration || !cfg.configuration.entry_symbol) errors.push('[configuration] with entry_symbol is required');
  if (!cfg.configuration || !cfg.configuration.compatibility_minimum) errors.push('[configuration] needs compatibility_minimum = "4.1" (or newer)');
  if (!cfg.libraries || !Object.keys(cfg.libraries).length) errors.push('[libraries] with at least one platform entry is required');
  if (oldText) {
    const before = ini(oldText);
    for (const section of ['libraries', 'dependencies']) {
      const lost = Object.keys(before[section] || {}).filter((k) => !(cfg[section] && k in cfg[section]));
      if (lost.length) errors.push(`[${section}] lost existing entries (${lost.join(', ')}): keep the paths of all platforms`);
    }
  }
}

const GODOT3 = [
  [/^\s*onready\s+var\b/, '"onready var" -> "@onready var"'],
  [/^\s*export\s*(\(|var\b)/, '"export var" / "export(...)" -> "@export var"'],
  [/\byield\s*\(/, 'yield(...) -> await'],
  [/\bKinematicBody(2D)?\b/, 'KinematicBody -> CharacterBody3D / CharacterBody2D'],
  [/\bmove_and_slide\s*\(\s*[^)\s]/, 'move_and_slide(velocity, ...) -> set the velocity property and call move_and_slide()'],
  [/^\s*tool\s*$/, '"tool" -> "@tool"'],
  [/\bsetget\b/, 'setget -> property getters/setters (set(value): / get():)'],
  [/^\s*(puppet|master|remote|sync)\s+func\b/, 'puppet/master/remote -> @rpc'],
];

function gdChecks(text, errors) {
  text.split(/\r?\n/).forEach((line, i) => {
    if (/^\s*#/.test(line)) return;
    for (const [re, fix] of GODOT3) if (re.test(line)) { errors.push(`line ${i + 1}: Godot 3 syntax: ${fix}`); return; }
  });
}

/**
 * Checks the new content of a project file.
 * @param {string} rel Project-relative path (decides the format).
 * @param {string} text New full content.
 * @param {string|null} oldText Current content, or null for a new file.
 * @returns {string[]} Problems; empty when the content may be written.
 */
function validateContent(rel, text, oldText) {
  const errors = [];
  const ext = path.extname(rel).toLowerCase();
  if (ext === '.tscn' || ext === '.tres') {
    const kind = ext.slice(1);
    const all = resourceChecks(text, kind, errors);
    if (kind === 'tscn') sceneChecks(all, errors);
    else if (all.filter((s) => s.name === 'resource').length !== 1) errors.push('a .tres file needs exactly one [resource] section');
    if (oldText && !errors.length) keepUids(oldText, all, kind, errors);
  } else if (ext === '.gdextension') extensionChecks(text, oldText, errors);
  else if (ext === '.gd') gdChecks(text, errors);
  return errors.slice(0, 12);
}

module.exports = { validateContent, sections };
