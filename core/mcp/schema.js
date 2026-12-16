'use strict';
/**
 * @module mcp/schema
 * A tiny argument validator for the subset of JSON Schema that SILT tools use:
 * an object with string / integer / boolean properties, "required" and no unknown keys.
 */

/**
 * @typedef {object} ObjectSchema
 * @property {'object'} type
 * @property {Record<string, {type: 'string'|'integer'|'boolean', description?: string, minimum?: number, maximum?: number}>} properties
 * @property {string[]} [required]
 * @property {boolean} additionalProperties false for SILT's own tools; true only for plugin tools that declare no schema (unknown keys pass unchecked).
 */

/**
 * Validates tool arguments.
 * @param {ObjectSchema} schema
 * @param {unknown} args
 * @returns {{ok: true, value: Record<string, unknown>} | {ok: false, error: string}}
 */
function validateArgs(schema, args) {
  if (args === undefined || args === null) args = {};
  if (typeof args !== 'object' || Array.isArray(args)) return { ok: false, error: 'arguments must be an object' };
  for (const key of schema.additionalProperties === true ? [] : Object.keys(args)) {
    if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) {
      return { ok: false, error: `unknown argument "${key}" (allowed: ${Object.keys(schema.properties).join(', ') || 'none'})` };
    }
  }
  for (const key of schema.required || []) {
    if (args[key] === undefined) return { ok: false, error: `missing required argument "${key}"` };
  }
  for (const [key, def] of Object.entries(schema.properties)) {
    const v = args[key];
    if (v === undefined) continue;
    if (def.type === 'string' && typeof v !== 'string') return { ok: false, error: `"${key}" must be a string` };
    if (def.type === 'boolean' && typeof v !== 'boolean') return { ok: false, error: `"${key}" must be true or false` };
    if (def.type === 'integer') {
      if (!Number.isInteger(v)) return { ok: false, error: `"${key}" must be an integer` };
      if (def.minimum !== undefined && v < def.minimum) return { ok: false, error: `"${key}" must be at least ${def.minimum}` };
      if (def.maximum !== undefined && v > def.maximum) return { ok: false, error: `"${key}" must be at most ${def.maximum}` };
    }
  }
  return { ok: true, value: args };
}

module.exports = { validateArgs };
