'use strict';
/**
 * @module electron/mcp-client
 * Starts the SILT MCP server as a child process and talks to it over JSON lines.
 * Every tool call passes the approval gate first.
 */
const { spawn } = require('child_process');

/**
 * @typedef {object} McpClient
 * @property {() => Promise<{name: string, description: string, inputSchema: object}[]>} start Starts the server, runs the handshake, returns the full tool list (the parser validates against it).
 * @property {(name: string, args?: Record<string, unknown>) => Promise<{text: string, isError: boolean}>} call
 * @property {(selection: object) => Promise<{plugin: {id: string, name: string}, preset: {id: string, name: string}, skills: {id: string, name: string}[],
 *   tools: {name: string, description: string, inputSchema: object, source: string, approvalNote?: string}[], inputs: Record<string, string|null>, problems: string[]}>} setPlugin
 *   Changes the selection ({preset: {id, inputDir, executorPath, switches}, skills: [{id, ...}]}); the new tool list comes back.
 * @property {() => void} stop
 */

/**
 * Creates the client.
 * @param {{serverPath: string, rootDir: string, requestTimeoutMs: number, logger: import('../logger').Logger,
 *          gate: (tool: string, args: object) => Promise<{allow: boolean, reason?: string}>, spawnFn?: typeof spawn}} options
 * @returns {McpClient}
 */
function createMcpClient({ serverPath, rootDir, requestTimeoutMs, logger, gate, spawnFn = spawn }) {
  let child = null;
  let nextId = 1;
  let buffer = '';
  const pending = new Map();

  function rejectAll(reason) {
    for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(new Error(reason)); }
    pending.clear();
  }

  function onLine(line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch (err) { logger.warn(`MCP server sent a line that is not JSON: ${line.slice(0, 200)}`); return; }
    const entry = pending.get(msg.id);
    if (!entry) { logger.warn(`MCP server answered an unknown request id ${msg.id}`); return; }
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) entry.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
    else entry.resolve(msg.result);
  }

  function send(message) {
    if (!child || child.killed || !child.stdin.writable) throw new Error('the MCP server is not running');
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  function request(method, params) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`the MCP server did not answer "${method}" within ${requestTimeoutMs} ms`)); }, requestTimeoutMs);
      pending.set(id, { resolve, reject, timer });
      try { send({ jsonrpc: '2.0', id, method, params }); } catch (err) { pending.delete(id); clearTimeout(timer); reject(err); }
    });
  }

  async function start() {
    if (child) throw new Error('the MCP server is already running');
    child = spawnFn(process.execPath, [serverPath], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SILT_ROOT: rootDir }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) { onLine(buffer.slice(0, nl)); buffer = buffer.slice(nl + 1); }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => logger.warn(`MCP server stderr: ${chunk.trim()}`));
    child.on('error', (err) => { logger.error('MCP server process error', err); rejectAll(`the MCP server failed: ${err.message}`); });
    child.on('exit', (code, signal) => {
      logger.warn(`MCP server exited (code ${code}, signal ${signal})`);
      child = null; buffer = '';
      rejectAll('the MCP server stopped');
    });
    await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'silt-electron', version: '0.1.0' } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const listed = await request('tools/list', {});
    return listed.tools;
  }

  async function call(name, args = {}) {
    const verdict = await gate(name, args);
    if (!verdict.allow) return { text: `${name}: ${verdict.reason || 'not allowed'}`, isError: true };
    const result = await request('tools/call', { name, arguments: args });
    return { text: result.content.map((c) => c.text).join('\n'), isError: Boolean(result.isError) };
  }

  async function setPlugin(selection) {
    return request('silt/setPlugin', selection);
  }

  function stop() {
    if (!child) return;
    child.stdin.end();
    const proc = child;
    setTimeout(() => { if (!proc.killed && proc.exitCode === null) proc.kill(); }, 2000).unref();
  }

  return { start, call, setPlugin, stop };
}

module.exports = { createMcpClient };
