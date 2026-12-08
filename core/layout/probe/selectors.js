'use strict';

/**
 * Page-side selector builder. Self-contained (runs inside the AI page).
 * Prefers stable attributes and classes, rejects generated/hashed tokens,
 * and always verifies a selector against the live DOM before returning it.
 * @param {object} cfg probe config (stableAttrs, groupAttrs, maxSelectorDepth)
 * @param {Document} doc
 * @param {Window} win
 * @returns {object} builder API
 */
function selectors(cfg, doc, win) {
  const esc = (s) => (win.CSS && win.CSS.escape ? win.CSS.escape(s) : String(s).replace(/[^\w-]/g, '\\$&'));

  /** True for class tokens that look hand-written (not CSS-in-JS / module hashes). */
  function stableToken(t) {
    if (!t || t.length < 2 || t.length > 32) return false;
    if (!/^-?[a-zA-Z_][\w-]*$/.test(t)) return false;
    if (/^(css|sc|jsx|svelte|emotion|styled|ng|ember)[-_][a-z0-9]{4,}$/i.test(t)) return false;
    const segs = t.split(/[-_]+/).filter(Boolean);
    for (const s of segs) {
      if (s.length >= 4 && /\d/.test(s) && /[a-z]/i.test(s)) return false;
      if (/^\d{4,}$/.test(s)) return false;
      if (s.length >= 5 && !/[aeiouy]/i.test(s)) return false;
    }
    return true;
  }

  /** True for attribute values that do not look generated (ids, uuids, counters). */
  function stableValue(v) {
    if (!v || v.length > 64) return false;
    if (/\d{4,}/.test(v)) return false;
    if (/^(:r|radix-|headlessui|react-aria)/i.test(v)) return false;
    if (/[0-9a-f]{8,}/i.test(v) && /\d/.test(v)) return false;
    return true;
  }

  const attrSel = (n, v) => '[' + n + '="' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"]';
  const classes = (el) => Array.from(el.classList || []).filter(stableToken);

  function matches(sel) {
    try { return Array.from(doc.querySelectorAll(sel)); } catch (e) { return []; }
  }

  function isOnly(sel, el) {
    const m = matches(sel);
    return m.length === 1 && m[0] === el;
  }

  /** Own selector fragments of one element, strongest first (bare tag excluded). */
  function fragments(el) {
    const tag = el.tagName.toLowerCase();
    const out = [];
    if (el.id && stableValue(el.id) && !/^\d/.test(el.id)) out.push('#' + esc(el.id));
    for (const a of cfg.stableAttrs) {
      const v = el.getAttribute(a);
      if (v && stableValue(v)) out.push(tag + attrSel(a, v));
    }
    const cls = classes(el);
    for (let i = 0; i < cls.length && i < 3; i++) out.push(tag + '.' + esc(cls[i]));
    if (cls.length >= 2) out.push(tag + cls.slice(0, 2).map((c) => '.' + esc(c)).join(''));
    return out;
  }

  /** Last-resort selector: tag/class/nth-of-type chain up from the element. */
  function structural(el) {
    const parts = [];
    let cur = el;
    for (let d = 0; cur && cur !== doc.body && d < 8; d++) {
      let part = cur.tagName.toLowerCase();
      const c = classes(cur)[0];
      if (c) part += '.' + esc(c);
      const p = cur.parentElement;
      if (p) {
        const same = Array.from(p.children).filter((k) => k.tagName === cur.tagName);
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      const s = parts.join(' > ');
      if (isOnly(s, el)) return s;
      cur = p;
    }
    return parts.join(' > ');
  }

  /** Shortest stable selector that matches exactly this one element. */
  function unique(el) {
    const own = fragments(el);
    for (const f of own) if (isOnly(f, el)) return f;
    let anc = el.parentElement;
    for (let d = 0; anc && anc !== doc.documentElement && d < cfg.maxSelectorDepth; d++) {
      for (const af of fragments(anc)) {
        for (const f of own.concat([el.tagName.toLowerCase()])) {
          const s = af + ' ' + f;
          if (isOnly(s, el)) return s;
        }
      }
      anc = anc.parentElement;
    }
    const bare = el.tagName.toLowerCase();
    return isOnly(bare, el) ? bare : structural(el);
  }

  function commonAncestor(els) {
    let a = els[0].parentElement;
    while (a && !els.every((e) => a.contains(e))) a = a.parentElement;
    return a;
  }

  /** Selector matching exactly the given member elements, or null. */
  function group(members) {
    if (!members.length) return null;
    const want = new Set(members);
    const exact = (s) => {
      const m = matches(s);
      return m.length === want.size && m.every((x) => want.has(x));
    };
    const first = members[0];
    const tag = first.tagName.toLowerCase();
    const common = classes(first).filter((c) => members.every((m) => m.classList.contains(c)));
    const attrs = cfg.groupAttrs
      .filter((a) => {
        const v = first.getAttribute(a);
        return v && stableValue(v) && members.every((m) => m.getAttribute(a) === v);
      })
      .map((a) => attrSel(a, first.getAttribute(a)));
    const cl = (list) => list.map((c) => '.' + esc(c)).join('');
    const tries = [tag + cl(common) + attrs.join(''), tag + attrs.join(''), tag + cl(common)];
    common.forEach((c) => tries.push(tag + '.' + esc(c)));
    for (const t of tries) if (t !== tag && exact(t)) return t;
    const anc = members.length > 1 ? commonAncestor(members) : first.parentElement;
    if (anc && anc !== doc.documentElement) {
      const as = unique(anc);
      for (const t of tries.concat([tag])) if (exact(as + ' ' + t)) return as + ' ' + t;
    }
    // Fallback when user and assistant turns share the exact same class (e.g. Kimi):
    // check if each member's container has a preceding sibling (like an AI avatar) that non-members lack.
    const baseSel = tries.find((t) => t !== tag && matches(t).length > want.size);
    if (baseSel) {
      let cur = first.parentElement;
      for (let d = 0; cur && cur !== doc.documentElement && d < 4; d++) {
        const prev = cur.previousElementSibling;
        if (prev) {
          const prevSel = fragments(prev)[0];
          const curSel = fragments(cur)[0];
          if (prevSel && curSel) {
            const relSel = prevSel + ' + ' + curSel + ' ' + baseSel;
            if (exact(relSel)) return relSel;
          }
        }
        cur = cur.parentElement;
      }
    }
    return null;

  }

  return { stableToken, stableValue, unique, group, matches, classes };
}

module.exports = { selectors };
