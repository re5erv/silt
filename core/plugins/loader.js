'use strict';
/**
 * @module plugins/loader
 * Finds plugins (built-in ones in core/plugins/builtin, the user's in plugins/), validates their plugin.json,
 * reads prompt.md and builds the starter prompt for the active preset and the enabled skills. It never runs plugin code:
 * a plugin's index.js is loaded only inside the MCP server process.
 * The prompt.md of a skill is NOT put into the starter prompt; only one line per skill is, and the AI loads the rest with plugin_info.
 */
const fs = require('fs');
const path = require('path');
const { validateManifest, expandDefaultInput, BASE_TOOL_NAMES, META_TOOL_NAMES } = require('./manifest');

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (err) { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch (err) { return false; } };

/**
 * @typedef {import('./manifest').Manifest & {dir: string, source: 'builtin'|'user', prompt: string,
 *           libDir: string|null, dataDir: string|null, hasTools: boolean}} Plugin
 */

/**
 * Renders one tool as a line for the AI: name, argument shape and description.
 * @param {{name: string, description: string, inputSchema?: object}} tool
 * @returns {string}
 */
function describeTool(tool) {
  const schema = tool.inputSchema || {};
  const props = Object.entries(schema.properties || {});
  const required = new Set(schema.required || []);
  const shape = props.length
    ? `{${props.map(([k, d]) => `"${k}": <${d.type}${required.has(k) ? '' : ', optional'}>`).join(', ')}}`
    : (schema.additionalProperties === true ? '{...}' : '{}');
  return `- ${tool.name}: ${shape} - ${String(tool.description).replace(/\s+/g, ' ').trim()}`;
}

/**
 * Creates the loader and scans the plugin folders once.
 * @param {{builtinDir: string, userDir: string, documentsDir: string, limits: {maxQuickActions: number, maxPromptChars: number}, logger: import('../logger').Logger}} options
 */
function createPluginLoader({ builtinDir, userDir, documentsDir, limits, logger }) {
  let plugins = [];
  let problems = [];

  function readPlugin(root, name, source) {
    const dir = path.join(root, name);
    let raw;
    try { raw = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8')); } catch (err) { return { error: `plugin.json: ${err.code === 'ENOENT' ? 'missing' : err.message}` }; }
    const checked = validateManifest(raw, name, limits);
    if (!checked.ok) return { error: checked.errors.join('; ') };
    const m = checked.manifest;
    let prompt = '';
    const promptPath = path.join(dir, m.promptFile);
    if (isFile(promptPath)) {
      if (fs.statSync(promptPath).size > limits.maxPromptChars * 4) return { error: `${m.promptFile} is too large (limit about ${limits.maxPromptChars} characters)` };
      prompt = fs.readFileSync(promptPath, 'utf8').replace(/\r\n/g, '\n').trim();
      if (prompt.length > limits.maxPromptChars) return { error: `${m.promptFile} has ${prompt.length} characters, the limit is ${limits.maxPromptChars}` };
    } else if (raw.prompt !== undefined) return { error: `${m.promptFile} is missing` };
    if (m.promptMode === 'replace' && !prompt) return { error: `promptMode "replace" needs a non-empty ${m.promptFile}` };
    return {
      plugin: { ...m, dir, source, prompt, libDir: isDir(path.join(dir, 'lib')) ? path.join(dir, 'lib') : null, dataDir: isDir(path.join(dir, 'data')) ? path.join(dir, 'data') : null, hasTools: isFile(path.join(dir, 'index.js')) },
    };
  }

  /**
   * Scans both plugin folders again. Broken plugins are skipped and reported by problems().
   * @returns {Plugin[]}
   */
  function scan() {
    plugins = []; problems = [];
    for (const [root, source] of [[builtinDir, 'builtin'], [userDir, 'user']]) {
      if (!isDir(root)) continue;
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;                      // symlinked plugin folders are ignored on purpose
        const r = readPlugin(root, entry.name, source);
        if (r.error) { problems.push({ dir: path.join(root, entry.name), error: r.error }); logger.warn(`plugin "${entry.name}" skipped: ${r.error}`); continue; }
        if (plugins.some((p) => p.id === r.plugin.id)) { problems.push({ dir: r.plugin.dir, error: `id "${r.plugin.id}" is already taken` }); logger.warn(`plugin "${r.plugin.id}" in ${source} folder skipped: the id is already taken`); continue; }
        plugins.push(r.plugin);
      }
    }
    logger.info(`plugins found: ${plugins.map((p) => p.id).join(', ') || 'none'}`);
    return plugins;
  }
  scan();

  /**
   * The folder to offer as the input folder when the user has not chosen one.
   * @param {Plugin} plugin
   * @returns {string|null} Absolute path, or null when the plugin has no default or it does not exist.
   */
  function resolveDefaultInput(plugin) {
    const dir = plugin.input ? expandDefaultInput(plugin.input.defaultInput, documentsDir) : null;
    return dir && path.isAbsolute(dir) && isDir(dir) ? dir : null;
  }

  /**
   * Builds the text that "Paste JSON context" puts into the chat.
   * @param {string} pluginId The active preset.
   * @param {string} basePrompt SILT's own starter prompt (ends with "Task: ").
   * @param {{name: string, description: string, inputSchema?: object, source?: string}[]} [tools] The live tool list (from the MCP server).
   *   Only the tools of the preset are described here; a skill's tools come with plugin_info.
   * @param {string[]} [skillIds] The enabled skills: each becomes one line "- id: summary".
   * @returns {string}
   * @throws {Error} For an unknown plugin id.
   */
  function buildStarterPrompt(pluginId, basePrompt, tools = [], skillIds = []) {
    const plugin = plugins.find((p) => p.id === pluginId);
    if (!plugin) throw new Error(`unknown plugin "${pluginId}"`);
    const hadTask = /\n*Task:[ \t]*$/.test(basePrompt);
    const head = basePrompt.replace(/\n*Task:[ \t]*$/, '').trimEnd();
    const parts = [plugin.promptMode === 'replace' ? plugin.prompt : [head, plugin.prompt].filter(Boolean).join('\n\n')];
    const own = tools.filter((t) => !BASE_TOOL_NAMES.includes(t.name) && (t.source === undefined || t.source === plugin.id));
    if (own.length) parts.push(`Plugin tools (${plugin.name}):\n${own.map(describeTool).join('\n')}`);
    const meta = plugin.promptMode === 'replace' ? tools.filter((t) => META_TOOL_NAMES.includes(t.name)) : [];   // a replaced base prompt no longer lists them
    if (meta.length) parts.push(`Helpers (always available):\n${meta.map(describeTool).join('\n')}`);
    const skills = skillIds.map((id) => plugins.find((p) => p.id === id)).filter((p) => p && p.kind === 'skill' && p.id !== plugin.id);
    if (skills.length) parts.push(`Skills you can use (read a skill's instructions and tools with plugin_info before using it):\n${skills.map((s) => `- ${s.id}: ${s.summary}`).join('\n')}`);
    const body = parts.join('\n\n');
    return plugin.promptMode === 'replace' || hadTask ? `${body}\n\nTask: ` : body;
  }

  return {
    scan,
    list: () => plugins.slice(),
    get: (id) => plugins.find((p) => p.id === id) || null,
    problems: () => problems.slice(),
    resolveDefaultInput,
    buildStarterPrompt,
  };
}

module.exports = { createPluginLoader, describeTool };
