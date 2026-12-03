'use strict';
/**
 * @module mcp/tools/command
 * run_command: a shell command inside the project folder with a timeout and capped output.
 * The server cannot confine what a command does, so the Electron side asks the human first (see electron/approvals).
 */
const { spawn, spawnSync } = require('child_process');
const { ToolError } = require('../errors');

/**
 * Keeps the first part of an output stream and counts what did not fit.
 * @param {number} cap
 * @returns {{push: (chunk: Buffer) => void, text: () => string}}
 */
function createCapture(cap) {
  const chunks = [];
  let size = 0, dropped = 0;
  return {
    push(chunk) {
      if (size >= cap) { dropped += chunk.length; return; }
      const take = chunk.subarray(0, cap - size);
      chunks.push(take); size += take.length; dropped += chunk.length - take.length;
    },
    text() { return Buffer.concat(chunks).toString('utf8') + (dropped ? `\n...[${dropped} more bytes not shown]` : ''); },
  };
}

/**
 * Stops a process and its children.
 * @param {import('child_process').ChildProcess} child
 */
function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch (err) { if (err.code !== 'ESRCH') throw err; } }
}

/**
 * Creates the command tool.
 * @param {{sandbox: import('../sandbox').Sandbox, commands: object, limits: object, autoSnapshot: import('../../snapshots/auto').AutoSnapshotter}} ctx
 * @returns {import('./index').ToolDefinition[]}
 */
function createCommandTools(ctx) {
  const { sandbox, commands, limits, autoSnapshot } = ctx;
  return [{
    name: 'run_command',
    description: 'Run a shell command in the project folder (for example "node app.js" or "npm test"). Returns the exit code, stdout and stderr.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['command'],
      properties: {
        command: { type: 'string', description: 'The command line.' },
        timeoutMs: { type: 'integer', minimum: 1000, description: 'Time limit in milliseconds.' },
      },
    },
    handler(args) {
      if (!commands.enabled) throw new ToolError('running commands is switched off in the SILT configuration.');
      if (!args.command.trim()) throw new ToolError('command is empty.');
      const timeout = Math.min(args.timeoutMs || commands.defaultTimeoutMs, commands.maxTimeoutMs);
      autoSnapshot.beforeChange(`before command: ${args.command.slice(0, 80)}`);
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      return new Promise((resolve, reject) => {
        const out = createCapture(limits.maxOutputBytes), err = createCapture(limits.maxOutputBytes);
        let timedOut = false;
        const child = spawn(args.command, { shell: true, cwd: sandbox.root, env, windowsHide: true, detached: process.platform !== 'win32' });
        const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeout);
        child.stdout.on('data', (c) => out.push(c));
        child.stderr.on('data', (c) => err.push(c));
        child.on('error', (e) => { clearTimeout(timer); reject(new ToolError(`could not start the command: ${e.message}`)); });
        child.on('close', (code, signal) => {
          clearTimeout(timer);
          const status = timedOut ? `TIMED OUT after ${timeout} ms and was stopped` : signal ? `stopped by ${signal}` : `exit code ${code}`;
          resolve([`Command: ${args.command}`, `Result: ${status}`, '--- stdout ---', out.text() || '(empty)', '--- stderr ---', err.text() || '(empty)'].join('\n'));
        });
      });
    },
  }];
}

module.exports = { createCommandTools };
