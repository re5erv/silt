'use strict';
/**
 * @module electron/tab-editor-preload
 * Preload for the full-pane tab creation/editing form.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tabEditor', {
  /** @param {(payload: {mode: 'create'|'edit', tab?: {id: string, name: string, url: string}}) => void} cb */
  onOpen: (cb) => ipcRenderer.on('silt:tab-editor-data', (_e, payload) => cb(payload)),
  /** @returns {Promise<object|null>} */
  getInitial: () => ipcRenderer.invoke('silt:tab-editor-current'),
  /** @param {{id?: string, name: string, url: string}} data */
  save: (data) => ipcRenderer.invoke('silt:tab-save', data),
  /** @param {string} id */
  remove: (id) => ipcRenderer.invoke('silt:tab-delete', id),
  cancel: () => ipcRenderer.send('silt:tab-editor-cancel'),
});