'use strict';
/**
 * @module electron/windows
 * The UI of SILT: a scrollable list of user-defined AI tabs on the left and either the selected AI chat
 * or the full-pane tab editor next to it. Each tab gets its own persistent session partition.
 */
const { isAllowedNavigation, isSafeExternal } = require('./navigation');
const { watchNetworkErrors } = require('./netlog');
const { loginViaExternalBrowser } = require('./browser-auth');
const SIDEBAR_WIDTH = 190;
const MODAL_WIDTH = 460;
const MODAL_HEIGHT = 265;
const SECURE_PREFERENCES = { contextIsolation: true, nodeIntegration: false, sandbox: true };

const STARTER_CONTEXT = [
  'You are connected to SILT (https://github.com), an open-source local project-folder bridge.',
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
  'Rules:',
  '- If outputting multiple commands in one ```json block, wrap them in a JSON array [{...}, {...}] (or put each command in its own ```json block).',
  '- Batch multiple write_file calls in a single reply whenever creating or updating several files.',
  '- NEVER call list_files, read_file, or node --check to verify a file you just wrote: write_file already checks .js/.json syntax automatically.',
  '- Keep write_file chunks under ~3000 chars (use "append": true for longer files).',
  '- Shell commands run in Windows cmd.exe (do not use bash loops or mkdir -p).',
  '- Never put prose inside ```json blocks, never output XML/DSML tags, and wait for the command results before continuing.',
  '',
  'Task: ',
].join('\n');

/**
 * Creates the main window with the sidebar and tab editor.
 * @param {object} deps
 */
