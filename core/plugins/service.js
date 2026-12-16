'use strict';
/**
 * @module plugins/service
 * The main-process side of the plugin system. The choice is one preset (radio) plus any number of skills (checkboxes);
 * each active plugin has its own input folder, executable and switches. The service remembers the choice, switches the MCP server
 * to it, keeps the live tool list for the parser and the prompt, builds message prefixes and answers what the sidebar shows.
 */
const fs = require('fs');
const path = require('path');
const { validateInputDir } = require('./contours');
const { DEFAULT_ACTIVE } = require('./state');

const dirOrNull = (d) => { try { return d && fs.statSync(d).isDirectory() ? d : null; } catch (err) { return null; } };
const fileOrNull = (f) => { try { return f && fs.statSync(f).isFile() ? f : null; } catch (err) { return null; } };

/**
 * Creates the main-process plugin service.
 * @param {{loader: ReturnType<typeof import('./loader').createPluginLoader>, state: object, mcp: {setPlugin: Function},
 *          roofDir: string, runtimeDir: string, logger: import('../logger').Logger}} deps
 * @returns {object}
 */
function createPluginService({ loader, state, mcp, roofDir, runtimeDir, logger }) {
  let tools = [];
  let presetId = DEFAULT_ACTIVE;
  let skillIds = [];
  let applied = {};                                   // plugin id -> {inputDir, executorPath, switches} as the MCP server accepted them

  const inputFor = (plugin) => (plugin.input ? dirOrNull(state.getInputDir(plugin.id)) || loader.resolveDefaultInput(plugin) : null);
  const executorFor = (plugin) => (plugin.executor ? fileOrNull(state.getExecutorPath(plugin.id)) || fileOrNull(plugin.executor.defaultExecutor) : null);

  function switchesFor(plugin) {
    const saved = state.getSwitches(plugin.id);
    const out = {};
    for (const sw of plugin.switches || []) {
      const val = saved[sw.id];
      if (sw.kind === 'select') out[sw.id] = typeof val === 'string' && sw.options.some((o) => o.id === val) ? val : sw.default;
      else out[sw.id] = typeof val === 'boolean' ? val : sw.default;
    }
    return out;
  }

  /** The settings of one plugin: the saved ones, with optional overrides that are not saved yet. */
  function settingsFor(plugin, overrides = {}) {
    return { id: plugin.id, inputDir: inputFor(plugin), executorPath: executorFor(plugin), switches: switchesFor(plugin), ...overrides };
  }

  const installed = (ids, kind) => ids.filter((id, i) => ids.indexOf(id) === i && loader.get(id) && loader.get(id).kind === kind);
  const isActive = (id) => id === presetId || skillIds.includes(id);

  async function apply(nextPreset, nextSkills, overrides = {}) {
    const pick = (id) => settingsFor(loader.get(id), overrides[id] || {});
    const r = await mcp.setPlugin({ preset: pick(nextPreset), skills: nextSkills.map(pick) });
    tools = r.tools;
    presetId = nextPreset;
    skillIds = nextSkills;
    applied = {};
    for (const id of [nextPreset, ...nextSkills]) {
      const plugin = loader.get(id);
      const wanted = pick(id);
      applied[id] = { inputDir: r.inputs ? r.inputs[id] || null : wanted.inputDir, executorPath: wanted.executorPath, switches: wanted.switches };
      if (!plugin.input) applied[id].inputDir = null;
    }
    for (const problem of r.problems) logger.warn(`plugins: ${problem}`);
  }

  /**
   * Activates the remembered preset and skills; a broken skill or preset is dropped step by step down to the default.
   * @param {object[]} startTools The tool list the MCP server reported at start; used if nothing can be activated.
   * @returns {Promise<object[]>} The live tool list.
   */
  async function init(startTools) {
    tools = startTools;
    let id = state.getActive();
    const plugin = loader.get(id);
    if (!plugin || plugin.kind !== 'preset') { logger.warn(`the saved preset "${id}" is not installed, using "${DEFAULT_ACTIVE}"`); id = DEFAULT_ACTIVE; }
    const skills = installed(state.getSkills(), 'skill');
    for (const [p, s] of [[id, skills], [id, []], [DEFAULT_ACTIVE, []]]) {
      try { await apply(p, s); if (p !== state.getActive()) state.setActive(p); if (s.length !== state.getSkills().length) state.setSkills(s); return tools; } catch (err) {
        logger.error(`plugins "${p}" + [${s.join(', ')}] could not be activated`, err);
      }
    }
    return tools;
  }

  /**
   * Chooses the preset (the radio button).
   * @param {string} id
   * @returns {Promise<{ok: boolean, error?: string}>}
   */
  async function select(id) {
    const plugin = loader.get(id);
    if (!plugin) return { ok: false, error: `unknown mode "${id}"` };
    if (plugin.kind !== 'preset') return { ok: false, error: `"${id}" is a skill: tick it instead` };
    try { await apply(id, skillIds); } catch (err) { logger.error(`cannot switch to "${id}"`, err); return { ok: false, error: err.message }; }
    state.setActive(id);
    return { ok: true };
  }

  /**
   * Turns a skill on or off (the checkbox).
   * @param {string} id
   * @param {boolean} enabled
   * @returns {Promise<{ok: boolean, error?: string}>}
   */
  async function setSkill(id, enabled) {
    const plugin = loader.get(id);
    if (!plugin) return { ok: false, error: `unknown skill "${id}"` };
    if (plugin.kind !== 'skill') return { ok: false, error: `"${id}" is a preset: choose it instead` };
    const next = enabled ? installed([...skillIds, id], 'skill') : skillIds.filter((s) => s !== id);
    try { await apply(presetId, next); } catch (err) { logger.error(`cannot ${enabled ? 'enable' : 'disable'} "${id}"`, err); return { ok: false, error: err.message }; }
    state.setSkills(next);
    return { ok: true };
  }

  async function change(pluginId, kind, make) {
    const plugin = loader.get(pluginId);
    if (!plugin || !isActive(pluginId)) return { ok: false, error: `"${pluginId}" is not active` };
    if (!plugin[kind] && kind !== 'switches') return { ok: false, error: `"${pluginId}" has no ${kind === 'input' ? 'input folder' : 'executor'} setting` };
    const made = make(plugin);
    if (made.error) return { ok: false, error: made.error };
    try { await apply(presetId, skillIds, { [pluginId]: made.override }); } catch (err) { logger.error(`cannot apply the ${kind} setting`, err); return { ok: false, error: err.message }; }
    made.save();
    return { ok: true };
  }

  /**
   * Sets the input folder of an active plugin after checking that it is not roof/ or SILT's runtime data.
   * @param {string} pluginId
   * @param {string} dir Absolute path chosen by the user.
   * @returns {Promise<{ok: boolean, error?: string}>}
   */
  function setInputDir(pluginId, dir) {
    return change(pluginId, 'input', () => {
      const v = validateInputDir(dir, { roofDir, runtimeDir });
      return v.ok ? { override: { inputDir: v.dir }, save: () => state.setInputDir(pluginId, v.dir) } : { error: v.error };
    });
  }

  /**
   * Sets the executable of an active plugin.
   * @param {string} pluginId
   * @param {string} filePath Absolute path of an existing file.
   * @returns {Promise<{ok: boolean, error?: string}>}
   */
  function setExecutorPath(pluginId, filePath) {
    return change(pluginId, 'executor', () => {
      if (typeof filePath !== 'string' || !filePath.trim() || !path.isAbsolute(filePath) || !fileOrNull(filePath)) return { error: 'selected file does not exist' };
      const real = fs.realpathSync(filePath);
      return { override: { executorPath: real }, save: () => state.setExecutorPath(pluginId, real) };
    });
  }

  /**
   * Changes one switch of an active plugin.
   * @param {string} pluginId
   * @param {string} switchId
   * @param {string|boolean} value An option id for a segmented switch, a boolean for a toggle.
   * @returns {Promise<{ok: boolean, error?: string}>}
   */
  function setSwitch(pluginId, switchId, value) {
    return change(pluginId, 'switches', (plugin) => {
      const sw = (plugin.switches || []).find((s) => s.id === switchId);
      if (!sw) return { error: `unknown switch "${switchId}"` };
      if (sw.kind === 'select' && (typeof value !== 'string' || !sw.options.some((o) => o.id === value))) return { error: 'invalid option' };
      const next = sw.kind === 'select' ? value : Boolean(value);
      return { override: { switches: { ...switchesFor(plugin), [switchId]: next } }, save: () => state.setSwitch(pluginId, switchId, next) };
    });
  }

  /**
   * The promptPrefix lines of the switches of all active plugins (preset first, then skills).
   * @returns {string} Empty, or lines ending with a newline.
   */
  function getMessagePrefix() {
    const prefixes = [];
    for (const id of [presetId, ...skillIds]) {
      const plugin = loader.get(id);
      const values = (applied[id] || {}).switches || {};
      for (const sw of (plugin && plugin.switches) || []) {
        if (sw.kind === 'select') {
          const opt = sw.options.find((o) => o.id === values[sw.id]);
          if (opt && opt.promptPrefix) prefixes.push(opt.promptPrefix.trim());
        } else if (values[sw.id] === true && sw.promptPrefix) prefixes.push(sw.promptPrefix.trim());
      }
    }
    return prefixes.length ? `${prefixes.join('\n')}\n` : '';
  }

  function panelOf(plugin) {
    const a = applied[plugin.id] || {};
    return {
      id: plugin.id, name: plugin.name, kind: plugin.kind,
      input: plugin.input ? { label: plugin.input.label, dir: a.inputDir || null } : null,
      executor: plugin.executor ? { label: plugin.executor.label, extensions: plugin.executor.extensions, path: a.executorPath || null } : null,
      switches: (plugin.switches || []).map((sw) => ({ ...sw, value: a.switches && a.switches[sw.id] !== undefined ? a.switches[sw.id] : sw.default })),
      quickActions: plugin.quickActions.map(({ id, label }) => ({ id, label })),
    };
  }

  /**
   * What the sidebar shows: all plugins (presets first, then skills, each group sorted by name; the default preset leads)
   * and the control panels of the active ones.
   * @returns {{plugins: object[], active: string, skills: string[], panels: object[]}}
   */
  function view() {
    const all = loader.list();
    const byName = (a, b) => (a.id === DEFAULT_ACTIVE ? -1 : b.id === DEFAULT_ACTIVE ? 1 : a.name.localeCompare(b.name));
    const ordered = [...all.filter((p) => p.kind === 'preset').sort(byName), ...all.filter((p) => p.kind === 'skill').sort(byName)];
    const panels = [presetId, ...skillIds].map((id) => loader.get(id)).filter(Boolean).map(panelOf)
      .filter((p) => p.input || p.executor || p.switches.length || p.quickActions.length);
    return {
      plugins: ordered.map(({ id, name, description, summary, kind }) => ({ id, name, description, summary, kind, active: isActive(id) })),
      active: presetId,
      skills: skillIds.slice(),
      panels,
    };
  }

  /**
   * Rescans the plugin folders (a plugin may have just been installed) and returns the fresh view.
   * @returns {ReturnType<typeof view>}
   */
  function refresh() {
    loader.scan();
    return view();
  }

  return {
    init, select, setSkill, setInputDir, setExecutorPath, setSwitch, getMessagePrefix, refresh, view,
    getTools: () => tools,
    getActive: () => presetId,
    getSkills: () => skillIds.slice(),
    /** @param {string} name Tool name. @returns {string|null} The text to show when the tool needs the user's approval, else null. */
    approvalNote: (name) => (tools.find((t) => t.name === name) || {}).approvalNote || null,
    /** @param {string} pluginId @param {string} actionId @returns {string|null} The prompt of a quick action of an active plugin. */
    getQuickActionPrompt(pluginId, actionId) {
      const plugin = isActive(pluginId) ? loader.get(pluginId) : null;
      const action = plugin && plugin.quickActions.find((a) => a.id === actionId);
      return action ? action.prompt : null;
    },
    buildStarterPrompt: (basePrompt) => loader.buildStarterPrompt(presetId, basePrompt, tools, skillIds),
  };
}

module.exports = { createPluginService };
