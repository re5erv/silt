'use strict';
const assert = require('assert');
const { test } = require('./harness');
const { getAdapter, defineAdapter } = require('../core/adapters');
const { textOf, createReader } = require('../core/electron/page-preload');
const { createPageBridge } = require('../core/electron/page-bridge');

// ---- a tiny fake node tree: just what textOf touches ----
const t = (s) => ({ nodeType: 3, nodeValue: s });
const e = (tag, kids = [], cls = []) => ({
  nodeType: 1, tagName: tag, childNodes: kids,
  matches: (sel) => sel.split(',').some((x) => cls.includes(x.trim().replace(/^\./, ''))),
  get textContent() { return kids.map((k) => (k.nodeType === 3 ? k.nodeValue : k.textContent)).join(''); },
});

test('adapters: DeepSeek and Qwen are complete, unknown sites have none, broken adapters are refused', () => {
  for (const id of ['deepseek', 'qwen']) {
    const a = getAdapter(id);
    assert.strictEqual(a.id, id); assert.ok(a.editor.length && a.send.length && a.replies); assert.ok(a.pollMs >= 100 && a.settleMs >= 100);
  }
  assert.strictEqual(getAdapter('deepseek').exclude, '.ds-think-content'); assert.strictEqual(getAdapter('qwen').settleMs, 2500);
  assert.strictEqual(getAdapter('gemini'), null);
  const ok = { id: 'x', editor: ['textarea'], send: ['button'], replies: '.r' };
  assert.strictEqual(defineAdapter(ok).pollMs, 500);
  for (const bad of [{ ...ok, replies: '' }, { ...ok, editor: [] }, { ...ok, send: [''] }, { ...ok, pollMs: 5 }, { ...ok, exclude: 3 }, { ...ok, id: '' }]) assert.throws(() => defineAdapter(bad));
});
test('page text: blocks and <br> become line breaks, code blocks and inline parts stay exact', () => {
  const reply = e('DIV', [
    e('P', [t('Here it is:')]), e('P', [t('a'), e('SPAN', [t('b')]), t('c'), e('BR'), t('d')]),
    e('DIV', [e('DIV', [t('json'), t('Copy')], ['banner']), e('PRE', [e('CODE', [e('SPAN', [t('{"a":')]), e('SPAN', [t('1}\n  next')])])])]),
    e('SCRIPT', [t('alert(1)')]), e('P', [t('Done.')]),
  ]);
  assert.strictEqual(textOf(reply, null), 'Here it is:\nabc\nd\njsonCopy\n{"a":1}\n  next\nDone.');
  assert.ok(!textOf(reply, '.banner').includes('Copy'));
});
test('page text: an excluded "thinking" block is skipped', () => {
  assert.strictEqual(textOf(e('DIV', [e('DIV', [t('hmm')], ['think']), e('P', [t('answer')])]), '.think'), 'answer');
});

const snap = (o) => ({ path: '/chat/1', count: 2, text: 'reply', generating: false, ...o });
test('reader: nothing while the AI writes, one report after the text settles, never twice', () => {
  const r = createReader({ settleMs: 1000 });
  assert.strictEqual(r.step(snap({ count: 1, text: 'old' }), 0), null);                              // first look: baseline
  assert.strictEqual(r.step(snap({ text: 'he', generating: true }), 100), null);
  assert.strictEqual(r.step(snap({ text: 'hello', generating: true }), 200), null);
  assert.strictEqual(r.step(snap({ text: 'hello' }), 300), null);
  assert.strictEqual(r.step(snap({ text: 'hello' }), 1100), null);                                   // 900 ms since the last change is not enough
  assert.deepStrictEqual(r.step(snap({ text: 'hello' }), 1200), { path: '/chat/1', index: 1, count: 2, text: 'hello' });
  assert.strictEqual(r.step(snap({ text: 'hello' }), 5000), null);
});
test('reader: the reply on the page at load is old; a reply seen being written, a new one and a changed one are not', () => {
  const r = createReader({ settleMs: 100 });
  r.step(snap({ count: 3, text: 'history' }), 0);
  assert.strictEqual(r.step(snap({ count: 3, text: 'history' }), 500), null);                         // old reply: never reported
  assert.strictEqual(r.step(snap({ count: 3, text: 'history' }), 900), null);
  assert.ok(r.step(snap({ count: 4, text: 'new' }), 1000) === null && r.step(snap({ count: 4, text: 'new' }), 1200).index === 3);
  assert.strictEqual(r.step(snap({ count: 4, text: 'regenerated' }), 1300), null);
  assert.strictEqual(r.step(snap({ count: 4, text: 'regenerated' }), 1500).text, 'regenerated');
  const w = createReader({ settleMs: 100 });                                                          // the page was opened while the AI was writing
  w.step(snap({ count: 1, text: 'par', generating: true }), 0);
  w.step(snap({ count: 1, text: 'partial' }), 50);
  assert.strictEqual(w.step(snap({ count: 1, text: 'partial' }), 400).text, 'partial');
});
test('reader: another chat starts a new baseline', () => {
  const r = createReader({ settleMs: 100 });
  r.step(snap({ path: '/a', count: 2, text: 'A' }), 0);
  r.step(snap({ path: '/b', count: 5, text: 'B history' }), 100);
  assert.strictEqual(r.step(snap({ path: '/b', count: 5, text: 'B history' }), 400), null);
});

