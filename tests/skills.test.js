'use strict';
/** Presets and skills: manifest kinds, state, the lazy starter prompt, the plugin host, meta tools, approvals and the sidebar IPC. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, tmpDir } = require('./harness');
const { loadConfig } = require('../core/config');
const { validateManifest, META_TOOL_NAMES, RESERVED_TOOL_NAMES } = require('../core/plugins/manifest');
const { createPluginLoader } = require('../core/plugins/loader');
const { createPluginState } = require('../core/plugins/state');
const { createSandbox } = require('../core/mcp/sandbox');
const { createStore } = require('../core/snapshots/store');
const { createAutoSnapshotter } = require('../core/snapshots/auto');
const { createTools } = require('../core/mcp/tools');
const { createProtocolHandler } = require('../core/mcp/protocol');
const { createPluginHost } = require('../core/mcp/plugin-host');
const { createGate } = require('../core/electron/approvals');
const { createMcpClient } = require('../core/electron/mcp-client');
const { registerPluginIpc } = require('../core/electron/plugin-ipc');

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const L = { maxQuickActions: 12, maxPromptChars: 20000 };
const SERVER = path.join(__dirname, '..', 'core', 'mcp', 'server.js');
const BASE = 'Intro line.\n\nHere are the actions you can use:\n- read_file: {}\n\nTask: ';
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const plugin = (root, id, manifest, files = {}) => { write(path.join(root, id, 'plugin.json'), JSON.stringify({ id, name: id, ...manifest })); for (const [f, t] of Object.entries(files)) write(path.join(root, id, f), t); };
const echo = (name, extra = '') => `'use strict'; module.exports = { tools: { ${name}: { description: 'Echoes the ctx of this plugin.', ${extra} handler: (a, ctx) => ({ ok: true, result: JSON.stringify({ input: ctx.inputDir, exe: ctx.executorPath, sw: ctx.switches, plugin: require('path').basename(ctx.pluginDir) }) }) } } };`;
const DASH = '\u2014';


/** A plugin set: builtin "silt", presets "wc" and "solo" (replace/only), skills "img", "doc", "clash" (same tool name as wc), "badjs". */
function setup() {
  const base = tmpDir(); const builtin = path.join(base, 'builtin'); const user = path.join(base, 'plugins');
  plugin(builtin, 'silt', { kind: 'preset', summary: 'Standard mode' });
  plugin(user, 'wc', { name: 'Warcraft', kind: 'preset', summary: 'Warcraft 3 maps', input: { label: 'Maps' } }, { 'prompt.md': 'WC rules', 'index.js': echo('wc_ping') });
  plugin(user, 'solo', { name: 'Solo', kind: 'preset', summary: 'Only me', promptMode: 'replace', toolsMode: 'only' }, { 'prompt.md': 'Only me.', 'index.js': echo('solo_ping') });
  plugin(user, 'img', { name: 'Image Maker', kind: 'skill', summary: 'Makes images', input: { label: 'Images' }, executor: { label: 'Conv.exe', extensions: ['exe'] },
    switches: [{ id: 'format', label: 'Format', default: 'svg', options: [{ id: 'svg', label: 'SVG' }, { id: 'xpm', label: 'XPM' }] }, { id: 'png', label: 'PNG', default: false }] },
  { 'prompt.md': 'IMG long instructions', 'index.js': echo('img_ping', "requiresApproval: 'Runs the converter',") });
  plugin(user, 'doc', { name: 'Docs', kind: 'skill', summary: 'Writes docs' }, { 'index.js': echo('doc_ping') });
  plugin(user, 'clash', { name: 'Clash', kind: 'skill', summary: 'Clashes' }, { 'index.js': echo('wc_ping') });
  plugin(user, 'badjs', { name: 'Bad JS', kind: 'skill', summary: 'Broken' }, { 'index.js': 'module.exports = {{{' });
  const config = JSON.parse(JSON.stringify(loadConfig()));
  const roofSandbox = createSandbox(path.join(base, 'roof')); const runtimeDir = path.join(base, '.silt'); fs.mkdirSync(runtimeDir);
  const store = createStore({ roofDir: roofSandbox.root, snapshotsDir: path.join(runtimeDir, 'snapshots'), exclude: config.snapshots.exclude, keep: config.snapshots.keep, maxBytes: config.snapshots.maxBytes });
  const autoSnapshot = createAutoSnapshotter({ store, enabled: true, windowMs: 0 });
  const baseTools = createTools({ sandbox: roofSandbox, config, store, autoSnapshot });
  const loader = createPluginLoader({ builtinDir: builtin, userDir: user, documentsDir: base, limits: L, logger: silent });
  const host = createPluginHost({ loader, baseTools, roofSandbox, runtimeDir, config, autoSnapshot, logger: silent });
  const handle = createProtocolHandler({ serverInfo: { name: 't', version: '0' }, tools: host.tools, logger: silent, extensions: { 'silt/setPlugin': (p) => host.activate(p || {}) } });
  let n = 0;
  const rpc = async (method, params) => JSON.parse(await handle(JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params })));
  const call = async (name, args = {}) => { const r = await rpc('tools/call', { name, arguments: args }); return r.error ? { rpcError: r.error } : { text: r.result.content[0].text, isError: !!r.result.isError }; };
  const names = async () => (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  const inputA = path.join(base, 'maps'); const inputB = path.join(base, 'images'); fs.mkdirSync(inputA); fs.mkdirSync(inputB);
  return { base, host, loader, call, names, rpc, inputA, inputB, activate: (sel) => host.activate(sel) };
}

