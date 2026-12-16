'use strict';
/**
 * Checks that the selected input folder really is a Godot 4 project before any tool touches it.
 * Without this, a wrong folder (for example Documents) would be listed, read or written.
 */
const fs = require('fs');
const path = require('path');

/**
 * @param {string|null|undefined} inputDir ctx.inputDir
 * @returns {{ok: true, root: string, features: string} | {ok: false, error: string}}
 */
function requireProject(inputDir) {
  if (!inputDir) return { ok: false, error: 'no Godot project folder is selected. Ask the user to press "Set Input Folder" and choose the folder that contains project.godot.' };
  const file = path.join(inputDir, 'project.godot');
  if (!fs.existsSync(file)) return { ok: false, error: `there is no project.godot in the selected folder (${inputDir}). Ask the user to select the Godot project folder itself.` };
  const text = fs.readFileSync(file, 'utf8').slice(0, 256 * 1024);
  const version = /^\s*config_version\s*=\s*(\d+)/m.exec(text);
  if (version && version[1] !== '5') return { ok: false, error: `this is not a Godot 4 project (config_version=${version[1]}; Godot 4 uses 5). Godot 3 projects are not supported.` };
  const features = /config\/features\s*=\s*PackedStringArray\(([^)]*)\)/.exec(text);
  return { ok: true, root: inputDir, features: features ? features[1].replace(/"/g, '').trim() : '' };
}

module.exports = { requireProject };
