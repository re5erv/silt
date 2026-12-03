'use strict';
/**
 * @module parser/repair
 * Turns a candidate into an object with the native JSON.parse. When it fails, small regex repairs are tried one after
 * another (each includes the earlier ones) and the first that parses wins, so a good reply is never touched.
 */

const STRING = /"(?:[^"\\]|\\[\s\S])*"/g;
const KEYS = 'tool|command|arguments|args|params|parameters|input|path|content|append|allowEmpty|check|dir|depth|startLine|endLine|timeoutMs|label|id';
const TAIL = '"\\s*(?:,\\s*"(?:path|append|allowEmpty|check)"\\s*:\\s*(?:true|false|"[^"\\\\]*")\\s*)*\\}+\\s*$';
const INNER = new RegExp(`("content"\\s*:\\s*")([\\s\\S]*?)(${TAIL})`);

const escapeStringBody = (s) => s
  .replace(/\\(["\\/bfnrt]|u[0-9a-fA-F]{4})|\\/g, (m, ok) => (ok ? m : '\\\\'))                       // \d, \' ... become a literal backslash
  .replace(/[\u0000-\u001f]/g, (c) => ({ '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c] || `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * Appends the closing brackets that a reply forgot (only when every string is closed).
 * @param {string} text
 * @returns {string}
 */
function closeBrackets(text) {
  const bare = text.replace(STRING, '""');
  if (bare.replace(/""/g, '').includes('"')) return text;
  const open = [];
  for (const [c] of bare.matchAll(/[{}[\]]/g)) {
    if (c === '{' || c === '[') open.push(c === '{' ? '}' : ']'); else if (open[open.length - 1] === c) open.pop();
  }
  return text + open.reverse().join('');
}

const STEPS = [
  ['text after the command', (t) => (t.includes('}') ? t.slice(0, t.lastIndexOf('}') + 1) : t)],
  ['curly quotes', (t) => t.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'")],
  ['unescaped quotes in content', (t) => t.replace(INNER, (_m, head, body, tail) => head + body.replace(/\\[\s\S]|"/g, (x) => (x === '"' ? '\\"' : x)) + tail)],
  ['line breaks and escapes in strings', (t) => t.replace(STRING, escapeStringBody)],
  ['trailing commas', (t) => t.replace(/,(\s*[}\]])/g, '$1')],
  ['tool name without quotes', (t) => t.replace(/("(?:tool|command)"\s*:\s*)"?([A-Za-z_][\w./-]*)"?(?=\s*[,}])/, '$1"$2"')],
  ['keys without quotes', (t) => t.replace(/^[\s\S]*?content\s*:|^[\s\S]*$/, (head) => head.replace(new RegExp(`([{,]\\s*)(${KEYS})\\s*:`, 'g'), '$1"$2":'))],
  ['single quotes', (t) => (t.includes('"') ? t : t.replace(/'/g, '"'))],
  ['missing closing brackets', closeBrackets],
];

const attempt = (text) => { try { return { value: JSON.parse(text) }; } catch (error) { return { error }; } };

/**
 * Parses a candidate, repairing it when needed.
 * @param {string} raw Candidate text from extract.
 * @returns {{ok: true, value: unknown, steps: string[]} | {ok: false, error: string, truncated: boolean}}
 */
function repairParse(raw) {
  const first = attempt(raw);
  if (!('error' in first)) return { ok: true, value: first.value, steps: [] };
  const at = /position (\d+)/.exec(first.error.message);
  const cut = at ? attempt(raw.slice(0, Number(at[1]))) : null;
  if (cut && !('error' in cut)) return { ok: true, value: cut.value, steps: [] };                // a fence or a sentence after the command is normal
  let text = raw;
  const steps = [];
  for (const [name, fix] of STEPS) {
    const next = fix(text);
    if (next === text) continue;
    text = next; steps.push(name);
    const r = attempt(text);
    if (!('error' in r)) return { ok: true, value: r.value, steps };
  }
  const count = (c) => raw.split(c).length - 1;
  return { ok: false, error: first.error.message, truncated: count('{') > count('}') && !/}\s*$/.test(raw.replace(/```\s*$/, '')) };
}

module.exports = { repairParse };
