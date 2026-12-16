'use strict';
const fs = require('fs');
const path = require('path');

const ID_RE = /^[a-z][a-z0-9-]{0,23}$/;
const ALLOWED_FILES = new Set(['plugin.json', 'prompt.md', 'index.js']);
const ALLOWED_DIRS = new Set(['lib', 'data', 'ui', 'src']);

/**
 * Copies valid plugin files and subdirectories from srcDir to dstDir.
 * @param {string} srcDir
 * @param {string} dstDir
 */
function copyPluginTree(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      copyPluginTree(src, dst);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dst);
    }
  }
}

module.exports = {
  tools: {
    install_plugin: {
      description: 'Validates a plugin built inside roof/<pluginId>/ and installs it into plugins/<pluginId>/ (plugins only)',
      inputSchema: {
        type: 'object',
        required: ['pluginId'],
        properties: {
          pluginId: { type: 'string', description: 'Plugin folder name inside roof/, e.g. "image-maker"' },
          overwrite: { type: 'boolean', description: 'Replace existing plugin if already installed (default: true)' },
        },
      },
      async handler(args, ctx) {
        const rawId = String((args && args.pluginId) || '').trim().replace(/^roof[\\/]+/i, '');
        const overwrite = args && args.overwrite !== undefined ? Boolean(args.overwrite) : true;
        if (!ID_RE.test(rawId)) {
          return { ok: false, error: 'Invalid pluginId: use lowercase letters, digits, and hyphens (2-24 chars, starting with a letter)' };
        }

        const roofRoot = path.resolve(ctx.roofDir);
        const directDir = path.resolve(roofRoot, rawId);
        const nestedDir = path.resolve(roofRoot, 'roof', rawId);
        const srcDir = fs.existsSync(directDir) ? directDir : (fs.existsSync(nestedDir) ? nestedDir : null);

        if (!srcDir || !srcDir.startsWith(roofRoot + path.sep)) {
          return { ok: false, error: `Plugin folder "${rawId}" not found inside roof/ (create files using path "${rawId}/plugin.json")` };
        }

        const manifestPath = path.join(srcDir, 'plugin.json');
        if (!fs.existsSync(manifestPath)) {
          return { ok: false, error: 'Rejected: plugin.json is missing (only valid SILT plugins can be installed)' };
        }

        let manifest;
        try {
          manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        } catch (err) {
          return { ok: false, error: `Invalid plugin.json: ${err.message}` };
        }

        if (manifest.id !== rawId || typeof manifest.name !== 'string' || !manifest.name.trim()) {
          return { ok: false, error: `Rejected: plugin.json must have "id": "${rawId}" and a non-empty "name"` };
        }

        if (manifest.kind !== 'preset' && manifest.kind !== 'skill') {
          return { ok: false, error: 'Rejected: plugin.json needs "kind": "preset" or "skill"' };
        }
        if (typeof manifest.summary !== 'string' || !manifest.summary.trim() || manifest.summary.length > 140 || /[\r\n]/.test(manifest.summary)) {
          return { ok: false, error: 'Rejected: plugin.json needs "summary": one line of at most 140 characters (it tells the AI when to use the plugin)' };
        }
        if (manifest.kind === 'skill' && (manifest.promptMode === 'replace' || manifest.toolsMode === 'only')) {
          return { ok: false, error: 'Rejected: a skill cannot use promptMode "replace" or toolsMode "only" (only a preset may)' };
        }

        for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
          if (entry.isSymbolicLink()) return { ok: false, error: `Rejected symlink: ${entry.name}` };
          if (entry.isFile() && !ALLOWED_FILES.has(entry.name)) {
            return { ok: false, error: `Rejected unexpected root file "${entry.name}" (allowed: plugin.json, prompt.md, index.js)` };
          }
          if (entry.isDirectory() && !ALLOWED_DIRS.has(entry.name)) {
            return { ok: false, error: `Rejected unexpected folder "${entry.name}" (allowed: lib, data, ui, src)` };
          }
        }

        // roof/ always sits in the SILT root right next to plugins/
        const pluginsRoot = path.resolve(roofRoot, '..', 'plugins');
        const destDir = path.join(pluginsRoot, rawId);

        if (fs.existsSync(destDir) && !overwrite) {
          return { ok: false, error: `plugins/${rawId} already exists (pass overwrite: true to replace)` };
        }

        if (fs.existsSync(destDir)) fs.rmSync(destDir, { recursive: true, force: true });
        copyPluginTree(srcDir, destDir);

        return {
          ok: true,
          result: `Plugin "${manifest.name}" (${rawId}) installed to ${destDir}.`,
        };
      },
    },
  },
};
