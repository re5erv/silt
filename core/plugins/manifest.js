'use strict';
/**
 * @module plugins/manifest
 * The plugin.json contract: names that plugins may not take and the validator that turns a raw
 * manifest into a normalized one. Pure functions, no I/O, so the main process and the MCP server agree.
 * A plugin is either a "preset" (changes the role/mode; exactly one is active) or a "skill" (an optional ability;
 * any number can be enabled, and its prompt.md is loaded lazily through the plugin_info tool).
 */
const path = require('path');

/** SILT's three meta tools: they describe the active plugins and tools and are offered in every mode. */
const META_TOOL_NAMES = ['plugin_list', 'plugin_info', 'tool_list'];
const BASE_TOOL_NAMES = ['read_file', 'write_file', 'list_files', 'run_command', 'snapshot', 'rollback', ...META_TOOL_NAMES];
const CONTOUR_TOOL_NAMES = ['read_input', 'list_input', 'copy_from_lib'];
const SAFETY_TOOL_NAMES = ['snapshot', 'rollback'];
/** Never removed, not even by a preset with toolsMode "only". */
const ALWAYS_ON_TOOL_NAMES = [...SAFETY_TOOL_NAMES, ...META_TOOL_NAMES];
const KINDS = ['preset', 'skill'];
const SUMMARY_MAX = 140;
const RESERVED_TOOL_NAMES = [...BASE_TOOL_NAMES, ...CONTOUR_TOOL_NAMES];

const ID_RE = /^[a-z][a-z0-9-]{0,23}$/;
const SWITCH_ID_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
const TOOL_NAME_RE = /^[a-z][a-z0-9_]{0,39}$/;
const KEYS = ['id', 'name', 'kind', 'summary', 'description', 'version', 'promptMode', 'toolsMode', 'prompt', 'input', 'executor', 'switches', 'quickActions', 'ui'];

const isText = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

/**
 * Validates and normalizes a parsed plugin.json. Every problem is reported at once.
 * @param {unknown} raw The parsed JSON.
 * @param {string} dirName The name of the plugin folder (must equal "id").
 * @param {{maxQuickActions: number}} limits
 * @returns {{ok: true, manifest: object} | {ok: false, errors: string[]}}
 */
