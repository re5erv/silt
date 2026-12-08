'use strict';
/**
 * @module electron/sidebar-preload
 * Preload of the sidebar page. Exposes state, tab selection/editing, status, context paste, Autowork and speed mode.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('silt', {
  getState: () => ipcRenderer.invoke('silt:state'),
  getAutoSend: () => ipcRenderer.invoke('silt:autosend-state'),
  getSpeedMode: () => ipcRenderer.invoke('silt:speed-state'),
  select: (id) => ipcRenderer.send('silt:select', id),
  openCreateTab: () => ipcRenderer.send('silt:open-tab-editor', { mode: 'create' }),
  openEditTab: (id) => ipcRenderer.send('silt:open-tab-editor', { mode: 'edit', id }),
  setAutoSend: (enabled) => ipcRenderer.send('silt:autosend', Boolean(enabled)),
  setSpeedMode: (mode) => ipcRenderer.send('silt:speed', Number(mode)),
  pasteContext: () => ipcRenderer.send('silt:paste-context'),
  onActive: (callback) => ipcRenderer.on('silt:active', (_event, id) => callback(id)),
  onTabsUpdated: (callback) => ipcRenderer.on('silt:tabs-updated', (_event, ais, active) => callback(ais, active)),
  onStatus: (callback) => ipcRenderer.on('silt:status', (_event, text) => callback(text)),
  onAutoSend: (callback) => ipcRenderer.on('silt:autosend', (_event, enabled) => callback(enabled)),
  onSpeedMode: (callback) => ipcRenderer.on('silt:speed', (_event, mode) => callback(mode)),
  browserLogin: () => ipcRenderer.send('silt:browser-login'),
  healLayout: () => ipcRenderer.send('silt:heal-layout'),


    /** @param {'back'|'forward'|'reload'|'home'} action */
  navigate: (action) => ipcRenderer.send('silt:nav', action),
});