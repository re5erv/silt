'use strict';
/**
 * @module mcp/tools/files
 * read_file, write_file and list_files. Every path goes through the sandbox.
 */
const fs = require('fs');
const path = require('path');
const { ToolError } = require('../errors');
const { checkSyntax } = require('./check');

/**
 * Creates the file tools. With readOnly the write tool is left out and the others can be renamed,
 * which is how read_input / list_input reuse this code for the user's input folder.
 * @param {{sandbox: import('../sandbox').Sandbox, limits: object, snapshotsExclude: string[], autoSnapshot: import('../../snapshots/auto').AutoSnapshotter,
 *          readOnly?: boolean, names?: {read: string, write: string, list: string}, label?: string}} ctx
 * @returns {import('./index').ToolDefinition[]}
 */
function createFileTools(ctx) {
  const { sandbox, limits, autoSnapshot } = ctx;
  const skipDescent = new Set(ctx.snapshotsExclude);
  const names = ctx.names || { read: 'read_file', write: 'write_file', list: 'list_files' };
  const label = ctx.label || 'project folder';
  const note = ctx.readOnly ? ' This folder is read-only.' : '';

  const readFile = {
    name: names.read,
    description: `Read a text file from the ${label}. Optional startLine/endLine (1-based, inclusive) read a part of a big file.${note}`,
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['path'],
      properties: {
        path: { type: 'string', description: `Path relative to the ${label}.` },
        startLine: { type: 'integer', minimum: 1 }, endLine: { type: 'integer', minimum: 1 },
      },
    },
    async handler(args) {
      const abs = sandbox.resolve(args.path);
      sandbox.assertNoSymlinkEscape(abs);
      if (!fs.existsSync(abs)) throw new ToolError(`"${args.path}" does not exist. Use ${names.list} to see what is there.`);
      const st = fs.statSync(abs);
      if (!st.isFile()) throw new ToolError(`"${args.path}" is a folder. Use ${names.list} for folders.`);
      const fd = fs.openSync(abs, 'r');
      let buf;
      try {
        buf = Buffer.alloc(Math.min(st.size, limits.maxReadBytes));
        fs.readSync(fd, buf, 0, buf.length, 0);
      } finally { fs.closeSync(fd); }
      if (buf.subarray(0, 8192).includes(0)) throw new ToolError(`"${args.path}" is a binary file and cannot be read as text.`);
      let text = buf.toString('utf8');
      const truncated = st.size > buf.length;
      if (args.startLine !== undefined || args.endLine !== undefined) {
        const lines = text.split('\n');
        const from = (args.startLine || 1) - 1, to = args.endLine || lines.length;
        if (from >= lines.length) throw new ToolError(`startLine ${args.startLine} is past the end of the file (${lines.length} lines${truncated ? ' read' : ''}).`);
        text = lines.slice(from, to).map((l, i) => `${from + i + 1}: ${l}`).join('\n');
      }
      return truncated ? `${text}\n...[file continues: showing the first ${buf.length} of ${st.size} bytes; use startLine/endLine on smaller parts]` : text;
    },
  };

  const writeFile = {
    name: names.write,
    description: 'Create or overwrite a text file in the project folder (folders are created). For a long file write the first part, then send further parts with append=true. A syntax check of .js and .json files is reported in the reply.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['path', 'content'],
      properties: {
        path: { type: 'string', description: 'Path relative to the project folder.' },
        content: { type: 'string', description: 'The full text of the file (or of the next part when append=true).' },
        append: { type: 'boolean', description: 'Add the content to the end of the file instead of replacing it.' },
        allowEmpty: { type: 'boolean', description: 'Allow empty content; otherwise empty content is rejected as a likely mistake.' },
        check: { type: 'boolean', description: 'Run the syntax check (default: true, but false for append).' },
      },
    },
    async handler(args) {
      const abs = sandbox.resolve(args.path);
      if (abs === sandbox.root) throw new ToolError('give a file path, not the project folder');
      sandbox.assertNoSymlinkEscape(abs);
      if (!args.content.trim() && args.allowEmpty !== true) throw new ToolError('content is empty. Send the text of the file, or set allowEmpty=true if an empty file is really intended.');
      const bytes = Buffer.byteLength(args.content, 'utf8');
      if (bytes > limits.maxWriteBytes) throw new ToolError(`content is ${bytes} bytes, the limit is ${limits.maxWriteBytes} per call. Write the first part, then send the rest with append=true.`);
      const existing = fs.existsSync(abs) ? fs.statSync(abs) : null;
      if (existing && existing.isDirectory()) throw new ToolError(`"${args.path}" is a folder.`);
      const total = (args.append && existing ? existing.size : 0) + bytes;
      if (total > limits.maxFileBytes) throw new ToolError(`the file would be ${total} bytes, the limit is ${limits.maxFileBytes}.`);
      autoSnapshot.beforeChange(`before ${args.append ? 'append to' : 'write'} ${args.path}`);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (args.append) fs.appendFileSync(abs, args.content, 'utf8');
      else {
        const tmp = `${abs}.silt-tmp`;
        fs.writeFileSync(tmp, args.content, 'utf8');
        fs.renameSync(tmp, abs);
      }
      const shown = sandbox.relative(abs);
      const head = args.append ? `Appended ${bytes} bytes to ${shown} (now ${total} bytes).` : `Wrote ${shown} (${bytes} bytes).`;
      if (args.check === false || (args.append && args.check !== true)) return head;
      const r = checkSyntax(abs);
      if (!r.checked) return head;
      return r.ok ? `${head} Check: ${r.message}.` : `${head} CHECK FAILED: ${r.message}. Fix the file and write it again.`;
    },
  };

  const listFiles = {
    name: names.list,
    description: `List files and folders of the ${label} as a tree with file sizes.${note}`,
    inputSchema: {
      type: 'object', additionalProperties: false, required: [],
      properties: {
        dir: { type: 'string', description: `Folder relative to the ${label} (default: the root).` },
        depth: { type: 'integer', minimum: 1, maximum: 8, description: 'How many levels to show (default 3).' },
      },
    },
    async handler(args) {
      const start = args.dir ? sandbox.resolve(args.dir) : sandbox.root;
      sandbox.assertNoSymlinkEscape(start);
      if (!fs.existsSync(start)) throw new ToolError(`"${args.dir}" does not exist.`);
      if (!fs.statSync(start).isDirectory()) throw new ToolError(`"${args.dir}" is a file. Use ${names.read}.`);
      const maxDepth = args.depth || 3;
      const lines = [];
      let truncated = false;
      const walk = (dir, level) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
        for (const e of entries) {
          if (lines.length >= limits.maxListEntries) { truncated = true; return; }
          const pad = '  '.repeat(level);
          if (e.isSymbolicLink()) { lines.push(`${pad}${e.name} (symlink, ignored)`); continue; }
          if (e.isDirectory()) {
            const skipped = skipDescent.has(e.name);
            lines.push(`${pad}${e.name}/${skipped ? '  (not listed)' : ''}`);
            if (!skipped && level + 1 < maxDepth) walk(path.join(dir, e.name), level + 1);
          } else if (e.isFile()) lines.push(`${pad}${e.name}  (${fs.statSync(path.join(dir, e.name)).size} bytes)`);
        }
      };
      walk(start, 0);
      if (!lines.length) return '(empty)';
      return lines.join('\n') + (truncated ? `\n...[list cut at ${limits.maxListEntries} entries; list a subfolder]` : '');
    },
  };

  return ctx.readOnly ? [readFile, listFiles] : [readFile, writeFile, listFiles];
}

module.exports = { createFileTools };
