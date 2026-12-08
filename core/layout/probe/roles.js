'use strict';

/**
 * Page-side role finders: input box, send button, stop button, assistant replies.
 * Read-only: never clicks, types or mutates the page. Self-contained.
 * Every finder returns scored candidates so the caller can judge confidence.
 * @param {object} cfg probe config (hints, buttonSizePx, maxScanNodes)
 * @param {object} geo geometry helpers
 * @param {object} sel selector builder
 * @param {Document} doc
 * @returns {object} finders { input, send, stop, reply, norm }
 */
function roles(cfg, geo, sel, doc) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lc = (s) => String(s || '').toLowerCase();
  const has = (text, list) => { const t = lc(text); return list.some((w) => t.indexOf(w) !== -1); };
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const CHROME = 'header, nav, aside, footer, [role="navigation"], [role="banner"]';
  const CLICK = 'button, [role="button"], [type="submit"], [tabindex="0"]';
  const RICH = 'p, pre, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, table';

  function labelOf(el) {
    return [
      el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('placeholder'),
      el.getAttribute('data-testid'), el.getAttribute('name'), el.getAttribute('type'),
      typeof el.className === 'string' ? el.className : '', (el.textContent || '').slice(0, 40)
    ].join(' ');
  }

  function input() {
    const nodes = doc.querySelectorAll(
      'textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], input[type="text"], input:not([type])'
    );
    const out = [];
    for (const el of Array.from(nodes)) {
      if (!geo.visible(el) || el.disabled || el.readOnly) continue;
      const r = geo.rect(el);
      if (r.w < 120 || r.h < 16) continue;
      let s = 0;
      const why = [];
      if (el.tagName === 'TEXTAREA') { s += 0.3; why.push('textarea'); }
      else if (el.isContentEditable || el.getAttribute('role') === 'textbox') { s += 0.25; why.push('editable'); }
      else s += 0.08;
      s += 0.25 * clamp((geo.center(r).y / geo.vh - 0.4) / 0.5, 0, 1);
      s += 0.15 * clamp(r.w / (geo.vw * 0.4), 0, 1);
      const label = labelOf(el);
      if (has(label, cfg.hints.input)) { s += 0.2; why.push('hint'); }
      if (has(label, ['search', 'поиск', '搜索']) || el.type === 'search') s -= 0.35;
      if (el.closest('form')) s += 0.05;
      if (el.closest(CHROME)) s -= 0.3;
      out.push({ el, score: clamp(s, 0, 1), why });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  /**
   * Clickable things in the composer area around the input box: real buttons,
   * plus plain divs that look clickable (pointer cursor, or a lone icon).
   */
  function nearby(inp) {
    const ir = geo.rect(inp);
    let box = inp;
    let top = inp.parentElement;
    for (let h = 0; top && top !== doc.body && h < 8 && geo.rect(top).h < geo.vh * 0.6; h++) {
      box = top;
      top = top.parentElement;
    }
    const sem = (el) => el.matches(CLICK);
    const list = [];
    for (const b of Array.from(box.querySelectorAll('*')).slice(0, 400)) {
      if (b === inp || b.contains(inp) || inp.contains(b) || /^(SVG|PATH|RECT|CIRCLE|G|USE|LINE|TEXTAREA|INPUT|SCRIPT|STYLE)$/i.test(b.tagName)) continue;
      if (!geo.visible(b)) continue;
      if (!sem(b)) {
        const icon = !!b.querySelector('svg, img') && (b.textContent || '').trim().length < 2;
        if (!icon && window.getComputedStyle(b).cursor !== 'pointer') continue;
      }
      const r = geo.rect(b);
      if (r.w < cfg.buttonSizePx[0] || r.h < cfg.buttonSizePx[0] || r.w > 160 || r.h > cfg.buttonSizePx[1]) continue;
      if (geo.gap(ir, r) > 220) continue;
      list.push({ el: b, r });
    }
    // Resolve nesting: a real button beats an inner icon; two real buttons -> inner;
    // two plain candidates -> outer, unless the outer wraps several candidates.
    const drop = (x) => list.some((y) => {
      if (y === x) return false;
      if (x.el.contains(y.el)) {
        if (sem(x.el) && !sem(y.el)) return false;
        if (!sem(x.el) && !sem(y.el)) return list.filter((z) => x.el.contains(z.el) && z !== x).length > 1;
        return true;
      }
      if (y.el.contains(x.el)) {
        if (sem(y.el) && !sem(x.el)) return true;
        if (!sem(y.el) && !sem(x.el)) return list.filter((z) => y.el.contains(z.el) && z !== y).length <= 1;
        return false;
      }
      return false;
    });
    return list.filter((x) => !drop(x));
  }

  function send(inp) {
    const ir = geo.rect(inp);
    const items = nearby(inp);
    const maxRight = Math.max.apply(null, items.map((i) => i.r.r).concat([0]));
    const out = [];
    for (const { el, r } of items) {
      const label = labelOf(el);
      const sendHit = has(label, cfg.hints.send);
      if (has(label, cfg.hints.stop) && !sendHit) continue;
      let s = 0;
      const why = [];
      if (sendHit) { s += 0.4; why.push('hint'); }
      else if (has(label, cfg.hints.avoid)) s -= 0.5;
      if (el.type === 'submit') { s += 0.15; why.push('submit'); }
      if (el.querySelector('svg, img') && (el.textContent || '').trim().length < 2) { s += 0.1; why.push('icon'); }
      const c = geo.center(r);
      if (c.x > geo.center(ir).x) s += 0.1;
      s += 0.2 * clamp(1 - (maxRight - r.r) / 120, 0, 1);
      s += 0.15 * clamp(1 - geo.gap(ir, r) / 200, 0, 1);
      s += 0.1 * clamp(1 - Math.abs(c.y - (ir.b - 20)) / 150, 0, 1);
      out.push({ el, score: clamp(s, 0, 1), why });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  /** Stop button: only exists while the AI is generating (call in busy mode). */
  function stop(inp, sendEl) {
    const sr = sendEl ? geo.rect(sendEl) : null;
    const out = [];
    for (const { el, r } of nearby(inp)) {
      let s = 0;
      const why = [];
      if (has(labelOf(el), cfg.hints.stop)) { s += 0.5; why.push('hint'); }
      const sv = el.querySelector('svg');
      if (sv && sv.querySelectorAll('rect').length === 1) { s += 0.2; why.push('square-icon'); }
      if (sr) {
        const ox = Math.min(r.r, sr.r) - Math.max(r.x, sr.x);
        const oy = Math.min(r.b, sr.b) - Math.max(r.y, sr.y);
        if (ox > 0 && oy > 0 && (ox * oy) / (r.w * r.h) > 0.7) { s += 0.3; why.push('send-slot'); }
      }
      if (s >= 0.5) out.push({ el, score: clamp(s, 0, 1), why });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  function sigOf(el) {
    const cls = sel.classes(el).sort().slice(0, 5).join('.');
    const at = [];
    for (const a of cfg.groupAttrs) {
      const v = el.getAttribute(a);
      if (v && sel.stableValue(v)) at.push(a + '=' + v);
    }
    return el.tagName.toLowerCase() + '.' + cls + '|' + at.join('|');
  }

  const distinct = (sig) => !/^[a-z]+\.\|$/.test(sig);
  const BLOCK = /^(DIV|ARTICLE|SECTION)$/;

  function conversationRoot() {
    let best = null;
    let bestArea = 0;
    const nodes = Array.from(doc.querySelectorAll('main, [role="main"], [role="log"], div, section')).slice(0, cfg.maxScanNodes);
    for (const el of nodes) {
      if (el.scrollHeight <= el.clientHeight + 40) continue;
      if (!/(auto|scroll)/.test(window.getComputedStyle(el).overflowY)) continue;
      const r = geo.rect(el);
      const area = r.w * r.h;
      if (area > bestArea && geo.visible(el)) { best = el; bestArea = area; }
    }
    return best || doc.querySelector('main') || doc.body;
  }

  /** Walk down while every member has one dominant child with the same signature. */
  function tighten(members) {
    let cur = members;
    for (let i = 0; i < 4; i++) {
      const next = cur.map((m) => {
        const total = m.textContent.length;
        const kids = Array.from(m.children).filter((k) => BLOCK.test(k.tagName) && k.textContent.length >= total * 0.9);
        return kids.length === 1 ? kids[0] : null;
      });
      if (next.some((k) => !k)) break;
      const s0 = sigOf(next[0]);
      if (!distinct(s0) || !next.every((k) => sigOf(k) === s0)) break;
      cur = next;
    }
    return cur;
  }

  /**
   * Assistant reply containers: repeated blocks with rich markdown content.
   * userSample (normalized start of SILT's own pasted message) rules out user turns.
   */
  /**
   * Assistant reply containers: blocks with rich markdown or structured content.
   * Filters out user turns via userSample while preserving shared container classes.
   */
  function reply(inp, userSample) {
    const root = conversationRoot();
    const groups = new Map();
    const all = Array.from(root.querySelectorAll('*')).slice(0, cfg.maxScanNodes);
    for (const el of all) {
      if (!BLOCK.test(el.tagName) || (inp && el.contains(inp))) continue;
      if ((el.textContent || '').length < 10 || !geo.visible(el)) continue;
      const key = sigOf(el);
      if (!distinct(key)) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(el);
    }
    const sample = norm(userSample);
    const ranked = [];
    groups.forEach((list) => {
      const top = list.filter((m) => !list.some((o) => o !== m && o.contains(m)));
      const members = sample ? top.filter((m) => norm(m.textContent).indexOf(sample) === -1) : top;
      if (!members.length) return;
      const hadUserTurn = members.length < top.length;
      const rich = members.filter((m) => m.querySelector(RICH)).length / members.length;
      const hasCode = members.some((m) => m.querySelector('pre, code'));
      if (rich < 0.3 && !hasCode && !hadUserTurn) return;
      const cx = members.map((m) => geo.center(geo.rect(m)).x / geo.vw);
      const central = cx.filter((x) => x > 0.15 && x < 0.9).length / cx.length;
      const avg = members.reduce((a, m) => a + m.textContent.length, 0) / members.length;
      let s = 0.35 * rich + (hasCode ? 0.2 : 0) + (hadUserTurn ? 0.15 : 0) + 0.15 * Math.min(1, members.length / 2) + 0.15 * clamp(Math.log10(avg) / 3, 0, 1) + 0.1 * central;
      if (members.some((m) => m.closest(CHROME))) s -= 0.3;
      ranked.push({ members, score: clamp(s, 0, 1), why: ['rich:' + rich.toFixed(2), 'n:' + members.length] });
    });
    ranked.sort((a, b) => b.score - a.score);
    for (const g of ranked.slice(0, 3)) {
      const tight = tighten(g.members);
      const selector = sel.group(tight);
      if (selector) return { selector, score: g.score, why: g.why };
    }
    return null;
  }


  return { input, send, stop, reply, norm };
}

module.exports = { roles };
