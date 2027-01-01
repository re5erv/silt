'use strict';
/**
 * @module electron/main
 * Entry point of the SILT desktop app: single instance, configuration, user tabs, addons,
 * the MCP server process and the window manager.
 */
const path = require('path');
const fs = require('fs');
const electron = require('electron');
const { loadConfig, loadAIs, resolvePaths } = require('../config');
const { createTabStore } = require('../config/tabs');
const { createLogger } = require('../logger');
const { createMcpClient } = require('./mcp-client');
const { createGate } = require('./approvals');
const { createWindowManager } = require('./windows');
const { createPageBridge } = require('./page-bridge');
const { getAdapterForTab } = require('../adapters');
const { createLayout } = require('../layout');
const { createLayoutGuard } = require('../layout/adapter-bridge');
const { attachQuirks } = require('../quirks');
const { createAddonHost } = require('../addons/loader');
const { createPluginLoader } = require('../plugins/loader');
const { createPluginState } = require('../plugins/state');
const { createPluginService } = require('../plugins/service');
const { createPacer } = require('../humanizer/pacer');
const { createLedger } = require('../pipeline/ledger');
const { createPipeline } = require('../pipeline/turn');
const { checkForUpdates } = require('./updater');
const pkg = require('../../package.json');

const { app, dialog, ipcMain } = electron;
const APP_DIR = path.resolve(__dirname, '..', '..');
const WORK_DIR = app.isPackaged
  ? (process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath))
  : APP_DIR;

let mcp = null;
let windows = null;
let pluginService = null;

/**
 * Starts everything. Any failure is fatal and is shown to the user.
 * @returns {Promise<void>}
 */
