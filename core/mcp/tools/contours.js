'use strict';
/**
 * @module mcp/tools/contours
 * The contour tools. read_input and list_input look into the user's input folder and can never change it;
 * copy_from_lib copies ready-made files from the plugin's lib/ into roof/ and never writes anywhere else.
 */
const fs = require('fs');
const path = require('path');
const { ToolError } = require('../errors');
const { createSandbox } = require('../sandbox');
const { createFileTools } = require('./files');

/**
 * Creates read_input and list_input. Without a usable folder they still exist and explain what to do.
 * @param {{inputDir: string|null, reason?: string, limits: object, snapshotsExclude: string[], autoSnapshot: object}} ctx inputDir must be validated already.
 * @returns {import('./index').ToolDefinition[]}
 */
function createInputTools({ inputDir, reason, limits, snapshotsExclude, autoSnapshot }) {
  let sandbox = null;
  let why = reason || 'no input folder is selected. Ask the user to press "Set Input Folder" in SILT.';
  if (inputDir) {
    try { sandbox = createSandbox(inputDir, { create: false }); } catch (err) { why = `the input folder is not available (${err.code || err.message}). Ask the user to select it again.`; }
  }
  if (!sandbox) {
    sandbox = { get root() { throw new ToolError(why); }, resolve() { throw new ToolError(why); }, relative: () => '', assertNoSymlinkEscape() {} };
  }
  return createFileTools({ sandbox, limits, snapshotsExclude, autoSnapshot, readOnly: true, names: { read: 'read_input', write: 'unused', list: 'list_input' }, label: 'input folder' });
}

/**
 * Creates copy_from_lib.
 * @param {{roofSandbox: import('../sandbox').Sandbox, libDir: string, limits: object, autoSnapshot: object}} ctx
 * @returns {import('./index').ToolDefinition}
 */
function createCopyFromLib({ roofSandbox, libDir, limits, autoSnapshot }) {
  const lib = createSandbox(libDir, { create: false });
  return {
    name: 'copy_from_lib',
    description: 'Copy a ready-made file or folder from the plugin library into the project folder. The library itself is read-only. Existing files are kept unless overwrite=true.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['from'],
      properties: {
        from: { type: 'string', description: 'Path inside the plugin library (a file or a folder).' },
        to: { type: 'string', description: 'Destination path inside the project folder (default: the same path as "from").' },
        overwrite: { type: 'boolean', description: 'Replace files that already exist in the project folder.' },
      },
    },
    async handler(args) {
      const src = lib.resolve(args.from);
      lib.assertNoSymlinkEscape(src);
      if (!fs.existsSync(src)) throw new ToolError(`"${args.from}" does not exist in the plugin library.`);
      const toRel = args.to !== undefined ? args.to : args.from;
      const base = roofSandbox.resolve(toRel);
      if (base === roofSandbox.root) throw new ToolError('give a destination path inside the project folder, not the project folder itself (set "to").');
      const files = [];
      let bytes = 0;
      const walk = (abs, rel) => {
        const st = fs.lstatSync(abs);
        if (st.isSymbolicLink()) throw new ToolError(`"${lib.relative(abs)}" in the library is a symlink; symlinks cannot be copied.`);
        if (st.isDirectory()) { for (const name of fs.readdirSync(abs).sort()) walk(path.join(abs, name), rel ? `${rel}/${name}` : name); return; }
        if (!st.isFile()) throw new ToolError(`"${lib.relative(abs)}" in the library is not a regular file.`);
        bytes += st.size;
        files.push({ abs, rel });
        if (files.length > limits.maxListEntries) throw new ToolError(`more than ${limits.maxListEntries} files; copy a smaller folder.`);
        if (bytes > limits.maxFileBytes) throw new ToolError(`more than ${limits.maxFileBytes} bytes in one copy; copy a smaller folder.`);
      };
      walk(src, '');
      const plan = files.map((f) => {
        const dest = roofSandbox.resolve(f.rel ? `${toRel}/${f.rel}` : toRel);
        roofSandbox.assertNoSymlinkEscape(dest);
        return { ...f, dest };
      });
      const existing = plan.filter((p) => fs.existsSync(p.dest));
      for (const p of existing) if (fs.statSync(p.dest).isDirectory()) throw new ToolError(`"${roofSandbox.relative(p.dest)}" is a folder in the project; choose another "to".`);
      if (existing.length && args.overwrite !== true) {
        const shown = existing.slice(0, 5).map((p) => roofSandbox.relative(p.dest)).join(', ');
        throw new ToolError(`${existing.length} file(s) already exist (${shown}${existing.length > 5 ? ', ...' : ''}). Nothing was copied. Set overwrite=true to replace them, or choose another "to".`);
      }
      autoSnapshot.beforeChange(`before copy_from_lib ${args.from}`);
      for (const p of plan) {
        fs.mkdirSync(path.dirname(p.dest), { recursive: true });
        fs.copyFileSync(p.abs, p.dest);
      }
      return `Copied ${plan.length} file(s) (${bytes} bytes) from the plugin library to ${roofSandbox.relative(base)}.${existing.length ? ` Replaced ${existing.length} existing file(s).` : ''}`;
    },
  };
}

module.exports = { createInputTools, createCopyFromLib };
