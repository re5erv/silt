'use strict';
/**
 * @module mcp/errors
 * The one error type a tool may throw on purpose. Its message is shown to the AI as is,
 * so it must say what went wrong and what to do instead. Any other error is a bug and is logged.
 */

/** An expected, user-facing failure of a tool call. */
class ToolError extends Error {}

module.exports = { ToolError };
