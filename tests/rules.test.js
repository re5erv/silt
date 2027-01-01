'use strict';
/** Checks the architecture rules of the project itself. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('./harness');
const { loadConfig } = require('../core/config');

const ROOT = path.join(__dirname, '..');
const CORE = path.join(ROOT, 'core');
const MAX_BYTES = 25 * 1024;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walk(abs, out); else out.push(abs);
  }
  return out;
}
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
const coreFiles = walk(CORE);
const coreJs = coreFiles.filter((f) => f.endsWith('.js'));

test('rules: no source file is larger than 25 KB', () => {
  for (const f of [...coreFiles, ...walk(path.join(ROOT, 'tests'))]) assert.ok(fs.statSync(f).size <= MAX_BYTES, `${rel(f)} is ${fs.statSync(f).size} bytes`);
  for (const f of coreFiles.filter((p) => rel(p).startsWith('core/parser/'))) assert.ok(fs.statSync(f).size <= 15 * 1024, `${rel(f)} is over 15 KB`);
});
test('rules: no catch-all folders and no stray config or text files', () => {
  for (const f of walk(ROOT).filter((p) => !p.includes(`${path.sep}.git${path.sep}`) && !p.includes('node_modules') && !p.includes(`${path.sep}.silt${path.sep}`) && !p.includes(`${path.sep}roof${path.sep}`) && !p.includes(`${path.sep}dist${path.sep}`) && !p.includes(`${path.sep}build${path.sep}`))) {
    const r = rel(f);
    assert.ok(!/(^|\/)(misc|helpers|stuff|utils|common)(\/|$)/i.test(r), `catch-all folder: ${r}`);
    assert.ok(!/\.(txt|cfg|ini|conf|yml|yaml)$/.test(r), `stray file: ${r}`);
    if (r.startsWith('core/') && r.endsWith('.json')) assert.ok(r.startsWith('core/config/') || /^core\/plugins\/builtin\/[a-z][a-z0-9-]*\/plugin\.json$/.test(r), `config outside core/config: ${r}`);   // plugin.json is a plugin's contract, not SILT configuration
  }
});
test('rules: the project root holds only the expected entries', () => {
  const allowed = new Set(['.git', 'core', 'addons', 'plugins', 'roof', 'tests', 'package.json', 'README.md', '.gitignore', 'node_modules', '.silt', 'package-lock.json', 'start.bat', 'LICENSE', 'README.ru.md', 'build', 'dist', 'logo.svg']);
  for (const name of fs.readdirSync(ROOT)) assert.ok(allowed.has(name), `unexpected entry in the project root: ${name}`);
});
test('rules: every module starts with a @module comment and every top-level function has JSDoc', () => {
  for (const f of coreJs) {
    if (rel(f).startsWith('core/layout/')) continue;
    const src = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    assert.ok(/^'use strict';\n\/\*\*\n \* @module /.test(src), `${rel(f)}: missing module header`);
    const lines = src.split('\n');
    lines.forEach((line, i) => {
      if (!/^(async )?function \w+\(/.test(line)) return;
      let j = i - 1; while (j >= 0 && !lines[j].trim()) j--;
      assert.ok(j >= 0 && lines[j].trim() === '*/', `${rel(f)}:${i + 1}: function without JSDoc: ${line.slice(0, 60)}`);
    });
  }
});
test('rules: no console output and no swallowed errors in core', () => {
  for (const f of coreJs) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/\bconsole\.\w+\(/.test(src), `${rel(f)} uses console`);
    assert.ok(!/catch\s*(\([^)]*\))?\s*\{\s*\}/.test(src), `${rel(f)} has an empty catch`);
    assert.ok(!/process\.stdout\.write/.test(src), `${rel(f)} writes to stdout (stdout is the MCP channel)`);
  }
});
test('rules: only main.js and the preloads require electron', () => {
  const allowedElectron = [
    'core/electron/main.js',
    'core/electron/sidebar-preload.js',
    'core/electron/page-preload.js',
    'core/electron/approval-preload.js',
    'core/electron/tab-editor-preload.js',
    'core/electron/updater.js'
  ];
  for (const f of coreJs) {
    const uses = /require\('electron'\)/.test(fs.readFileSync(f, 'utf8'));
    assert.strictEqual(uses, allowedElectron.includes(rel(f)), `${rel(f)}`);
  }
});
test('rules: the pages and the sidebar script are free of eval, innerHTML and inline scripts', () => {
  const ui = walk(path.join(CORE, 'electron', 'ui'));
  for (const f of ui) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/eval\(|new Function|innerHTML|document\.write/.test(src), `${rel(f)}`);
    if (f.endsWith('.html')) assert.ok(!/<script(?![^>]*\bsrc=)/.test(src) && /Content-Security-Policy/.test(src), `${rel(f)}: inline script or no CSP`);
  }
});
test('rules: core has no runtime dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.dependencies, undefined);
  for (const f of coreJs) for (const m of fs.readFileSync(f, 'utf8').matchAll(/require\('([^']+)'\)/g)) {
    const name = m[1];
    assert.ok(name.startsWith('.') || ['fs', 'path', 'os', 'readline', 'child_process', 'crypto', 'zlib', 'electron'].includes(name), `${rel(f)} requires ${name}`);
  }
});