async function start() {
  app.userAgentFallback = app.userAgentFallback.replace(/\s*Electron\/[^\s]+/i, '').replace(/\s*silt\/[^\s]+/i, '');
  const config = loadConfig();
  const defaultAis = loadAIs();
  const paths = resolvePaths(WORK_DIR, config);
  const addonsDir = path.join(WORK_DIR, 'addons');
  const pluginsDir = path.join(WORK_DIR, 'plugins');
  for (const dir of [paths.roof, paths.snapshots, paths.logs, paths.tmp, addonsDir, pluginsDir]) fs.mkdirSync(dir, { recursive: true });
  const logger = createLogger('main', { file: path.join(paths.logs, 'silt.log'), level: config.logging.level, stderr: !app.isPackaged });
  logger.info(`SILT starting (project folder ${paths.roof})`);

  const tabStore = createTabStore({ file: path.join(paths.runtime, 'tabs.json'), defaults: defaultAis });
  const addons = createAddonHost({ addonsDir, logger });
  addons.runHook('onStart', { workDir: WORK_DIR, roofDir: paths.roof, logger });

  process.on('uncaughtException', (err) => { logger.error('uncaught exception', err); app.exit(1); });
  process.on('unhandledRejection', (reason) => { logger.error('unhandled rejection', reason); app.exit(1); });

  const gate = createGate({
    dialog,
    askUser: (cmd) => (windows ? windows.askCommandApproval(cmd) : Promise.resolve(false)),
    getWindow: () => (windows ? windows.getWindow() : null),
    autoAllow: config.commands.autoAllow,
    approvalNote: (tool) => (pluginService ? pluginService.approvalNote(tool) : null),
  });

  mcp = createMcpClient({ serverPath: path.join(APP_DIR, 'core', 'mcp', 'server.js'), rootDir: WORK_DIR, requestTimeoutMs: config.mcp.requestTimeoutMs, logger, gate });
  const startTools = await mcp.start();

  const rawCall = mcp.call.bind(mcp);
  mcp.call = async (name, args) => {
    const res = await rawCall(name, args);
    if (name === 'install_plugin' && res && !res.isError && windows && typeof windows.notifyPlugins === 'function') {
      windows.notifyPlugins();
    }
    return res;
  };

  pluginService = createPluginService({
    loader: createPluginLoader({ builtinDir: path.join(APP_DIR, 'core', 'plugins', 'builtin'), userDir: pluginsDir, documentsDir: app.getPath('documents'), limits: config.plugins, logger }),
    state: createPluginState({ file: path.join(paths.runtime, 'plugins.json'), logger }),
    mcp, roofDir: paths.roof, runtimeDir: paths.runtime, logger,
  });
  const tools = await pluginService.init(startTools);
  logger.info(`MCP server ready: ${tools.map((t) => t.name).join(', ')}`);

  let pipeline = null;
  const pacer = createPacer({ minIntervalMs: config.pacing.minIntervalMs, jitterMs: config.pacing.jitterMs, maxPerHour: config.pacing.maxPerHour, initialMode: 1 });
  const getTabAdapter = (id) => {
    const tab = tabStore.list().find((t) => t.id === id);
    return getAdapterForTab(tab || { id });
  };
  const layout = createLayout({ storeDir: path.join(paths.runtime, 'layout'), log: logger });
  const layoutGuard = createLayoutGuard({
    layout,
    getBaseAdapter: getTabAdapter,
    onStatus: (text) => { if (windows) windows.setStatus(text); },
    logger,
  });
  const bridge = createPageBridge({ ipcMain, getAdapter: layoutGuard.getAdapter, logger, onReply: (reply) => pipeline.handleReply(reply) });
  pipeline = createPipeline({
    mcp, tools: pluginService.getTools, logger, send: bridge.send, maxResultChars: config.pipeline.maxResultChars,
    ledger: createLedger({ file: path.join(paths.runtime, 'ledger.json'), max: config.pipeline.ledgerSize, logger }),
    pacer,
    status: (text) => { if (windows) windows.setStatus(text); },
    isAutoSend: () => (windows ? windows.getAutoSend() : false),
  });

  const iconFile = path.join(__dirname, 'ui', 'icon.png');
  windows = createWindowManager({
    electron, ais: tabStore.list(), tabStore, runtimeDir: paths.runtime, logger, bridge, pluginService,
    iconPath: fs.existsSync(iconFile) ? iconFile : undefined,
    sidebarPreload: path.join(__dirname, 'sidebar-preload.js'),
    sidebarHtml: path.join(__dirname, 'ui', 'sidebar.html'),
    pagePreload: path.join(__dirname, 'page-preload.js'),
    approvalPreload: path.join(__dirname, 'approval-preload.js'),
    approvalHtml: path.join(__dirname, 'ui', 'approval.html'),
    tabEditorPreload: path.join(__dirname, 'tab-editor-preload.js'),
    tabEditorHtml: path.join(__dirname, 'ui', 'tab-editor.html'),
    onForceHeal: layoutGuard.forceHealView,
    onAfterPaste: layoutGuard.healAfterSend,
    onSpeedChange: (mode) => pacer.setSpeedMode(mode),
    onViewReady: (ai, wc) => {
      const host = String(ai.url || '').toLowerCase();
      const quirkId = host.includes('qwen') ? 'qwen' : ai.id;
      attachQuirks(quirkId, wc, logger);
      addons.runHook('onTabReady', { tab: ai, webContents: wc, logger });
      return layoutGuard.checkView(ai, wc);
    },
  });

  windows.getWindow().on('closed', () => app.quit());
  const initialTabs = tabStore.list();
  if (initialTabs[0]) windows.select(initialTabs[0].id);
  setTimeout(() => {
    checkForUpdates({
      currentVersion: pkg.version,
      execPath: process.execPath,
      tmpDir: paths.tmp,
      isPackaged: app.isPackaged,
      askConfirm: (msg) => (windows ? windows.askCommandApproval(msg) : Promise.resolve(false)),
      onStatus: (text) => { if (windows) windows.setStatus(text); },
      onBeforeInstall: () => app.quit(),
      logger,
    });
  }, 5000);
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
