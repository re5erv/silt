'use strict';
/**
 * @module mcp/tools
 * The registry of every tool the SILT MCP server offers.
 */
const { createFileTools } = require('./files');
const { createCommandTools } = require('./command');
const { createSnapshotTools } = require('./snapshots');

/**
 * @typedef {object} ToolDefinition
 * @property {string} name
 * @property {string} description
 * @property {import('../schema').ObjectSchema} inputSchema
 * @property {(args: Record<string, unknown>) => Promise<string>|string} handler Returns the text for the AI or throws ToolError.
 * @property {string} [approvalNote] Set by plugin tools that can run code: the app asks the user before each call and shows this text.
 */

/**
 * Builds the tool list from the shared context.
 * @param {{sandbox: object, config: object, store: object, autoSnapshot: object}} ctx
 * @returns {ToolDefinition[]}
 */
function createTools({ sandbox, config, store, autoSnapshot }) {
  return [
    ...createFileTools({ sandbox, limits: config.limits, snapshotsExclude: config.snapshots.exclude, autoSnapshot }),
    ...createCommandTools({ sandbox, commands: config.commands, limits: config.limits, autoSnapshot }),
    ...createSnapshotTools({ store, autoSnapshot }),
  ];
}

module.exports = { createTools };
