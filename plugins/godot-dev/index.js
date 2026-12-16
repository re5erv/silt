'use strict';
/**
 * SILT plugin "godot-dev": the AI edits an existing Godot 4 project in ctx.inputDir through six tools.
 * Node built-ins only. The heavy parts live in ./src; this file only defines the tools and their wording.
 */
const fs = require('fs');
const path = require('path');
const { requireProject } = require('./src/project-info');
const files = require('./src/project-files');
const { validateContent } = require('./src/validate-format');
const safe = require('./src/safe-write');
const { createGodotRunner } = require('./src/godot-exec');

const ok = (result) => ({ ok: true, result });
const fail = (error) => ({ ok: false, error });
const MAX_FILE = 1024 * 1024;

/** Runs a tool body for a valid Godot project and turns file-system errors into plain messages. */
function withProject(body) {
  return async (args, ctx) => {
    const p = requireProject(ctx.inputDir);
    if (!p.ok) return fail(p.error);
    try { return await body(p.root, args, ctx); } catch (err) { return fail(`${err.code || 'error'}: ${err.message}`); }
  };
}

/**
 * Builds the tools around a Godot runner (tests pass a fake one).
 * @param {ReturnType<typeof createGodotRunner>} runner
 * @returns {Record<string, object>}
 */
function buildTools(runner) {
  const str = (description) => ({ type: 'string', description });
  const stagingOf = (ctx, rel) => path.join(ctx.roofDir, '.staging', rel);

  return {
    godot_list: {
      description: 'List the files of the Godot project (scenes, scripts, resources) as a tree with sizes. Hidden folders such as .godot are skipped.',
      inputSchema: { type: 'object', required: [], properties: { dir: str('Sub-folder of the project to list (default: the whole project).') } },
      handler: withProject((root, args) => { const r = files.listProject(root, args.dir); return r.ok ? ok(r.text) : fail(r.error); }),
    },
    godot_read: {
      description: 'Read a text file of the Godot project (.gd, .tscn, .tres, .gdextension, project.godot, ...). startLine/endLine (1-based) read a part and number the lines.',
      inputSchema: { type: 'object', required: ['path'], properties: { path: str('Path relative to the project folder, for example "scripts/player.gd".'), startLine: { type: 'integer', minimum: 1 }, endLine: { type: 'integer', minimum: 1 } } },
      handler: withProject((root, args) => { const r = files.readText(root, args.path, args.startLine, args.endLine); return r.ok ? ok(r.text) : fail(r.error); }),
    },
    godot_write: {
      description: 'Create or replace a text file of the Godot project (.gd .tscn .tres .gdextension .cfg .json .md .txt .glsl .gdshader). The old file is backed up first and the new content is checked (scene/resource format, UIDs, Godot 3 syntax). For files longer than ~3000 characters send parts: first part with more=true, next parts with append=true and more=true, last part with append=true. Nothing in the project changes until the last part arrives.',
      inputSchema: {
        type: 'object', required: ['path', 'content'],
        properties: { path: str('Path relative to the project folder.'), content: str('The text, or one part of it.'), append: { type: 'boolean', description: 'This part continues the parts sent before.' }, more: { type: 'boolean', description: 'More parts will follow; the project file is not touched yet.' } },
      },
      handler: withProject((root, args, ctx) => {
        const t = files.writableTarget(root, args.path);
        if (!t.ok) return fail(t.error);
        if (args.content.length > files.MAX_WRITE) return fail(`one write may hold at most ${files.MAX_WRITE} characters; send the file in parts (more=true).`);
        if (fs.existsSync(t.abs) && !fs.statSync(t.abs).isFile()) return fail(`"${args.path}" is a folder.`);
        const stage = stagingOf(ctx, t.rel);
        let text = args.content;
        if (args.append) {
          if (!fs.existsSync(stage)) return fail(`there are no earlier parts of "${args.path}": start with a write that has more=true.`);
          text = fs.readFileSync(stage, 'utf8') + args.content;
        }
        if (text.length > MAX_FILE) return fail('the file would be larger than 1 MB.');
        if (args.more) {
          safe.writeAtomic(stage, text);
          return ok(`Part stored for res://${t.rel} (${text.length} characters so far). The project is unchanged. Send the next part with append=true (and more=true unless it is the last).`);
        }
        const old = fs.existsSync(t.abs) ? fs.readFileSync(t.abs, 'utf8') : null;
        const problems = validateContent(t.rel, text, old);
        if (problems.length) return fail(`NOT written, res://${t.rel} would be invalid:\n- ${problems.join('\n- ')}\nFix these and send the whole file again.`);
        const backup = safe.backupFile(ctx.roofDir, t.abs, t.rel);
        safe.writeAtomic(t.abs, safe.matchEol(old, text));
        fs.rmSync(stage, { force: true });
        return ok(`Wrote res://${t.rel} (${text.length} characters).${backup ? ` Backup of the old file: roof/${backup}.` : ' It is a new file.'}${t.rel.endsWith('.gd') ? ' Run godot_check to verify the script.' : ''}`);
      }),
    },
    godot_check: {
      description: 'Check GDScript syntax with Godot (headless, --check-only). path is a .gd file or a folder of the project; without path every .gd script is checked.',
      inputSchema: { type: 'object', required: [], properties: { path: str('A .gd file or a folder (default: the whole project).') } },
      handler: withProject(async (root, args, ctx) => {
        let list;
        if (args.path && args.path.trim() && args.path.trim() !== '.') {
          const r = files.resolveInside(root, args.path);
          if (!r.ok) return fail(r.error);
          if (!fs.existsSync(r.abs)) return fail(`"${args.path}" does not exist.`);
          if (fs.statSync(r.abs).isDirectory()) list = runner.collectScripts(root, r.abs);
          else if (r.abs.endsWith('.gd')) list = [{ abs: r.abs, rel: r.rel }];
          else return fail('godot_check works on .gd scripts only.');
        } else list = runner.collectScripts(root, root);
        if (!list.length) return fail('there are no .gd scripts to check there.');
        const res = await runner.check(root, list, undefined, ctx.executorPath);
        return res.ok ? ok(res.text) : fail(res.error);
      }),
    },
    godot_run: {
      description: 'Start the Godot project in a game window (the user is asked to allow it, because the project runs its scripts). Use it only when the user wants to try the game.',
      requiresApproval: 'Starts the Godot project, which runs its GDScript code, including scripts the AI wrote.',
      inputSchema: { type: 'object', required: [], properties: {} },
      handler: withProject(async (root, _args, ctx) => {
        const res = await runner.run(root, ctx.executorPath);
        return res.ok ? ok(res.text) : fail(res.error);
      }),
    },
    godot_restore: {
      description: 'Bring back the newest backup of a project file that godot_write replaced. Calling it again undoes the restore. (snapshot/rollback only cover roof/, not the Godot project.)',
      inputSchema: { type: 'object', required: ['path'], properties: { path: str('Path relative to the project folder.') } },
      handler: withProject((root, args, ctx) => {
        const t = files.writableTarget(root, args.path);
        if (!t.ok) return fail(t.error);
        const r = safe.restoreLatest(ctx.roofDir, t.abs, t.rel);
        return r.ok ? ok(`Restored res://${t.rel} from the backup ${r.from}.`) : fail(r.error);
      }),
    },
  };
}

module.exports = { tools: buildTools(createGodotRunner()), buildTools };
