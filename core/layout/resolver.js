'use strict';

/**
 * Self-healing of one site's selectors, with the user in control:
 *   resolve() only CHECKS (adapter selectors, then the cache of earlier approved heals)
 *   and reports what is broken. Nothing is searched or saved until the app calls
 *   heal(), which it does only after the user confirms.
 */

const { buildScript } = require('./inject');

const noop = () => {};
const silent = { info: noop, warn: noop, error: noop };

/**
 * @param {{run: function, store: object, config: object, log?: object}} deps
 * @returns {{resolve: function, heal: function, diagnose: function}}
 */
function createResolver(deps) {
  const { run, store, config } = deps;
  const log = deps.log || silent;
  const inflight = new Map();
  const roleList = config.requiredRoles.concat(config.optionalRoles);

  /** Run the check probe; returns {role: {ok,count}} or null when the page is unreachable. */
  async function verify(wc, selectors, opts) {
    const present = {};
    roleList.forEach((r) => { if (selectors[r]) present[r] = selectors[r]; });
    if (!Object.keys(present).length) return {};
    try {
      return await run(wc, buildScript('check', { selectors: present, userSample: opts.userSample || '' }, config));
    } catch (e) {
      log.warn('layout: check failed: ' + e.message);
      return null;
    }
  }

  /** Roles that are missing in the map or proven broken by the check. */
  function brokenRoles(selectors, verdict) {
    return roleList.filter((r) => {
      if (!selectors[r]) return config.requiredRoles.indexOf(r) !== -1;
      return !!verdict[r] && verdict[r].ok === false;
    });
  }

  const problemsOf = (roles) => roles.map((r) => ({ role: r, symptom: config.symptoms[r] || ('Role "' + r + '" does not work.') }));

  function result(fields) {
    return Object.assign({ ok: false, source: 'adapter', selectors: {}, healed: [], problems: [], needsHeal: false, reason: null }, fields);
  }

  /**
   * Discover without saving or merging (debugging, DevTools, tests).
   * @param {object} wc Electron webContents of the AI view
   * @param {{userSample?: string, mode?: 'idle'|'busy'}} [opts]
   * @returns {Promise<object>} raw discover result {ok, roles, ms} or {ok:false, error}
   */
  async function diagnose(wc, opts) {
    const o = opts || {};
    try {
      return await run(wc, buildScript('discover', { userSample: o.userSample || '', mode: o.mode || 'idle' }, config));
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  async function doResolve(wc, site, base, opts) {
    const cached = store.get(site);
    if (cached && cached.selectors) {
      const merged = Object.assign({}, base);
      Object.keys(cached.selectors).forEach((r) => {
        if (cached.selectors[r] && cached.selectors[r].selector) merged[r] = cached.selectors[r].selector;
      });
      const vCached = await verify(wc, merged, opts);
      if (vCached === null) return result({ selectors: merged, reason: 'page-unreachable' });
      const brokenCached = brokenRoles(merged, vCached);
      // Если input жив, не сносим кэш из-за скрытой кнопки send на пустом экране
      const inputAlive = !vCached.input || vCached.input.ok !== false;
      if (!brokenCached.length || (inputAlive && brokenCached.every((r) => r === 'send' || r === 'reply'))) {
        log.info('layout: ' + site + ' uses approved selectors from cache');
        return result({ ok: true, source: 'cache', selectors: merged });
      }
      store.drop(site);
      log.warn('layout: ' + site + ' cache no longer works, dropped');
    }

    const verdict = await verify(wc, base, opts);
    if (verdict === null) return result({ selectors: base, reason: 'page-unreachable' });
    const broken = brokenRoles(base, verdict);
    if (!broken.length) return result({ ok: true, selectors: base });

    log.warn('layout: ' + site + ' needs user approval to heal: ' + broken.join(', '));
    return result({ selectors: base, needsHeal: true, problems: problemsOf(broken) });
  }


  async function doHeal(wc, site, base, opts) {
    const verdict = await verify(wc, base, opts);
    if (verdict === null) return result({ selectors: base, reason: 'page-unreachable' });
    const force = (opts.force || []).filter((r) => roleList.indexOf(r) !== -1);
    const targets = Array.from(new Set(brokenRoles(base, verdict).concat(force)));
    if (!targets.length) return result({ ok: true, selectors: base });

    const found = await diagnose(wc, opts);
    if (!found.ok) {
      log.error('layout: ' + site + ' discovery failed: ' + found.error);
      return result({ selectors: base, problems: problemsOf(targets), reason: found.error });
    }
    const accepted = {};
    targets.forEach((r) => {
      const c = found.roles[r];
      if (c && c.confidence >= config.minConfidence && c.selector !== base[r]) accepted[r] = c.selector;
    });
    const trial = Object.assign({}, base, accepted);
    const v2 = await verify(wc, trial, opts);
    Object.keys(accepted).forEach((r) => { if (v2 && v2[r] && v2[r].ok === false) delete accepted[r]; });

    const merged = Object.assign({}, base, accepted);
    const healed = Object.keys(accepted);
    if (healed.length) {
      const prev = (store.get(site) || {}).selectors || {};
      const add = {};
      healed.forEach((r) => { add[r] = { selector: accepted[r], confidence: found.roles[r].confidence }; });
      store.set(site, Object.assign({}, prev, add));
      log.info('layout: ' + site + ' healed: ' + healed.join(', '));
    }
    const left = targets.filter((r) => healed.indexOf(r) === -1);
    return result({
      ok: !left.length, source: healed.length ? 'scout' : 'adapter', selectors: merged, healed,
      problems: problemsOf(left), reason: left.length ? 'no-confident-match' : null
    });
  }

  function once(kind, site, job) {
    const key = kind + ':' + site;
    if (inflight.has(key)) return inflight.get(key);
    const p = job()
      .catch((e) => {
        log.error('layout: ' + kind + ' crashed: ' + e.message);
        return result({ reason: e.message });
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  /**
   * Check the site's selectors. Read-only: never searches and never saves.
   * Healthy -> {ok:true}. Broken -> {ok:false, needsHeal:true, problems:[{role, symptom}]}:
   * show problems[].symptom to the user and ask whether to re-detect the layout.
   * @param {object} wc Electron webContents of the AI view (page already loaded)
   * @param {string} site site key, e.g. "chat.deepseek.com"
   * @param {{input?: string, send?: string, reply?: string, stop?: string}} base selectors from the adapter
   * @param {{userSample?: string}} [opts] userSample = normalized start of SILT's own message
   * @returns {Promise<{ok: boolean, source: string, selectors: object, problems: object[], needsHeal: boolean, reason: string|null}>}
   */
  function resolve(wc, site, base, opts) {
    return once('resolve', site, () => doResolve(wc, site, base || {}, opts || {}));
  }

  /**
   * Re-detect broken roles and save the result. Call ONLY after the user said yes.
   * @param {object} wc Electron webContents of the AI view
   * @param {string} site site key
   * @param {object} base selectors from the adapter
   * @param {{userSample?: string, mode?: 'idle'|'busy', force?: string[]}} [opts]
   *   force: roles to re-detect even though they pass the check (e.g. ['reply'] when
   *   the selector matches but the text read from it is empty or wrong)
   * @returns {Promise<{ok: boolean, source: string, selectors: object, healed: string[], problems: object[], reason: string|null}>}
   */
  function heal(wc, site, base, opts) {
    return once('heal', site, () => doHeal(wc, site, base || {}, opts || {}));
  }

  return { resolve, heal, diagnose };
}

module.exports = { createResolver };
