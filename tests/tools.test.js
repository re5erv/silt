'use strict';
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

const silent = { debug() {}, info() {}, warn() {}, error() {} };

/** Builds the tools and a call(name, args) helper that goes through the real protocol handler. */
function setup(patch = (c) => c) {
  const base = tmpDir(); const config = patch(JSON.parse(JSON.stringify(loadConfig())));
  const sandbox = createSandbox(path.join(base, 'roof'));
  const store = createStore({ roofDir: sandbox.root, snapshotsDir: path.join(base, 'snaps'), exclude: config.snapshots.exclude, keep: config.snapshots.keep, maxBytes: config.snapshots.maxBytes });
  const autoSnapshot = createAutoSnapshotter({ store, enabled: config.snapshots.autoBeforeChange, windowMs: config.snapshots.autoWindowMs });
  const tools = createTools({ sandbox, config, store, autoSnapshot });
  const handle = createProtocolHandler({ serverInfo: { name: 't', version: '0' }, tools, logger: silent });
  let id = 0;
  const call = async (name, args) => {
    const res = JSON.parse(await handle(JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })));
    return res.error ? { rpcError: res.error } : { text: res.result.content[0].text, isError: !!res.result.isError };
  };
  return { sandbox, store, call, root: sandbox.root };
}
const file = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('tools: write_file creates folders and reports a passing syntax check', async () => {
  const { call, root } = setup();
  const r = await call('write_file', { path: 'snake/game.js', content: 'const a = 1;\nconsole.log(a);\n' });
  assert.strictEqual(r.isError, false); assert.match(r.text, /Wrote snake\/game\.js/); assert.match(r.text, /syntax OK/);
  assert.strictEqual(file(root, 'snake/game.js'), 'const a = 1;\nconsole.log(a);\n');
});
test('tools: any file type can be written (py, html, bat, txt)', async () => {
  const { call, root } = setup();
  for (const [p, c] of [['a.py', 'print(1)\n'], ['i.html', '<p class="x">hi</p>'], ['run.bat', '@echo off\r\n'], ['n.txt', 'text']]) {
    assert.strictEqual((await call('write_file', { path: p, content: c })).isError, false, p);
    assert.strictEqual(file(root, p), c);
  }
});
test('tools: a broken file is written but reported loudly', async () => {
  const { call, root } = setup();
  const js = await call('write_file', { path: 'bad.js', content: 'function (' });
  assert.match(js.text, /CHECK FAILED/); assert.ok(fs.existsSync(path.join(root, 'bad.js')));
  assert.match((await call('write_file', { path: 'bad.json', content: '{"a":' })).text, /CHECK FAILED/);
  assert.match((await call('write_file', { path: 'ok.json', content: '{"a":1}' })).text, /valid JSON/);
});
test('tools: empty content is rejected unless allowEmpty is set', async () => {
  const { call, root } = setup();
  const r = await call('write_file', { path: 'a.txt', content: '' });
  assert.strictEqual(r.isError, true); assert.match(r.text, /empty/); assert.ok(!fs.existsSync(path.join(root, 'a.txt')));
  assert.strictEqual((await call('write_file', { path: 'a.txt', content: '', allowEmpty: true })).isError, false);
  assert.strictEqual(fs.statSync(path.join(root, 'a.txt')).size, 0);
});
test('tools: append builds a long file in parts and skips the check until asked', async () => {
  const { call, root } = setup();
  await call('write_file', { path: 'big.js', content: 'function f() {\n' });
  const mid = await call('write_file', { path: 'big.js', content: '  return 1;\n', append: true });
  assert.match(mid.text, /Appended/); assert.ok(!/Check/i.test(mid.text));
  const end = await call('write_file', { path: 'big.js', content: '}\n', append: true, check: true });
  assert.match(end.text, /syntax OK/); assert.strictEqual(file(root, 'big.js'), 'function f() {\n  return 1;\n}\n');
});
test('tools: size limits give a hint', async () => {
  const { call } = setup((c) => { c.limits.maxWriteBytes = 2048; c.limits.maxFileBytes = 3000; return c; });
  assert.match((await call('write_file', { path: 'a.txt', content: 'x'.repeat(2049) })).text, /append=true/);
  await call('write_file', { path: 'b.txt', content: 'x'.repeat(2000) });
  assert.match((await call('write_file', { path: 'b.txt', content: 'x'.repeat(1500), append: true })).text, /limit is 3000/);
});
test('tools: paths outside the folder are refused by every file tool', async () => {
  const { call } = setup();
  for (const [name, args] of [['write_file', { path: '../x.txt', content: 'x' }], ['read_file', { path: '/etc/passwd' }], ['list_files', { dir: '..' }]]) {
    const r = await call(name, args);
    assert.strictEqual(r.isError, true, name); assert.match(r.text, /project folder|relative/);
  }
});
test('tools: read_file reads whole files, line ranges, and refuses binary and folders', async () => {
  const { call, root } = setup();
  await call('write_file', { path: 'l.txt', content: 'one\ntwo\nthree\nfour' });
  assert.strictEqual((await call('read_file', { path: 'l.txt' })).text, 'one\ntwo\nthree\nfour');
  assert.strictEqual((await call('read_file', { path: 'l.txt', startLine: 2, endLine: 3 })).text, '2: two\n3: three');
  assert.match((await call('read_file', { path: 'l.txt', startLine: 99 })).text, /past the end/);
  fs.writeFileSync(path.join(root, 'b.bin'), Buffer.from([1, 0, 2]));
  assert.match((await call('read_file', { path: 'b.bin' })).text, /binary/);
  assert.match((await call('read_file', { path: '.' })).text, /folder/);
  assert.match((await call('read_file', { path: 'nope.txt' })).text, /does not exist/);
});
test('tools: read_file marks a truncated read', async () => {
  const { call } = setup((c) => { c.limits.maxReadBytes = 1024; return c; });
  await call('write_file', { path: 'big.txt', content: 'y'.repeat(5000) });
  assert.match((await call('read_file', { path: 'big.txt' })).text, /file continues: showing the first 1024 of 5000 bytes/);
});
test('tools: list_files shows a tree, skips excluded folders and cuts long lists', async () => {
  const { call, root } = setup((c) => { c.limits.maxListEntries = 10; return c; });
  assert.strictEqual((await call('list_files', {})).text, '(empty)');
  await call('write_file', { path: 'src/a.js', content: 'let a;' });
  fs.mkdirSync(path.join(root, 'node_modules', 'p'), { recursive: true }); fs.writeFileSync(path.join(root, 'node_modules', 'p', 'i.js'), 'x');
  const out = (await call('list_files', {})).text;
  assert.match(out, /src\/\n {2}a\.js {2}\(6 bytes\)/); assert.match(out, /node_modules\/ {2}\(not listed\)/); assert.ok(!out.includes('i.js'));
  for (let i = 0; i < 15; i++) fs.writeFileSync(path.join(root, `f${i}.txt`), 'x');
  assert.match((await call('list_files', {})).text, /list cut at 10 entries/);
  assert.match((await call('list_files', { dir: 'a.txt' })).text, /does not exist/);
});
test('tools: bad arguments give clear errors', async () => {
  const { call } = setup();
  assert.match((await call('write_file', { path: 'a' })).text, /missing required argument "content"/);
  assert.match((await call('write_file', { path: 'a', content: 1 })).text, /must be a string/);
  assert.match((await call('write_file', { path: 'a', content: 'x', mode: 'w' })).text, /unknown argument "mode"/);
  assert.match((await call('list_files', { depth: 99 })).text, /at most 8/);
  assert.ok((await call('nope', {})).rpcError.message.includes('unknown tool'));
});
test('tools: run_command returns exit code and output, and a timeout stops the process', async () => {
  const { call } = setup();
  const ok = await call('run_command', { command: 'node -e "console.log(40+2)"' });
  assert.match(ok.text, /exit code 0/); assert.match(ok.text, /42/);
  assert.match((await call('run_command', { command: 'node -e "process.stderr.write(\'bad\'); process.exit(3)"' })).text, /exit code 3[\s\S]*bad/);
  const t0 = Date.now();
  const slow = await call('run_command', { command: 'node -e "setTimeout(() => {}, 60000)"', timeoutMs: 1000 });
  assert.match(slow.text, /TIMED OUT/); assert.ok(Date.now() - t0 < 10000);
});
test('tools: command output is capped and commands can be switched off', async () => {
  const { call } = setup((c) => { c.limits.maxOutputBytes = 1024; return c; });
  assert.match((await call('run_command', { command: 'node -e "console.log(\'z\'.repeat(5000))"' })).text, /more bytes not shown/);
  const off = setup((c) => { c.commands.enabled = false; return c; });
  assert.match((await off.call('run_command', { command: 'node -v' })).text, /switched off/);
});
test('tools: run_command runs inside the project folder', async () => {
  const { call, root } = setup();
  const r = await call('run_command', { command: 'node -e "require(\'fs\').writeFileSync(\'made.txt\', \'hi\')"' });
  assert.match(r.text, /exit code 0/); assert.strictEqual(file(root, 'made.txt'), 'hi');
});
test('tools: snapshot and rollback undo a bad change', async () => {
  const { call, root } = setup();
  await call('write_file', { path: 'game.js', content: 'let score = 0;\n' });
  const snap = await call('snapshot', { label: 'works' });
  assert.match(snap.text, /Snapshot saved: s\d{17}/);
  await call('write_file', { path: 'game.js', content: 'broken(' }); await call('write_file', { path: 'extra.js', content: 'let z;' });
  const back = await call('rollback', {});
  assert.match(back.text, /Rolled back to s\d{17}/);
  assert.strictEqual(file(root, 'game.js'), 'let score = 0;\n'); assert.ok(!fs.existsSync(path.join(root, 'extra.js')));
  assert.match((await call('rollback', {})).text, /Rolled back/);                     // idempotent: still the same snapshot
  assert.match((await call('rollback', { id: 'zzz' })).text, /not a snapshot id/);
});
test('tools: the first change of a burst is snapshotted automatically', async () => {
  const { call, store } = setup();
  await call('write_file', { path: 'a.txt', content: '1' }); await call('write_file', { path: 'a.txt', content: '2' }); await call('run_command', { command: 'node -v' });
  assert.strictEqual(store.list().filter((m) => m.kind === 'auto').length, 1);
  assert.match((await setup().call('rollback', {})).text, /no snapshot to roll back/);
});
