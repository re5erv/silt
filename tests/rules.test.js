'use strict';
/** Checks the architecture rules of the project itself. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('./harness');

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
    if (r.startsWith('core/') && r.endsWith('.json')) assert.ok(r.startsWith('core/config/'), `config outside core/config: ${r}`);
  }
});
test('rules: the project root holds only the expected entries', () => {
  const allowed = new Set(['.git', 'core', 'addons', 'roof', 'tests', 'package.json', 'README.md', '.gitignore', 'node_modules', '.silt', 'package-lock.json', 'start.bat', 'LICENSE', 'README.ru.md', 'build', 'dist', 'logo.svg']);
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
    assert.ok(name.startsWith('.') || ['fs', 'path', 'os', 'readline', 'child_process', 'crypto', 'electron'].includes(name), `${rel(f)} requires ${name}`);
  }
});