function createWindowManager({ electron, ais, onForceHeal, tabStore, runtimeDir, logger, iconPath, sidebarPreload, sidebarHtml, pagePreload, approvalPreload, approvalHtml, tabEditorPreload, tabEditorHtml, onSpeedChange, onViewReady, bridge }) {
  const { BaseWindow, WebContentsView, ipcMain, shell } = electron;
  const win = new BaseWindow({ width: 1280, height: 860, title: 'SILT', ...(iconPath ? { icon: iconPath } : {}) });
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
  let editorView = null;
  let editorPayload = null;

  const getTabs = () => (tabStore ? tabStore.list() : ais);
  const publicTabs = () => getTabs().map(({ id, name }) => ({ id, name }));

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
    const pane = { x: SIDEBAR_WIDTH, y: 0, width: Math.max(0, width - SIDEBAR_WIDTH), height };
    sidebar.setBounds({ x: 0, y: 0, width: SIDEBAR_WIDTH, height });
    for (const view of views.values()) view.setBounds(pane);
    if (editorView) editorView.setBounds(pane);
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

  function hideEditor() {
    editorPayload = null;
    if (editorView) editorView.setVisible(false);
  }

  function openEditor(payload) {
    if (!editorView) return;
    editorPayload = payload;
    for (const view of views.values()) view.setVisible(false);
    layout();
    editorView.setVisible(true);
    editorView.webContents.send('silt:tab-editor-data', payload);
    editorView.webContents.focus();
    bringApprovalToFront();
  }

  function viewFor(ai) {
    let view = views.get(ai.id);
    if (view) return view;
    view = new WebContentsView({ webPreferences: { ...SECURE_PREFERENCES, partition: `persist:silt-${ai.id}`, preload: pagePreload, backgroundThrottling: false } });
    bridge.register(view.webContents, ai.id);
    lockNavigation(view.webContents, ai.hosts);
    watchNetworkErrors(view.webContents.session, logger);
    if (typeof view.webContents.on === 'function') {
      view.webContents.on('before-input-event', (_event, input) => {
        if (input.type !== 'keyDown') return;
        const devKey = input.key === 'F12' || ((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i');
        if (devKey && typeof view.webContents.openDevTools === 'function') view.webContents.openDevTools({ mode: 'detach' });
        if ((input.control || input.meta) && !input.shift && input.key.toLowerCase() === 'r') view.webContents.reload();
      });
      view.webContents.on('did-finish-load', () => {
        if (typeof onViewReady !== 'function') return;
        setTimeout(() => {
          if (typeof view.webContents.isDestroyed !== 'function' || !view.webContents.isDestroyed()) {
            onViewReady(ai, view.webContents);
          }
        }, 2500);
      });
    }
    win.contentView.addChildView(view);
    views.set(ai.id, view);
    bringApprovalToFront();
    view.webContents.loadURL(ai.url).catch((err) => logger.error(`cannot load ${ai.url}`, err));
    return view;
  }

  function destroyView(id) {
    const view = views.get(id);
    if (!view) return;
    views.delete(id);
    win.contentView.removeChildView(view);
    if (view.webContents && typeof view.webContents.close === 'function') view.webContents.close();
  }

  function select(id) {
    const ai = getTabs().find((a) => a.id === id);
    if (!ai) { logger.warn(`unknown AI id "${id}"`); return false; }
    hideEditor();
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

  function notifyTabs() {
    sidebar.webContents.send('silt:tabs-updated', publicTabs(), activeId);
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

  function initExtraViews() {
    if (!approvalView && approvalPreload && approvalHtml) {
      approvalView = new WebContentsView({ webPreferences: { ...SECURE_PREFERENCES, preload: approvalPreload } });
      lockNavigation(approvalView.webContents, null);
      approvalView.setVisible(false);
      win.contentView.addChildView(approvalView);
      approvalView.webContents.loadFile(approvalHtml).catch((err) => logger.error('cannot load approval modal', err));
    }
    if (!editorView && tabEditorPreload && tabEditorHtml) {
      editorView = new WebContentsView({ webPreferences: { ...SECURE_PREFERENCES, preload: tabEditorPreload } });
      lockNavigation(editorView.webContents, null);
      editorView.setVisible(false);
      win.contentView.addChildView(editorView);
      editorView.webContents.loadFile(tabEditorHtml).catch((err) => logger.error('cannot load tab editor', err));
    }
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
  const fromEditor = (event) => editorView && event.sender === editorView.webContents;

  ipcMain.handle('silt:state', (event) => (fromSidebar(event) ? { ais: publicTabs(), active: activeId, status } : null));
  ipcMain.handle('silt:autosend-state', (event) => (fromSidebar(event) ? autoSend : null));
  ipcMain.handle('silt:speed-state', (event) => (fromSidebar(event) ? speedMode : null));
  ipcMain.handle('silt:approval-current', (event) => (fromApproval(event) ? currentCommand : ''));
  ipcMain.handle('silt:tab-editor-current', (event) => (fromEditor(event) ? editorPayload : null));
  
  ipcMain.on('silt:heal-layout', () => {
    if (!activeId || typeof onForceHeal !== 'function') return;
    const ai = getTabs().find((a) => a.id === activeId);
    const view = views.get(activeId);
   if (ai && view && view.webContents) onForceHeal(ai, view.webContents);
  });

  ipcMain.on('silt:select', (event, id) => { if (fromSidebar(event) && typeof id === 'string') select(id); });
  ipcMain.on('silt:nav', (event, action) => {
    if (!fromSidebar(event) || !activeId) return;
    const ai = getTabs().find((a) => a.id === activeId);
    const view = views.get(activeId);
    const wc = view && view.webContents;
    if (!wc) return;
    if (action === 'back') {
      if (wc.navigationHistory && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      else if (typeof wc.canGoBack === 'function' && wc.canGoBack()) wc.goBack();
    } else if (action === 'forward') {
      if (wc.navigationHistory && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      else if (typeof wc.canGoForward === 'function' && wc.canGoForward()) wc.goForward();
    } else if (action === 'reload' && typeof wc.reload === 'function') {
      wc.reload();
      if (ai && typeof onViewReady === 'function') setTimeout(() => { if (!wc.isDestroyed()) onViewReady(ai, wc); }, 2500);
    } else if (action === 'home') {
      if (ai && typeof wc.loadURL === 'function') wc.loadURL(ai.url).catch((err) => logger.error(`cannot load ${ai.url}`, err));
    }
  });
  ipcMain.on('silt:browser-login', async (event) => {
    if (!fromSidebar(event) || !activeId) return;
    const ai = getTabs().find((a) => a.id === activeId);
    const view = views.get(activeId);
    if (!ai || !view || !view.webContents) return;
    try {
      const res = await loginViaExternalBrowser({
        url: ai.url,
        hosts: ai.hosts,
        targetSession: view.webContents.session,
        profileDir: `${runtimeDir || '.silt'}/auth-browser-${ai.id}`,
        onStatus: setStatus,
        logger,
      });
      if (res.ok) {
        setStatus(`${ai.name}: logged in (${res.count} items)`);
        if (!view.webContents.isDestroyed()) {
          if (res.localStorage && Object.keys(res.localStorage).length) {
            const entries = JSON.stringify(res.localStorage);
            await view.webContents.executeJavaScript(`(() => { const d = ${entries}; for (const [k, v] of Object.entries(d)) localStorage.setItem(k, v); })()`).catch((err) => logger.warn('ls import failed', err));
          }
          view.webContents.loadURL(ai.url).catch((err) => logger.error(`cannot load ${ai.url}`, err));
        }
      } else {

        setStatus(`${ai.name}: ${res.error}`);
      }
    } catch (err) {
      logger.error('browser-login failed', err);
      setStatus(`${ai.name}: browser login failed`);
    }
  });


  ipcMain.on('silt:open-tab-editor', (event, req) => {
    if (!fromSidebar(event) || !req) return;
    if (req.mode === 'edit') {
      const tab = getTabs().find((t) => t.id === req.id);
      if (tab) openEditor({ mode: 'edit', tab: { id: tab.id, name: tab.name, url: tab.url } });
    } else {
      openEditor({ mode: 'create' });
    }
  });
  ipcMain.on('silt:tab-editor-cancel', (event) => {
    if (!fromEditor(event)) return;
    hideEditor();
    if (activeId) select(activeId);
  });
  ipcMain.handle('silt:tab-save', (event, data) => {
    if (!fromEditor(event) || !tabStore || !data) return { ok: false, error: 'Unavailable' };
    try {
      if (data.id) {
        const old = getTabs().find((t) => t.id === data.id);
        const updated = tabStore.update(data.id, data);
        if (old && old.url !== updated.url) destroyView(updated.id);
        notifyTabs();
        select(updated.id);
      } else {
        const created = tabStore.create(data);
        notifyTabs();
        select(created.id);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('silt:tab-delete', (event, id) => {
    if (!fromEditor(event) || !tabStore || typeof id !== 'string') return { ok: false };
    destroyView(id);
    tabStore.remove(id);
    hideEditor();
    const rest = getTabs();
    if (activeId === id) activeId = rest[0] ? rest[0].id : null;
    notifyTabs();
    if (activeId) select(activeId);
    return { ok: true };
  });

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
  initExtraViews();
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
