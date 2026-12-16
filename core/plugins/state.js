'use strict';
/**
 * @module plugins/state
 * Remembers the active preset, the enabled skills, and each plugin's input folder, executor binary and switches in .silt/plugins.json.
 * Files written by older versions (with a single "active" plugin) are still read.
 */
const fs = require('fs');
const path = require('path');
const { ID_RE } = require('./manifest');

const DEFAULT_ACTIVE = 'silt';

/**
 * Creates the persistent plugin state store.
 * @param {{file: string, logger: object}} options
 * @returns {object}
 */
function createPluginState({ file, logger }) {

  let data = { version: 2, activePreset: DEFAULT_ACTIVE, enabledSkills: [], inputDirs: {}, executorPaths: {}, switchValues: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const preset = parsed && (parsed.activePreset !== undefined ? parsed.activePreset : parsed.active);
    if (typeof preset === 'string' && ID_RE.test(preset)) data.activePreset = preset;
    if (parsed && Array.isArray(parsed.enabledSkills)) data.enabledSkills = [...new Set(parsed.enabledSkills.filter((id) => typeof id === 'string' && ID_RE.test(id)))].slice(0, 64);
    if (parsed && parsed.inputDirs && typeof parsed.inputDirs === 'object' && !Array.isArray(parsed.inputDirs)) {
      for (const [id, dir] of Object.entries(parsed.inputDirs)) if (ID_RE.test(id) && typeof dir === 'string' && dir) data.inputDirs[id] = dir;
    }
    if (parsed && parsed.executorPaths && typeof parsed.executorPaths === 'object' && !Array.isArray(parsed.executorPaths)) {
      for (const [id, exe] of Object.entries(parsed.executorPaths)) if (ID_RE.test(id) && typeof exe === 'string' && exe) data.executorPaths[id] = exe;
    }
    if (parsed && parsed.switchValues && typeof parsed.switchValues === 'object' && !Array.isArray(parsed.switchValues)) {
      for (const [id, map] of Object.entries(parsed.switchValues)) {
        if (ID_RE.test(id) && map && typeof map === 'object' && !Array.isArray(map)) {
          data.switchValues[id] = {};
          for (const [k, v] of Object.entries(map)) {
            if (typeof v === 'boolean' || (typeof v === 'string' && v.length <= 64)) data.switchValues[id][k] = v;
          }
        }
      }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') logger.warn(`plugin state ${file} is unreadable, starting with defaults: ${err.message}`);
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
      fs.renameSync(tmp, file);
      return true;
    } catch (err) {
      logger.error(`cannot save ${file}`, err);
      return false;
    }
  }

  return {
    getActive: () => data.activePreset,
    setActive(id) {
      if (typeof id !== 'string' || !ID_RE.test(id)) return false;
      data.activePreset = id;
      return save();
    },
    getSkills: () => data.enabledSkills.slice(),
    setSkills(ids) {
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && ID_RE.test(id))) return false;
      data.enabledSkills = [...new Set(ids)];
      return save();
    },
    getInputDir: (id) => data.inputDirs[id] || null,
    setInputDir(id, dir) {
      if (typeof id !== 'string' || !ID_RE.test(id)) return false;
      if (dir) data.inputDirs[id] = dir; else delete data.inputDirs[id];
      return save();
    },
    getExecutorPath: (id) => data.executorPaths[id] || null,
    setExecutorPath(id, exe) {
      if (typeof id !== 'string' || !ID_RE.test(id)) return false;
      if (exe) data.executorPaths[id] = exe; else delete data.executorPaths[id];
      return save();
    },
    getSwitches: (id) => ({ ...(data.switchValues[id] || {}) }),
    setSwitch(id, switchId, value) {
      if (typeof id !== 'string' || !ID_RE.test(id) || typeof switchId !== 'string') return false;
      if (typeof value !== 'boolean' && typeof value !== 'string') return false;
      if (!data.switchValues[id]) data.switchValues[id] = {};
      data.switchValues[id][switchId] = value;
      return save();
    },
  };
}

module.exports = { createPluginState, DEFAULT_ACTIVE };
