'use strict';
/**
 * @module tests/harness
 * A minimal test registry and temp-folder helper. No dependencies.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tests = [];

/**
 * Registers a test.
 * @param {string} name
 * @param {() => Promise<void>|void} fn
 */
function test(name, fn) { tests.push({ name, fn }); }

/**
 * Creates an empty temporary folder.
 * @param {string} [prefix]
 * @returns {string}
 */
function tmpDir(prefix = 'silt-test-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

/**
 * Runs every registered test and prints a summary.
 * @returns {Promise<number>} The number of failed tests.
 */
async function runAll() {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); process.stdout.write(`ok   ${t.name}\n`); } catch (err) { failed++; process.stdout.write(`FAIL ${t.name}\n     ${String(err && err.message).split('\n').join('\n     ')}\n`); }
  }
  process.stdout.write(`\n${tests.length - failed}/${tests.length} passed\n`);
  return failed;
}

module.exports = { test, tmpDir, runAll };
