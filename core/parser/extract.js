'use strict';
/**
 * @module parser/extract
 * Finds the places in an AI reply where a command starts: an object whose first key is "tool" or "command".
 * Nested objects inside "arguments" (like {"command": "..."}) and placeholder stubs like {...} are skipped.
 */

const START = /\{\s*["'`\u201C]?(?:tool|command)["'`\u201D]?\s*:/g;
const PLACEHOLDER = /\{\s*\.\.\.\s*\}/;
const NESTED_ARGS = /["'`\u201C\u201D]?(?:arguments|params|args|input)["'`\u201C\u201D]?\s*:\s*$/i;

/**
 * Splits a reply into command candidates.
 * @param {string} text The reply as plain text.
 * @returns {{index: number, raw: string}[]} Candidates in reply order; empty when the reply has no command.
 */
function extractCandidates(text) {
  const src = String(text);
  const starts = [...src.matchAll(START)]
    .map((m) => m.index)
    .filter((pos) => !NESTED_ARGS.test(src.slice(Math.max(0, pos - 30), pos)));

  return starts
    .map((start, index) => ({ index, raw: src.slice(start, starts[index + 1]) }))
    .filter((item) => !PLACEHOLDER.test(item.raw.slice(0, 120)));
}

module.exports = { extractCandidates };
