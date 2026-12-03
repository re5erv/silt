'use strict';
/**
 * @module electron/main
 * Entry point of the SILT desktop app: single instance, configuration, logging,
 * the MCP server process and the window with the list of AIs.
 */
const path = require('path');
const fs = require('fs');
const electron = require('electron');
const { loadConfig, loadAIs, resolvePaths } = require('../config');
const { createLogger } = require('../logger');
const { createMcpClient } = require('./mcp-client');
const { createGate } = require('./approvals');
const { createWindowManager } = require('./windows');
const { createPageBridge } = require('./page-bridge');
const { getAdapter } = require('../adapters');
const { createPacer } = require('../humanizer/pacer');
const { createLedger } = require('../pipeline/ledger');
const { createPipeline } = require('../pipeline/turn');

const { app, dialog, ipcMain } = electron;
const APP_DIR = path.resolve(__dirname, '..', '..');
const WORK_DIR = app.isPackaged
  ? (process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath))
  : APP_DIR;

let mcp = null;
let windows = null;

/**
 * Starts everything. Any failure is fatal and is shown to the user.
 * @returns {Promise<void>}
 */
async function start() {
  const config = loadConfig();
  const ais = loadAIs();
  const paths = resolvePaths(WORK_DIR, config);
  for (const dir of [paths.roof, paths.snapshots, paths.logs, paths.tmp]) fs.mkdirSync(dir, { recursive: true });
  const logger = createLogger('main', { file: path.join(paths.logs, 'silt.log'), level: config.logging.level, stderr: !app.isPackaged });
  logger.info(`SILT starting (project folder ${paths.roof})`);

  process.on('uncaughtException', (err) => { logger.error('uncaught exception', err); app.exit(1); });
  process.on('unhandledRejection', (reason) => { logger.error('unhandled rejection', reason); app.exit(1); });

  const gate = createGate({
    dialog,
    askUser: (cmd) => (windows ? windows.askCommandApproval(cmd) : Promise.resolve(false)),
    getWindow: () => (windows ? windows.getWindow() : null),
    autoAllow: config.commands.autoAllow,
  });

  mcp = createMcpClient({ serverPath: path.join(APP_DIR, 'core', 'mcp', 'server.js'), rootDir: WORK_DIR, requestTimeoutMs: config.mcp.requestTimeoutMs, logger, gate });
  const tools = await mcp.start();
  logger.info(`MCP server ready: ${tools.map((t) => t.name).join(', ')}`);

  let pipeline = null;
  const pacer = createPacer({ minIntervalMs: config.pacing.minIntervalMs, jitterMs: config.pacing.jitterMs, maxPerHour: config.pacing.maxPerHour, initialMode: 1 });
  const bridge = createPageBridge({ ipcMain, getAdapter, logger, onReply: (reply) => pipeline.handleReply(reply) });
  pipeline = createPipeline({
    mcp, tools, logger, send: bridge.send, maxResultChars: config.pipeline.maxResultChars,
    ledger: createLedger({ file: path.join(paths.runtime, 'ledger.json'), max: config.pipeline.ledgerSize, logger }),
    pacer,
    status: (text) => { if (windows) windows.setStatus(text); },
    isAutoSend: () => (windows ? windows.getAutoSend() : false),
  });

  const iconFile = path.join(__dirname, 'ui', 'icon.png');
  windows = createWindowManager({
    electron, ais, logger, bridge,
    iconPath: fs.existsSync(iconFile) ? iconFile : undefined,
    sidebarPreload: path.join(__dirname, 'sidebar-preload.js'),
    sidebarHtml: path.join(__dirname, 'ui', 'sidebar.html'),
    pagePreload: path.join(__dirname, 'page-preload.js'),
    approvalPreload: path.join(__dirname, 'approval-preload.js'),
    approvalHtml: path.join(__dirname, 'ui', 'approval.html'),
    onSpeedChange: (mode) => pacer.setSpeedMode(mode),
  });

  windows.getWindow().on('closed', () => app.quit());
  windows.select(ais[0].id);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { const win = windows && windows.getWindow(); if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('before-quit', () => { if (mcp) mcp.stop(); });
  app.whenReady().then(start).catch((err) => {
    dialog.showErrorBox('SILT could not start', err && err.message ? err.message : String(err));
    app.exit(1);
  });
}
