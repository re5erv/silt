'use strict';

/**
 * Tests for core/layout: token stability rules, probe script building, cache
 * store, healing flow (with a scripted page), and SILT architecture limits.
 * Run: node tests/layout.test.js   (plain Node, no dependencies)
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const layoutDir = path.join(root, 'core', 'layout');
const config = require(path.join(root, 'core', 'config', 'layout.json'));
const { selectors } = require(path.join(layoutDir, 'probe', 'selectors'));
const { buildScript } = require(path.join(layoutDir, 'inject'));
const { createStore } = require(path.join(layoutDir, 'store'));
const { createResolver } = require(path.join(layoutDir, 'resolver'));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'silt-layout-'));

function listJs(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listJs(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []);
}

test('stableToken accepts hand-written classes and rejects generated ones', () => {
  const { stableToken, stableValue } = selectors(config, {}, {});
  ['ds-markdown', 'composer', 'prose', 'Chat_bot', 'send_q7', 'col-md-6'].forEach((t) => assert.ok(stableToken(t), t));
  ['css-1a2b3c', 'sc-bdVaJa', 'Chat_user__x9Kd2', 'a1b2c3d4', 'fbb737a4', '_3fk2a', 'w-[200px]', 'xkcdzqw'].forEach((t) => assert.ok(!stableToken(t), t));
  assert.ok(stableValue('Send message'));
  assert.ok(!stableValue(':r12:') && !stableValue('radix-abc') && !stableValue('9f8e7d6c5b4a3'));
});

test('buildScript produces parseable, self-contained probe scripts', () => {
  ['discover', 'check'].forEach((name) => {
    const script = buildScript(name, { selectors: { input: 'textarea' }, userSample: 'x', mode: 'idle' }, config);
    assert.doesNotThrow(() => new vm.Script(script));
    assert.ok(!/\brequire\(|\bmodule\.|\bprocess\./.test(script), 'probe must not touch node globals');
    assert.ok(script.includes('return ' + name + '('));
  });
  assert.throws(() => buildScript('evil', {}, config), /Unknown probe entry/);
});

test('store: roundtrip, TTL, corruption and drop never throw', () => {
  const dir = tmpDir();
  let t = 1000;
  const store = createStore({ dir, ttlMs: 500, now: () => t });
  assert.strictEqual(store.get('chat.deepseek.com'), null);
  assert.ok(store.set('chat.deepseek.com', { input: { selector: 'textarea', confidence: 0.9 } }));
  assert.strictEqual(store.get('chat.deepseek.com').selectors.input.selector, 'textarea');
  assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp')), 'no temp file left behind');
  t += 501;
  assert.strictEqual(store.get('chat.deepseek.com'), null, 'expired');
  fs.writeFileSync(path.join(dir, 'broken.json'), '{not json');
  assert.strictEqual(store.get('broken'), null);
  assert.ok(store.drop('broken'));
  assert.ok(!store.drop('broken'));
});

/** Scripted page: answers the probe scripts from a table instead of a real DOM. */
function fakePage(opts) {
  const calls = { check: 0, discover: 0 };
  async function run(wc, script) {
    if (opts.down) throw new Error('page is gone');
    const m = /return (check|discover)\((.*), geometry, selectors, roles\);/.exec(script);
    const payload = JSON.parse(m[2]);
    calls[m[1]]++;
    if (m[1] === 'discover') return opts.discovered;
    const res = {};
    Object.keys(payload.selectors).forEach((r) => {
      const works = opts.working.indexOf(payload.selectors[r]) !== -1;
      res[r] = { ok: works ? true : (r === 'reply' && opts.dormantReply ? null : false), count: works ? 1 : 0 };
    });
    return res;
  }
  return { run, calls };
}

function resolverFor(page, store) {
  return createResolver({ run: page.run, store, config });
}

const BASE = { input: 'textarea.old', send: 'button.old', reply: 'div.old' };
const FOUND = {
  ok: true,
  roles: {
    input: { selector: 'textarea.new', confidence: 0.9 },
    send: { selector: 'button.new', confidence: 0.8 },
    reply: { selector: 'div.new', confidence: 0.85 }
  }
};
const NEW_WORKING = ['textarea.new', 'button.new', 'div.new'];
const freshStore = () => createStore({ dir: tmpDir(), ttlMs: 1e6 });

test('healthy adapter: ok, no discovery, nothing saved', async () => {
  const page = fakePage({ working: ['textarea.old', 'button.old', 'div.old'] });
  const store = freshStore();
  const r = await resolverFor(page, store).resolve({}, 'site', BASE);
  assert.ok(r.ok && r.source === 'adapter' && !r.needsHeal);
  assert.strictEqual(page.calls.discover, 0);
  assert.strictEqual(store.get('site'), null);
});

test('reply is dormant (ok=null) in an empty chat: not treated as broken', async () => {
  const page = fakePage({ working: ['textarea.old', 'button.old'], dormantReply: true });
  const r = await resolverFor(page, freshStore()).resolve({}, 'site', BASE);
  assert.ok(r.ok && !r.needsHeal && page.calls.discover === 0);
});

