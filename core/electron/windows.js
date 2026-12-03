'use strict';
/**
 * @module electron/windows
 * The only UI of SILT: a narrow list of AIs on the left and the chat of the selected AI next to it.
 * Each AI is a WebContentsView with its own persistent session partition, created when it is first selected.
 * The Electron classes are passed in, so this module can be tested without Electron.
 */
const { isAllowedNavigation, isSafeExternal } = require('./navigation');
const { watchNetworkErrors } = require('./netlog');

const SIDEBAR_WIDTH = 190;
const MODAL_WIDTH = 460;
const MODAL_HEIGHT = 265;
const SECURE_PREFERENCES = { contextIsolation: true, nodeIntegration: false, sandbox: true };

const STARTER_CONTEXT = [
  'You are connected to SILT (https://github.com/re5erv/silt), an open-source local project-folder bridge.',
  'When you want to inspect, edit or test files in the project folder, output one or more valid JSON objects inside ```json fences using this exact shape:',
  '{"tool":"<name>","arguments":{...}}',
  '',
  'Available tools:',
  '- list_files: {"depth": 2}',
  '- read_file: {"path": "file.js", "startLine": 1, "endLine": 200}',
  '- write_file: {"path": "file.js", "content": "...", "append": false}',
  '- run_command: {"command": "node --check file.js", "timeoutMs": 30000}',
  '- snapshot: {"label": "before-edit"}',
  '- rollback: {}',
  '',
  'Rules: keep write_file chunks under ~3000 chars (use "append": true for longer files), never put prose inside ```json blocks, never output XML/DSML tags, and wait for the command results before continuing.',
  '',
  'Task: ',
].join('\n');

/**
 * @typedef {object} WindowManager
 * @property {(id: string) => boolean} select Shows the chat of an AI; false for an unknown id.
 * @property {() => string|null} getActiveId
 * @property {() => unknown} getWindow
 * @property {(text: string) => void} setStatus Shows a short status line in the sidebar.
 * @property {() => boolean} getAutoSend
 * @property {(command: string) => Promise<boolean>} askCommandApproval
 */

/**
 * Creates the main window with the sidebar.
 * @param {{electron: {BaseWindow: Function, WebContentsView: Function, ipcMain: object, shell: object},
 *          ais: {id: string, name: string, url: string, hosts: string[]}[], logger: import('../logger').Logger,
 *          sidebarPreload: string, sidebarHtml: string, pagePreload: string,
 *          approvalPreload?: string, approvalHtml?: string,
 *          onSpeedChange?: (mode: number) => void,
 *          bridge: {register: (contents: object, aiId: string) => void, setAutoSend?: (enabled: boolean) => void, send?: Function}}} deps
 * @returns {WindowManager}
 */
