'use strict';
/**
 * @module parser/dsml
 * Extracts DeepSeek native DSML tool calls (<｜DSML｜invoke ...>) as a fallback
 * when the model slips out of JSON mode in long conversations.
 */

const INVOKE_RE = /<\s*[|｜\s]*dsml[|｜\s]*invoke\s+name\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/\s*[|｜\s]*dsml[|｜\s]*invoke\s*>/gi;
const PARAM_RE = /<\s*[|｜\s]*dsml[|｜\s]*parameter\s+name\s*=\s*["']([^"']+)["'](?:\s+string\s*=\s*["'](true|false)["'])?[^>]*>([\s\S]*?)<\/\s*[|｜\s]*dsml[|｜\s]*parameter\s*>/gi;

/**
 * Coerces a DSML parameter value according to its string attribute.
 * @param {string} raw
 * @param {string|undefined} isString
 * @returns {unknown}
 */
function parseParamValue(raw, isString) {
  if (isString && isString.toLowerCase() === 'false') {
    const trimmed = raw.trim();
    try { return JSON.parse(trimmed); } catch (_err) { return trimmed; }
  }
  return raw.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
}

/**
 * Finds all DSML invoke blocks in an AI reply and converts them to raw command objects.
 * @param {string} text
 * @returns {{tool: string, arguments: Record<string, unknown>, near: string}[]}
 */
function extractDsml(text) {
  const out = [];
  for (const match of String(text).matchAll(INVOKE_RE)) {
    const tool = match[1].trim();
    const body = match[2];
    const args = {};
    for (const p of body.matchAll(PARAM_RE)) {
      args[p[1].trim()] = parseParamValue(p[3], p[2]);
    }
    const near = match[0].slice(0, 70).replace(/\s+/g, ' ');
    out.push({ tool, arguments: args, near });
  }
  return out;
}

module.exports = { extractDsml };
