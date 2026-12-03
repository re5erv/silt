'use strict';
/**
 * @module parser/schema
 * The accepted spellings of a command and their normalization to { tool, arguments }.
 * Names are matched against the live tool list, so a new MCP tool needs no change here.
 */

const TOOL_ALIASES = {
  write: 'write_file', create_file: 'write_file', save_file: 'write_file', new_file: 'write_file', overwrite_file: 'write_file',
  read: 'read_file', cat: 'read_file', open_file: 'read_file', view_file: 'read_file',
  list: 'list_files', ls: 'list_files', list_dir: 'list_files', list_directory: 'list_files', tree: 'list_files',
  run: 'run_command', run_cmd: 'run_command', exec: 'run_command', execute: 'run_command', shell: 'run_command', bash: 'run_command',
  undo: 'rollback', restore: 'rollback',
};
const ARG_ALIASES = {
  path: ['file', 'filename', 'file_name', 'filepath', 'file_path'], content: ['text', 'code', 'contents', 'body', 'file_content'],
  command: ['cmd', 'shell', 'command_line'], dir: ['folder', 'directory', 'dirname'], startLine: ['start_line'], endLine: ['end_line'],
  timeoutMs: ['timeout_ms', 'timeout'], allowEmpty: ['allow_empty'],
};
const CONTAINERS = ['arguments', 'args', 'params', 'parameters', 'input'];

const key = (s) => String(s).trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[\s.-]+/g, '_');
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Reads an arguments container: an object, or a string holding a JSON object.
 * @param {unknown} v
 * @returns {object|null} null when it holds no arguments.
 */
function readContainer(v) {
  if (typeof v === 'string' && v.trim().startsWith('{')) { try { return JSON.parse(v); } catch (err) { return null; } }   // not JSON: treated as no arguments
  return plain(v) && Object.keys(v).length ? v : null;
}

/**
 * Converts a value to the type the tool schema asks for ("5" -> 5, "true" -> true, an object -> JSON text).
 * @param {unknown} value
 * @param {string} type Schema type.
 * @returns {unknown}
 */
function coerce(value, type) {
  if (type === 'integer' && typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value);
  if (type === 'boolean' && (value === 'true' || value === 'false')) return value === 'true';
  if (type === 'string' && value !== null && typeof value === 'object') return JSON.stringify(value, null, 2);
  if (type === 'string' && (typeof value === 'number' || typeof value === 'boolean')) return String(value);
  return value;
}

/**
 * Normalizes a parsed object into a command. Names are mapped, arguments come from "arguments"/"args"/"params"/
 * "parameters"/"input" or, when those are empty, from the other top-level fields.
 * @param {object} obj
 * @param {{name: string, inputSchema: {properties: object}}[]} tools The live tool list.
 * @returns {{tool: string, arguments: object}|null} null when there is no tool name.
 */
function normalizeCommand(obj, tools) {
  const given = obj.tool !== undefined ? obj.tool : obj.command;
  if (typeof given !== 'string' || !given.trim()) return null;
  const name = key(given) === 'append_file' ? 'write_file' : TOOL_ALIASES[key(given)] || key(given);
  const def = tools.find((t) => t.name === name);
  let args = CONTAINERS.map((c) => readContainer(obj[c])).find(Boolean);
  if (!args) args = Object.fromEntries(Object.entries(obj).filter(([k]) => k !== 'tool' && k !== 'command' && !CONTAINERS.includes(k)));
  if (key(given) === 'append_file') args = { ...args, append: true };
  if (!def) return { tool: given.trim(), arguments: args };
  const props = def.inputSchema.properties;
  const lookup = new Map();
  for (const p of Object.keys(props)) { lookup.set(key(p), p); for (const a of ARG_ALIASES[p] || []) lookup.set(a, p); }
  const out = {};
  for (const k of Object.keys(args)) if (k in props) out[k] = coerce(args[k], props[k].type);          // an exact name beats an alias
  for (const k of Object.keys(args)) {
    const target = lookup.get(key(k));
    if (!(k in props)) { if (target && !(target in out)) out[target] = coerce(args[k], props[target].type); else if (!target) out[k] = args[k]; }
  }
  return { tool: name, arguments: out };
}

module.exports = { normalizeCommand };
