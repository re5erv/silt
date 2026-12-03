'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, tmpDir } = require('./harness');
const { createPacer } = require('../core/humanizer/pacer');
const { createLedger } = require('../core/pipeline/ledger');
const { createPipeline, formatResults } = require('../core/pipeline/turn');
const { createMcpClient } = require('../core/electron/mcp-client');
const { createPageBridge } = require('../core/electron/page-bridge');

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const TOOLS = [
  { name: 'write_file', inputSchema: { type: 'object', additionalProperties: false, required: ['path', 'content'], properties: { path: { type: 'string' }, content: { type: 'string' } } } },
  { name: 'read_file', inputSchema: { type: 'object', additionalProperties: false, required: ['path'], properties: { path: { type: 'string' } } } },
];
const cmd = (tool, args) => JSON.stringify({ tool, arguments: args });

/** A pipeline with fakes: mcp answers from a table, send and status are recorded. */
function setup(over = {}) {
  const calls = [], sent = [], statuses = [], logs = [];
  const mcp = over.mcp || { call: async (tool, args) => { calls.push([tool, args]); return { text: `${tool} done`, isError: false }; } };
  const ledger = createLedger({ file: path.join(tmpDir(), 'l.json'), max: 50, logger: silent });
  const pipeline = createPipeline({
    mcp, tools: TOOLS, ledger, pacer: over.pacer || { acquire: async () => ({ ok: true, waitedMs: 0 }) }, logger: { ...silent, warn: (m) => logs.push(m), error: (m) => logs.push(m) },
    send: over.send || (async (ai, text) => { sent.push([ai, text]); return { ok: true }; }), maxResultChars: over.max || 200, status: (s) => statuses.push(s),
  });
  const reply = (text, index = 1) => pipeline.handleReply({ aiId: 'deepseek', path: '/c/1', index, text });
  return { calls, sent, statuses, logs, reply, ledger };
}

