'use strict';
/**
 * @module electron/sidebar-preload
 * Preload of the sidebar page. Exposes state, selection, status, context paste, Autowork toggle and speed mode.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('silt', {
  /** @returns {Promise<{ais: {id: string, name: string}[], active: string|null, status: string}>} */
  getState: () => ipcRenderer.invoke('silt:state'),
  /** @returns {Promise<boolean>} */
  getAutoSend: () => ipcRenderer.invoke('silt:autosend-state'),
  /** @returns {Promise<number>} */
  getSpeedMode: () => ipcRenderer.invoke('silt:speed-state'),
  /** @param {string} id */
  select: (id) => ipcRenderer.send('silt:select', id),
  /** @param {boolean} enabled */
  setAutoSend: (enabled) => ipcRenderer.send('silt:autosend', Boolean(enabled)),
  /** @param {number} mode 0 = Slow, 1 = Norm, 2 = Fast */
  setSpeedMode: (mode) => ipcRenderer.send('silt:speed', Number(mode)),
  /** Pastes the starter JSON tool instructions into the active chat input. */
  pasteContext: () => ipcRenderer.send('silt:paste-context'),
  /** @param {(id: string) => void} callback */
  onActive: (callback) => ipcRenderer.on('silt:active', (_event, id) => callback(id)),
  /** @param {(text: string) => void} callback */
  onStatus: (callback) => ipcRenderer.on('silt:status', (_event, text) => callback(text)),
  /** @param {(enabled: boolean) => void} callback */
  onAutoSend: (callback) => ipcRenderer.on('silt:autosend', (_event, enabled) => callback(enabled)),
  /** @param {(mode: number) => void} callback */
  onSpeedMode: (callback) => ipcRenderer.on('silt:speed', (_event, mode) => callback(mode)),
});
