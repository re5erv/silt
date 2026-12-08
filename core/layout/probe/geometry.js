'use strict';

/**
 * Page-side geometry helpers. Runs inside the AI page (isolated world), so it
 * must stay self-contained: no require, no outer references.
 * @param {Window} win
 * @returns {{rect: Function, visible: Function, center: Function, gap: Function, vw: number, vh: number}}
 */
function geometry(win) {
  function rect(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom };
  }

  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = win.getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && parseFloat(s.opacity) !== 0;
  }

  function center(r) {
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  }

  /** Shortest distance between two rects (0 when they overlap). */
  function gap(a, b) {
    const dx = Math.max(a.x - b.r, b.x - a.r, 0);
    const dy = Math.max(a.y - b.b, b.y - a.b, 0);
    return Math.sqrt(dx * dx + dy * dy);
  }

  return { rect, visible, center, gap, vw: win.innerWidth || 1, vh: win.innerHeight || 1 };
}

module.exports = { geometry };
