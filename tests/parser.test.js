'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, tmpDir } = require('./harness');
const { parseReply } = require('../core/parser');
const { createSandbox } = require('../core/mcp/sandbox');
const { createStore } = require('../core/snapshots/store');
const { createTools } = require('../core/mcp/tools');
const { loadConfig } = require('../core/config');

/** The real MCP tools, so the parser is tested against the real schemas and the real handlers. */
function realTools() {
  const base = tmpDir(); const config = loadConfig();
  const sandbox = createSandbox(path.join(base, 'roof'));
  const store = createStore({ roofDir: sandbox.root, snapshotsDir: path.join(base, 's'), exclude: [], keep: 5, maxBytes: 1e8 });
  const tools = createTools({ sandbox, config, store, autoSnapshot: { beforeChange() {}, reset() {} } });
  return { tools, root: sandbox.root, run: (c) => tools.find((t) => t.name === c.tool).handler(c.arguments) };
}
const { tools } = realTools();
const parse = (text) => parseReply(text, tools);
const one = (text) => { const r = parse(text); assert.strictEqual(r.problems.length, 0, JSON.stringify(r.problems)); assert.strictEqual(r.commands.length, 1); return r; };

test('parser: a clean command in prose and in a code fence is read untouched', () => {
  const r = one('Sure!\n```json\n{"tool":"write_file","arguments":{"path":"snake/a.js","content":"let a = 1;\\n"}}\n```\nDone, I will wait for the result.');
  assert.deepStrictEqual(r.commands[0], { tool: 'write_file', arguments: { path: 'snake/a.js', content: 'let a = 1;\n' } });
  assert.deepStrictEqual(r.repaired, []); assert.strictEqual(r.feedback, null);
});
test('parser: the reported case - a tool name with a missing quote', () => {
  const r = one('{"tool": write_file", "arguments": {"path": "snake.py", "content": "print(1)"}}');
  assert.deepStrictEqual(r.commands[0], { tool: 'write_file', arguments: { path: 'snake.py', content: 'print(1)' } });
  assert.deepStrictEqual(r.repaired[0].steps, ['tool name without quotes']);
});
test('parser: other spellings (command/params, synonyms, string arguments, append_file) are normalized', () => {
  const r = parse([
    '{"command":"create_file","params":{"file":"a.js","code":"x"}}',
    '{"tool":"run","cmd":"npm test","timeout":"5000"}',
    '{"tool":"append_file","path":"a.js","text":"y"}',
    '{"tool":"write_file","arguments":"{\\"path\\":\\"b\\",\\"content\\":\\"z\\"}"}',
  ].join('\n'));
  assert.deepStrictEqual(r.problems, []);
  assert.deepStrictEqual(r.commands, [
    { tool: 'write_file', arguments: { path: 'a.js', content: 'x' } },
    { tool: 'run_command', arguments: { command: 'npm test', timeoutMs: 5000 } },
    { tool: 'write_file', arguments: { path: 'a.js', content: 'y', append: true } },
    { tool: 'write_file', arguments: { path: 'b', content: 'z' } },
  ]);
});
test('parser: several commands keep their order, with prose and fences between them', () => {
  const r = parse('First:\n```json\n{"tool":"write_file","arguments":{"path":"a.txt","content":"A"}}\n```\nThen the second {braces in prose}:\n{"tool":"list_files","arguments":{}}\nand a third:\n[{"tool":"snapshot","arguments":{"label":"x"}}]');
  assert.deepStrictEqual(r.commands.map((c) => c.tool), ['write_file', 'list_files', 'snapshot']); assert.deepStrictEqual(r.problems, []);
});
test('parser: raw line breaks, tabs and invalid escapes inside content are repaired', () => {
  const content = "const re = /\\d+/;\nconst s = 'it\\'s';\n\tdone();\n";
  const r = one(`{"tool":"write_file","arguments":{"path":"a.js","content":"${content}"}}`);
  assert.strictEqual(r.commands[0].arguments.content, content);
  assert.ok(r.repaired[0].steps.includes('line breaks and escapes in strings'));
});
test('parser: unescaped quotes inside code are repaired and the text survives exactly', () => {
  const body = '<canvas id="c" width="400"></canvas>\n<script>const x = {a:"b"};</script>';
  const r = one(`{"tool":"write_file","arguments":{"path":"i.html","content":"${body.replace(/\n/g, '\\n')}"}}`);
  assert.strictEqual(r.commands[0].arguments.content, body);
  assert.deepStrictEqual(r.repaired[0].steps, ['unescaped quotes in content']);
  const last = one('{"tool":"write_file","arguments":{"content":"<p class="x">hi</p>","path":"p.html","append":true}}');
  assert.deepStrictEqual(last.commands[0].arguments, { content: '<p class="x">hi</p>', path: 'p.html', append: true });
});
test('parser: trailing commas, curly quotes, single quotes and unquoted keys', () => {
  assert.strictEqual(one('{"tool":"read_file","arguments":{"path":"a.txt",},}').commands[0].arguments.path, 'a.txt');
  assert.strictEqual(one('{\u201Ctool\u201D:\u201Clist_files\u201D,\u201Carguments\u201D:{}}').commands[0].tool, 'list_files');
  assert.strictEqual(one("{'tool':'read_file','arguments':{'path':'a.txt'}}").commands[0].arguments.path, 'a.txt');
  assert.strictEqual(one('{tool:"write_file",arguments:{path:"a.txt",content:"hi"}}').commands[0].arguments.content, 'hi');
});
test('parser: forgotten closing brackets are added when every string is closed', () => {
  const r = one('{"tool":"write_file","arguments":{"path":"a.js","content":"let a;"');
  assert.deepStrictEqual(r.commands[0].arguments, { path: 'a.js', content: 'let a;' });
  assert.deepStrictEqual(r.repaired[0].steps, ['missing closing brackets']);
});
test('parser: a reply cut off in the middle of a command is reported as truncated, nothing is run', () => {
  const r = parse('{"tool":"write_file","arguments":{"path":"game.js","content":"function draw() {\\n  ctx.fillRect(0, 0, ');
  assert.deepStrictEqual(r.commands, []); assert.strictEqual(r.problems[0].kind, 'truncated');
  assert.match(r.feedback, /cut off/); assert.match(r.feedback, /"append":true/);
});
test('parser: bad commands are reported to the AI while good ones still run', () => {
  const r = parse('{"tool":"read_file","arguments":{"path":"a.txt"}}\n{"tool":"delete_everything","arguments":{}}\n{"tool":"write_file","arguments":{"path":"a"}}\n{"tool":"write_file","arguments":{"path":"b","content":"x","mode":"w"}}');
  assert.deepStrictEqual(r.commands.map((c) => c.tool), ['read_file']);
  assert.deepStrictEqual(r.problems.map((p) => p.kind), ['invalid', 'invalid', 'invalid']);
  assert.match(r.feedback, /unknown tool "delete_everything" \(available: read_file/); assert.match(r.feedback, /missing required argument "content"/); assert.match(r.feedback, /unknown argument "mode"/);
});
test('parser: examples inside content and JSON that is not a command do not create commands', () => {
  const r = one('{"tool":"write_file","arguments":{"path":"README.md","content":"Example: {\\"tool\\":\\"read_file\\",\\"arguments\\":{\\"path\\":\\"a\\"}}\\n"}}\nThen I will add {more} later.');
  assert.strictEqual(r.commands[0].arguments.content, 'Example: {"tool":"read_file","arguments":{"path":"a"}}\n');
  const none = parse('package.json: {"name":"x","version":"1.0.0","scripts":{"start":"node a.js"}} and no tools here');
  assert.deepStrictEqual([none.commands, none.problems], [[], []]);
});
test('parser: parser -> MCP tools -> file in roof (the whole chain)', async () => {
  const { tools: real, root, run } = realTools();
  const html = '<!DOCTYPE html>\n<canvas id="game" width="400"></canvas>\n<script>const dirs = {up:"u"};</script>\n';
  const reply = `Here is the game:\n{"tool": write_file", "arguments": {"path": "snake/index.html", "content": "${html.replace(/\n/g, '\\n')}"}}\n{"command":"create_file","file":"snake/readme.txt","text":"Arrow keys"}`;
  const r = parseReply(reply, real);
  assert.strictEqual(r.commands.length, 2, r.feedback);
  for (const c of r.commands) assert.match(await run(c), /Wrote snake\//);
  assert.strictEqual(fs.readFileSync(path.join(root, 'snake', 'index.html'), 'utf8'), html);
  assert.strictEqual(fs.readFileSync(path.join(root, 'snake', 'readme.txt'), 'utf8'), 'Arrow keys');
  assert.throws(() => parseReply(null, real), TypeError);
});
