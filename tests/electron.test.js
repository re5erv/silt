'use strict';
const assert = require('assert');
const { test } = require('./harness');
const { isAllowedNavigation, isSafeExternal } = require('../core/electron/navigation');
const { isAutoAllowed } = require('../core/electron/approvals');
const { createWindowManager, SIDEBAR_WIDTH } = require('../core/electron/windows');
const { watchNetworkErrors } = require('../core/electron/netlog');

test('navigation: only https on an allowed host or its subdomains', () => {
  const hosts = ['deepseek.com'];
  assert.ok(isAllowedNavigation('https://chat.deepseek.com/a/chat/s/1', hosts));
  assert.ok(isAllowedNavigation('https://deepseek.com/', hosts));
  for (const u of ['http://chat.deepseek.com/', 'https://evil-deepseek.com/', 'https://deepseek.com.evil.io/', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url']) assert.ok(!isAllowedNavigation(u, hosts), u);
  assert.ok(isSafeExternal('https://example.com') && !isSafeExternal('file:///x') && !isSafeExternal('x'));
});
test('approvals: auto-allow needs the exact prefix and no shell operators', () => {
  const allow = ['node --check', 'npm test'];
  for (const c of ['npm test', 'npm test -- --watch=false', 'node --check app.js']) assert.ok(isAutoAllowed(c, allow), c);
  for (const c of ['npm testx', 'npm', 'node app.js', 'npm test; rm -rf .', 'npm test && x', 'npm test | cat', 'npm test > out', 'npm test `id`', 'npm test $(id)', 'npm test\nrm x', '']) assert.ok(!isAutoAllowed(c, allow), JSON.stringify(c));
});

class FakeContents {
  constructor() { this.handlers = {}; this.sent = []; this.loaded = []; this.failLoad = false; this.session = { webRequest: { onErrorOccurred: (fn) => { this.onNetError = fn; } } }; }
  on(event, fn) { (this.handlers[event] = this.handlers[event] || []).push(fn); }
  setWindowOpenHandler(fn) { this.openHandler = fn; }
  loadURL(url) { this.loaded.push(url); return this.failLoad ? Promise.reject(new Error('offline')) : Promise.resolve(); }
  loadFile(file) { this.loaded.push(file); return Promise.resolve(); }
  send(...args) { this.sent.push(args); }
}
class FakeView {
  constructor(options) { this.options = options; this.webContents = new FakeContents(); this.bounds = null; this.visible = true; }
  setBounds(b) { this.bounds = b; }
  setVisible(v) { this.visible = v; }
}
class FakeWindow {
  constructor() { this.handlers = {}; this.contentView = { children: [], addChildView(v) { this.children.push(v); } }; }
  on(event, fn) { this.handlers[event] = fn; }
  getContentBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
}
function build() {
  const ipc = { handlers: {}, listeners: {}, handle(ch, fn) { this.handlers[ch] = fn; }, on(ch, fn) { this.listeners[ch] = fn; } };
  const opened = []; const logs = [];
  const ais = [{ id: 'one', name: 'One', url: 'https://one.example', hosts: ['one.example'] }, { id: 'two', name: 'Two', url: 'https://two.example', hosts: ['two.example'] }];
  const logger = { debug() {}, info() {}, warn: (m) => logs.push(['warn', m]), error: (m) => logs.push(['error', m]) };
  const created = []; const registered = [];
  class TrackedView extends FakeView { constructor(o) { super(o); created.push(this); } }
  const wm = createWindowManager({ electron: { BaseWindow: FakeWindow, WebContentsView: TrackedView, ipcMain: ipc, shell: { openExternal: (u) => { opened.push(u); return Promise.resolve(); } } }, ais, logger, sidebarPreload: '/p.js', sidebarHtml: '/s.html', pagePreload: '/pp.js', bridge: { register: (c, id) => registered.push([c, id]) } });
  return { wm, ipc, opened, logs, created, registered, ais, sidebar: created[0] };
}

test('windows: every view is created with the secure preferences', () => {
  const { wm, created } = build(); wm.select('one'); wm.select('two');
  assert.strictEqual(created.length, 3);
  for (const v of created) { const p = v.options.webPreferences; assert.strictEqual(p.contextIsolation, true); assert.strictEqual(p.nodeIntegration, false); assert.strictEqual(p.sandbox, true); }
  assert.strictEqual(created[0].options.webPreferences.preload, '/p.js');
});
test('windows: each AI has its own persistent partition and is created lazily', () => {
  const { wm, created } = build();
  assert.strictEqual(created.length, 1);
  wm.select('one'); assert.strictEqual(created.length, 2);
  wm.select('one'); assert.strictEqual(created.length, 2);
  wm.select('two');
  assert.deepStrictEqual(created.slice(1).map((v) => v.options.webPreferences.partition), ['persist:silt-one', 'persist:silt-two']);
  assert.deepStrictEqual(created.slice(1).map((v) => v.webContents.loaded[0]), ['https://one.example', 'https://two.example']);
});
test('windows: selecting shows one AI, hides the rest, lays out and tells the sidebar', () => {
  const { wm, created, sidebar } = build(); wm.select('one'); wm.select('two');
  const [, one, two] = created;
  assert.strictEqual(one.visible, false); assert.strictEqual(two.visible, true);
  assert.deepStrictEqual(two.bounds, { x: SIDEBAR_WIDTH, y: 0, width: 1200 - SIDEBAR_WIDTH, height: 800 });
  assert.deepStrictEqual(sidebar.bounds, { x: 0, y: 0, width: SIDEBAR_WIDTH, height: 800 });
  assert.deepStrictEqual(sidebar.webContents.sent.at(-1), ['silt:active', 'two']); assert.strictEqual(wm.getActiveId(), 'two');
});
test('windows: an unknown AI id is refused and logged', () => {
  const { wm, logs, created } = build();
  assert.strictEqual(wm.select('ghost'), false); assert.strictEqual(created.length, 1); assert.match(logs[0][1], /unknown AI id/);
});
test('windows: IPC accepts only the sidebar page', async () => {
  const { wm, ipc, created, sidebar } = build();
  const stranger = { sender: created[0] === sidebar ? {} : {} };
  assert.strictEqual(await ipc.handlers['silt:state'](stranger), null);
  ipc.listeners['silt:select'](stranger, 'two'); assert.strictEqual(wm.getActiveId(), null);
  const state = await ipc.handlers['silt:state']({ sender: sidebar.webContents });
  assert.deepStrictEqual(state, { ais: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }], active: null, status: '' });
  ipc.listeners['silt:select']({ sender: sidebar.webContents }, 'two'); assert.strictEqual(wm.getActiveId(), 'two');
  ipc.listeners['silt:select']({ sender: sidebar.webContents }, { evil: 1 }); assert.strictEqual(wm.getActiveId(), 'two');
});
test('windows: AI views cannot leave their hosts; popups and links go to the system browser', () => {
  const { wm, created, opened } = build(); wm.select('one');
  const view = created[1]; const [guard] = view.webContents.handlers['will-navigate'];
  let prevented = 0;
  guard({ url: 'https://one.example/chat', preventDefault: () => prevented++ }); assert.strictEqual(prevented, 0);
  guard({ url: 'https://evil.example/', preventDefault: () => prevented++ }); assert.strictEqual(prevented, 1);
  guard({ preventDefault: () => prevented++ }, 'https://legacy.example/'); assert.strictEqual(prevented, 2);
  guard({ url: 'file:///etc/passwd', preventDefault: () => prevented++ });
  assert.deepStrictEqual(opened, ['https://evil.example/', 'https://legacy.example/']);
  assert.deepStrictEqual(view.webContents.openHandler({ url: 'https://news.example/' }), { action: 'deny' }); assert.strictEqual(opened.at(-1), 'https://news.example/');
  assert.strictEqual(view.webContents.handlers['will-redirect'].length, 1);
});
test('windows: the sidebar never navigates and a failed page load is logged, not thrown', async () => {
  const { sidebar } = build();
  let prevented = false; sidebar.webContents.handlers['will-navigate'][0]({ url: 'https://one.example', preventDefault: () => { prevented = true; } });
  assert.ok(prevented);
  const b = build(); b.created[0].webContents.failLoad = false;
  const FailingView = class extends FakeView { constructor(o) { super(o); this.webContents.failLoad = true; } };
  const logs = [];
  const wm = createWindowManager({ electron: { BaseWindow: FakeWindow, WebContentsView: FailingView, ipcMain: { handle() {}, on() {} }, shell: {} }, ais: b.ais, logger: { debug() {}, info() {}, warn() {}, error: (m) => logs.push(m) }, sidebarPreload: '/p', sidebarHtml: '/h', pagePreload: '/pp', bridge: { register() {} } });
  wm.select('one'); await new Promise((r) => setImmediate(r));
  assert.ok(logs.some((m) => /cannot load https:\/\/one\.example/.test(m)));
});

