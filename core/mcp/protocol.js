'use strict';
/**
 * @module mcp/protocol
 * The JSON-RPC 2.0 side of the SILT MCP server: the subset of the Model Context Protocol that a tool server
 * needs (initialize, ping, tools/list, tools/call). Messages are single JSON lines. No I/O happens here.
 */
const { validateArgs } = require('./schema');
const { ToolError } = require('./errors');

const SUPPORTED_PROTOCOL = '2024-11-05';
const CODES = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603 };

/**
 * Creates a handler for incoming protocol lines.
 * @param {{serverInfo: {name: string, version: string}, tools: import('./tools').ToolDefinition[] | (() => import('./tools').ToolDefinition[]),
 *          extensions?: Record<string, (params: any) => Promise<object>|object>, logger: import('../logger').Logger}} options
 *   tools may be a function so the list can change at runtime (plugin switch); extensions are extra "silt/..." methods that only the host app calls.
 * @returns {(line: string) => Promise<string|null>} Resolves to the response line, or null when nothing must be sent.
 */
function createProtocolHandler({ serverInfo, tools, extensions = {}, logger }) {
  const getTools = typeof tools === 'function' ? tools : () => tools;
  const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
  const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  const toolText = (text, isError) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });

  async function callTool(params) {
    if (!params || typeof params.name !== 'string') return { error: [CODES.invalidParams, 'tools/call needs a tool name'] };
    const list = getTools();
    const tool = list.find((t) => t.name === params.name);
    if (!tool) return { error: [CODES.invalidParams, `unknown tool "${params.name}" (available: ${list.map((t) => t.name).join(', ')})`] };
    const checked = validateArgs(tool.inputSchema, params.arguments);
    if (!checked.ok) return { result: toolText(`${tool.name}: ${checked.error}`, true) };
    try {
      return { result: toolText(String(await tool.handler(checked.value)), false) };
    } catch (err) {
      if (err instanceof ToolError) return { result: toolText(`${tool.name}: ${err.message}`, true) };
      logger.error(`tool ${tool.name} crashed`, err);
      return { result: toolText(`${tool.name}: internal error (${err.message}). This is a bug in SILT, not in your request.`, true) };
    }
  }

  async function handle(msg) {
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return msg && msg.id !== undefined ? fail(msg.id, CODES.invalidRequest, 'not a JSON-RPC 2.0 request') : null;
    const notification = msg.id === undefined;
    switch (msg.method) {
      case 'initialize':
        return ok(msg.id, { protocolVersion: (msg.params && msg.params.protocolVersion) || SUPPORTED_PROTOCOL, capabilities: { tools: {} }, serverInfo });
      case 'ping':
        return notification ? null : ok(msg.id, {});
      case 'tools/list':
        return ok(msg.id, { tools: getTools().map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
      case 'tools/call': {
        const r = await callTool(msg.params);
        if (notification) return null;
        return r.error ? fail(msg.id, r.error[0], r.error[1]) : ok(msg.id, r.result);
      }
      default:
        if (!notification && Object.prototype.hasOwnProperty.call(extensions, msg.method)) {
          try { return ok(msg.id, await extensions[msg.method](msg.params)); } catch (err) { return fail(msg.id, CODES.internal, err.message); }
        }
        if (notification) return null;                        // notifications such as notifications/initialized need no answer
        return fail(msg.id, CODES.methodNotFound, `method "${msg.method}" is not supported`);
    }
  }

  return async function handleLine(line) {
    let msg;
    try { msg = JSON.parse(line); } catch (err) { return JSON.stringify(fail(null, CODES.parse, `invalid JSON: ${err.message}`)); }
    try {
      const res = await handle(msg);
      return res ? JSON.stringify(res) : null;
    } catch (err) {
      logger.error('protocol handler crashed', err);
      return JSON.stringify(fail(msg && msg.id !== undefined ? msg.id : null, CODES.internal, `internal error: ${err.message}`));
    }
  };
}

module.exports = { createProtocolHandler, CODES };
