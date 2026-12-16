'use strict';
/**
 * @module electron/plugin-ipc
 * The IPC side of the plugin list in the sidebar: choosing the preset, ticking skills, and the controls of every active plugin
 * (input folder picker, executable picker, switches, quick actions). Every message is accepted from the sidebar page only,
 * and every plugin id in a message is checked by the service against the active plugins.
 */

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 32;

/**
 * Registers the plugin channels.
 * @param {{ipcMain: object, dialog?: object, getWindow: () => object, isSidebar: (event: object) => boolean,
 *          service: ReturnType<typeof import('../plugins/service').createPluginService>,
 *          sendText: (text: string) => Promise<{ok: boolean, error?: string}>, notify: () => void,
 *          setStatus: (text: string) => void, logger: import('../logger').Logger}} deps
 */
function registerPluginIpc({ ipcMain, dialog, getWindow, isSidebar, service, sendText, notify, setStatus, logger }) {
  const panelOf = (pluginId) => service.view().panels.find((p) => p.id === pluginId) || null;

  ipcMain.handle('silt:plugins-state', (event) => (isSidebar(event) ? service.view() : null));

  ipcMain.on('silt:plugin-select', async (event, id) => {
    if (!isSidebar(event) || !isId(id)) return;
    const r = await service.select(id);
    setStatus(r.ok ? `Preset: ${id}. Start a new chat and press "Paste JSON context".` : `Cannot switch the preset: ${r.error}`);
    notify();
  });

  ipcMain.on('silt:plugin-skill', async (event, id, enabled) => {
    if (!isSidebar(event) || !isId(id) || typeof enabled !== 'boolean') return;
    const r = await service.setSkill(id, enabled);
    setStatus(r.ok ? `Skill ${id}: ${enabled ? 'on' : 'off'}. The AI sees it with plugin_list.` : `Cannot change the skill: ${r.error}`);
    notify();
  });

  ipcMain.on('silt:plugin-input', async (event, pluginId) => {
    if (!isSidebar(event) || !isId(pluginId)) return;
    if (!dialog || typeof dialog.showOpenDialog !== 'function') { setStatus('The folder picker is not available'); return; }
    try {
      const picked = await dialog.showOpenDialog(getWindow(), { title: 'Select the input folder (SILT only reads it)', properties: ['openDirectory'] });
      if (picked.canceled || !picked.filePaths.length) return;
      const r = await service.setInputDir(pluginId, picked.filePaths[0]);
      setStatus(r.ok ? 'Input folder set' : `Input folder refused: ${r.error}`);
      notify();
    } catch (err) {
      logger.error('input folder picker failed', err);
      setStatus('The input folder could not be set');
    }
  });

  ipcMain.on('silt:plugin-executor', async (event, pluginId) => {
    if (!isSidebar(event) || !isId(pluginId)) return;
    if (!dialog || typeof dialog.showOpenDialog !== 'function') { setStatus('The file picker is not available'); return; }
    try {
      const executor = (panelOf(pluginId) || {}).executor;
      const label = (executor && executor.label) || 'Executable';
      const options = { title: `Select ${label}`, properties: ['openFile'] };
      if (executor && executor.extensions && executor.extensions.length) options.filters = [{ name: label, extensions: executor.extensions }, { name: 'All files', extensions: ['*'] }];
      const picked = await dialog.showOpenDialog(getWindow(), options);
      if (picked.canceled || !picked.filePaths.length) return;
      const r = await service.setExecutorPath(pluginId, picked.filePaths[0]);
      setStatus(r.ok ? `${label} set` : `File refused: ${r.error}`);
      notify();
    } catch (err) {
      logger.error('executor picker failed', err);
      setStatus('The file could not be set');
    }
  });

  ipcMain.on('silt:plugin-switch', async (event, pluginId, switchId, value) => {
    if (!isSidebar(event) || !isId(pluginId) || !isId(switchId)) return;
    if (typeof value !== 'boolean' && !(typeof value === 'string' && value.length <= 64)) return;
    const r = await service.setSwitch(pluginId, switchId, value);
    if (!r.ok) setStatus(`Switch error: ${r.error}`);
    notify();
  });

  ipcMain.on('silt:quick-action', async (event, pluginId, actionId) => {
    if (!isSidebar(event) || !isId(pluginId) || !isId(actionId)) return;
    const prompt = service.getQuickActionPrompt(pluginId, actionId);
    if (!prompt) return;
    const res = await sendText(`${service.getMessagePrefix()}${prompt}`);
    setStatus(res && res.ok ? 'Quick action pasted' : `Quick action failed (${(res && res.error) || 'unknown'})`);
  });
}

module.exports = { registerPluginIpc };
