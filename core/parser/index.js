'use strict';
/**
 * @module parser
 * Entry point: reply text in, ready commands out. extract -> repair (JSON.parse) -> normalize and validate.
 * Also supports DeepSeek DSML invoke blocks as a fallback.
 */
const { extractCandidates } = require('./extract');
const { repairParse } = require('./repair');
const { validateCommand, describeProblems } = require('./validate');
const { extractDsml } = require('./dsml');

/**
 * Reads every command from an AI reply.
 * @param {string} text The reply text from the DOM adapter.
 * @param {{name: string, inputSchema: object}[]} tools The live tool list from the MCP server (tools/list).
 * @returns {{commands: {tool: string, arguments: object}[], problems: object[], repaired: {index: number, steps: string[]}[], feedback: string|null}}
 */
function parseReply(text, tools) {
  if (typeof text !== 'string' || !Array.isArray(tools)) throw new TypeError('parseReply needs the reply text and the tool list');
  const out = { commands: [], problems: [], repaired: [], feedback: null };
  for (const { index, raw } of extractCandidates(text)) {
    const near = raw.slice(0, 70).replace(/\s+/g, ' ');
    const parsed = repairParse(raw);
    if (!parsed.ok) { out.problems.push({ index, kind: parsed.truncated ? 'truncated' : 'json', message: parsed.error, near }); continue; }
    const checked = validateCommand(parsed.value, tools);
    if (!checked.ok) { out.problems.push({ index, kind: 'invalid', message: checked.error, near }); continue; }
    out.commands.push(checked.command);
    if (parsed.steps.length) out.repaired.push({ index, steps: parsed.steps });
  }
  const baseIndex = out.commands.length + out.problems.length;
  extractDsml(text).forEach((item, offset) => {
    const index = baseIndex + offset;
    const checked = validateCommand({ tool: item.tool, arguments: item.arguments }, tools);
    if (!checked.ok) { out.problems.push({ index, kind: 'invalid', message: checked.error, near: item.near }); return; }
    out.commands.push(checked.command);
    out.repaired.push({ index, steps: ['dsml'] });
  });
  if (out.problems.length) out.feedback = describeProblems(out.problems);
  return out;
}

module.exports = { parseReply };