function createWindowManager({ electron, ais, logger, iconPath, sidebarPreload, sidebarHtml, pagePreload, approvalPreload, approvalHtml, onSpeedChange, bridge }) {
  const { BaseWindow, WebContentsView, ipcMain, shell } = electron;
  const win = new BaseWindow({ width: 1280, height: 860, title: 'SILT' });
  if (typeof win.removeMenu === 'function') win.removeMenu();
  const sidebar = new WebContentsView({ webPreferences: { ...SECURE_PREFERENCES, preload: sidebarPreload } });
  const views = new Map();
  let activeId = null;
  let status = '';
  let autoSend = false;
  let speedMode = 1;
  let approvalView = null;
  let pendingApproval = null;
  let currentCommand = '';

  const openExternal = (url) => {
    if (!isSafeExternal(url)) { logger.warn(`blocked a non-https link: ${url.slice(0, 120)}`); return; }
    shell.openExternal(url).catch((err) => logger.error(`cannot open ${url}`, err));
  };

  function lockNavigation(contents, hosts) {
    contents.setWindowOpenHandler(({ url }) => {
      if (hosts && isAllowedNavigation(url, hosts)) {
        contents.loadURL(url).catch((err) => logger.error(`cannot load ${url}`, err));
        return { action: 'deny' };
      }
      openExternal(url);
      return { action: 'deny' };
    });
    const guard = (event, legacyUrl) => {
      const url = event.url || legacyUrl;
      if (!hosts || !isAllowedNavigation(url, hosts)) { event.preventDefault(); if (hosts) openExternal(url); }
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
  }


  function layout() {
    const { width, height } = win.getContentBounds();
    sidebar.setBounds({ x: 0, y: 0, width: SIDEBAR_WIDTH, height });
    for (const view of views.values()) view.setBounds({ x: SIDEBAR_WIDTH, y: 0, width: Math.max(0, width - SIDEBAR_WIDTH), height });
    if (approvalView) {
      const mw = Math.min(MODAL_WIDTH, Math.max(280, width - 40));
      const mh = Math.min(MODAL_HEIGHT, Math.max(200, height - 40));
      approvalView.setBounds({ x: Math.round((width - mw) / 2), y: Math.round((height - mh) / 2), width: mw, height: mh });
    }
  }

  function bringApprovalToFront() {
    if (!approvalView) return;
    win.contentView.removeChildView(approvalView);
    win.contentView.addChildView(approvalView);
  }

  function viewFor(ai) {
    let view = views.get(ai.id);
    if (view) return view;
    view = new WebContentsView({ webPreferences: { ...SECURE_PREFERENCES, partition: `persist:silt-${ai.id}`, preload: pagePreload, backgroundThrottling: false } });
    bridge.register(view.webContents, ai.id);
    lockNavigation(view.webContents, ai.hosts);
    watchNetworkErrors(view.webContents.session, logger);
    win.contentView.addChildView(view);
    views.set(ai.id, view);
    bringApprovalToFront();
    view.webContents.loadURL(ai.url).catch((err) => logger.error(`cannot load ${ai.url}`, err));
    return view;
  }

  function select(id) {
    const ai = ais.find((a) => a.id === id);
    if (!ai) { logger.warn(`unknown AI id "${id}"`); return false; }
    const activeView = viewFor(ai);
    for (const [viewId, view] of views) view.setVisible(viewId === id);
    activeId = id;
    layout();
    if (activeView && activeView.webContents && typeof activeView.webContents.focus === 'function') {
      activeView.webContents.focus();
    }
    sidebar.webContents.send('silt:active', id);
    return true;
  }

  function setAutoSend(enabled) {
    autoSend = Boolean(enabled);
    if (typeof bridge.setAutoSend === 'function') bridge.setAutoSend(autoSend);
    sidebar.webContents.send('silt:autosend', autoSend);
  }

  function setSpeedMode(mode) {
    const idx = Number(mode);
    if (!Number.isInteger(idx) || idx < 0 || idx > 2) return;
    speedMode = idx;
    if (typeof onSpeedChange === 'function') onSpeedChange(speedMode);
    sidebar.webContents.send('silt:speed', speedMode);
  }

  function initApprovalView() {
    if (approvalView || !approvalPreload || !approvalHtml) return;
    approvalView = new WebContentsView({ webPreferences: { ...SECURE_PREFERENCES, preload: approvalPreload } });
    lockNavigation(approvalView.webContents, null);
    approvalView.setVisible(false);
    win.contentView.addChildView(approvalView);
    approvalView.webContents.loadFile(approvalHtml).catch((err) => logger.error('cannot load approval modal', err));
  }

  function askCommandApproval(command) {
    if (!approvalView) return Promise.resolve(false);
    if (pendingApproval) pendingApproval(false);
    currentCommand = String(command || '');
    return new Promise((resolve) => {
      pendingApproval = (allow) => {
        pendingApproval = null;
        currentCommand = '';
        approvalView.setVisible(false);
        const currentView = views.get(activeId);
        if (currentView && currentView.webContents && typeof currentView.webContents.focus === 'function') {
          currentView.webContents.focus();
        }
        resolve(Boolean(allow));
      };
      bringApprovalToFront();
      layout();
      approvalView.setVisible(true);
      approvalView.webContents.send('silt:approval-show', currentCommand);
      approvalView.webContents.focus();
    });
  }

  const setStatus = (text) => { status = String(text).slice(0, 200); sidebar.webContents.send('silt:status', status); };

  const fromSidebar = (event) => event.sender === sidebar.webContents;
  const fromApproval = (event) => approvalView && event.sender === approvalView.webContents;
  ipcMain.handle('silt:state', (event) => (fromSidebar(event) ? { ais: ais.map(({ id, name }) => ({ id, name })), active: activeId, status } : null));
  ipcMain.handle('silt:autosend-state', (event) => (fromSidebar(event) ? autoSend : null));
  ipcMain.handle('silt:speed-state', (event) => (fromSidebar(event) ? speedMode : null));
  ipcMain.handle('silt:approval-current', (event) => (fromApproval(event) ? currentCommand : ''));
  ipcMain.on('silt:select', (event, id) => { if (fromSidebar(event) && typeof id === 'string') select(id); });
  ipcMain.on('silt:autosend', (event, enabled) => { if (fromSidebar(event) && typeof enabled === 'boolean') setAutoSend(enabled); });
  ipcMain.on('silt:speed', (event, mode) => { if (fromSidebar(event)) setSpeedMode(mode); });
  ipcMain.on('silt:paste-context', async (event) => {
    if (!fromSidebar(event) || !activeId || typeof bridge.send !== 'function') return;
    const res = await bridge.send(activeId, STARTER_CONTEXT, { autoSend: false });
    if (res && res.ok) setStatus(`${activeId}: JSON context pasted`);
    else setStatus(`${activeId}: paste failed (${(res && res.error) || 'unknown'})`);
  });
  ipcMain.on('silt:approval-decide', (event, allow) => {
    if (fromApproval(event) && pendingApproval) pendingApproval(allow);
  });

  win.contentView.addChildView(sidebar);
  lockNavigation(sidebar.webContents, null);
  sidebar.webContents.loadFile(sidebarHtml).catch((err) => logger.error('cannot load the sidebar', err));
  initApprovalView();
  win.on('focus', () => {
    const currentView = views.get(activeId);
    if (currentView && currentView.webContents && typeof currentView.webContents.focus === 'function') {
      currentView.webContents.focus();
    }
  });
  win.on('resize', layout);
  layout();

  return { select, getActiveId: () => activeId, getWindow: () => win, setStatus, getAutoSend: () => autoSend, askCommandApproval };
}

module.exports = { createWindowManager, SIDEBAR_WIDTH };
