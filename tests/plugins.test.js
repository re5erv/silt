'use strict';
/** Plugin manifests, the loader, the starter prompt, the saved state, the service and the sidebar IPC. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, tmpDir } = require('./harness');
const { loadConfig } = require('../core/config');
const { validateManifest, expandDefaultInput } = require('../core/plugins/manifest');
const { createPluginLoader, describeTool } = require('../core/plugins/loader');
const { createPluginState } = require('../core/plugins/state');
const { createPluginService } = require('../core/plugins/service');
const { createWindowManager } = require('../core/electron/windows');

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const limits = { maxQuickActions: 12, maxPromptChars: 20000 };
const BUILTIN = path.join(__dirname, '..', 'core', 'plugins', 'builtin');
const BASE = 'Intro line.\n\nHere are the actions you can use:\n- read_file: {}\n\nTask: ';
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const plugin = (root, id, manifest, files = {}) => { write(path.join(root, id, 'plugin.json'), JSON.stringify({ id, name: id, ...manifest })); for (const [f, t] of Object.entries(files)) write(path.join(root, id, f), t); };
const loaderFor = (builtinDir, userDir, logger = silent) => createPluginLoader({ builtinDir, userDir, documentsDir: path.join(path.dirname(userDir), 'Documents'), limits, logger });

test('plugins: the shipped default plugin matches the contract and leaves the prompt unchanged', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(BUILTIN, 'silt', 'plugin.json'), 'utf8'));
  assert.deepStrictEqual({ id: raw.id, name: raw.name, promptMode: raw.promptMode, toolsMode: raw.toolsMode, ui: raw.ui }, { id: 'silt', name: 'SILT (Default)', promptMode: 'append', toolsMode: 'extend', ui: { placement: 'none' } });
  const loader = loaderFor(BUILTIN, path.join(tmpDir(), 'plugins'));
  assert.deepStrictEqual(loader.list().map((p) => p.id), ['silt']);
  assert.strictEqual(loader.buildStarterPrompt('silt', BASE, [{ name: 'read_file', description: 'x', inputSchema: {} }]), BASE);
});

test('plugins: validateManifest reports every problem at once and fills the defaults', () => {
  const bad = validateManifest({ id: 'Bad', name: '', toolsMode: 'only', promptMode: 'append', prompt: '../x.md', extra: 1, quickActions: [{ label: 'a' }], input: 5, ui: { placement: 'Top' } }, 'other', limits);
  assert.strictEqual(bad.ok, false);
  for (const re of [/unknown key "extra"/, /id:/, /name:/, /"only" needs promptMode/, /prompt:/, /quickActions\[0\]/, /input:/, /ui:/]) assert.ok(bad.errors.some((e) => re.test(e)), String(re));
  assert.match(validateManifest({ id: 'a', name: 'A' }, 'b', limits).errors[0], /must equal the folder name/);
  const ok = validateManifest({ id: 'a', name: 'A', quickActions: [{ label: 'x', prompt: 'p' }, { id: 'named', label: 'y', prompt: 'q' }] }, 'a', limits).manifest;
  assert.deepStrictEqual([ok.promptMode, ok.toolsMode, ok.promptFile, ok.input, ok.executor, ok.ui], ['append', 'extend', 'prompt.md', null, null, { placement: 'none' }]);
  assert.deepStrictEqual(ok.quickActions.map((a) => a.id), ['qa1', 'named']);
  assert.strictEqual(validateManifest({ id: 'a', name: 'A', quickActions: [{ id: 'x', label: 'x', prompt: 'p' }, { id: 'x', label: 'y', prompt: 'q' }] }, 'a', limits).ok, false);
});

test('plugins: {documents} is replaced in defaultInput', () => {
  assert.strictEqual(expandDefaultInput('{documents}/Warcraft III/Maps', path.resolve('/home/u/Documents')), path.normalize(`${path.resolve('/home/u/Documents')}/Warcraft III/Maps`));
  assert.strictEqual(expandDefaultInput(null, '/d'), null);
});

test('plugins: the loader scans built-in and user folders, skips broken ones and never lets a user plugin replace a built-in one', () => {
  const root = tmpDir(); const builtin = path.join(root, 'builtin'); const user = path.join(root, 'plugins');
  plugin(builtin, 'silt', {});
  plugin(user, 'silt', { name: 'Fake default' });
  plugin(user, 'good', { input: { label: 'Maps', defaultInput: '{documents}/maps' } }, { 'prompt.md': 'Hello\r\nWorld', 'lib/a.txt': 'a', 'data/d.txt': 'd', 'index.js': 'module.exports = {};' });
  plugin(user, 'wrongid', {}); write(path.join(user, 'wrongid', 'plugin.json'), JSON.stringify({ id: 'other', name: 'x' }));
  write(path.join(user, 'broken', 'plugin.json'), '{nope'); fs.mkdirSync(path.join(user, 'empty'));
  plugin(user, 'norepl', { promptMode: 'replace' });
  const logs = []; const loader = loaderFor(builtin, user, { ...silent, warn: (m) => logs.push(m) });
  assert.deepStrictEqual(loader.list().map((p) => `${p.source}:${p.id}`), ['builtin:silt', 'user:good']);
  const good = loader.get('good');
  assert.strictEqual(good.prompt, 'Hello\nWorld'); assert.ok(good.libDir && good.dataDir && good.hasTools);
  assert.strictEqual(loader.get('silt').name, 'silt');
  assert.strictEqual(loader.problems().length, 5); assert.ok(logs.some((m) => /already taken/.test(m)));
  assert.strictEqual(loader.resolveDefaultInput(good), null);
  fs.mkdirSync(path.join(root, 'Documents', 'maps'), { recursive: true });
  assert.strictEqual(loader.resolveDefaultInput(good), path.join(root, 'Documents', 'maps'));
});

test('plugins: prompt.md that is too large is rejected', () => {
  const root = tmpDir(); plugin(path.join(root, 'plugins'), 'big', {}, { 'prompt.md': 'x'.repeat(20001) });
  const loader = loaderFor(path.join(root, 'none'), path.join(root, 'plugins'));
  assert.strictEqual(loader.list().length, 0); assert.match(loader.problems()[0].error, /limit is 20000/);
});

test('plugins: append mode adds prompt.md and the plugin tools (not SILT\'s own) before "Task:"', () => {
  const root = tmpDir(); plugin(path.join(root, 'plugins'), 'wc', { name: 'Warcraft' }, { 'prompt.md': 'You build maps.' });
  const loader = loaderFor(path.join(root, 'none'), path.join(root, 'plugins'));
  const tools = [{ name: 'read_file', description: 'x', inputSchema: {} }, { name: 'read_input', description: 'Read\n  input.', inputSchema: { type: 'object', required: ['path'], properties: { path: { type: 'string' }, startLine: { type: 'integer' } } } }, { name: 'free', description: 'Free form', inputSchema: { type: 'object', additionalProperties: true, properties: {} } }];
  const text = loader.buildStarterPrompt('wc', BASE, tools);
  assert.ok(text.startsWith('Intro line.')); assert.ok(text.includes('\n\nYou build maps.\n\nPlugin tools (Warcraft):\n'));
  assert.ok(text.includes('- read_input: {"path": <string>, "startLine": <integer, optional>} - Read input.'));
  assert.ok(text.includes('- free: {...} - Free form'));
  assert.ok(text.endsWith('\n\nTask: ')); assert.strictEqual(text.split('read_file').length - 1, 1, 'SILT\'s own tools are not repeated');
  assert.strictEqual(describeTool({ name: 'n', description: 'd', inputSchema: { type: 'object', properties: {} } }), '- n: {} - d');
});

test('plugins: replace mode drops SILT\'s own prompt; an unknown plugin is an error', () => {
  const root = tmpDir(); plugin(path.join(root, 'plugins'), 'solo', { promptMode: 'replace', toolsMode: 'only' }, { 'prompt.md': 'Only me.' });
  const loader = loaderFor(path.join(root, 'none'), path.join(root, 'plugins'));
  assert.strictEqual(loader.buildStarterPrompt('solo', BASE, []), 'Only me.\n\nTask: ');
  assert.throws(() => loader.buildStarterPrompt('ghost', BASE), /unknown plugin/);
});

test('plugins: the saved state survives restarts, ignores damage and bad ids', () => {
  const file = path.join(tmpDir(), '.silt', 'plugins.json');
  const a = createPluginState({ file, logger: silent });
  assert.strictEqual(a.getActive(), 'silt'); assert.ok(a.setActive('wc')); assert.ok(a.setInputDir('wc', '/maps')); assert.strictEqual(a.setActive('Bad Id!'), false);
  const b = createPluginState({ file, logger: silent });
  assert.deepStrictEqual([b.getActive(), b.getInputDir('wc'), b.getInputDir('x')], ['wc', '/maps', null]);
  b.setInputDir('wc', null); assert.strictEqual(createPluginState({ file, logger: silent }).getInputDir('wc'), null);
  fs.writeFileSync(file, '{broken'); const warns = [];
  assert.strictEqual(createPluginState({ file, logger: { ...silent, warn: (m) => warns.push(m) } }).getActive(), 'silt'); assert.strictEqual(warns.length, 1);
  fs.writeFileSync(file, JSON.stringify({ active: 5, inputDirs: { ok: '/a', 'Bad Id': '/b', n: 3 } }));
  const c = createPluginState({ file, logger: silent }); assert.deepStrictEqual([c.getActive(), c.getInputDir('ok'), c.getInputDir('n')], ['silt', '/a', null]);
});

function serviceSetup() {
  const root = tmpDir(); const builtin = path.join(root, 'builtin'); const user = path.join(root, 'plugins');
  plugin(builtin, 'silt', { kind: 'preset', summary: 'Standard mode' });
  plugin(user, 'wc', { name: 'Warcraft', kind: 'preset', input: { label: 'Maps' }, quickActions: [{ id: 'new', label: 'New map', prompt: 'Make a map' }] }, { 'prompt.md': 'WC rules' });
  plugin(user, 'img', { name: 'Image Maker', kind: 'skill', summary: 'Makes images', input: { label: 'Images' }, executor: { label: 'Converter.exe', extensions: ['exe'] },
    switches: [{ id: 'format', label: 'Format', default: 'svg', options: [{ id: 'svg', label: 'SVG', promptPrefix: '[SVG]' }, { id: 'xpm', label: 'XPM', promptPrefix: '[XPM]' }] }, { id: 'png', label: 'PNG', default: false, promptPrefix: '[PNG]' }],
    quickActions: [{ id: 'chart', label: 'Chart', prompt: 'Make a chart' }] }, { 'prompt.md': 'IMG long instructions' });
  plugin(user, 'bad', { name: 'Bad Skill', kind: 'skill', summary: 'Breaks' });
  plugin(user, 'alpha', { name: 'Alpha', kind: 'skill', summary: 'A skill' });
  const roof = path.join(root, 'roof'); const runtime = path.join(root, '.silt'); fs.mkdirSync(roof); fs.mkdirSync(runtime);
  const maps = path.join(root, 'maps'); fs.mkdirSync(maps); const exe = path.join(root, 'conv.exe'); fs.writeFileSync(exe, 'x');
  const calls = []; let fail = null;
  const mcp = {
    async setPlugin(sel) {
      calls.push(sel); const picked = [sel.preset, ...sel.skills];
      if (fail && picked.some((p) => p.id === fail)) throw new Error('plugin is broken');
      const tools = [{ name: 'read_file', description: 'x', inputSchema: {}, source: 'base' }, ...(sel.preset.id === 'wc' ? [{ name: 'wc_tool', description: 'WC tool', inputSchema: {}, source: 'wc' }] : []),
        ...(picked.some((p) => p.id === 'img') ? [{ name: 'img_tool', description: 'IMG tool', inputSchema: {}, source: 'img', approvalNote: 'Runs the converter' }] : [])];
      return { plugin: { id: sel.preset.id, name: sel.preset.id }, tools, inputs: Object.fromEntries(picked.map((p) => [p.id, p.inputDir || null])), problems: [] };
    },
  };
  const state = createPluginState({ file: path.join(runtime, 'plugins.json'), logger: silent });
  const service = createPluginService({ loader: loaderFor(builtin, user), state, mcp, roofDir: roof, runtimeDir: runtime, logger: silent });
  return { service, state, calls, roof, runtime, maps, exe, setFail: (id) => { fail = id; } };
}

test('plugins: the service starts the saved preset and skills, falls back step by step and switches the preset', async () => {
  const s = serviceSetup(); s.state.setActive('gone'); s.state.setSkills(['img', 'ghost']);
  await s.service.init([]); assert.strictEqual(s.service.getActive(), 'silt'); assert.deepStrictEqual(s.service.getSkills(), ['img']);
  assert.deepStrictEqual(s.calls[0], { preset: { id: 'silt', inputDir: null, executorPath: null, switches: {} }, skills: [{ id: 'img', inputDir: null, executorPath: null, switches: { format: 'svg', png: false } }] });
  assert.deepStrictEqual(await s.service.select('wc'), { ok: true }); assert.strictEqual(s.state.getActive(), 'wc'); assert.deepStrictEqual(s.service.getSkills(), ['img']);
  assert.deepStrictEqual(await s.service.select('ghost'), { ok: false, error: 'unknown mode "ghost"' });
  assert.match((await s.service.select('img')).error, /is a skill/);
  const text = s.service.buildStarterPrompt(BASE);
  assert.ok(text.includes('WC rules') && text.includes('- wc_tool:') && text.includes('- img: Makes images'));
  assert.ok(!text.includes('IMG long instructions') && !text.includes('img_tool'), 'a skill\'s prompt and tools are not in the starter prompt');
  const broken = serviceSetup(); broken.state.setActive('wc'); broken.state.setSkills(['bad', 'img']); broken.setFail('bad');
  await broken.service.init([]); assert.strictEqual(broken.service.getActive(), 'wc'); assert.deepStrictEqual(broken.service.getSkills(), []); assert.deepStrictEqual(broken.state.getSkills(), []);
  const dead = serviceSetup(); dead.state.setActive('wc'); dead.setFail('wc'); await dead.service.init([]); assert.strictEqual(dead.service.getActive(), 'silt'); assert.strictEqual(dead.state.getActive(), 'silt');
});
test('plugins: skills are ticked and unticked, remembered, and a failing skill changes nothing', async () => {
  const s = serviceSetup(); await s.service.init([]);
  assert.deepStrictEqual(await s.service.setSkill('img', true), { ok: true }); assert.deepStrictEqual(s.state.getSkills(), ['img']);
  assert.deepStrictEqual(await s.service.setSkill('alpha', true), { ok: true }); assert.deepStrictEqual(s.service.getSkills(), ['img', 'alpha']);
  assert.deepStrictEqual(await s.service.setSkill('img', false), { ok: true }); assert.deepStrictEqual(s.state.getSkills(), ['alpha']);
  s.setFail('bad'); const r = await s.service.setSkill('bad', true); assert.strictEqual(r.ok, false); assert.deepStrictEqual(s.service.getSkills(), ['alpha']); assert.deepStrictEqual(s.state.getSkills(), ['alpha']);
  assert.match((await s.service.setSkill('wc', true)).error, /is a preset/); assert.match((await s.service.setSkill('ghost', true)).error, /unknown skill/);
});
test('plugins: the sidebar view lists presets first (default on top, radio), skills below, and panels for the active plugins only', async () => {
  const s = serviceSetup(); await s.service.init([]); await s.service.select('wc');
  const v = s.service.view(); assert.deepStrictEqual(v.plugins.map((p) => [p.id, p.kind, p.active]), [['silt', 'preset', false], ['wc', 'preset', true], ['alpha', 'skill', false], ['bad', 'skill', false], ['img', 'skill', false]]);
  assert.deepStrictEqual(v.panels.map((p) => p.id), ['wc']); assert.deepStrictEqual(v.panels[0].input, { label: 'Maps', dir: null });
  await s.service.setSkill('img', true); const w = s.service.view();
  assert.deepStrictEqual(w.panels.map((p) => p.id), ['wc', 'img']); assert.strictEqual(w.plugins.find((p) => p.id === 'img').active, true);
  const img = w.panels[1]; assert.deepStrictEqual([img.input.label, img.executor, img.quickActions], ['Images', { label: 'Converter.exe', extensions: ['exe'], path: null }, [{ id: 'chart', label: 'Chart' }]]);
  assert.deepStrictEqual(img.switches.map((x) => [x.id, x.value]), [['format', 'svg'], ['png', false]]);
});
test('plugins: every active plugin has its own input folder, executable and switches', async () => {
  const s = serviceSetup(); await s.service.init([]); await s.service.select('wc'); await s.service.setSkill('img', true);
  for (const bad of [s.roof, path.join(s.roof, 'x'), s.runtime, path.dirname(s.roof), 'relative']) assert.strictEqual((await s.service.setInputDir('wc', bad)).ok, false, bad);
  assert.deepStrictEqual(await s.service.setInputDir('wc', s.maps), { ok: true }); assert.deepStrictEqual(await s.service.setInputDir('img', s.maps), { ok: true });
  const real = fs.realpathSync(s.maps); assert.strictEqual(s.state.getInputDir('wc'), real); assert.strictEqual(s.state.getInputDir('img'), real);
  assert.deepStrictEqual(s.calls.at(-1).skills[0].inputDir, real); assert.strictEqual(s.calls.at(-1).preset.inputDir, real);
  assert.strictEqual((await s.service.setInputDir('silt', s.maps)).ok, false, 'an inactive plugin is refused'); assert.strictEqual((await s.service.setInputDir('alpha', s.maps)).ok, false);
  assert.strictEqual((await s.service.setExecutorPath('img', path.join(s.maps, 'none.exe'))).ok, false); assert.strictEqual((await s.service.setExecutorPath('wc', s.exe)).ok, false, 'wc has no executor');
  assert.deepStrictEqual(await s.service.setExecutorPath('img', s.exe), { ok: true }); assert.strictEqual(s.calls.at(-1).skills[0].executorPath, fs.realpathSync(s.exe));
  assert.deepStrictEqual(await s.service.setSwitch('img', 'format', 'xpm'), { ok: true }); assert.deepStrictEqual(s.calls.at(-1).skills[0].switches, { format: 'xpm', png: false });
  assert.deepStrictEqual(await s.service.setSwitch('img', 'png', true), { ok: true }); assert.strictEqual(s.state.getSwitches('img').png, true);
  for (const [sw, val] of [['format', 'bmp'], ['format', true], ['nope', true]]) assert.strictEqual((await s.service.setSwitch('img', sw, val)).ok, false, `${sw} ${val}`);
  assert.strictEqual(s.service.getQuickActionPrompt('wc', 'new'), 'Make a map'); assert.strictEqual(s.service.getQuickActionPrompt('img', 'chart'), 'Make a chart');
  assert.strictEqual(s.service.getQuickActionPrompt('img', 'new'), null); assert.strictEqual(s.service.getQuickActionPrompt('alpha', 'x'), null);
  await s.service.setSkill('img', false); assert.strictEqual(s.service.getQuickActionPrompt('img', 'chart'), null, 'a disabled skill has no quick actions');
});
test('plugins: switch prefixes of the preset and all skills are collected in order and the approval note comes from the tool list', async () => {
  const s = serviceSetup(); await s.service.init([]); assert.strictEqual(s.service.getMessagePrefix(), '');
  await s.service.setSkill('img', true); assert.strictEqual(s.service.getMessagePrefix(), '[SVG]\n');
  await s.service.setSwitch('img', 'format', 'xpm'); await s.service.setSwitch('img', 'png', true); assert.strictEqual(s.service.getMessagePrefix(), '[XPM]\n[PNG]\n');
  assert.strictEqual(s.service.approvalNote('img_tool'), 'Runs the converter'); assert.strictEqual(s.service.approvalNote('read_file'), null); assert.strictEqual(s.service.approvalNote('ghost'), null);
  await s.service.setSkill('img', false); assert.strictEqual(s.service.getMessagePrefix(), '');
});

test('plugins: "Paste JSON context" pastes the prompt of the active mode and falls back to the default when it cannot be built', async () => {
  const handlers = {}; const listeners = {}; const pasted = []; const logs = [];
  class C { constructor() { this.sent = []; this.session = { webRequest: { onErrorOccurred() {} } }; } on() {} setWindowOpenHandler() {} loadURL() { return Promise.resolve(); } loadFile() { return Promise.resolve(); } send(...a) { this.sent.push(a); } }
  class V { constructor() { this.webContents = new C(); } setBounds() {} setVisible() {} }
  class W { constructor() { this.contentView = { addChildView() {} }; } on() {} getContentBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; } }
  const ipc = { handle: (c, f) => { handlers[c] = f; }, on: (c, f) => { listeners[c] = f; } };
  let mode = 'plugin';
  const pluginService = { view: () => ({ plugins: [] }), select: async () => ({ ok: true }), setInputDir: async () => ({ ok: true }), getQuickActionPrompt: () => null, buildStarterPrompt: (base) => { if (mode === 'broken') throw new Error('boom'); return `${base}+PLUGIN`; } };
  const views = []; class T extends V { constructor() { super(); views.push(this); } }
  createWindowManager({ electron: { BaseWindow: W, WebContentsView: T, ipcMain: ipc, shell: {} }, ais: [{ id: 'one', name: 'One', url: 'https://one.example', hosts: ['one.example'] }], pluginService, logger: { ...silent, error: (m) => logs.push(m) }, sidebarPreload: '/p.js', sidebarHtml: '/s.html', pagePreload: '/pp.js', bridge: { register() {}, send: async (id, text) => { pasted.push(text); return { ok: true }; } } });
  const sidebar = views[0].webContents;
  listeners['silt:select']({ sender: sidebar }, 'one');
  await listeners['silt:paste-context']({ sender: sidebar });
  assert.ok(pasted[0].endsWith('+PLUGIN') && pasted[0].includes('Here are the actions you can use:'));
  mode = 'broken'; await listeners['silt:paste-context']({ sender: sidebar });
  assert.ok(!pasted[1].endsWith('+PLUGIN') && pasted[1].includes('Here are the actions you can use:')); assert.ok(logs.some((m) => /using the default one/.test(m)));
  assert.ok(typeof handlers['silt:plugins-state'] === 'function');
});

test('plugins: plugin-maker installs only plugins that declare kind and summary, and keeps skills on the safe settings', async () => {
  const { tools } = require('../plugins/plugin-maker/index.js'); const root = tmpDir(); const roof = path.join(root, 'roof'); fs.mkdirSync(roof);
  const install = (id, manifest) => { fs.mkdirSync(path.join(roof, id), { recursive: true }); fs.writeFileSync(path.join(roof, id, 'plugin.json'), JSON.stringify({ id, name: id, ...manifest })); return tools.install_plugin.handler({ pluginId: id }, { roofDir: roof }); };
  for (const [manifest, re] of [[{}, /needs "kind"/], [{ kind: 'x', summary: 's' }, /needs "kind"/], [{ kind: 'skill' }, /needs "summary"/], [{ kind: 'skill', summary: 'a\nb' }, /needs "summary"/], [{ kind: 'skill', summary: 'x'.repeat(141) }, /needs "summary"/],
    [{ kind: 'skill', summary: 's', toolsMode: 'only' }, /a skill cannot use/], [{ kind: 'skill', summary: 's', promptMode: 'replace' }, /a skill cannot use/]]) { const r = await install('bad-one', manifest); assert.ok(!r.ok && re.test(r.error), JSON.stringify(manifest)); }
  assert.ok(!fs.existsSync(path.join(root, 'plugins', 'bad-one')));
  const ok = await install('good-skill', { kind: 'skill', summary: 'Does a thing' }); assert.ok(ok.ok, ok.error); assert.ok(fs.existsSync(path.join(root, 'plugins', 'good-skill', 'plugin.json')));
  assert.ok((await install('good-preset', { kind: 'preset', summary: 'A role', promptMode: 'replace', toolsMode: 'only' })).ok);
  const prompt = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'plugin-maker', 'prompt.md'), 'utf8');
  for (const needle of ['"kind": "skill"', '"summary"', 'preset', 'skill', 'plugin_info', 'plugin_list', 'tool_list', 'radio', 'checkbox', '140', 'lazily', 'requiresApproval']) assert.ok(prompt.includes(needle), needle);
});

test('plugins: the shipped config limits are valid', () => {
  const c = loadConfig().plugins; assert.ok(c.toolTimeoutMs >= 1000 && c.maxPromptChars >= 500 && c.maxQuickActions >= 1);
});
