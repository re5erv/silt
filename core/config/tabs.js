'use strict';
/**
 * @module config/tabs
 * Persistent user-defined AI tabs stored in .silt/tabs.json.
 * Each tab gets a unique id and isolated Electron session partition.
 */
const fs = require('fs');
const path = require('path');

/**
 * Normalizes a user-entered URL and derives allowed navigation hosts.
 * @param {string} rawUrl
 * @returns {{url: string, hosts: string[]}}
 */
function parseTabUrl(rawUrl) {
  let clean = String(rawUrl || '').trim();
  if (!clean) throw new Error('Site URL is required');
  if (!/^https?:\/\//i.test(clean)) clean = `https://${clean}`;
  const parsed = new URL(clean);
  if (parsed.protocol !== 'https:') throw new Error('Only https:// URLs are supported');
  const host = parsed.hostname.toLowerCase();
  const parts = host.split('.');
  const rootDomain = parts.length >= 2 ? parts.slice(-2).join('.') : host;
  const hosts = Array.from(new Set([host, rootDomain]));
  if (rootDomain === 'kimi.ai' || rootDomain === 'kimi.com') hosts.push('kimi.ai', 'kimi.com', 'moonshot.ai', 'moonshot.cn');
  if (rootDomain === 'qwen.ai') hosts.push('aliyuncs.com');
  return { url: parsed.toString(), hosts: Array.from(new Set(hosts)) };
}

/**
 * Creates a persistent tab store backed by a JSON file.
 * @param {{file: string, defaults: {id: string, name: string, url: string, hosts: string[]}[]}} opts
 */
function createTabStore({ file, defaults }) {
  let tabs = [];

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(tabs, null, 2), 'utf8');
  }

  function load() {
    if (fs.existsSync(file)) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Array.isArray(raw)) { tabs = raw; return tabs; }
      } catch (_err) { /* fall back to defaults */ }
    }
    tabs = defaults.map((d) => ({ ...d }));
    save();
    return tabs;
  }

  function list() {
    return tabs.map((t) => ({ ...t }));
  }

  function create({ name, url }) {
    const label = String(name || '').trim();
    if (!label) throw new Error('Tab name is required');
    const parsed = parseTabUrl(url);
    const id = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const tab = { id, name: label.slice(0, 40), url: parsed.url, hosts: parsed.hosts };
    tabs.push(tab);
    save();
    return tab;
  }

  function update(id, { name, url }) {
    const idx = tabs.findIndex((t) => t.id === id);
    if (idx === -1) throw new Error('Tab not found');
    const label = String(name || '').trim();
    if (!label) throw new Error('Tab name is required');
    const parsed = parseTabUrl(url);
    tabs[idx] = { ...tabs[idx], name: label.slice(0, 40), url: parsed.url, hosts: parsed.hosts };
    save();
    return tabs[idx];
  }

  function remove(id) {
    const idx = tabs.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    tabs.splice(idx, 1);
    save();
    return true;
  }

  load();
  return { list, create, update, remove, parseTabUrl };
}

module.exports = { createTabStore, parseTabUrl };