function validateManifest(raw, dirName, limits) {
  if (!isObject(raw)) return { ok: false, errors: ['plugin.json must be a JSON object'] };
  const errors = [];
  for (const key of Object.keys(raw)) if (!KEYS.includes(key)) errors.push(`unknown key "${key}" (allowed: ${KEYS.join(', ')})`);
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) errors.push('id: lowercase letters, digits and "-", starting with a letter, at most 24 characters');
  else if (raw.id !== dirName) errors.push(`id "${raw.id}" must equal the folder name "${dirName}"`);
  if (!isText(raw.name, 60)) errors.push('name: a non-empty string of at most 60 characters');
  if (raw.description !== undefined && !(typeof raw.description === 'string' && raw.description.length <= 300)) errors.push('description: a string of at most 300 characters');
  if (raw.version !== undefined && !(typeof raw.version === 'string' && raw.version.length <= 24)) errors.push('version: a string of at most 24 characters');
  const kind = raw.kind === undefined ? 'preset' : raw.kind;
  if (!KINDS.includes(kind)) errors.push('kind: "preset" or "skill"');
  if (raw.summary !== undefined && !(isText(raw.summary, SUMMARY_MAX) && !/[\r\n]/.test(raw.summary))) errors.push(`summary: one line of at most ${SUMMARY_MAX} characters`);
  const promptMode = raw.promptMode === undefined ? 'append' : raw.promptMode;
  const toolsMode = raw.toolsMode === undefined ? 'extend' : raw.toolsMode;
  if (!['append', 'replace'].includes(promptMode)) errors.push('promptMode: "append" or "replace"');
  if (!['extend', 'only'].includes(toolsMode)) errors.push('toolsMode: "extend" or "only"');
  if (toolsMode === 'only' && promptMode !== 'replace') errors.push('toolsMode "only" needs promptMode "replace"');
  if (kind === 'skill' && (promptMode !== 'append' || toolsMode !== 'extend')) errors.push('a skill cannot use promptMode "replace" or toolsMode "only" (only a preset changes the base prompt and tools)');
  const promptFile = raw.prompt === undefined ? 'prompt.md' : raw.prompt;
  if (typeof promptFile !== 'string' || !/^[\w.-]+\.md$/.test(promptFile) || promptFile.includes('..') || path.basename(promptFile) !== promptFile) errors.push('prompt: a plain file name ending in .md');

  let input = null;
  if (raw.input !== undefined) {
    if (!isObject(raw.input)) errors.push('input: an object like {"label": "...", "defaultInput": "{documents}/..."}');
    else {
      const label = raw.input.label === undefined ? 'Input folder' : raw.input.label;
      if (!isText(label, 60)) errors.push('input.label: a non-empty string of at most 60 characters');
      if (raw.input.defaultInput !== undefined && !isText(raw.input.defaultInput, 400)) errors.push('input.defaultInput: a non-empty string of at most 400 characters');
      input = { label, defaultInput: raw.input.defaultInput === undefined ? null : raw.input.defaultInput };
    }
  }

  let executor = null;
  if (raw.executor !== undefined) {
    if (!isObject(raw.executor)) errors.push('executor: an object like {"label": "Godot.exe", "extensions": ["exe"]}');
    else {
      const label = raw.executor.label === undefined ? 'Executable' : raw.executor.label;
      if (!isText(label, 60)) errors.push('executor.label: a non-empty string of at most 60 characters');
      if (raw.executor.defaultExecutor !== undefined && raw.executor.defaultExecutor !== null && typeof raw.executor.defaultExecutor !== 'string') {
        errors.push('executor.defaultExecutor: a string path');
      }
      const extensions = Array.isArray(raw.executor.extensions)
        ? raw.executor.extensions.filter((e) => typeof e === 'string' && /^[a-z0-9]{1,10}$/i.test(e))
        : [];
      executor = {
        label,
        defaultExecutor: raw.executor.defaultExecutor ? raw.executor.defaultExecutor.trim() : null,
        extensions,
      };
    }
  }

  const switches = [];
  if (raw.switches !== undefined) {
    if (!Array.isArray(raw.switches) || raw.switches.length > 16) errors.push('switches: a list of at most 16 items');
    else {
      const seenSwitches = new Set();
      raw.switches.forEach((s, i) => {
        if (!isObject(s) || typeof s.id !== 'string' || !SWITCH_ID_RE.test(s.id) || seenSwitches.has(s.id) || !isText(s.label, 48)) {
          errors.push(`switches[${i}]: needs a unique id and a label (up to 48 characters)`);
          return;
        }
        seenSwitches.add(s.id);
        if (s.options !== undefined) {
          if (!Array.isArray(s.options) || s.options.length < 2 || s.options.length > 8) {
            errors.push(`switches[${i}].options: needs between 2 and 8 options`);
            return;
          }
          const seenOpts = new Set();
          const options = [];
          for (let j = 0; j < s.options.length; j++) {
            const o = s.options[j];
            if (!isObject(o) || typeof o.id !== 'string' || !SWITCH_ID_RE.test(o.id) || seenOpts.has(o.id) || !isText(o.label, 24)) {
              errors.push(`switches[${i}].options[${j}]: needs a unique id and a label (up to 24 characters)`);
              return;
            }
            if (o.promptPrefix !== undefined && (typeof o.promptPrefix !== 'string' || o.promptPrefix.length > 1000)) {
              errors.push(`switches[${i}].options[${j}].promptPrefix: string up to 1000 chars`);
              return;
            }
            seenOpts.add(o.id);
            options.push({ id: o.id, label: o.label, promptPrefix: o.promptPrefix || '' });
          }
          const defVal = typeof s.default === 'string' && seenOpts.has(s.default) ? s.default : options[0].id;
          switches.push({ id: s.id, label: s.label, kind: 'select', default: defVal, options });
        } else {
          if (s.promptPrefix !== undefined && (typeof s.promptPrefix !== 'string' || s.promptPrefix.length > 1000)) {
            errors.push(`switches[${i}].promptPrefix: string up to 1000 chars`);
            return;
          }
          switches.push({ id: s.id, label: s.label, kind: 'boolean', default: Boolean(s.default), promptPrefix: s.promptPrefix || '' });
        }
      });
    }
  }

  const quickActions = [];
  if (raw.quickActions !== undefined) {
    if (!Array.isArray(raw.quickActions) || raw.quickActions.length > limits.maxQuickActions) errors.push(`quickActions: a list of at most ${limits.maxQuickActions} items`);
    else {
      const seen = new Set();
      raw.quickActions.forEach((a, i) => {
        const id = a && a.id !== undefined ? a.id : `qa${i + 1}`;
        if (!isObject(a) || !isText(a.label, 40) || !isText(a.prompt, 4000) || typeof id !== 'string' || !ID_RE.test(id) || seen.has(id)) {
          errors.push(`quickActions[${i}]: needs a label (up to 40 characters), a prompt (up to 4000) and a unique id`);
          return;
        }
        seen.add(id);
        quickActions.push({ id, label: a.label, prompt: a.prompt });
      });
    }
  }

  let ui = { placement: 'none' };
  if (raw.ui !== undefined) {
    if (!isObject(raw.ui) || typeof raw.ui.placement !== 'string' || !/^[a-z][a-z-]{0,23}$/.test(raw.ui.placement)) errors.push('ui: an object like {"placement": "none"}');
    else ui = { placement: raw.ui.placement };
  }
  if (errors.length) return { ok: false, errors };
  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : summaryFallback(raw);
  return { ok: true, manifest: { id: raw.id, name: raw.name, kind, summary, description: raw.description || '', version: raw.version || '', promptMode, toolsMode, promptFile, input, executor, switches, quickActions, ui } };
}

/**
 * The summary used when plugin.json has none: the first line of the description, else the name.
 * @param {{description?: unknown, name?: unknown}} raw
 * @returns {string} At most 140 characters.
 */
function summaryFallback(raw) {
  const first = typeof raw.description === 'string' ? raw.description.split(/\r?\n/).map((l) => l.trim()).find(Boolean) : '';
  return (first || String(raw.name || '')).slice(0, SUMMARY_MAX);
}

/**
 * Replaces the {documents} placeholder of a plugin's defaultInput with the user's Documents folder.
 * @param {string|null} text The defaultInput value.
 * @param {string} documentsDir Absolute path of the Documents folder.
 * @returns {string|null} A normalized path, or null when there is no default.
 */
function expandDefaultInput(text, documentsDir) {
  if (!text) return null;
  return path.normalize(text.replace(/\{documents\}/gi, () => documentsDir));
}

module.exports = { validateManifest, expandDefaultInput, BASE_TOOL_NAMES, META_TOOL_NAMES, CONTOUR_TOOL_NAMES, SAFETY_TOOL_NAMES, ALWAYS_ON_TOOL_NAMES, RESERVED_TOOL_NAMES, KINDS, SUMMARY_MAX, TOOL_NAME_RE, ID_RE };
