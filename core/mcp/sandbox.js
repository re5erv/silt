'use strict';
/**
 * @module mcp/sandbox
 * Confines every file operation to one folder (roof/). Paths from the AI are untrusted:
 * absolute paths, "..", device names and symlinks that lead outside are all refused.
 */
const fs = require('fs');
const path = require('path');
const { ToolError } = require('./errors');

const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * @typedef {object} Sandbox
 * @property {string} root Absolute, real path of the folder.
 * @property {(rel: string) => string} resolve Absolute path inside the folder, or a ToolError.
 * @property {(abs: string) => string} relative Forward-slash path relative to the folder.
 * @property {(abs: string) => void} assertNoSymlinkEscape Throws when the target or an ancestor points outside.
 */

/**
 * Creates a sandbox for a folder. The folder is created when it does not exist, unless create is false
 * (used for read-only folders such as a plugin's lib/ or the user's input folder: those must already exist).
 * @param {string} rootDir
 * @param {{create?: boolean}} [options]
 * @returns {Sandbox}
 * @throws {Error} When create is false and the folder does not exist.
 */
function createSandbox(rootDir, { create = true } = {}) {
  if (create) fs.mkdirSync(rootDir, { recursive: true });
  const root = fs.realpathSync(rootDir);

  const inside = (abs) => { const rel = path.relative(root, abs); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

  function resolve(rel) {
    if (typeof rel !== 'string' || !rel.trim()) throw new ToolError('path must be a non-empty string');
    if (rel.includes('\0')) throw new ToolError('path contains a NUL character');
    if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.startsWith('\\\\')) throw new ToolError(`path "${rel}" must be relative to the project folder, not absolute`);
    const parts = rel.split(/[\\/]+/).filter(Boolean);
    if (parts.includes('..')) throw new ToolError(`path "${rel}" leaves the project folder`);
    if (parts.some((p) => WINDOWS_DEVICE.test(p) || /[<>:"|?*]/.test(p))) throw new ToolError(`path "${rel}" contains a name that is not allowed`);
    const abs = path.resolve(root, ...parts);
    if (!inside(abs)) throw new ToolError(`path "${rel}" leaves the project folder`);
    return abs;
  }

  function assertNoSymlinkEscape(abs) {
    let probe = abs;
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
    if (!inside(fs.realpathSync(probe))) throw new ToolError('this path leads outside the project folder through a symlink');
    if (fs.existsSync(abs) && fs.lstatSync(abs).isSymbolicLink()) throw new ToolError('symlinks cannot be read or written');
  }

  const relative = (abs) => path.relative(root, abs).split(path.sep).join('/');
  return { root, resolve, relative, assertNoSymlinkEscape };
}

module.exports = { createSandbox };
