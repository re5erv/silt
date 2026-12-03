'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, tmpDir } = require('./harness');
const { createStore } = require('../core/snapshots/store');
const { createAutoSnapshotter } = require('../core/snapshots/auto');

function setup(extra = {}) {
  const base = tmpDir(); const roof = path.join(base, 'roof'); fs.mkdirSync(roof);
  let tick = 0;
  const store = createStore({ roofDir: roof, snapshotsDir: path.join(base, 'snaps'), exclude: ['node_modules'], keep: 30, maxBytes: 1e8, now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)), ...extra });
  return { base, roof, store };
}
const put = (roof, rel, text) => { fs.mkdirSync(path.dirname(path.join(roof, rel)), { recursive: true }); fs.writeFileSync(path.join(roof, rel), text); };
const read = (roof, rel) => fs.readFileSync(path.join(roof, rel), 'utf8');

test('snapshots: create, list newest first, latest skips safety snapshots', () => {
  const { roof, store } = setup();
  put(roof, 'a.txt', '1');
  const s1 = store.create('one'); const s2 = store.create('two', 'auto'); store.create('safe', 'safety');
  assert.deepStrictEqual(store.list().map((m) => m.label), ['safe', 'two', 'one']);
  assert.strictEqual(store.latest().id, s2.id);
  assert.strictEqual(s1.files, 1);
});
test('snapshots: rollback restores files, removes new ones and brings back deleted ones', () => {
  const { roof, store } = setup();
  put(roof, 'keep.txt', 'v1'); put(roof, 'dir/gone.txt', 'old');
  const s = store.create('before');
  put(roof, 'keep.txt', 'v2'); put(roof, 'new.txt', 'x'); fs.rmSync(path.join(roof, 'dir'), { recursive: true });
  store.restore(s.id);
  assert.strictEqual(read(roof, 'keep.txt'), 'v1');
  assert.strictEqual(read(roof, 'dir/gone.txt'), 'old');
  assert.ok(!fs.existsSync(path.join(roof, 'new.txt')));
});
test('snapshots: a rollback can be undone through its safety snapshot', () => {
  const { roof, store } = setup();
  put(roof, 'f.txt', 'good'); const s = store.create('good');
  put(roof, 'f.txt', 'work in progress');
  const { safety } = store.restore(s.id);
  assert.strictEqual(read(roof, 'f.txt'), 'good');
  store.restore(safety.id);
  assert.strictEqual(read(roof, 'f.txt'), 'work in progress');
});
test('snapshots: excluded folders are neither copied nor deleted', () => {
  const { roof, store } = setup();
  put(roof, 'node_modules/pkg/index.js', 'dep'); put(roof, 'a.txt', '1');
  const s = store.create('x');
  assert.strictEqual(s.files, 1);
  put(roof, 'a.txt', '2'); store.restore(s.id);
  assert.strictEqual(read(roof, 'node_modules/pkg/index.js'), 'dep');
});
test('snapshots: symlinks are skipped and counted', () => {
  const { base, roof, store } = setup();
  fs.writeFileSync(path.join(base, 'target.txt'), 'x'); fs.symlinkSync(path.join(base, 'target.txt'), path.join(roof, 'l'));
  put(roof, 'a.txt', '1');
  const s = store.create('x');
  assert.strictEqual(s.skippedSymlinks, 1); assert.strictEqual(s.files, 1);
});
test('snapshots: only the newest "keep" are kept, and restore works even with keep=1', () => {
  const { roof, store } = setup({ keep: 1 });
  put(roof, 'a.txt', 'v1'); const s1 = store.create('one');
  put(roof, 'a.txt', 'v2'); store.create('two');
  assert.strictEqual(store.list().length, 1);
  put(roof, 'a.txt', 'v3');
  const { restored } = store.restore(store.list()[0].id);
  assert.strictEqual(restored.label, 'two'); assert.strictEqual(read(roof, 'a.txt'), 'v2');
  assert.notStrictEqual(s1.id, restored.id);
});
test('snapshots: the size limit stops a snapshot and leaves nothing behind', () => {
  const { base, roof, store } = setup({ maxBytes: 10 });
  put(roof, 'big.txt', 'x'.repeat(100));
  assert.throws(() => store.create('big'), /larger than the snapshot limit/);
  assert.deepStrictEqual(fs.existsSync(path.join(base, 'snaps')) ? fs.readdirSync(path.join(base, 'snaps')) : [], []);
});
test('snapshots: bad and unknown ids are refused', () => {
  const { store } = setup();
  assert.throws(() => store.restore('../../etc'), /not a snapshot id/);
  assert.throws(() => store.restore('s20260101000000000'), /does not exist/);
});
test('auto snapshot: one snapshot per quiet window, again after reset', () => {
  const { roof, store } = setup();
  put(roof, 'a.txt', '1');
  let now = 1000; const auto = createAutoSnapshotter({ store, enabled: true, windowMs: 60000, now: () => now });
  assert.ok(auto.beforeChange('a')); assert.strictEqual(auto.beforeChange('b'), null);
  now += 61000; assert.ok(auto.beforeChange('c'));
  auto.reset(); assert.ok(auto.beforeChange('d'));
  assert.strictEqual(store.list().length, 3);
  assert.strictEqual(createAutoSnapshotter({ store, enabled: false, windowMs: 0 }).beforeChange('x'), null);
});