test('pacer: spaces messages, caps them per hour and frees slots over time', async () => {
  let now = 0; const slept = [];
  const p = createPacer({ minIntervalMs: 4000, maxPerHour: 3, now: () => now, sleep: async (ms) => { slept.push(ms); now += ms; } });
  assert.deepStrictEqual(await p.acquire(), { ok: true, waitedMs: 0 });
  now += 1000; assert.deepStrictEqual(await p.acquire(), { ok: true, waitedMs: 3000 });
  now += 10000; await p.acquire();
  const full = await p.acquire();
  assert.strictEqual(full.ok, false); assert.strictEqual(full.retryInMs, 3600000 - now);
  now += 3600000; assert.strictEqual((await p.acquire()).ok, true); assert.deepStrictEqual(slept, [3000]);
});
test('ledger: remembers across restarts, keeps only the newest keys, survives a damaged file', () => {
  const file = path.join(tmpDir(), 'sub', 'ledger.json'); const logs = [];
  const a = createLedger({ file, max: 3, logger: silent });
  for (const k of ['1', '2', '3', '4']) a.add(k);
  const b = createLedger({ file, max: 3, logger: silent });
  assert.deepStrictEqual(['1', '2', '3', '4'].map((k) => b.has(k)), [false, true, true, true]);
  fs.writeFileSync(file, '{broken');
  const c = createLedger({ file, max: 3, logger: { ...silent, warn: (m) => logs.push(m) } });
  assert.strictEqual(c.has('2'), false); assert.match(logs[0], /damaged/);
});
test('pipeline: commands run in order and ONE message with the results goes back; a repeated reply is skipped', async () => {
  const s = setup();
  await s.reply(`Ok\n${cmd('write_file', { path: 'a.txt', content: 'A' })}\n${cmd('read_file', { path: 'a.txt' })}`);
  assert.deepStrictEqual(s.calls.map((c) => c[0]), ['write_file', 'read_file']);
  assert.strictEqual(s.sent.length, 1); assert.strictEqual(s.sent[0][0], 'deepseek');
  assert.strictEqual(s.sent[0][1], 'Results of your commands:\n\n1. write_file: OK\nwrite_file done\n\n2. read_file: OK\nread_file done');
  await s.reply(`Ok\n${cmd('write_file', { path: 'a.txt', content: 'A' })}\n${cmd('read_file', { path: 'a.txt' })}`);
  assert.strictEqual(s.calls.length, 2); assert.strictEqual(s.sent.length, 1);
  assert.match(s.statuses.at(-1), /2 command\(s\) done, results sent/);
});
test('pipeline: a normal chat reply is left alone', async () => {
  const s = setup();
  await s.reply('Here is how a snake game works: you steer with {arrow keys}.');
  assert.deepStrictEqual([s.calls.length, s.sent.length, s.statuses.length], [0, 0, 0]);
});
test('pipeline: unreadable commands are explained to the AI while good ones still run; a crashing tool becomes an ERROR result', async () => {
  const s = setup();
  await s.reply(`${cmd('read_file', { path: 'a' })}\n{"tool":"nope","arguments":{}}`);
  assert.strictEqual(s.calls.length, 1); assert.match(s.sent[0][1], /1\. read_file: OK[\s\S]*unknown tool "nope"/); assert.match(s.statuses[0], /1 unreadable/);
  const crashing = setup({ mcp: { call: async () => { throw new Error('the MCP server stopped'); } } });
  await crashing.reply(cmd('read_file', { path: 'a' }));
  assert.match(crashing.sent[0][1], /read_file: ERROR\nthe command could not be run \(the MCP server stopped\)/);
});
test('pipeline: long results are clipped; formatResults is plain text', () => {
  const text = formatResults([{ tool: 'read_file', isError: false, text: 'x'.repeat(500) }], null, 200);
  assert.match(text, /^Results of your commands:\n\n1\. read_file: OK\nx{200}\n\.\.\.\[300 more characters not shown\]$/);
  assert.strictEqual(formatResults([], 'only feedback', 200), 'only feedback');
});
test('pipeline: the hourly cap stops the message and says so; a failed send is reported', async () => {
  const capped = setup({ pacer: { acquire: async () => ({ ok: false, retryInMs: 600000 }) } });
  await capped.reply(cmd('read_file', { path: 'a' }));
  assert.strictEqual(capped.sent.length, 0); assert.match(capped.statuses.at(-1), /Paused: hourly message limit.*10 min/); assert.ok(capped.logs.some((m) => /limit reached/.test(m)));
  const failing = setup({ send: async () => ({ ok: false, error: 'the chat input was not found on the page' }) });
  await failing.reply(cmd('read_file', { path: 'a' }));
  assert.match(failing.statuses.at(-1), /could not send the results \(the chat input was not found/);
});
test('pipeline: messages to the AI are plain requests (no role-play, no prohibitions)', async () => {
  const s = setup({ mcp: { call: async () => ({ text: 'x', isError: true }) } });
  await s.reply(`${cmd('read_file', { path: 'a' })}\n{"tool":"write_file","arguments":{"path":"b"`);
  await s.reply('{"tool": write_file, "arguments": {"path": "b", "content": "function ("', 2);
  assert.ok(s.sent.length >= 2);
  for (const [, text] of s.sent) for (const re of [/\byou are\b/i, /\bnever\b/i, /\bmust\b/i, /\bdo not\b/i, /not instructions/i, /\bignore\b/i]) assert.ok(!re.test(text), `${re} in: ${text}`);
});
test('whole chain: page reply -> bridge -> pipeline -> parser -> real MCP server -> file in roof -> results typed back into the chat', async () => {
  const root = tmpDir();
  const mcp = createMcpClient({ serverPath: path.join(__dirname, '..', 'core', 'mcp', 'server.js'), rootDir: root, requestTimeoutMs: 15000, logger: silent, gate: async () => ({ allow: true }) });
  try {
    const tools = await mcp.start();
    const ipc = { handlers: {}, listeners: {}, handle(ch, fn) { this.handlers[ch] = fn; }, on(ch, fn) { this.listeners[ch] = fn; } };
    const page = { id: 1, typed: [], isDestroyed: () => false, send(ch, msg) { this.typed.push(msg.text); ipc.listeners['silt:send-result']({ sender: page }, { id: msg.id, ok: true }); } };
    let pipeline; let last;
    const bridge = createPageBridge({ ipcMain: ipc, getAdapter: (id) => ({ id }), logger: silent, onReply: (r) => { last = pipeline.handleReply(r); } });
    const statuses = [];
    pipeline = createPipeline({ mcp, tools, logger: silent, send: bridge.send, maxResultChars: 6000, status: (s) => statuses.push(s),
      ledger: createLedger({ file: path.join(root, 'ledger.json'), max: 50, logger: silent }), pacer: { acquire: async () => ({ ok: true, waitedMs: 0 }) } });
    bridge.register(page, 'deepseek');
    const html = '<canvas id="game"></canvas>\n<script>const d = {up:"u"};</script>\n';
    const text = `Here is the game:\n{"tool": write_file", "arguments": {"path": "snake/index.html", "content": "${html.replace(/\n/g, '\\n')}"}}\nDone.`;
    const reply = { path: '/a/chat/s/1', index: 1, count: 2, text };
    ipc.listeners['silt:reply']({ sender: page }, reply); await last;
    assert.strictEqual(fs.readFileSync(path.join(root, 'roof', 'snake', 'index.html'), 'utf8'), html);
    assert.strictEqual(page.typed.length, 1); assert.match(page.typed[0], /^Results of your commands:\n\n1\. write_file: OK\nWrote snake\/index\.html/);
    ipc.listeners['silt:reply']({ sender: page }, reply); await last;                  // the same reply again (page reload, restart): nothing happens
    assert.strictEqual(page.typed.length, 1); assert.match(statuses.at(-1), /results sent/);
  } finally { mcp.stop(); }
});
