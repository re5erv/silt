'use strict';
/**
 * @module mcp/tools/snapshots
 * snapshot and rollback tools, backed by the snapshot store.
 */
const { ToolError } = require('../errors');

/**
 * Creates the snapshot tools.
 * @param {{store: import('../../snapshots/store').Store, autoSnapshot: import('../../snapshots/auto').AutoSnapshotter}} ctx
 * @returns {import('./index').ToolDefinition[]}
 */
function createSnapshotTools(ctx) {
  const { store, autoSnapshot } = ctx;
  const describe = (m) => `${m.id} (${m.files} files, ${m.bytes} bytes, ${m.kind}${m.label ? `: ${m.label}` : ''})`;
  return [
    {
      name: 'snapshot',
      description: 'Save the current state of the project folder. Use it before a risky change.',
      inputSchema: { type: 'object', additionalProperties: false, required: [], properties: { label: { type: 'string', description: 'A short note about the state.' } } },
      async handler(args) {
        const meta = store.create(args.label || 'manual snapshot', 'manual');
        autoSnapshot.reset();
        return `Snapshot saved: ${describe(meta)}.`;
      },
    },
    {
      name: 'rollback',
      description: 'Return the project folder to a snapshot (default: the latest one). The state before the rollback is saved too, so a rollback can be undone.',
      inputSchema: { type: 'object', additionalProperties: false, required: [], properties: { id: { type: 'string', description: 'Snapshot id from a "snapshot" reply; the latest when omitted.' } } },
      async handler(args) {
        const target = args.id ? { id: args.id } : store.latest();
        if (!target) throw new ToolError('there is no snapshot to roll back to yet.');
        let result;
        try { result = store.restore(target.id); } catch (err) { throw new ToolError(err.message); }
        autoSnapshot.reset();
        return `Rolled back to ${describe(result.restored)}. The previous state is kept as ${result.safety.id}.`;
      },
    },
  ];
}

module.exports = { createSnapshotTools };
