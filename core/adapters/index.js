'use strict';
/**
 * @module adapters
 * One adapter per AI site: only selectors and timings, no logic. The reader in the page (electron/page-preload)
 * is the same for every site; a new site needs a new adapter file here and an entry in config/ais.json.
 */
const deepseek = require('./deepseek');
const qwen = require('./qwen');
const kimi = require('./kimi');

const DEFAULTS = { stopIcon: null, stopButton: null, exclude: null, pollMs: 500, settleMs: 1500, sendWaitMs: 6000 };
const LISTS = ['editor', 'send'];

/**
 * Completes an adapter with defaults and rejects a broken one.
 * @param {object} raw
 * @returns {{id: string, editor: string[], send: string[], replies: string, stopIcon: string|null, stopButton: string|null, exclude: string|null, pollMs: number, settleMs: number, sendWaitMs: number}}
 */
function defineAdapter(raw) {
  const a = { ...DEFAULTS, ...raw };
  const text = (v) => typeof v === 'string' && v.trim() !== '';
  if (!text(a.id)) throw new Error('adapter needs an id');
  for (const key of LISTS) if (!Array.isArray(a[key]) || !a[key].length || !a[key].every(text)) throw new Error(`adapter ${a.id}: "${key}" must be a non-empty list of selectors`);
  if (!text(a.replies)) throw new Error(`adapter ${a.id}: "replies" must be a selector`);
  for (const key of ['stopIcon', 'stopButton', 'exclude']) if (a[key] !== null && !text(a[key])) throw new Error(`adapter ${a.id}: "${key}" must be a selector or null`);
  for (const key of ['pollMs', 'settleMs', 'sendWaitMs']) if (!Number.isInteger(a[key]) || a[key] < 100) throw new Error(`adapter ${a.id}: "${key}" must be an integer of at least 100`);
  return a;
}

const ADAPTERS = new Map([deepseek, qwen, kimi].map((raw) => [raw.id, defineAdapter(raw)]));

/**
 * Finds the adapter of an AI.
 * @param {string} id The AI id from config/ais.json.
 * @returns {object|null} null when SILT cannot read this site yet.
 */
function getAdapter(id) {
  return ADAPTERS.get(id) || null;
}

module.exports = { getAdapter, defineAdapter };
