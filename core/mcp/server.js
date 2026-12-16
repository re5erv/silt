'use strict';
/**
 * @module mcp/server
 * Entry point of the SILT MCP server. It runs as its own process (started by the Electron main process),
 * reads JSON-RPC lines from stdin, writes responses to stdout and logs to the log file.
 * It only ever touches the project folder (roof/) and the snapshot folder.
 *
 * Environment: SILT_ROOT = the SILT project folder (required). The app switches plugins with the "silt/setPlugin" request.
 */
const os = require('os');
const path = require('path');
const readline = require('readline');
const { loadConfig, resolvePaths } = require('../config');
const { createLogger } = require('../logger');
const { createSandbox } = require('./sandbox');
const { createStore } = require('../snapshots/store');
const { createAutoSnapshotter } = require('../snapshots/auto');
const { createTools } = require('./tools');
const { createProtocolHandler } = require('./protocol');
const { createPluginLoader } = require('../plugins/loader');
const { createPluginHost } = require('./plugin-host');
const pkg = require('../../package.json');

/**
 * Wires every part together and starts reading stdin.
 * @param {{rootDir: string, input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream}} options
 * @returns {{close: () => void}}
 */
function startServer({ rootDir, input = process.stdin, output = process.stdout }) {
  const config = loadConfig();
  const paths = resolvePaths(rootDir, config);
  const logger = createLogger('mcp', { file: path.join(paths.logs, 'silt.log'), level: config.logging.level });
  const sandbox = createSandbox(paths.roof);
  const store = createStore({ roofDir: sandbox.root, snapshotsDir: paths.snapshots, exclude: config.snapshots.exclude, keep: config.snapshots.keep, maxBytes: config.snapshots.maxBytes });
  const autoSnapshot = createAutoSnapshotter({ store, enabled: config.snapshots.autoBeforeChange, windowMs: config.snapshots.autoWindowMs });
  const baseTools = createTools({ sandbox, config, store, autoSnapshot });
  const loader = createPluginLoader({
    builtinDir: path.join(__dirname, '..', 'plugins', 'builtin'), userDir: path.join(rootDir, 'plugins'),
    documentsDir: path.join(os.homedir(), 'Documents'), limits: config.plugins, logger,
  });
  const host = createPluginHost({ loader, baseTools, roofSandbox: sandbox, runtimeDir: paths.runtime, config, autoSnapshot, logger });
  try { host.activate({ id: 'silt' }); } catch (err) { logger.error('the default plugin "silt" could not be activated; only the base tools are offered', err); }
  const handleLine = createProtocolHandler({
    serverInfo: { name: 'silt-mcp', version: pkg.version }, tools: host.tools, logger,
    extensions: { 'silt/setPlugin': (params) => { loader.scan(); return host.activate(params || {}); } },
  });

  let queue = Promise.resolve();                                   // one request at a time: writes, snapshots and rollbacks must not interleave
  const lines = readline.createInterface({ input });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    queue = queue.then(() => handleLine(line)).then((reply) => { if (reply) output.write(`${reply}\n`); }).catch((err) => logger.error('request failed', err));
  });
  lines.on('close', () => queue.then(() => logger.info('stdin closed, MCP server stops')));
  logger.info(`MCP server ready: ${host.tools().length} tools, project folder ${sandbox.root}`);
  return { close: () => lines.close() };
}

if (require.main === module) {
  if (!process.env.SILT_ROOT) {
    process.stderr.write('SILT_ROOT is not set\n');
    process.exit(2);
  }
  try {
    startServer({ rootDir: process.env.SILT_ROOT });
  } catch (err) {
    process.stderr.write(`MCP server failed to start: ${err.message}\n`);
    process.exit(1);
  }
}

module.exports = { startServer };
