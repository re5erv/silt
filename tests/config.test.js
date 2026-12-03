'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, tmpDir } = require('./harness');
const { loadConfig, loadAIs, validateConfig, resolvePaths, ConfigError } = require('../core/config');

const good = () => JSON.parse(JSON.stringify(loadConfig()));

test('config: the shipped configuration is valid', () => {
  assert.strictEqual(loadConfig().commands.enabled, true);
  assert.deepStrictEqual(loadAIs().map((a) => a.id), ['deepseek', 'qwen', 'kimi']);
});
test('config: every problem is listed at once', () => {
  const c = good(); delete c.limits.maxReadBytes; c.snapshots.keep = 0; c.logging.level = 'loud'; c.commands.autoAllow = [''];
  assert.throws(() => validateConfig(c), (e) => e instanceof ConfigError && /limits\.maxReadBytes: missing/.test(e.message) && /snapshots\.keep/.test(e.message) && /logging\.level/.test(e.message) && /commands\.autoAllow/.test(e.message));
});
test('config: default timeout above the maximum is rejected', () => {
  const c = good(); c.commands.defaultTimeoutMs = 400000;
  assert.throws(() => validateConfig(c), /must not exceed/);
});
test('config: a broken file is reported with its name', () => {
  const f = path.join(tmpDir(), 'bad.json'); fs.writeFileSync(f, '{nope');
  assert.throws(() => loadConfig(f), (e) => e instanceof ConfigError && e.message.includes('bad.json'));
  assert.throws(() => loadConfig(path.join(tmpDir(), 'missing.json')), /Cannot read/);
});
test('config: AI list rules', () => {
  const dir = tmpDir(); const write = (v) => { const f = path.join(dir, `a${Math.random()}.json`); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  const ai = { id: 'x', name: 'X', url: 'https://x.example', hosts: ['x.example'] };
  assert.strictEqual(loadAIs(write([ai])).length, 1);
  assert.throws(() => loadAIs(write([{ ...ai, url: 'http://x.example' }])), /https url/);
  assert.throws(() => loadAIs(write([ai, ai])), /duplicate/);
  assert.throws(() => loadAIs(write([{ ...ai, id: 'Bad Id' }])), /every AI needs/);
  assert.throws(() => loadAIs(write([])), /non-empty list/);
});
test('config: paths are absolute and inside the project folder', () => {
  const p = resolvePaths('/opt/silt', loadConfig());
  assert.strictEqual(p.roof, path.resolve('/opt/silt/roof'));
  assert.strictEqual(p.snapshots, path.resolve('/opt/silt/.silt/snapshots'));
  assert.ok(!p.roof.startsWith(p.runtime) && !p.runtime.startsWith(p.roof));
});

