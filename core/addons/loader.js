'use strict';
/**
 * @module addons/loader
 * Loads optional user extensions from the top-level addons/ folder without touching core/.
 */
const fs = require('fs');
const path = require('path');

/**
 * Loads all .js addon modules from addonsDir and runs safe lifecycle hooks.
 * @param {{addonsDir: string, logger: import('../logger').Logger}} opts
 */
function createAddonHost({ addonsDir, logger }) {
  const addons = [];

  if (fs.existsSync(addonsDir)) {
    for (const entry of fs.readdirSync(addonsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
      const fullPath = path.join(addonsDir, entry.name);
      try {
        const mod = require(fullPath);
        addons.push({ name: entry.name, mod });
        logger.info(`addon loaded: ${entry.name}`);
      } catch (err) {
        logger.error(`addon failed to load (${entry.name})`, err);
      }
    }
  }

  function runHook(hookName, ...args) {
    for (const { name, mod } of addons) {
      if (typeof mod[hookName] !== 'function') continue;
      try {
        mod[hookName](...args);
      } catch (err) {
        logger.error(`addon error in ${name}.${hookName}`, err);
      }
    }
  }

  return { count: () => addons.length, runHook };
}

module.exports = { createAddonHost };