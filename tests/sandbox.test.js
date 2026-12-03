'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, tmpDir } = require('./harness');
const { createSandbox } = require('../core/mcp/sandbox');
const { ToolError } = require('../core/mcp/errors');

const mk = () => { const base = tmpDir(); return { base, sb: createSandbox(path.join(base, 'roof')) }; };
const refused = (sb, p, re) => assert.throws(() => sb.resolve(p), (e) => e instanceof ToolError && re.test(e.message), `should refuse ${JSON.stringify(p)}`);

test('sandbox: normal paths resolve inside the folder', () => {
  const { sb } = mk();
  assert.strictEqual(sb.resolve('a/b.txt'), path.join(sb.root, 'a', 'b.txt'));
  assert.strictEqual(sb.resolve('a\\b.txt'), path.join(sb.root, 'a', 'b.txt'));
  assert.strictEqual(sb.relative(sb.resolve('x/y.js')), 'x/y.js');
});
test('sandbox: escapes are refused', () => {
  const { sb } = mk();
  for (const p of ['../x', 'a/../../x', '..', 'a/..\\..\\x']) refused(sb, p, /leaves the project folder/);
  for (const p of ['/etc/passwd', 'C:\\Windows\\x', '\\\\server\\share']) refused(sb, p, /relative/);
  refused(sb, 'a\0b', /NUL/);
  refused(sb, '', /non-empty/);
  refused(sb, 'con.txt', /not allowed/);
  refused(sb, 'a/NUL', /not allowed/);
  refused(sb, 'a:b', /relative/);                 // looks like a drive letter
  refused(sb, 'dir/a:b', /not allowed/);
});
test('sandbox: a symlink that points outside is refused', () => {
  const { base, sb } = mk();
  const outside = path.join(base, 'outside'); fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(sb.root, 'link'));
  assert.throws(() => sb.assertNoSymlinkEscape(sb.resolve('link/secret.txt')), /outside the project folder/);
  fs.writeFileSync(path.join(base, 'real.txt'), 'x');
  fs.symlinkSync(path.join(base, 'real.txt'), path.join(sb.root, 'file-link'));
  assert.throws(() => sb.assertNoSymlinkEscape(sb.resolve('file-link')), /outside|symlink/);
});
test('sandbox: the folder is created when it does not exist', () => {
  const { sb } = mk();
  assert.ok(fs.statSync(sb.root).isDirectory());
});
