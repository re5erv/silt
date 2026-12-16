'use strict';
/**
 * @module electron/approvals
 * The human gate in front of the MCP server. Commands can do anything the user can do, so every
 * command needs a click, except the few prefixes listed in the configuration (and only when the
 * command line has no shell operators that could chain something else behind them).
 */

const SHELL_OPERATORS = /[;&|<>`$()\n\r]/;

/**
 * True when a command line starts with an allowed prefix and contains no shell operators.
 * @param {string} command
 * @param {string[]} autoAllow Allowed prefixes, for example ["node --check", "npm test"].
 * @returns {boolean}
 */
function isAutoAllowed(command, autoAllow) {
  const line = String(command).trim();
  if (!line || SHELL_OPERATORS.test(line)) return false;
  return autoAllow.some((prefix) => line === prefix || line.startsWith(`${prefix} `));
}

/**
 * Creates the gate used by the MCP client before every tool call.
 * Uses the styled in-window modal when available, falling back to the native dialog.
 * @param {{dialog?: {showMessageBox: Function}, askUser?: (command: string) => Promise<boolean>, getWindow?: () => unknown, autoAllow: string[],
 *          approvalNote?: (tool: string) => string|null}} deps approvalNote tells which plugin tools need a click (it returns the text to show).
 * @returns {(tool: string, args: Record<string, unknown>) => Promise<{allow: boolean, reason?: string}>}
 */
function createGate({ dialog, askUser, getWindow, autoAllow, approvalNote = () => null }) {
  return async function gate(tool, args) {
    const note = tool === 'run_command' ? null : approvalNote(tool);
    if (tool !== 'run_command' && !note) return { allow: true };
    const command = note ? `Plugin tool: ${tool}\n${note}\n${JSON.stringify(args || {}).slice(0, 1000)}` : String(args && args.command || '');
    if (!note && isAutoAllowed(command, autoAllow)) return { allow: true };

    if (typeof askUser === 'function') {
      const ok = await askUser(command.slice(0, 1500));
      return ok ? { allow: true } : { allow: false, reason: note ? 'The user denied this tool call.' : 'The user denied this command.' };
    }

    const { response } = await dialog.showMessageBox(getWindow && getWindow() || undefined, {
      type: 'question', title: 'SILT: run a command?', message: note ? 'The AI wants to use a plugin tool that can run code:' : 'The AI wants to run this command in the project folder:',
      detail: command.slice(0, 1500), buttons: ['Allow once', 'Deny'], defaultId: 1, cancelId: 1, noLink: true,
    });
    return response === 0 ? { allow: true } : { allow: false, reason: note ? 'The user denied this tool call.' : 'The user denied this command.' };
  };
}

module.exports = { createGate, isAutoAllowed };
