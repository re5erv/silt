'use strict';
/**
 * @module humanizer/pacer
 * Paces the automatic messages SILT sends to a chat: enforces a minimum pause between messages,
 * an hourly cap, and a millisecond-randomized reaction delay based on the selected speed mode.
 */

const SPEED_RANGES = [
  { minMs: 4000, maxMs: 10000 }, // 0: Slow (Low risk)
  { minMs: 3000, maxMs: 7000 },  // 1: Norm (Medium risk)
  { minMs: 2000, maxMs: 5000 },  // 2: Fast (High risk)
];

/**
 * Creates a pacer.
 * @param {{minIntervalMs: number, maxPerHour: number, jitterMs?: number, initialMode?: number|null, now?: () => number, sleep?: (ms: number) => Promise<void>, random?: () => number}} options
 * @returns {{setSpeedMode: (mode: number) => void, acquire: (opts?: {skipDelay?: boolean, onWait?: (ms: number) => void}) => Promise<{ok: true, waitedMs: number} | {ok: false, retryInMs: number}>}}
 */
function createPacer({ minIntervalMs, maxPerHour, jitterMs = 0, initialMode = null, now = Date.now, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), random = Math.random }) {
  let stamps = [];
  let speedMode = initialMode;

  return {
    /** Sets the speed preset (0 = Slow 4-10s, 1 = Norm 3-7s, 2 = Fast 2-5s). */
    setSpeedMode(mode) {
      const idx = Number(mode);
      if (Number.isInteger(idx) && idx >= 0 && idx < SPEED_RANGES.length) speedMode = idx;
    },
    /** Waits for a human reaction delay plus minimum pause and reserves a slot; refuses when the hourly cap is reached. */
    async acquire(opts = {}) {
      const t = now();
      stamps = stamps.filter((s) => t - s < 3600000);
      if (stamps.length >= maxPerHour) return { ok: false, retryInMs: stamps[0] + 3600000 - t };

      let waitedMs = 0;
      if (!opts.skipDelay) {
        const baseWait = stamps.length ? Math.max(0, stamps[stamps.length - 1] + minIntervalMs - t) : 0;
        let humanPause = 0;
        if (speedMode !== null && SPEED_RANGES[speedMode]) {
          const { minMs, maxMs } = SPEED_RANGES[speedMode];
          humanPause = Math.round(minMs + random() * (maxMs - minMs));
        } else if (jitterMs > 0) {
          humanPause = Math.round(4000 + random() * jitterMs);
        }
        waitedMs = Math.max(baseWait, humanPause);
      }

      if (waitedMs > 0) {
        if (typeof opts.onWait === 'function') opts.onWait(waitedMs);
        await sleep(waitedMs);
      }
      stamps.push(now());
      return { ok: true, waitedMs };
    },
  };
}

module.exports = { createPacer, SPEED_RANGES };