test('resolve on a broken page asks for approval and does NOT search or save', async () => {
  const page = fakePage({ working: NEW_WORKING, discovered: FOUND });
  const store = freshStore();
  const r = await resolverFor(page, store).resolve({}, 'site', BASE);
  assert.ok(!r.ok && r.needsHeal);
  assert.strictEqual(page.calls.discover, 0, 'no discovery before the user agrees');
  assert.strictEqual(store.get('site'), null, 'nothing saved before the user agrees');
  assert.deepStrictEqual(r.problems.map((p) => p.role).sort(), ['input', 'reply', 'send']);
  assert.ok(r.problems.every((p) => typeof p.symptom === 'string' && p.symptom.length > 5));
});

test('heal after approval: finds selectors, saves them, later resolve uses the cache', async () => {
  const store = freshStore();
  const page = fakePage({ working: NEW_WORKING, discovered: FOUND });
  const healed = await resolverFor(page, store).heal({}, 'site', BASE);
  assert.ok(healed.ok);
  assert.strictEqual(healed.source, 'scout');
  assert.deepStrictEqual(healed.healed.sort(), ['input', 'reply', 'send']);
  assert.strictEqual(healed.selectors.send, 'button.new');
  const again = fakePage({ working: NEW_WORKING, discovered: FOUND });
  const next = await resolverFor(again, store).resolve({}, 'site', BASE);
  assert.ok(next.ok);
  assert.strictEqual(next.source, 'cache');
  assert.strictEqual(again.calls.discover, 0);
});

test('stale cache is dropped and the user is asked again', async () => {
  const store = freshStore();
  store.set('site', { input: { selector: 'textarea.gone', confidence: 0.9 } });
  const page = fakePage({ working: [], discovered: FOUND });
  const r = await resolverFor(page, store).resolve({}, 'site', BASE);
  assert.ok(r.needsHeal);
  assert.strictEqual(store.get('site'), null);
});

test('heal replaces only broken roles; working adapter selectors stay', async () => {
  const page = fakePage({ working: ['textarea.old', 'button.new', 'div.old'], discovered: FOUND });
  const r = await resolverFor(page, freshStore()).heal({}, 'site', BASE);
  assert.deepStrictEqual(r.healed, ['send']);
  assert.deepStrictEqual(r.selectors, { input: 'textarea.old', send: 'button.new', reply: 'div.old' });
});

test('heal with force re-detects a role that passes the check but reads wrong text', async () => {
  const page = fakePage({ working: ['textarea.old', 'button.old', 'div.old', 'div.new'], discovered: FOUND });
  const r = await resolverFor(page, freshStore()).heal({}, 'site', BASE, { force: ['reply'] });
  assert.deepStrictEqual(r.healed, ['reply']);
  assert.strictEqual(r.selectors.reply, 'div.new');
  assert.strictEqual(r.selectors.input, 'textarea.old');
});

test('heal with nothing broken is a no-op', async () => {
  const page = fakePage({ working: ['textarea.old', 'button.old', 'div.old'], discovered: FOUND });
  const r = await resolverFor(page, freshStore()).heal({}, 'site', BASE);
  assert.ok(r.ok && !r.healed.length);
  assert.strictEqual(page.calls.discover, 0);
});

test('low-confidence discovery is not adopted and the problem stays reported', async () => {
  const weak = { ok: true, roles: { input: { selector: 'textarea.new', confidence: 0.2 } } };
  const page = fakePage({ working: ['textarea.new'], discovered: weak });
  const store = freshStore();
  const r = await resolverFor(page, store).heal({}, 'site', BASE);
  assert.ok(!r.ok);
  assert.deepStrictEqual(r.healed, []);
  assert.ok(r.problems.some((p) => p.role === 'input'));
  assert.strictEqual(store.get('site'), null);
});

test('failed discovery returns a clean failure, never throws', async () => {
  const page = fakePage({ working: [], discovered: { ok: false, error: 'no-input' } });
  const r = await resolverFor(page, freshStore()).heal({}, 'site', BASE);
  assert.ok(!r.ok);
  assert.strictEqual(r.reason, 'no-input');
});

test('parallel heals share one run', async () => {
  const page = fakePage({ working: NEW_WORKING, discovered: FOUND });
  const res = resolverFor(page, freshStore());
  const [a, b] = await Promise.all([res.heal({}, 'site', BASE), res.heal({}, 'site', BASE)]);
  assert.strictEqual(a, b);
  assert.strictEqual(page.calls.discover, 1);
});

test('unreachable page returns a clean failure, never throws', async () => {
  const res = resolverFor(fakePage({ down: true }), freshStore());
  assert.strictEqual((await res.resolve({}, 'site', BASE)).reason, 'page-unreachable');
  assert.strictEqual((await res.heal({}, 'site', BASE)).reason, 'page-unreachable');
});

test('architecture: file size, folder names, forbidden dependencies', () => {
  const files = listJs(layoutDir).concat(path.join(__filename));
  files.forEach((f) => {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(Buffer.byteLength(src) <= 25 * 1024, f + ' is over 25 KB');
    assert.ok(!/require\(['"](playwright|puppeteer)/.test(src), f + ' must not use playwright/puppeteer');
  });
  const bad = /^(misc|helpers|utils|stuff)$/i;
  fs.readdirSync(layoutDir, { withFileTypes: true }).forEach((e) => assert.ok(!bad.test(e.name), 'bad folder name ' + e.name));
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log('PASS ' + t.name);
    } catch (e) {
      failed++;
      console.log('FAIL ' + t.name + '\n     ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n     ') : e));
    }
  }
  console.log(failed ? failed + ' failed' : 'all ' + tests.length + ' passed');
  process.exit(failed ? 1 : 0);
})();
