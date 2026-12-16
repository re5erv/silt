'use strict';
/** Isolation of the contours: roof/ (read-write), the input folder and lib/ (read-only), plugin tools, mode switching. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, tmpDir } = require('./harness');
const { loadConfig } = require('../core/config');
const { createSandbox } = require('../core/mcp/sandbox');
const { createStore } = require('../core/snapshots/store');
const { createAutoSnapshotter } = require('../core/snapshots/auto');
const { createTools } = require('../core/mcp/tools');
const { createProtocolHandler } = require('../core/mcp/protocol');
const { createPluginLoader } = require('../core/plugins/loader');
const { createPluginHost } = require('../core/mcp/plugin-host');
const { isInside, validateInputDir } = require('../core/plugins/contours');

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const BUILTIN = path.join(__dirname, '..', 'core', 'plugins', 'builtin');

function makePlugin(root, id, manifest, files = {}) {
  const dir = path.join(root, id);
  write(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, ...manifest }));
  for (const [rel, text] of Object.entries(files)) write(path.join(dir, rel), text);
}

const DEMO_INDEX = `'use strict';
module.exports = { tools: {
  demo_info: { description: 'Reads a reference from data/.', async handler(args, ctx) { return { ok: true, result: require('fs').readFileSync(require('path').join(ctx.dataDir, 'ref.txt'), 'utf8') + '|' + (args.who || '') }; } },
  demo_strict: { description: 'Needs a number.', inputSchema: { type: 'object', required: ['n'], properties: { n: { type: 'integer' } } }, handler: (args) => ({ ok: true, result: args.n * 2 }) },
  demo_fail: { description: 'Always fails politely.', handler: () => ({ ok: false, error: 'nothing to do here' }) },
  demo_boom: { description: 'Throws.', handler: () => { throw new Error('kaput'); } },
  demo_slow: { description: 'Too slow.', handler: () => new Promise((r) => setTimeout(() => r({ ok: true, result: 'late' }), 300)) },
  demo_write: { description: 'Writes into roof directly.', handler: (args, ctx) => { require('fs').writeFileSync(require('path').join(ctx.roofDir, 'made.txt'), 'x'); return { ok: true, result: 'done' }; } },
} };
`;

/** A complete MCP side: roof, snapshots, base tools, plugin host and the protocol handler (with the silt/setPlugin extension). */
function setup(toolTimeoutMs = 1000) {
  const base = tmpDir();
  const config = JSON.parse(JSON.stringify(loadConfig()));
  config.plugins.toolTimeoutMs = toolTimeoutMs;
  const userDir = path.join(base, 'plugins');
  const builtinDir = path.join(base, 'builtin');
  makePlugin(builtinDir, 'silt', JSON.parse(fs.readFileSync(path.join(BUILTIN, 'silt', 'plugin.json'), 'utf8')));
  makePlugin(userDir, 'demo', { input: { label: 'Maps' }, quickActions: [{ label: 'Hi', prompt: 'hello' }] }, {
    'index.js': DEMO_INDEX, 'lib/tpl/a.txt': 'A', 'lib/tpl/sub/b.txt': 'B', 'lib/one.txt': 'ONE', 'data/ref.txt': 'REF',
  });
  makePlugin(userDir, 'solo', { promptMode: 'replace', toolsMode: 'only' }, { 'prompt.md': 'Solo prompt.', 'index.js': DEMO_INDEX });
  const roofSandbox = createSandbox(path.join(base, 'roof'));
  const runtimeDir = path.join(base, '.silt');
  fs.mkdirSync(runtimeDir, { recursive: true });
  const store = createStore({ roofDir: roofSandbox.root, snapshotsDir: path.join(runtimeDir, 'snapshots'), exclude: config.snapshots.exclude, keep: config.snapshots.keep, maxBytes: config.snapshots.maxBytes });
  const autoSnapshot = createAutoSnapshotter({ store, enabled: true, windowMs: 0 });
  const baseTools = createTools({ sandbox: roofSandbox, config, store, autoSnapshot });
  const loader = createPluginLoader({ builtinDir, userDir, documentsDir: base, limits: config.plugins, logger: silent });
  const host = createPluginHost({ loader, baseTools, roofSandbox, runtimeDir, config, autoSnapshot, logger: silent });
  const handle = createProtocolHandler({ serverInfo: { name: 't', version: '0' }, tools: host.tools, logger: silent, extensions: { 'silt/setPlugin': (p) => host.activate(p || {}) } });
  let id = 0;
  const rpc = async (method, params) => JSON.parse(await handle(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })));
  const call = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); return r.error ? { rpcError: r.error } : { text: r.result.content[0].text, isError: !!r.result.isError }; };
  const names = async () => (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  const setPlugin = async (sel) => rpc('silt/setPlugin', sel);
  const input = path.join(base, 'maps');
  write(path.join(input, 'm1', 'map.txt'), 'MAPDATA');
  write(path.join(input, 'top.txt'), 'TOP');
  return { base, roof: roofSandbox.root, runtimeDir, input, store, call, names, setPlugin, loader, rpc, host };
}
const snapshotOf = (dir) => { const out = {}; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8'); } }; walk(dir); return out; };

test('contours: the default mode offers only SILT\'s own tools (nine, with the meta tools); a plugin adds its own and switching back removes them', async () => {
  const s = setup();
  assert.deepStrictEqual(await s.names(), ['read_file', 'write_file', 'list_files', 'run_command', 'snapshot', 'rollback', 'plugin_list', 'plugin_info', 'tool_list']);
  const r = await s.setPlugin({ id: 'demo', inputDir: s.input });
  assert.strictEqual(r.result.plugin.id, 'demo'); assert.deepStrictEqual(r.result.problems, []);
  const names = await s.names();
  for (const n of ['read_file', 'write_file', 'read_input', 'list_input', 'copy_from_lib', 'demo_info', 'demo_strict']) assert.ok(names.includes(n), n);
  await s.setPlugin({ id: 'silt' });
  assert.ok(!(await s.names()).some((n) => n.startsWith('demo_') || n.endsWith('_input') || n === 'copy_from_lib'));
});
test('contours: toolsMode "only" hides the file tools but keeps snapshot and rollback', async () => {
  const s = setup();
  await s.setPlugin({ id: 'solo' });
  const names = await s.names();
  assert.ok(names.includes('snapshot') && names.includes('rollback') && names.includes('demo_info'));
  for (const n of ['write_file', 'read_file', 'list_files', 'run_command']) assert.ok(!names.includes(n), n);
  assert.match((await s.call('write_file', { path: 'a.txt', content: 'x' })).rpcError.message, /unknown tool/);
});
test('contours: read_input and list_input read the input folder', async () => {
  const s = setup(); await s.setPlugin({ id: 'demo', inputDir: s.input });
  assert.strictEqual((await s.call('read_input', { path: 'm1/map.txt' })).text, 'MAPDATA');
  const list = await s.call('list_input', {});
  assert.match(list.text, /m1\//); assert.match(list.text, /top\.txt/);
  assert.match((await s.call('read_input', { path: 'nope.txt' })).text, /Use list_input/);
});
test('contours: the input folder is read-only and cannot be left through paths or symlinks', async () => {
  const s = setup(); await s.setPlugin({ id: 'demo', inputDir: s.input });
  write(path.join(s.base, 'secret.txt'), 'SECRET');
  const before = snapshotOf(s.input);
  for (const p of ['../secret.txt', path.join(s.base, 'secret.txt'), 'C:\\Windows\\win.ini', 'm1/../../secret.txt']) {
    const r = await s.call('read_input', { path: p });
    assert.ok(r.isError && !/SECRET/.test(r.text), p);
  }
  let linked = true;
  try { fs.symlinkSync(path.join(s.base, 'secret.txt'), path.join(s.input, 'link.txt')); } catch (err) { linked = false; }
  if (linked) { const r = await s.call('read_input', { path: 'link.txt' }); assert.ok(r.isError && !/SECRET/.test(r.text)); fs.unlinkSync(path.join(s.input, 'link.txt')); }
  assert.ok(!(await s.names()).some((n) => /write.*input|input.*write/.test(n)));
  assert.match((await s.call('write_file', { path: '../maps/new.txt', content: 'x' })).text, /leaves the project folder/);
  assert.match((await s.call('write_file', { path: path.join(s.input, 'new.txt'), content: 'x' })).text, /not absolute/);
  assert.deepStrictEqual(snapshotOf(s.input), before);
});
test('contours: without an input folder the tools explain what to do; refused folders are reported', async () => {
  const s = setup();
  const none = await s.setPlugin({ id: 'demo' });
  assert.deepStrictEqual(none.result.problems, []);
  assert.match((await s.call('read_input', { path: 'x' })).text, /Set Input Folder/);
  assert.match((await s.call('list_input', {})).text, /Set Input Folder/);
  const roofAsInput = await s.setPlugin({ id: 'demo', inputDir: s.roof });
  assert.strictEqual(roofAsInput.result.problems.length, 1);
  assert.match((await s.call('read_input', { path: 'x' })).text, /refused/);
});
test('contours: an input folder may not be, contain or lie inside roof/ or the runtime folder', () => {
  const s = setup(); const prot = { roofDir: s.roof, runtimeDir: s.runtimeDir };
  fs.mkdirSync(path.join(s.roof, 'sub'), { recursive: true }); fs.mkdirSync(path.join(s.runtimeDir, 'snapshots'), { recursive: true });
  for (const d of [s.roof, path.join(s.roof, 'sub'), s.base, path.dirname(s.base), s.runtimeDir, path.join(s.runtimeDir, 'snapshots')]) assert.strictEqual(validateInputDir(d, prot).ok, false, d);
  assert.strictEqual(validateInputDir(s.input, prot).ok, true);
  for (const d of ['', 'relative/path', 7, null, path.join(s.base, 'missing'), path.join(s.input, 'top.txt')]) assert.strictEqual(validateInputDir(d, prot).ok, false, String(d));
  assert.ok(isInside('/a/b', '/a/b/c') && isInside('/a/b', '/a/b') && !isInside('/a/b', '/a/bc') && !isInside('/a/b', '/a'));
});
test('contours: copy_from_lib copies files and folders into roof/ and leaves lib/ untouched', async () => {
  const s = setup(); await s.setPlugin({ id: 'demo', inputDir: s.input });
  const libBefore = snapshotOf(path.join(s.loader.get('demo').dir, 'lib'));
  const one = await s.call('copy_from_lib', { from: 'one.txt' });
  assert.match(one.text, /Copied 1 file/); assert.strictEqual(fs.readFileSync(path.join(s.roof, 'one.txt'), 'utf8'), 'ONE');
  const dir = await s.call('copy_from_lib', { from: 'tpl', to: 'game/tpl' });
  assert.match(dir.text, /Copied 2 file/); assert.strictEqual(fs.readFileSync(path.join(s.roof, 'game/tpl/sub/b.txt'), 'utf8'), 'B');
  assert.ok(s.store.latest(), 'a snapshot was taken before the copy');
  assert.deepStrictEqual(snapshotOf(path.join(s.loader.get('demo').dir, 'lib')), libBefore);
});
test('contours: copy_from_lib keeps existing files unless overwrite=true and cannot leave lib/ or roof/', async () => {
  const s = setup(); await s.setPlugin({ id: 'demo' });
  fs.writeFileSync(path.join(s.roof, 'one.txt'), 'MINE');
  const refused = await s.call('copy_from_lib', { from: 'one.txt' });
  assert.ok(refused.isError); assert.match(refused.text, /already exist/); assert.strictEqual(fs.readFileSync(path.join(s.roof, 'one.txt'), 'utf8'), 'MINE');
  assert.match((await s.call('copy_from_lib', { from: 'one.txt', overwrite: true })).text, /Replaced 1/);
  assert.strictEqual(fs.readFileSync(path.join(s.roof, 'one.txt'), 'utf8'), 'ONE');
  for (const args of [{ from: '../index.js' }, { from: '../data/ref.txt' }, { from: 'one.txt', to: '../escaped.txt' }, { from: 'one.txt', to: path.join(s.base, 'abs.txt') }, { from: '.' }, { from: 'missing.txt' }]) {
    const r = await s.call('copy_from_lib', args);
    assert.ok(r.isError, JSON.stringify(args));
  }
  assert.ok(!fs.existsSync(path.join(s.base, 'escaped.txt')) && !fs.existsSync(path.join(s.base, 'abs.txt')) && !fs.existsSync(path.join(s.roof, 'index.js')));
});
test('contours: plugin tools get the contour paths, take free-form or schema-checked arguments and run behind a snapshot', async () => {
  const s = setup(); await s.setPlugin({ id: 'demo', inputDir: s.input });
  assert.strictEqual((await s.call('demo_info', { who: 'me', anything: 1 })).text, 'REF|me');
  assert.strictEqual((await s.call('demo_strict', { n: 21 })).text, '42');
  assert.match((await s.call('demo_strict', { n: 'x' })).text, /must be an integer/);
  assert.match((await s.call('demo_strict', { n: 1, extra: 1 })).text, /unknown argument/);
  await s.call('demo_write', {});
  assert.strictEqual(fs.readFileSync(path.join(s.roof, 'made.txt'), 'utf8'), 'x'); assert.ok(s.store.latest());
});
test('contours: plugin failures and timeouts reach the AI as clear errors, never as crashes', async () => {
  const s = setup(50); await s.setPlugin({ id: 'demo' });
  const fail = await s.call('demo_fail', {}); assert.ok(fail.isError); assert.match(fail.text, /nothing to do here/);
  const boom = await s.call('demo_boom', {}); assert.ok(boom.isError); assert.match(boom.text, /plugin "demo": kaput/); assert.doesNotMatch(boom.text, /bug in SILT/);
  const slow = await s.call('demo_slow', {}); assert.ok(slow.isError); assert.match(slow.text, /tool "demo_slow" did not finish within 50 ms/);
});
test('contours: a plugin that breaks the contract is not activated and the previous mode stays', async () => {
  const s = setup();
  const userDir = path.join(s.base, 'plugins');
  makePlugin(userDir, 'clash', {}, { 'index.js': "module.exports = { tools: { write_file: { description: 'x', handler: () => ({ ok: true, result: 'x' }) } } };" });
  makePlugin(userDir, 'syntax', {}, { 'index.js': 'module.exports = {{{' });
  makePlugin(userDir, 'shape', {}, { 'index.js': "module.exports = { tools: { Bad_Name: { description: 'x', handler() {} } } };" });
  s.loader.scan();
  await s.setPlugin({ id: 'demo' });
  for (const [id, re] of [['clash', /belongs to SILT/], ['syntax', /cannot be loaded/], ['shape', /lowercase/], ['ghost', /unknown plugin/]]) {
    const r = await s.setPlugin({ id });
    assert.ok(r.error && re.test(r.error.message), `${id}: ${JSON.stringify(r)}`);
    assert.strictEqual(s.host.activeId(), 'demo');
  }
  assert.ok((await s.names()).includes('demo_info'));
});