test('netlog: a failing host is logged once per error, aborted requests are ignored', () => {
  let listener; const logs = [];
  watchNetworkErrors({ webRequest: { onErrorOccurred: (fn) => { listener = fn; } } }, { warn: (m) => logs.push(m) });
  const fail = (url, error) => listener({ url, error, resourceType: 'script' });
  fail('https://cdn.example/a.js', 'net::ERR_SSL_PROTOCOL_ERROR'); fail('https://cdn.example/b.js', 'net::ERR_SSL_PROTOCOL_ERROR');
  fail('https://cdn.example/c.js', 'net::ERR_CONNECTION_RESET'); fail('https://cdn.example/d.js', 'net::ERR_ABORTED'); fail('not a url', 'net::ERR_FAILED');
  assert.deepStrictEqual(logs, ['network error net::ERR_SSL_PROTOCOL_ERROR for cdn.example (script)', 'network error net::ERR_CONNECTION_RESET for cdn.example (script)', 'network error net::ERR_FAILED for not a url (script)']);
});
test('windows: every AI view logs its network errors', () => {
  const { wm, created } = build(); wm.select('one');
  assert.strictEqual(typeof created[1].webContents.onNetError, 'function');
});
test('windows: AI views get the page preload, keep running in the background and are registered with the bridge', () => {
  const { wm, created, registered } = build(); wm.select('one'); wm.select('two');
  for (const v of created.slice(1)) { assert.strictEqual(v.options.webPreferences.preload, '/pp.js'); assert.strictEqual(v.options.webPreferences.backgroundThrottling, false); }
  assert.deepStrictEqual(registered.map(([c, id]) => [c, id]), [[created[1].webContents, 'one'], [created[2].webContents, 'two']]);
  assert.strictEqual(created[0].options.webPreferences.preload, '/p.js');
});
test('windows: the status line is sent to the sidebar, shortened, and is part of the state it asks for', async () => {
  const { wm, ipc, sidebar } = build();
  wm.setStatus('deepseek: 2 command(s) done'); wm.setStatus('x'.repeat(500));
  assert.deepStrictEqual(sidebar.webContents.sent[0], ['silt:status', 'deepseek: 2 command(s) done']);
  assert.strictEqual(sidebar.webContents.sent[1][1].length, 200);
  assert.strictEqual((await ipc.handlers['silt:state']({ sender: sidebar.webContents })).status.length, 200);
});
