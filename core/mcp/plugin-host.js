'use strict';
/**
 * @module mcp/plugin-host
 * Owns the tool list of the MCP server and rebuilds it when the app changes the plugin selection:
 * one preset plus any number of skills. The list is SILT's tools (cut down by a preset with toolsMode "only" to snapshot/rollback),
 * the three meta tools (always), the preset's contour and own tools, and the own tools of every skill.
 * Every plugin gets its own frozen ctx (roofDir, inputDir, executorPath, switches, libDir, dataDir, pluginDir).
 * Activation is all-or-nothing: on any error the previous selection stays active.
 */
const { validateInputDir } = require('../plugins/contours');
const { SAFETY_TOOL_NAMES } = require('../plugins/manifest');
const { createInputTools, createCopyFromLib } = require('./tools/contours');
const { createPluginTools } = require('./tools/plugin');
const { createMetaTools } = require('./tools/meta');

/**
 * Creates the host. Until activate() is called only SILT's own tools are offered.
 * @param {{loader: ReturnType<typeof import('../plugins/loader').createPluginLoader>, baseTools: import('./tools').ToolDefinition[],
 *          roofSandbox: import('./sandbox').Sandbox, runtimeDir: string, config: object, autoSnapshot: object, logger: import('../logger').Logger}} deps
 * @returns {{tools: () => import('./tools').ToolDefinition[], activate: (selection?: object) => object, activeId: () => string|null, activeIds: () => string[]}}
 */
function createPluginHost({ loader, baseTools, roofSandbox, runtimeDir, config, autoSnapshot, logger }) {
  const state = { preset: null, entries: [], groups: [], tools: [] };
  const meta = createMetaTools(() => state);
  Object.assign(state, { groups: [{ id: 'base', tools: [...baseTools, ...meta] }], tools: [...baseTools, ...meta] });

  /** One active plugin: its validated settings, its ctx and its tools. */
  function prepare(plugin, sel, withContour, problems) {
    const limits = config.limits;
    const common = { limits, snapshotsExclude: config.snapshots.exclude, autoSnapshot };
    const contour = [];
    let inputDir = null;
    if (plugin.input) {
      let reason;
      if (sel.inputDir) {
        const v = validateInputDir(sel.inputDir, { roofDir: roofSandbox.root, runtimeDir });
        if (v.ok) inputDir = v.dir; else { reason = `the input folder was refused (${v.error}). Ask the user to select another one.`; problems.push(`${plugin.id}: ${v.error}`); }
      }
      if (withContour) contour.push(...createInputTools({ inputDir, reason, ...common }));
    }
    if (plugin.libDir && withContour) contour.push(createCopyFromLib({ roofSandbox, libDir: plugin.libDir, limits, autoSnapshot }));
    const ctx = Object.freeze({
      roofDir: roofSandbox.root,
      inputDir,
      executorPath: typeof sel.executorPath === 'string' && sel.executorPath ? sel.executorPath : null,
      switches: Object.freeze({ ...(sel.switches && typeof sel.switches === 'object' ? sel.switches : {}) }),
      libDir: plugin.libDir,
      dataDir: plugin.dataDir,
      pluginDir: plugin.dir,
    });
    const own = plugin.hasTools ? createPluginTools({ plugin, ctx, autoSnapshot, limits, timeoutMs: config.plugins.toolTimeoutMs, logger }) : [];
    return { plugin, ctx, tools: [...contour, ...own] };
  }

  /**
   * Changes the selection.
   * @param {{preset?: {id: string, inputDir?: string|null, executorPath?: string|null, switches?: object}, skills?: ({id: string} | string)[],
   *          id?: string, inputDir?: string|null, executorPath?: string|null, switches?: object}} [selection]
   *   Either {preset, skills} or, for a preset alone, the short form {id, inputDir, executorPath, switches}. The preset defaults to "silt".
   * @returns {{plugin: {id: string, name: string}, preset: {id: string, name: string}, skills: {id: string, name: string}[],
   *            tools: {name: string, description: string, inputSchema: object, source: string, approvalNote?: string}[],
   *            inputs: Record<string, string|null>, problems: string[]}}
   * @throws {Error} For an unknown plugin, a preset used as a skill (or the reverse), a broken index.js or a tool name used twice.
   */
  function activate(selection = {}) {
    const presetSel = selection.preset && typeof selection.preset === 'object' ? selection.preset : selection;
    const presetId = presetSel.id || 'silt';
    const preset = loader.get(presetId);
    if (!preset) throw new Error(`unknown plugin "${presetId}"`);
    if (preset.kind !== 'preset') throw new Error(`"${presetId}" is a skill, not a preset`);
    const skills = [];
    for (const raw of Array.isArray(selection.skills) ? selection.skills : []) {
      const sel = typeof raw === 'string' ? { id: raw } : (raw || {});
      const plugin = loader.get(sel.id);
      if (!plugin) throw new Error(`unknown plugin "${sel.id}"`);
      if (plugin.kind !== 'skill') throw new Error(`"${sel.id}" is a preset, not a skill`);
      if (!skills.some((s) => s.plugin.id === plugin.id)) skills.push({ plugin, sel });
    }
    const problems = [];
    const entries = [prepare(preset, presetSel, preset.toolsMode !== 'only', problems), ...skills.map((s) => prepare(s.plugin, s.sel, false, problems))];
    const base = preset.toolsMode === 'only' ? baseTools.filter((t) => SAFETY_TOOL_NAMES.includes(t.name)) : baseTools;
    const groups = [{ id: 'base', tools: [...base, ...meta] }, ...entries.map((e) => ({ id: e.plugin.id, tools: e.tools }))];
    const owner = new Map();
    for (const g of groups) {
      for (const t of g.tools) {
        if (owner.has(t.name)) throw new Error(`tool "${t.name}" is provided by both "${owner.get(t.name)}" and "${g.id}"; these plugins cannot be active together`);
        owner.set(t.name, g.id);
      }
    }
    Object.assign(state, { preset, entries, groups, tools: groups.flatMap((g) => g.tools) });
    logger.info(`plugins active: preset "${presetId}" (${preset.toolsMode})${skills.length ? `, skills ${skills.map((s) => s.plugin.id).join(', ')}` : ''}; tools: ${state.tools.map((t) => t.name).join(', ')}`);
    return {
      plugin: { id: preset.id, name: preset.name },
      preset: { id: preset.id, name: preset.name },
      skills: skills.map((s) => ({ id: s.plugin.id, name: s.plugin.name })),
      tools: groups.flatMap((g) => g.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, source: g.id, ...(t.approvalNote ? { approvalNote: t.approvalNote } : {}) }))),
      inputs: Object.fromEntries(entries.map((e) => [e.plugin.id, e.ctx.inputDir])),
      problems,
    };
  }

  return { tools: () => state.tools, activate, activeId: () => (state.preset ? state.preset.id : null), activeIds: () => state.entries.map((e) => e.plugin.id) };
}

module.exports = { createPluginHost };
