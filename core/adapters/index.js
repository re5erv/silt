'use strict';
/**
 * @module adapters
 * One adapter per AI site plus a generic fallback adapter for custom user-added URLs
 * so core/layout can auto-detect selectors on any new chat site.
 */
const deepseek = require('./deepseek');
const qwen = require('./qwen');
const kimi = require('./kimi');

const DEFAULTS = { stopIcon: null, stopButton: null, exclude: null, pollMs: 500, settleMs: 1500, sendWaitMs: 6000 };
const LISTS = ['editor', 'send'];

/**
 * Completes an adapter with defaults and rejects a broken one.
 * @param {object} raw
 * @returns {object}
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

const GENERIC_BASE = defineAdapter({
  id: 'generic',
  editor: ['textarea', '[contenteditable="true"]'],
  send: ['button[type="submit"]', 'button'],
  replies: '[class*="message"], [class*="markdown"], article',
  settleMs: 3200,
});

/**
 * Finds the built-in adapter by exact id.
 * @param {string} id
 * @returns {object|null}
 */
function getAdapter(id) {
  return ADAPTERS.get(id) || null;
}

/**
 * Resolves the best base adapter for a user tab by its id or URL hostname.
 * @param {{id: string, url?: string}} tab
 * @returns {object}
 */
function getAdapterForTab(tab) {
  if (!tab) return GENERIC_BASE;
  if (ADAPTERS.has(tab.id)) return ADAPTERS.get(tab.id);
  const host = String(tab.url || '').toLowerCase();
  if (host.includes('deepseek')) return { ...ADAPTERS.get('deepseek'), id: tab.id };
  if (host.includes('qwen')) return { ...ADAPTERS.get('qwen'), id: tab.id };
  if (host.includes('kimi') || host.includes('moonshot')) return { ...ADAPTERS.get('kimi'), id: tab.id };
  return { ...GENERIC_BASE, id: tab.id };
}

module.exports = { getAdapter, getAdapterForTab, defineAdapter };
