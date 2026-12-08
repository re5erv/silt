'use strict';

/**
 * Page-side entry points. They are serialized by ../inject.js and run inside the
 * AI page (isolated world). They only read the DOM and return plain JSON.
 */

function build(payload, geometry, selectors, roles) {
  const geo = geometry(window);
  const sel = selectors(payload.cfg, document, window);
  return { cfg: payload.cfg, geo, sel, find: roles(payload.cfg, geo, sel, document) };
}

const pack = (c, selector) => ({ selector, confidence: Math.round(c.score * 100) / 100, why: c.why });

/** Discover selectors for input, send, reply (and stop in busy mode). */
function discover(payload, geometry, selectors, roles) {
  const t0 = Date.now();
  try {
    const { sel, find } = build(payload, geometry, selectors, roles);
    const inputs = find.input();
    if (!inputs.length) return { ok: false, error: 'no-input', ms: Date.now() - t0 };
    const inp = inputs[0];
    const out = { input: pack(inp, sel.unique(inp.el)) };
    const sends = find.send(inp.el);
    if (sends.length) out.send = pack(sends[0], sel.unique(sends[0].el));
    const rep = find.reply(inp.el, payload.userSample || '');
    if (rep) out.reply = { selector: rep.selector, confidence: Math.round(rep.score * 100) / 100, why: rep.why };
    if (payload.mode === 'busy') {
      const stops = find.stop(inp.el, sends.length ? sends[0].el : null);
      if (stops.length) out.stop = pack(stops[0], sel.unique(stops[0].el));
    }
    return { ok: true, roles: out, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), ms: Date.now() - t0 };
  }
}

/**
 * Check selectors against the live page. Per role: ok=true (works),
 * ok=false (broken), ok=null (cannot judge yet, e.g. no reply exists).
 */
function check(payload, geometry, selectors, roles) {
  const { cfg, geo, find } = build(payload, geometry, selectors, roles);
  const query = (s) => { try { return Array.from(document.querySelectorAll(s)); } catch (e) { return null; } };
  const sample = payload.userSample || '';
  const res = {};
  const first = (query(payload.selectors.input || '') || [])[0] || (find.input()[0] || {}).el;
  for (const role of Object.keys(payload.selectors)) {
    const els = query(payload.selectors[role]);
    if (els === null) { res[role] = { ok: false, count: 0, error: 'bad-selector' }; continue; }
    const vis = els.filter((e) => geo.visible(e));
    let ok = vis.length > 0;
    if (role === 'input') ok = vis.some((e) => !e.disabled && !e.readOnly);
    if (role === 'send') ok = ok && (!first || vis.some((e) => geo.gap(geo.rect(first), geo.rect(e)) < 320));
    if (role === 'stop') ok = els.length ? true : null;
    if (role === 'reply') {
      if (!els.length) {
        const probe = find.reply(first, sample);
        ok = probe && probe.score >= cfg.minConfidence ? false : null;
      } else {
        ok = els.some((e) => (e.textContent || '').trim().length > 0);
        if (ok && sample && els.every((e) => find.norm(e.textContent).indexOf(sample) !== -1)) ok = false;
      }
    }
    res[role] = { ok, count: els.length, visible: vis.length };
  }
  return res;
}

module.exports = { build, pack, discover, check };
