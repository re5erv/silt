'use strict';
const assert = require('assert');
const { test } = require('./harness');
const { createProtocolHandler, CODES } = require('../core/mcp/protocol');
const { ToolError } = require('../core/mcp/errors');

const errors = [];
const logger = { debug() {}, info() {}, warn() {}, error: (...a) => errors.push(a) };
const tools = [
  { name: 'echo', description: 'e', inputSchema: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } }, handler: (a) => a.text },
  { name: 'refuse', description: 'r', inputSchema: { type: 'object', additionalProperties: false, properties: {} }, handler: () => { throw new ToolError('not today'); } },
  { name: 'crash', description: 'c', inputSchema: { type: 'object', additionalProperties: false, properties: {} }, handler: () => { throw new TypeError('oops'); } },
];
const handle = createProtocolHandler({ serverInfo: { name: 'x', version: '1' }, tools, logger });
const send = async (m) => { const r = await handle(typeof m === 'string' ? m : JSON.stringify(m)); return r === null ? null : JSON.parse(r); };

test('protocol: initialize echoes the protocol version and announces tools', async () => {
  const r = await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.strictEqual(r.result.protocolVersion, '2025-03-26'); assert.deepStrictEqual(r.result.capabilities, { tools: {} }); assert.strictEqual(r.result.serverInfo.name, 'x');
});
test('protocol: tools/list exposes name, description and schema only', async () => {
  const r = await send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepStrictEqual(r.result.tools.map((t) => Object.keys(t).sort().join()), ['description,inputSchema,name', 'description,inputSchema,name', 'description,inputSchema,name']);
});
test('protocol: a successful call, a ToolError and a crash', async () => {
  assert.deepStrictEqual((await send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } })).result, { content: [{ type: 'text', text: 'hi' }] });
  const refused = (await send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'refuse' } })).result;
  assert.strictEqual(refused.isError, true); assert.strictEqual(refused.content[0].text, 'refuse: not today');
  const crashed = (await send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'crash' } })).result;
  assert.strictEqual(crashed.isError, true); assert.match(crashed.content[0].text, /bug in SILT/); assert.strictEqual(errors.length, 1);
});
test('protocol: invalid input produces the right JSON-RPC errors', async () => {
  assert.strictEqual((await send('{broken')).error.code, CODES.parse);
  assert.strictEqual((await send({ id: 1, method: 'x' })).error.code, CODES.invalidRequest);
  assert.strictEqual((await send({ jsonrpc: '2.0', id: 1, method: 'nope' })).error.code, CODES.methodNotFound);
  assert.strictEqual((await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {} })).error.code, CODES.invalidParams);
  assert.strictEqual((await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ghost' } })).error.code, CODES.invalidParams);
});
test('protocol: notifications and ping', async () => {
  assert.strictEqual(await send({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.strictEqual(await send({ jsonrpc: '2.0', method: 'whatever' }), null);
  assert.deepStrictEqual((await send({ jsonrpc: '2.0', id: 9, method: 'ping' })).result, {});
});
