'use strict';
/**
 * @module mcp/tools/plugin
 * Turns the tools exported by a plugin's index.js into MCP tools. Plugin code is trusted code that the user
 * installed (like addons); this module only fixes the contract: valid names, schema-checked arguments,
 * an automatic snapshot before every call, a timeout, and clean error messages for the AI.
 * A tool that can run code (for example launches a project) declares requiresApproval and the user must click "Allow once".
 */
const path = require('path');
const { ToolError } = require('../errors');
const { RESERVED_TOOL_NAMES, TOOL_NAME_RE } = require('../../plugins/manifest');

const TYPES = ['string', 'integer', 'boolean'];
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

/**
 * Normalizes a plugin's optional inputSchema into the strict subset SILT validates.
 * @param {string} name Tool name, for messages.
 * @param {unknown} schema
 * @returns {object} A schema object. Without a schema the tool takes any object.
 * @throws {Error} When the schema uses anything outside the supported subset.
 */
function normalizeSchema(name, schema) {
  if (schema === undefined) return { type: 'object', additionalProperties: true, required: [], properties: {} };
  if (!isObject(schema) || schema.type !== 'object' || !isObject(schema.properties)) throw new Error(`tool "${name}": inputSchema must be {type: "object", properties: {...}}`);
  const properties = {};
  for (const [key, def] of Object.entries(schema.properties)) {
    if (!isObject(def) || !TYPES.includes(def.type)) throw new Error(`tool "${name}": property "${key}" needs a type of ${TYPES.join(', ')}`);
    properties[key] = { type: def.type, ...(typeof def.description === 'string' ? { description: def.description } : {}), ...(Number.isInteger(def.minimum) ? { minimum: def.minimum } : {}), ...(Number.isInteger(def.maximum) ? { maximum: def.maximum } : {}) };
  }
  const required = Array.isArray(schema.required) ? schema.required : [];
  if (!required.every((k) => Object.prototype.hasOwnProperty.call(properties, k))) throw new Error(`tool "${name}": "required" lists an unknown property`);
  return { type: 'object', additionalProperties: false, required, properties };
}

/**
 * Runs a promise with a time limit.
 * @param {Promise<unknown>} promise
 * @param {number} ms
 * @param {string} what Names the operation in the timeout message.
 * @returns {Promise<unknown>}
 */
function withTimeout(promise, ms, what) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms} ms`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * Loads a plugin's index.js and builds its tools.
 * @param {{plugin: import('../../plugins/loader').Plugin, ctx: object, autoSnapshot: {beforeChange: Function}, limits: {maxOutputBytes: number},
 *          timeoutMs: number, logger: import('../../logger').Logger}} options
 * @returns {import('./index').ToolDefinition[]}
 * @throws {Error} When index.js cannot be loaded or breaks the contract (the plugin is then not activated).
 */
function createPluginTools({ plugin, ctx, autoSnapshot, limits, timeoutMs, logger }) {
  const file = path.join(plugin.dir, 'index.js');
  let mod;
  try {
    delete require.cache[require.resolve(file)];               // a fresh copy, so edits are picked up when the plugin is selected again
    mod = require(file);
  } catch (err) { throw new Error(`index.js of plugin "${plugin.id}" cannot be loaded: ${err.message}`); }
  if (!mod || mod.tools === undefined) return [];
  if (!isObject(mod.tools)) throw new Error(`index.js of plugin "${plugin.id}" must export { tools: { name: { description, handler } } }`);
  return Object.entries(mod.tools).map(([name, def]) => {
    if (!TOOL_NAME_RE.test(name)) throw new Error(`plugin tool "${name}": use lowercase letters, digits and "_", starting with a letter`);
    if (RESERVED_TOOL_NAMES.includes(name)) throw new Error(`plugin tool "${name}": this name belongs to SILT`);
    if (!isObject(def) || typeof def.description !== 'string' || !def.description.trim() || typeof def.handler !== 'function') throw new Error(`plugin tool "${name}": needs a description and a handler function`);
    const ask = def.requiresApproval;
    if (ask !== undefined && ask !== true && !(typeof ask === 'string' && ask.trim() && ask.length <= 300)) throw new Error(`plugin tool "${name}": requiresApproval must be true or a short text (up to 300 characters) saying what the tool can do`);
    return {
      name,
      description: def.description,
      inputSchema: normalizeSchema(name, def.inputSchema),
      ...(ask ? { approvalNote: ask === true ? 'This plugin tool can run code on your computer.' : ask.trim() } : {}),
      async handler(args) {
        autoSnapshot.beforeChange(`before plugin tool ${name}`);   // plugin code may change roof/ directly, so the parachute opens first
        let out;
        try { out = await withTimeout(Promise.resolve(def.handler(args, ctx)), timeoutMs, `tool "${name}"`); } catch (err) {
          logger.error(`plugin "${plugin.id}" tool "${name}" failed`, err);
          throw new ToolError(`plugin "${plugin.id}": ${err.message}`);
        }
        if (!isObject(out) || typeof out.ok !== 'boolean') throw new ToolError(`plugin "${plugin.id}" returned an invalid result for "${name}" (expected {ok: true, result} or {ok: false, error}).`);
        if (!out.ok) throw new ToolError(String(out.error || 'the plugin tool reported a failure'));
        const text = typeof out.result === 'string' ? out.result : JSON.stringify(out.result === undefined ? '' : out.result);
        return text.length > limits.maxOutputBytes ? `${text.slice(0, limits.maxOutputBytes)}\n...[output cut at ${limits.maxOutputBytes} characters]` : text;
      },
    };
  });
}

module.exports = { createPluginTools, normalizeSchema };