// ---- the bridge, with a fake ipcMain and fake web contents ----
function bridgeSetup(onReply = () => {}, getAdapterFn = (id) => (id === 'deepseek' ? { id } : null), sendTimeoutMs = 150) {
  const ipc = { handlers: {}, listeners: {}, handle(ch, fn) { this.handlers[ch] = fn; }, on(ch, fn) { this.listeners[ch] = fn; } };
  const logs = []; const logger = { debug() {}, info() {}, warn: (m) => logs.push(m), error: (m) => logs.push(m) };
  const bridge = createPageBridge({ ipcMain: ipc, getAdapter: getAdapterFn, logger, onReply, sendTimeoutMs });
  const contents = (id) => ({ id, sent: [], destroyed: false, send(...a) { this.sent.push(a); }, isDestroyed() { return this.destroyed; } });
  return { ipc, logs, bridge, contents };
}
test('bridge: only registered views get an adapter; replies are routed with the AI id and checked', () => {
  const got = []; const s = bridgeSetup((r) => got.push(r)); const ds = s.contents(1);
  s.bridge.register(ds, 'deepseek');
  assert.deepStrictEqual(s.ipc.handlers['silt:page-adapter']({ sender: ds }), { id: 'deepseek' });
  assert.strictEqual(s.ipc.handlers['silt:page-adapter']({ sender: s.contents(99) }), null);
  const reply = { path: '/c', index: 1, count: 2, text: 'hi' };
  s.ipc.listeners['silt:reply']({ sender: ds }, reply);
  assert.deepStrictEqual(got, [{ aiId: 'deepseek', ...reply }]);
  for (const bad of [null, { ...reply, text: 5 }, { ...reply, text: 'x'.repeat(500001) }, { ...reply, index: -1 }, { ...reply, count: 1 }, { ...reply, path: 'p'.repeat(501) }]) s.ipc.listeners['silt:reply']({ sender: ds }, bad);
  s.ipc.listeners['silt:reply']({ sender: s.contents(99) }, reply);
  assert.strictEqual(got.length, 1); assert.strictEqual(s.logs.filter((m) => /malformed/.test(m)).length, 6); assert.ok(s.logs.some((m) => /not an AI chat/.test(m)));
});
test('bridge: send resolves with the page answer; a wrong sender, a silent page, a closed chat and a missing adapter fail clearly', async () => {
  const s = bridgeSetup(); const ds = s.contents(1); const gem = s.contents(2);
  s.bridge.register(ds, 'deepseek'); s.bridge.register(gem, 'gemini');
  assert.ok(s.logs.some((m) => /gemini: there is no adapter/.test(m)));
  const p1 = s.bridge.send('deepseek', 'text');
  assert.deepStrictEqual(ds.sent[0][0], 'silt:send'); assert.strictEqual(ds.sent[0][1].text, 'text');
  s.ipc.listeners['silt:send-result']({ sender: gem }, { id: ds.sent[0][1].id, ok: true });          // the wrong window answers: ignored
  s.ipc.listeners['silt:send-result']({ sender: ds }, { id: ds.sent[0][1].id, ok: false, error: 'no button' });
  assert.deepStrictEqual(await p1, { ok: false, error: 'no button' });
  const p2 = s.bridge.send('deepseek', 'again'); s.ipc.listeners['silt:send-result']({ sender: ds }, { id: ds.sent[1][1].id, ok: true });
  assert.deepStrictEqual(await p2, { ok: true });
  assert.match((await s.bridge.send('deepseek', 'silent')).error, /did not answer in time/);
  assert.match((await s.bridge.send('qwen', 'x')).error, /not open/);
  assert.match((await s.bridge.send('gemini', 'x')).error, /no adapter/);
  ds.destroyed = true; assert.match((await s.bridge.send('deepseek', 'x')).error, /not open/);
});

test('engine: healed selectors that arrive after load replace the old ones; the history on the page is not re-reported', () => {
  const { createEngine } = require('../core/electron/page-preload');
  const pages = { '.old': [], '.new': [e('DIV', [t('history')])] };
  const doc = { addEventListener() {}, querySelector: (s) => { if (s === '!!bad') throw new SyntaxError('bad selector'); return null; }, querySelectorAll: (s) => pages[s] || [] };
  const base = { id: 'k', editor: ['textarea'], send: ['button'], replies: '.old', exclude: null, stopIcon: null, stopButton: null, pollMs: 100, settleMs: 100 };
  let now = 0, tick = null;
  const engine = createEngine(base, { document: doc, location: { pathname: '/c' }, window: {}, setInterval: (fn) => { tick = fn; return 1; }, clearInterval() {}, now: () => now, sleep: async () => {} });
  const reports = [];
  engine.watch((r) => reports.push(r));
  tick();
  assert.strictEqual(engine.snapshot().text, '');                                                     // the old selector finds nothing
  assert.strictEqual(engine.setAdapter({ ...base, replies: '!!bad' }), false);                        // a selector the page rejects
  assert.strictEqual(engine.setAdapter({ replies: '' }), false);                                      // a malformed adapter
  assert.strictEqual(engine.setAdapter({ ...base, replies: '.new' }), true);
  for (now = 200; now <= 4000; now += 900) tick();
  assert.deepStrictEqual(reports, []);                                                                // history is old, not a new reply
  pages['.new'] = [e('DIV', [t('history')]), e('DIV', [t('{"tool":"list_files","arguments":{"depth":3}}')])];
  now = 4100; tick(); now = 4300; tick(); now = 4500; tick();
  assert.strictEqual(reports.length, 1);
  assert.strictEqual(reports[0].text, '{"tool":"list_files","arguments":{"depth":3}}');
});
