'use strict';
/**
 * @module pipeline/ledger
 * Remembers which AI replies were already handled (also across restarts), so a reply is never run twice.
 * Keeps the newest "max" keys in one small JSON file.
 */
const fs = require('fs');
const path = require('path');

/**
 * Opens (or starts) the ledger.
 * @param {{file: string, max: number, logger: import('../logger').Logger}} options
 * @returns {{has: (key: string) => boolean, add: (key: string) => void}}
 */
function createLedger({ file, max, logger }) {
  let keys = [];
  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(parsed)) throw new Error('not a list');
      keys = parsed.filter((k) => typeof k === 'string').slice(-max);
    } catch (err) {
      logger.warn(`ledger ${file} is damaged (${err.message}); starting with an empty one`);
    }
  }
  return {
    has: (key) => keys.includes(key),
    add(key) {
      keys = [...keys, key].slice(-max);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(keys));
    },
  };
}

module.exports = { createLedger };
