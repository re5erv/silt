'use strict';
/**
 * @module mcp/tools/meta
 * SILT's three meta tools, offered in every mode (also when a preset uses toolsMode "only"):
 * plugin_list (which plugins are active), plugin_info (a plugin's instructions, tools and settings, loaded on demand)
 * and tool_list (every active tool, grouped by the plugin it comes from). They read the live state of the plugin host.
 */
const { ToolError } = require('../errors');
const { describeTool } = require('../../plugins/loader');

const DASH = '\u2014';
const NO_ARGS = { type: 'object', additionalProperties: false, required: [], properties: {} };

/**
 * The current value of a switch as text.
 * @param {{id: string, label: string, kind: string, default: unknown, options?: {id: string, label: string}[]}} sw
 * @param {Record<string, unknown>} values ctx.switches of the plugin.
 * @returns {string}
 */
function switchText(sw, values) {
  const value = values[sw.id] !== undefined ? values[sw.id] : sw.default;
  if (sw.kind === 'select') {
    const opt = sw.options.find((o) => o.id === value);
    return opt ? `${opt.id} (${opt.label})` : String(value);
  }
  return value ? 'on' : 'off';
}

/**
 * Settings of one active plugin, one line each.
 * @param {{plugin: object, ctx: object}} entry
 * @returns {string[]}
 */
function settingLines({ plugin, ctx }) {
  const lines = [];
  if (plugin.input) lines.push(`input folder (${plugin.input.label}): ${ctx.inputDir || 'not set'}`);
  if (plugin.executor) lines.push(`executable (${plugin.executor.label}): ${ctx.executorPath || 'not set'}`);
  for (const sw of plugin.switches || []) lines.push(`switch ${sw.id} (${sw.label}): ${switchText(sw, ctx.switches || {})}`);
  return lines;
}

/**
 * Creates plugin_list, plugin_info and tool_list.
 * @param {() => {entries: {plugin: object, ctx: object, tools: object[]}[], groups: {id: string, tools: object[]}[]}} getCurrent
 *   Returns the live state: the active plugins (preset first, then skills) and the tool groups (base first).
 * @returns {import('./index').ToolDefinition[]}
 */
function createMetaTools(getCurrent) {
  return [
    {
      name: 'plugin_list',
      description: 'List the plugins that are active now: the selected preset and every enabled skill, one line each.',
      inputSchema: NO_ARGS,
      handler() {
        const { entries } = getCurrent();
        if (!entries.length) return 'No plugins are active.';
        return entries.map(({ plugin }) => `${plugin.id} (${plugin.kind}) ${DASH} ${plugin.summary}`).join('\n');
      },
    },
    {
      name: 'plugin_info',
      description: 'Read everything about one active plugin or skill: its full instructions, its tools with their arguments and its current settings. Call it before you use a skill.',
      inputSchema: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', description: 'The plugin id from plugin_list.' } } },
      handler(args) {
        const { entries } = getCurrent();
        const entry = entries.find((e) => e.plugin.id === args.id);
        if (!entry) throw new ToolError(`plugin "${args.id}" is not active. Active plugins: ${entries.map((e) => e.plugin.id).join(', ') || 'none'}. Use plugin_list.`);
        const { plugin } = entry;
        const tools = entry.tools.map((t) => `${describeTool(t)}${t.approvalNote ? ' [the user is asked before each call]' : ''}`);
        const settings = settingLines(entry);
        return [
          `# ${plugin.name} (${plugin.id}, ${plugin.kind})`,
          plugin.summary,
          '',
          '## Instructions',
          plugin.prompt || '(this plugin has no prompt.md)',
          '',
          '## Tools',
          ...(tools.length ? tools : ['(none)']),
          '',
          '## Settings',
          ...(settings.length ? settings : ['(none)']),
        ].join('\n');
      },
    },
    {
      name: 'tool_list',
      description: 'List every tool that is active now as a numbered hierarchy, grouped by the plugin it comes from ("base" is SILT itself).',
      inputSchema: NO_ARGS,
      handler() {
        const groups = getCurrent().groups.filter((g) => g.tools.length);
        return groups.map((g, i) => [`${i + 1}. ${g.id}`, ...g.tools.map((t, j) => `   ${j + 1}) ${t.name}`)].join('\n')).join('\n');
      },
    },
  ];
}

module.exports = { createMetaTools };
