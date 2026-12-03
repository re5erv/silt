'use strict';
/**
 * @module parser/validate
 * Checks a normalized command against the live tool schema (the same validator the MCP server uses)
 * and writes the message that goes back to the AI when something could not be run.
 */
const { normalizeCommand } = require('./schema');
const { validateArgs } = require('../mcp/schema');

/**
 * Validates one parsed object.
 * @param {object} obj The object from repairParse.
 * @param {{name: string, inputSchema: object}[]} tools The live tool list.
 * @returns {{ok: true, command: {tool: string, arguments: object}} | {ok: false, error: string}}
 */
function validateCommand(obj, tools) {
  const cmd = normalizeCommand(obj, tools);
  if (!cmd) return { ok: false, error: 'a command needs a "tool" name' };
  const def = tools.find((t) => t.name === cmd.tool);
  if (!def) return { ok: false, error: `unknown tool "${cmd.tool}" (available: ${tools.map((t) => t.name).join(', ')})` };
  const r = validateArgs(def.inputSchema, cmd.arguments);
  return r.ok ? { ok: true, command: { tool: cmd.tool, arguments: r.value } } : { ok: false, error: `${cmd.tool}: ${r.error}` };
}

/**
 * Builds the message for the AI about commands that were not run.
 * @param {{kind: 'truncated'|'json'|'invalid', message: string, near: string}[]} problems
 * @returns {string} Plain text, written as a request.
 */
function describeProblems(problems) {
  const line = (p, i) => `${i + 1}. ` + ({
    truncated: 'The reply was cut off in the middle of a command. Please resend it in smaller parts: write_file with the first part, then "append":true for the next parts.',
    json: `This is not valid JSON (${p.message}), near: ${p.near}`,
    invalid: p.message,
  })[p.kind];
  return `${problems.length} command(s) in your last reply could not be run:\n${problems.map(line).join('\n')}\nPlease send them again as valid JSON, one {"tool":"...","arguments":{...}} object per command.`;
}

module.exports = { validateCommand, describeProblems };
