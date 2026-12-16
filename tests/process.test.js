'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, tmpDir } = require('./harness');
const { createMcpClient } = require('../core/electron/mcp-client');
const { createGate } = require('../core/electron/approvals');

const SERVER = path.join(__dirname, '..', 'core', 'mcp', 'server.js');
const silent = { debug() {}, info() {}, warn() {}, error() {} };
const allowAll = async () => ({ allow: true });
const EXPECTED = ['list_files', 'plugin_info', 'plugin_list', 'read_file', 'rollback', 'run_command', 'snapshot', 'tool_list', 'write_file'];

test('process: the real MCP server starts, lists its nine base tools (six file/safety tools and three meta tools) and works over stdio', async () => {
  const root = tmpDir();
  const mcp = createMcpClient({ serverPath: SERVER, rootDir: root, requestTimeoutMs: 15000, logger: silent, gate: allowAll });
  try {
    const listed = await mcp.start();
    assert.deepStrictEqual(listed.map((t) => t.name).sort(), EXPECTED);
    assert.ok(listed.every((t) => t.inputSchema && t.inputSchema.properties), 'the parser needs the input schemas');
    assert.match((await mcp.call('write_file', { path: 'a/b.txt', content: 'hello' })).text, /Wrote a\/b\.txt/);
    assert.strictEqual((await mcp.call('read_file', { path: 'a/b.txt' })).text, 'hello');
    assert.strictEqual(fs.readFileSync(path.join(root, 'roof', 'a', 'b.txt'), 'utf8'), 'hello');
    assert.ok(fs.readdirSync(path.join(root, '.silt', 'snapshots')).length >= 1, 'the first change was snapshotted');
    const bad = await mcp.call('read_file', { path: '../../etc/passwd' });
    assert.strictEqual(bad.isError, true);
  } finally { mcp.stop(); }
});
test('process: the approval gate runs before the server and can say no', async () => {
  const root = tmpDir(); const asked = [];
  const gate = async (tool, args) => { asked.push(tool); return tool === 'run_command' ? { allow: false, reason: 'The user denied this command.' } : { allow: true }; };
  const mcp = createMcpClient({ serverPath: SERVER, rootDir: root, requestTimeoutMs: 15000, logger: silent, gate });
  try {
    await mcp.start();
    const r = await mcp.call('run_command', { command: 'node -e "require(\'fs\').writeFileSync(\'x.txt\',\'1\')"' });
    assert.strictEqual(r.isError, true); assert.match(r.text, /denied/);
    assert.ok(!fs.existsSync(path.join(root, 'roof', 'x.txt')));
    assert.deepStrictEqual(asked, ['run_command']);
  } finally { mcp.stop(); }
});
test('process: the real gate asks for commands, not for file tools, and lets safe prefixes through', async () => {
  let dialogs = 0; let answer = 0;
  const dialog = { showMessageBox: async () => { dialogs++; return { response: answer }; } };
  const gate = createGate({ dialog, getWindow: () => null, autoAllow: ['node --check', 'npm test'] });
  assert.deepStrictEqual(await gate('write_file', { path: 'a', content: 'b' }), { allow: true });
  assert.deepStrictEqual(await gate('run_command', { command: 'npm test' }), { allow: true });
  assert.deepStrictEqual(await gate('run_command', { command: 'node --check app.js' }), { allow: true });
  assert.strictEqual(dialogs, 0);
  assert.deepStrictEqual(await gate('run_command', { command: 'node app.js' }), { allow: true });
  assert.strictEqual(dialogs, 1);
  answer = 1;
  assert.strictEqual((await gate('run_command', { command: 'npm test && del *' })).allow, false);
  assert.strictEqual(dialogs, 2);
});
test('process: after stop the client refuses calls with a clear error', async () => {
  const mcp = createMcpClient({ serverPath: SERVER, rootDir: tmpDir(), requestTimeoutMs: 15000, logger: silent, gate: allowAll });
  await mcp.start(); mcp.stop();
  await new Promise((r) => setTimeout(r, 500));
  await assert.rejects(() => mcp.call('list_files', {}), /not running|stopped/);
});
test('process: a server that never answers makes start() fail instead of hanging', async () => {
  const script = path.join(tmpDir(), 'mute.js'); fs.writeFileSync(script, "process.stdin.resume(); console.log('garbage');");
  const mcp = createMcpClient({ serverPath: script, rootDir: tmpDir(), requestTimeoutMs: 400, logger: silent, gate: allowAll });
  try { await assert.rejects(() => mcp.start(), /did not answer "initialize"/); } finally { mcp.stop(); }
});
test('process: a missing SILT_ROOT makes the server exit with an error', async () => {
  const { spawnSync } = require('child_process');
  const env = { ...process.env }; delete env.SILT_ROOT;
  const r = spawnSync(process.execPath, [SERVER], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 2); assert.match(r.stderr, /SILT_ROOT/);
});
test('process: the real MCP server switches plugins over stdio (plugin tool, read_input, copy_from_lib) and keeps the AI inside roof/', async () => {
  const root = tmpDir(); const maps = path.join(tmpDir(), 'maps');
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const dir = path.join(root, 'plugins', 'demo');
  put(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'demo', name: 'Demo', input: { label: 'Maps' } }));
  put(path.join(dir, 'index.js'), "module.exports = { tools: { demo_ping: { description: 'Ping.', handler: (a, ctx) => ({ ok: true, result: 'pong ' + require('path').basename(ctx.inputDir) }) } } };");
  put(path.join(dir, 'lib', 'tpl.txt'), 'TEMPLATE'); put(path.join(maps, 'm.txt'), 'MAP');
  const mcp = createMcpClient({ serverPath: SERVER, rootDir: root, requestTimeoutMs: 15000, logger: silent, gate: allowAll });
  try {
    await mcp.start();
    const r = await mcp.setPlugin({ id: 'demo', inputDir: maps });
    assert.deepStrictEqual(r.tools.map((t) => t.name).sort(), ['copy_from_lib', 'demo_ping', 'list_files', 'list_input', 'plugin_info', 'plugin_list', 'read_file', 'read_input', 'rollback', 'run_command', 'snapshot', 'tool_list', 'write_file']);
    assert.strictEqual((await mcp.call('demo_ping', {})).text, 'pong maps');
    assert.strictEqual((await mcp.call('read_input', { path: 'm.txt' })).text, 'MAP');
    assert.match((await mcp.call('copy_from_lib', { from: 'tpl.txt' })).text, /Copied 1 file/);
    assert.strictEqual(fs.readFileSync(path.join(root, 'roof', 'tpl.txt'), 'utf8'), 'TEMPLATE');
    assert.strictEqual((await mcp.call('read_input', { path: '../x' })).isError, true);
    await assert.rejects(() => mcp.setPlugin({ id: 'ghost' }), /unknown plugin/);
    assert.strictEqual((await mcp.call('demo_ping', {})).isError, false, 'a failed switch keeps the previous mode');
    assert.deepStrictEqual((await mcp.setPlugin({ id: 'silt' })).tools.map((t) => t.name).sort(), EXPECTED);
  } finally { mcp.stop(); }
});
