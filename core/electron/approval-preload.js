'use strict';
/**
 * @module electron/approval-preload
 * Preload of the command approval modal overlay.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('siltApproval', {
  /** @returns {Promise<string>} */
  getCommand: () => ipcRenderer.invoke('silt:approval-current'),
  /** @param {(command: string) => void} callback */
  onCommand: (callback) => ipcRenderer.on('silt:approval-show', (_event, command) => callback(command)),
  /** @param {boolean} allow */
  decide: (allow) => ipcRenderer.send('silt:approval-decide', Boolean(allow)),
});
