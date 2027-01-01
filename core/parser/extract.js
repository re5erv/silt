'use strict';
/**
 * @module parser/extract
 * Finds the places in an AI reply where a command starts: an object whose first key is "tool" or "command".
 * Nested objects inside strings or "arguments" and placeholder stubs like {...} or "<name>" are skipped.
 */

const START = /\{\s*["'`\u201C]?(?:tool|command)["'`\u201D]?\s*:/g;
const PLACEHOLDER = /\{\s*\.\.\.\s*\}|["'`\u201C]\s*(?:\.\.\.|<[^>\n]+>)\s*["'`\u201D]/;
const NESTED_ARGS = /["'`\u201C\u201D]?(?:arguments|params|args|input)["'`\u201C\u201D]?\s*:\s*\$/i;

/**
 * Checks whether an index lies inside a double-quoted JSON string within the current code fence.
 * @param {string} src
 * @param {number} pos
 * @returns {boolean}
 */
function insideString(src, pos) {
  const fence = src.lastIndexOf('```', pos);
  if (fence === -1) return false;
  const lineEnd = src.indexOf('\n', fence);
  const start = lineEnd === -1 || lineEnd >= pos ? fence + 3 : lineEnd + 1;
  let inStr = false;
  for (let i = start; i < pos; i++) {
    const ch = src[i];
    if (ch === '\\' && inStr) { i++; continue; }
    if (ch === '"') inStr = !inStr;
  }
  return inStr;
}

/**
 * Splits a reply into command candidates.
 * @param {string} text The reply as plain text.
 * @returns {{index: number, raw: string}[]} Candidates in reply order; empty when the reply has no command.
 */
function extractCandidates(text) {
  const src = String(text);
  const starts = [...src.matchAll(START)]
    .map((m) => m.index)
    .filter((pos) => !NESTED_ARGS.test(src.slice(Math.max(0, pos - 30), pos)) && !insideString(src, pos));

  return starts
    .map((start, index) => ({ index, raw: src.slice(start, starts[index + 1]) }))
    .filter((item) => !PLACEHOLDER.test(item.raw.slice(0, 120)));
}

module.exports = { extractCandidates };
