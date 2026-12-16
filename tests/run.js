'use strict';
/**
 * Runs the whole SILT test suite: node tests/run.js
 * Plain Node, no dependencies, no Electron, no network.
 */
const { runAll } = require('./harness');

for (const file of ['config', 'sandbox', 'snapshots', 'tools', 'protocol', 'parser', 'page', 'pipeline', 'process', 'electron', 'contours', 'plugins', 'skills', 'rules']) require(`./${file}.test.js`);

runAll().then((failed) => process.exit(failed ? 1 : 0));