test('skills: manifest kind and summary - defaults, limits, and the rules for skills', () => {
  const m = (raw) => validateManifest({ id: 'a', name: 'A', ...raw }, 'a', L);
  assert.strictEqual(m({}).manifest.kind, 'preset');
  assert.strictEqual(m({ kind: 'skill', description: '  First line.\nSecond line' }).manifest.summary, 'First line.', 'summary falls back to the first line of the description');
  assert.strictEqual(m({ kind: 'skill' }).manifest.summary, 'A', 'and then to the name');
  assert.strictEqual(m({ description: 'x'.repeat(200) }).manifest.summary.length, 140);
  assert.strictEqual(m({ summary: ' Does things ' }).manifest.summary, 'Does things');
  for (const bad of ['x'.repeat(141), 'two\nlines', '', 5]) assert.match(m({ summary: bad }).errors.join(), /summary: one line of at most 140/, String(bad).slice(0, 10));
  assert.match(m({ kind: 'tool' }).errors.join(), /kind: "preset" or "skill"/);
  assert.match(m({ kind: 'skill', toolsMode: 'only', promptMode: 'replace' }).errors.join(), /a skill cannot use promptMode "replace" or toolsMode "only"/);
  assert.match(m({ kind: 'skill', promptMode: 'replace' }).errors.join(), /a skill cannot use/);
  assert.ok(m({ kind: 'preset', promptMode: 'replace', toolsMode: 'only' }).ok);
  for (const n of META_TOOL_NAMES) assert.ok(RESERVED_TOOL_NAMES.includes(n), `${n} is reserved`);
});
test('skills: the saved state holds one preset and many skills and still reads files of older versions', () => {
  const file = path.join(tmpDir(), 'plugins.json'); const a = createPluginState({ file, logger: silent });
  assert.deepStrictEqual([a.getActive(), a.getSkills()], ['silt', []]);
  assert.ok(a.setActive('wc') && a.setSkills(['img', 'doc', 'img'])); assert.strictEqual(a.setSkills(['Bad Id']), false); assert.strictEqual(a.setSkills('img'), false);
  const b = createPluginState({ file, logger: silent }); assert.deepStrictEqual([b.getActive(), b.getSkills()], ['wc', ['img', 'doc']]);
  fs.writeFileSync(file, JSON.stringify({ version: 1, active: 'wc', inputDirs: { wc: '/m' } }));
  const old = createPluginState({ file, logger: silent }); assert.deepStrictEqual([old.getActive(), old.getSkills(), old.getInputDir('wc')], ['wc', [], '/m']);
  fs.writeFileSync(file, JSON.stringify({ activePreset: 'solo', active: 'wc', enabledSkills: ['img', 7, 'Bad Id'] }));
  const mixed = createPluginState({ file, logger: silent }); assert.deepStrictEqual([mixed.getActive(), mixed.getSkills()], ['solo', ['img']]);
});
test('skills: only a one-line summary of each enabled skill enters the starter prompt - never its prompt.md or its tools', () => {
  const s = setup(); const tools = [{ name: 'read_file', description: 'x', inputSchema: {}, source: 'base' }, { name: 'wc_ping', description: 'Echo', inputSchema: { type: 'object', properties: {}, additionalProperties: true }, source: 'wc' }, { name: 'img_ping', description: 'Img echo', inputSchema: {}, source: 'img' }];
  assert.strictEqual(s.loader.buildStarterPrompt('silt', BASE, tools, []), BASE, 'no skills: the prompt is unchanged');
  const text = s.loader.buildStarterPrompt('wc', BASE, tools, ['img', 'doc']);
  assert.ok(text.includes('WC rules') && text.includes('- wc_ping: {...} - Echo'), 'the preset is described in full');
  assert.ok(text.includes('plugin_info') && text.includes('- img: Makes images\n- doc: Writes docs'));
  assert.ok(!text.includes('IMG long instructions') && !text.includes('img_ping'), 'a skill is not described');
  assert.ok(text.endsWith('\n\nTask: ')); assert.ok(text.indexOf('- img: Makes images') < text.indexOf('Task: '));
  assert.ok(!s.loader.buildStarterPrompt('wc', BASE, tools, ['wc', 'ghost', 'silt']).includes('Skills you can use'), 'presets and unknown ids are not listed as skills');
  const meta = META_TOOL_NAMES.map((name) => ({ name, description: `${name} text`, inputSchema: {} }));
  const solo = s.loader.buildStarterPrompt('solo', BASE, [...meta, { name: 'solo_ping', description: 'Solo', inputSchema: {}, source: 'solo' }], ['doc']);
  assert.ok(solo.startsWith('Only me.') && !solo.includes('Intro line.') && solo.includes('Helpers (always available):\n- plugin_list: {} - plugin_list text') && solo.includes('- solo_ping:') && solo.includes('- doc: Writes docs'));
  assert.ok(!s.loader.buildStarterPrompt('wc', BASE, meta, []).includes('Helpers'), 'in append mode the base prompt already lists the meta tools');
});
test('skills: the host offers SILT\'s tools, the meta tools, the preset\'s tools and every skill\'s tools, each plugin with its own ctx', async () => {
  const s = setup();
  const r = s.activate({ preset: { id: 'wc', inputDir: s.inputA }, skills: [{ id: 'img', inputDir: s.inputB, executorPath: '/x/conv.exe', switches: { format: 'xpm', png: true } }, { id: 'doc' }] });
  assert.deepStrictEqual([r.preset.id, r.skills.map((x) => x.id), r.problems], ['wc', ['img', 'doc'], []]);
  assert.deepStrictEqual(await s.names(), ['read_file', 'write_file', 'list_files', 'run_command', 'snapshot', 'rollback', 'plugin_list', 'plugin_info', 'tool_list', 'read_input', 'list_input', 'wc_ping', 'img_ping', 'doc_ping']);
  assert.deepStrictEqual(r.tools.map((t) => t.source), ['base', 'base', 'base', 'base', 'base', 'base', 'base', 'base', 'base', 'wc', 'wc', 'wc', 'img', 'doc']);
  assert.deepStrictEqual(r.inputs, { wc: fs.realpathSync(s.inputA), img: fs.realpathSync(s.inputB), doc: null });
  const ctxOf = async (name) => JSON.parse((await s.call(name)).text);
  assert.deepStrictEqual(await ctxOf('wc_ping'), { input: fs.realpathSync(s.inputA), exe: null, sw: {}, plugin: 'wc' });
  assert.deepStrictEqual(await ctxOf('img_ping'), { input: fs.realpathSync(s.inputB), exe: '/x/conv.exe', sw: { format: 'xpm', png: true }, plugin: 'img' });
  assert.deepStrictEqual(await ctxOf('doc_ping'), { input: null, exe: null, sw: {}, plugin: 'doc' });
  assert.match((await s.call('read_input', { path: 'x' })).text, /does not exist/); assert.strictEqual(r.tools.find((t) => t.name === 'img_ping').approvalNote, 'Runs the converter');
  s.activate({ id: 'silt' }); assert.deepStrictEqual(await s.names(), ['read_file', 'write_file', 'list_files', 'run_command', 'snapshot', 'rollback', 'plugin_list', 'plugin_info', 'tool_list']);
});
test('skills: a preset with toolsMode "only" keeps snapshot, rollback and the meta tools, and skills still work next to it', async () => {
  const s = setup(); s.activate({ preset: { id: 'solo', inputDir: s.inputA }, skills: ['doc'] });
  assert.deepStrictEqual(await s.names(), ['snapshot', 'rollback', 'plugin_list', 'plugin_info', 'tool_list', 'solo_ping', 'doc_ping']);
  assert.match((await s.call('write_file', { path: 'a', content: 'x' })).rpcError.message, /unknown tool/);
  assert.match((await s.call('plugin_list')).text, /^solo \(preset\)/);
});
test('skills: plugin_list, plugin_info and tool_list report the live state in the documented format', async () => {
  const s = setup(); s.activate({ preset: { id: 'silt' }, skills: [{ id: 'img', inputDir: s.inputB, executorPath: '/x/conv.exe', switches: { format: 'xpm', png: true } }, { id: 'doc' }] });
  assert.strictEqual((await s.call('plugin_list')).text, `silt (preset) ${DASH} Standard mode\nimg (skill) ${DASH} Makes images\ndoc (skill) ${DASH} Writes docs`);
  assert.strictEqual((await s.call('tool_list')).text, '1. base\n   1) read_file\n   2) write_file\n   3) list_files\n   4) run_command\n   5) snapshot\n   6) rollback\n   7) plugin_list\n   8) plugin_info\n   9) tool_list\n2. img\n   1) img_ping\n3. doc\n   1) doc_ping');
  const info = (await s.call('plugin_info', { id: 'img' })).text;
  for (const part of ['# Image Maker (img, skill)', 'Makes images', '## Instructions\nIMG long instructions', '## Tools\n- img_ping: {...} - Echoes the ctx of this plugin. [the user is asked before each call]',
    `input folder (Images): ${fs.realpathSync(s.inputB)}`, 'executable (Conv.exe): /x/conv.exe', 'switch format (Format): xpm (XPM)', 'switch png (PNG): on']) assert.ok(info.includes(part), part);
  const doc = (await s.call('plugin_info', { id: 'doc' })).text; assert.match(doc, /\(this plugin has no prompt\.md\)/); assert.match(doc, /## Settings\n\(none\)$/);
  const bad = await s.call('plugin_info', { id: 'wc' }); assert.ok(bad.isError); assert.match(bad.text, /"wc" is not active\. Active plugins: silt, img, doc/);
  assert.ok((await s.call('plugin_info', {})).isError);
  s.activate({ id: 'wc' }); assert.strictEqual((await s.call('tool_list')).text.split('\n').filter((l) => /^\d+\./.test(l)).join('|'), '1. base|2. wc'); assert.strictEqual((await s.call('plugin_list')).text, `wc (preset) ${DASH} Warcraft 3 maps`);
});
test('skills: bad selections are refused as a whole and the previous selection stays active', async () => {
  const s = setup(); s.activate({ preset: { id: 'wc' }, skills: ['doc'] });
  for (const [sel, re] of [[{ preset: { id: 'wc' }, skills: ['clash'] }, /tool "wc_ping" is provided by both "wc" and "clash"/], [{ preset: { id: 'silt' }, skills: ['badjs'] }, /cannot be loaded/], [{ preset: { id: 'img' } }, /is a skill, not a preset/],
    [{ preset: { id: 'silt' }, skills: ['wc'] }, /is a preset, not a skill/], [{ preset: { id: 'ghost' } }, /unknown plugin/], [{ skills: ['ghost'] }, /unknown plugin/]]) assert.throws(() => s.activate(sel), re, JSON.stringify(sel));
  assert.deepStrictEqual(s.host.activeIds(), ['wc', 'doc']); assert.ok((await s.names()).includes('doc_ping'));
  s.activate({ preset: { id: 'silt' }, skills: ['doc', 'doc', { id: 'doc' }] }); assert.deepStrictEqual(s.host.activeIds(), ['silt', 'doc'], 'a skill listed twice counts once');
});
test('skills: a plugin tool that can run code is flagged and the approval gate asks before the call - for presets and skills alike', async () => {
  const s = setup(); const r = s.activate({ id: 'silt', skills: ['img', 'doc'] });
  const note = (name) => (r.tools.find((t) => t.name === name) || {}).approvalNote || null; const asked = [];
  const gate = createGate({ autoAllow: ['node --check'], askUser: async (text) => { asked.push(text); return false; }, approvalNote: note });
  for (const tool of ['doc_ping', 'read_file', 'plugin_info', 'tool_list']) assert.deepStrictEqual(await gate(tool, {}), { allow: true }, tool);
  assert.deepStrictEqual(await gate('img_ping', { x: 1 }), { allow: false, reason: 'The user denied this tool call.' });
  assert.strictEqual(asked.length, 1); assert.strictEqual(asked[0], 'Plugin tool: img_ping\nRuns the converter\n{"x":1}');
  assert.deepStrictEqual(await createGate({ autoAllow: ['node --check'], askUser: async () => true, approvalNote: () => null })('run_command', { command: 'node --check a.js' }), { allow: true });
  assert.deepStrictEqual(await createGate({ autoAllow: [], askUser: async () => false })('run_command', { command: 'rm -rf x' }), { allow: false, reason: 'The user denied this command.' });
  const flagged = (flag) => { const p = setup(); plugin(path.join(p.base, 'plugins'), 'flag', { kind: 'skill', summary: 'f' }, { 'index.js': `module.exports = { tools: { flag_tool: { description: 'd', requiresApproval: ${flag}, handler: () => ({ ok: true, result: 'x' }) } } };` }); p.loader.scan(); return p; };
  assert.strictEqual(flagged('true').activate({ id: 'silt', skills: ['flag'] }).tools.find((t) => t.name === 'flag_tool').approvalNote, 'This plugin tool can run code on your computer.');
  for (const bad of ['""', '5', "'x'.repeat(301)"]) assert.throws(() => flagged(bad).activate({ id: 'silt', skills: ['flag'] }), /requiresApproval must be true or a short text/, bad);
});
test('skills: over stdio the real MCP server activates a preset with skills, sees a skill installed after start, and answers the meta tools', async () => {
  const root = tmpDir(); const user = path.join(root, 'plugins');
  plugin(user, 'doc', { name: 'Docs', kind: 'skill', summary: 'Writes docs' }, { 'prompt.md': 'DOC rules', 'index.js': echo('doc_ping') });
  const mcp = createMcpClient({ serverPath: SERVER, rootDir: root, requestTimeoutMs: 15000, logger: silent, gate: async () => ({ allow: true }) });
  try {
    const start = await mcp.start(); assert.strictEqual(start.length, 9);
    const r = await mcp.setPlugin({ preset: { id: 'silt' }, skills: [{ id: 'doc' }] });
    assert.deepStrictEqual([r.preset.id, r.skills.map((x) => x.id)], ['silt', ['doc']]); assert.deepStrictEqual(r.tools.map((t) => t.source), [...Array(9).fill('base'), 'doc']);
    assert.strictEqual((await mcp.call('plugin_list', {})).text, `silt (preset) ${DASH} The standard SILT mode: the AI works in roof/ with the built-in tools\ndoc (skill) ${DASH} Writes docs`);
    assert.match((await mcp.call('plugin_info', { id: 'doc' })).text, /DOC rules/);
    plugin(user, 'fresh', { name: 'Fresh', kind: 'skill', summary: 'Installed later' }, { 'index.js': echo('fresh_ping') });
    const again = await mcp.setPlugin({ preset: { id: 'silt' }, skills: [{ id: 'doc' }, { id: 'fresh' }] });
    assert.deepStrictEqual(again.skills.map((x) => x.id), ['doc', 'fresh']); assert.strictEqual((await mcp.call('tool_list', {})).text.split('\n').filter((l) => /^\d+\./.test(l)).join('|'), '1. base|2. doc|3. fresh');
    await assert.rejects(() => mcp.setPlugin({ preset: { id: 'silt' }, skills: [{ id: 'doc' }, { id: 'nope' }] }), /unknown plugin "nope"/);
    assert.match((await mcp.call('plugin_list', {})).text, /fresh \(skill\)/, 'a refused selection keeps the previous one');
  } finally { mcp.stop(); }
});
function ipcSetup(extra = {}) {
  const handlers = {}; const listeners = {}; const status = []; const sent = []; const notified = []; const calls = [];
  const ipcMain = { handle: (c, f) => { handlers[c] = f; }, on: (c, f) => { listeners[c] = f; } };
  const rec = (name, ret) => async (...a) => { calls.push([name, ...a]); return typeof ret === 'function' ? ret(...a) : ret; };
  const view = { plugins: [], panels: [{ id: 'img', executor: { label: 'Conv.exe', extensions: ['exe'] } }, { id: 'wc', executor: null }] };
  const service = { view: () => view, select: rec('select', { ok: true }), setSkill: rec('skill', { ok: true }), setInputDir: rec('input', (id, d) => (d === '/bad' ? { ok: false, error: 'nope' } : { ok: true })),
    setExecutorPath: rec('executor', { ok: true }), setSwitch: rec('switch', (id, sw) => (sw === 'bad' ? { ok: false, error: 'invalid option' } : { ok: true })), getMessagePrefix: () => '[P]\n',
    getQuickActionPrompt: (pid, aid) => (pid === 'img' && aid === 'q' ? 'PROMPT' : null) };
  const sidebar = {}; const stranger = {};
  registerPluginIpc({ ipcMain, getWindow: () => ({}), isSidebar: (e) => e.sender === sidebar, service, sendText: async (t) => { sent.push(t); return { ok: true }; }, notify: () => notified.push(1), setStatus: (t) => status.push(t), logger: silent, ...extra });
  return { handlers, listeners, status, sent, notified, calls, sidebar: { sender: sidebar }, stranger: { sender: stranger } };
}

test('plugins IPC: only the sidebar may choose presets, tick skills, set switches or run quick actions', async () => {
  const t = ipcSetup();
  assert.strictEqual(await t.handlers['silt:plugins-state'](t.stranger), null); assert.ok(await t.handlers['silt:plugins-state'](t.sidebar));
  const L = t.listeners;
  await L['silt:plugin-select'](t.stranger, 'wc'); await L['silt:plugin-select'](t.sidebar, { evil: 1 }); await L['silt:plugin-select'](t.sidebar, 'x'.repeat(40));
  await L['silt:plugin-skill'](t.stranger, 'img', true); await L['silt:plugin-skill'](t.sidebar, 'img', 'yes'); await L['silt:plugin-skill'](t.sidebar, 7, true);
  await L['silt:plugin-switch'](t.stranger, 'img', 'format', 'svg'); await L['silt:plugin-switch'](t.sidebar, 'img', 'format', { x: 1 }); await L['silt:plugin-switch'](t.sidebar, 'img', 'format', 'x'.repeat(80));
  assert.deepStrictEqual(t.calls, [], 'nothing reached the service');
  await L['silt:plugin-select'](t.sidebar, 'wc'); assert.deepStrictEqual(t.calls.at(-1), ['select', 'wc']); assert.match(t.status.at(-1), /Preset: wc/);
  await L['silt:plugin-skill'](t.sidebar, 'img', true); assert.deepStrictEqual(t.calls.at(-1), ['skill', 'img', true]); assert.match(t.status.at(-1), /Skill img: on/);
  await L['silt:plugin-switch'](t.sidebar, 'img', 'format', 'xpm'); assert.deepStrictEqual(t.calls.at(-1), ['switch', 'img', 'format', 'xpm']);
  await L['silt:plugin-switch'](t.sidebar, 'img', 'bad', 'z'); assert.match(t.status.at(-1), /Switch error: invalid option/); assert.strictEqual(t.notified.length, 4);
  await L['silt:quick-action'](t.stranger, 'img', 'q'); await L['silt:quick-action'](t.sidebar, 'img', 'unknown'); await L['silt:quick-action'](t.sidebar, 'wc', 'q'); assert.deepStrictEqual(t.sent, []);
  await L['silt:quick-action'](t.sidebar, 'img', 'q'); assert.deepStrictEqual(t.sent, ['[P]\nPROMPT'], 'the switch prefixes go in front of a quick action');
});

test('plugins IPC: folders and executables come from native dialogs only, per plugin, and a refused one is reported', async () => {
  const picks = [{ canceled: true, filePaths: [] }, { canceled: false, filePaths: ['/ok'] }, { canceled: false, filePaths: ['/bad'] }]; const opts = [];
  const t = ipcSetup({ dialog: { showOpenDialog: async (w, o) => { opts.push(o); return picks.shift(); } } });
  await t.listeners['silt:plugin-input'](t.stranger, 'img'); await t.listeners['silt:plugin-input'](t.sidebar, 5); assert.deepStrictEqual(t.calls, []);
  await t.listeners['silt:plugin-input'](t.sidebar, 'img'); assert.deepStrictEqual(t.calls, []);
  await t.listeners['silt:plugin-input'](t.sidebar, 'img'); assert.deepStrictEqual(t.calls.at(-1), ['input', 'img', '/ok']); assert.match(t.status.at(-1), /Input folder set/);
  await t.listeners['silt:plugin-input'](t.sidebar, 'wc'); assert.deepStrictEqual(t.calls.at(-1), ['input', 'wc', '/bad']); assert.match(t.status.at(-1), /refused: nope/);
  const exe = ipcSetup({ dialog: { showOpenDialog: async (w, o) => { opts.push(o); return { canceled: false, filePaths: ['/x/conv.exe'] }; } } });
  await exe.listeners['silt:plugin-executor'](exe.sidebar, 'img'); assert.deepStrictEqual(exe.calls.at(-1), ['executor', 'img', '/x/conv.exe']); assert.deepStrictEqual(opts.at(-1).filters[0], { name: 'Conv.exe', extensions: ['exe'] });
  await exe.listeners['silt:plugin-executor'](exe.sidebar, 'wc'); assert.strictEqual(opts.at(-1).filters, undefined, 'no filter without declared extensions');
  const none = ipcSetup(); await none.listeners['silt:plugin-input'](none.sidebar, 'img'); assert.match(none.status.at(-1), /not available/);
});