const PLUGINS = path.join(ROOT, 'plugins');
const shippedDirs = [path.join(CORE, 'plugins', 'builtin'), PLUGINS]
  .filter((d) => fs.existsSync(d))
  .flatMap((d) => fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('test-')).map((e) => path.join(d, e.name)));
const manifestOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));

test('rules: no source file of a plugin is larger than 25 KB', () => {
  for (const f of walk(PLUGINS).filter((p) => !p.includes('node_modules'))) assert.ok(fs.statSync(f).size <= MAX_BYTES, `${rel(f)} is ${fs.statSync(f).size} bytes`);
});
test('rules: every shipped plugin.json is valid and declares its kind and a one-line summary; a skill stays on append/extend', () => {
  const { validateManifest, SUMMARY_MAX } = require('../core/plugins/manifest');
  const { plugins } = loadConfig();
  assert.ok(shippedDirs.some((d) => rel(d) === 'core/plugins/builtin/silt'), 'the default preset is built in');
  for (const dir of shippedDirs) {
    const raw = manifestOf(dir); const v = validateManifest(raw, path.basename(dir), plugins);
    assert.ok(v.ok, `${rel(dir)}: ${v.errors && v.errors.join('; ')}`);
    assert.ok(['preset', 'skill'].includes(raw.kind), `${rel(dir)} must declare "kind"`);
    assert.ok(typeof raw.summary === 'string' && raw.summary.length > 0 && raw.summary.length <= SUMMARY_MAX && !/[\r\n]/.test(raw.summary), `${rel(dir)} needs a one-line "summary" of at most ${SUMMARY_MAX} characters`);
    if (raw.kind === 'skill') assert.ok((raw.promptMode || 'append') === 'append' && (raw.toolsMode || 'extend') === 'extend', `${rel(dir)}: a skill cannot replace the prompt or restrict the tools`);
  }
});
test('rules: tool names of shipped plugins are unique where plugins can be active together and never take a SILT name', () => {
  const { RESERVED_TOOL_NAMES } = require('../core/plugins/manifest');
  const owner = new Map(); const presetsOf = new Map();
  for (const dir of shippedDirs.filter((d) => fs.existsSync(path.join(d, 'index.js')))) {
    const id = path.basename(dir); const kind = manifestOf(dir).kind;
    for (const name of Object.keys(require(path.join(dir, 'index.js')).tools || {})) {
      assert.ok(!RESERVED_TOOL_NAMES.includes(name), `${id}: "${name}" is reserved`);
      if (kind === 'skill') { assert.ok(!owner.has(name), `${id} and ${owner.get(name)} both define "${name}"`); owner.set(name, id); } else presetsOf.set(name, id);
    }
  }
  for (const [name, id] of presetsOf) assert.ok(!owner.has(name), `preset ${id} and skill ${owner.get(name)} both define "${name}"`);
});
test('rules: the starter prompt lists the three meta tools and the sidebar page has unique ids and a radio/checkbox plugin list', () => {
  const { META_TOOL_NAMES } = require('../core/plugins/manifest');
  const windows = fs.readFileSync(path.join(CORE, 'electron', 'windows.js'), 'utf8');
  for (const name of META_TOOL_NAMES) assert.ok(windows.includes(`'- ${name}:`), `STARTER_CONTEXT must list ${name}`);
  const html = fs.readFileSync(path.join(CORE, 'electron', 'ui', 'sidebar.html'), 'utf8');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'duplicate element ids in sidebar.html');
  assert.ok(ids.includes('plugin-list') && !ids.includes('plugin-select'), 'the select box is replaced by the list');
  const js = fs.readFileSync(path.join(CORE, 'electron', 'ui', 'sidebar.js'), 'utf8');
  for (const needle of ["'radio'", "'checkbox'", "'preset'", 'toggleSkill', 'selectPlugin']) assert.ok(js.includes(needle), needle);
});
test('rules: the plugin list sits in its own scroll box, like the tab list, so many plugins cannot squeeze the sidebar', () => {
  const css = fs.readFileSync(path.join(CORE, 'electron', 'ui', 'sidebar.css'), 'utf8');
  const box = /\.plugin-scroll\s*\{([^}]*)\}/.exec(css);
  assert.ok(box && /overflow-y:\s*auto/.test(box[1]) && /max-height:\s*\d+vh/.test(box[1]), '.plugin-scroll needs overflow-y: auto and a max-height in vh');
  const html = fs.readFileSync(path.join(CORE, 'electron', 'ui', 'sidebar.html'), 'utf8');
  assert.ok(/class="plugin-scroll"[^>]*>\s*<ul id="plugin-list"/.test(html) && /id="plugin-panels"/.test(html.slice(html.indexOf('plugin-scroll'))), 'the list and the panels are inside the scroll box');
});
