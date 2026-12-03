'use strict';
/**
 * @module snapshots/auto
 * The automatic "parachute": a snapshot is taken before the first change, and again only after a quiet window,
 * so one burst of AI edits shares one snapshot and a rollback returns to the state before the whole burst.
 */

/**
 * @typedef {object} AutoSnapshotter
 * @property {(label: string) => import('./store').SnapshotMeta|null} beforeChange Snapshots when due; returns null when skipped.
 * @property {() => void} reset Forget the last snapshot time (call after a rollback).
 */

/**
 * Creates the snapshotter.
 * @param {{store: import('./store').Store, enabled: boolean, windowMs: number, now?: () => number}} options
 * @returns {AutoSnapshotter}
 */
function createAutoSnapshotter({ store, enabled, windowMs, now = Date.now }) {
  let lastAt = -Infinity;
  return {
    beforeChange(label) {
      if (!enabled) return null;
      const t = now();
      if (t - lastAt < windowMs) return null;
      const meta = store.create(label, 'auto');
      lastAt = t;
      return meta;
    },
    reset() { lastAt = -Infinity; },
  };
}

module.exports = { createAutoSnapshotter };
