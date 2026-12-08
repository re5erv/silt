'use strict';
/**
 * @module electron/browser-auth
 * Launches a clean system Chromium browser (Chrome or Edge) with CDP enabled so the user can pass
 * Google OAuth natively, then imports all cookies (including HttpOnly) into the active SILT tab session.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const BROWSER_PATHS = [
  path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
];

/**
 * Finds an installed Chromium-based browser executable on Windows.
 * @returns {string|null}
 */
function findBrowserExe() {
  for (const candidate of BROWSER_PATHS) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Sends a single CDP command over WebSocket and returns its result.
 * @param {string} wsUrl
 * @param {string} method
 * @returns {Promise<object>}
 */
function sendCdpCommand(wsUrl, method) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => { try { ws.close(); } catch (_e) { /* ignore */ } reject(new Error('CDP timeout')); }, 4000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method }));
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.id === 1) {
          clearTimeout(timer);
          ws.close();
          resolve(msg.result || {});
        }
      } catch (_e) { /* wait for id 1 */ }
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('CDP socket error')); };
  });
}

/**
 * Fetches browser cookies via Chrome DevTools Protocol HTTP/WS endpoints.
 * @param {number} port
 * @returns {Promise<object[]>}
 */
async function fetchCdpCookies(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/version`);
  if (!res.ok) return [];
  const info = await res.json();
  if (!info.webSocketDebuggerUrl) return [];
  const result = await sendCdpCommand(info.webSocketDebuggerUrl, 'Storage.getCookies');
  return Array.isArray(result.cookies) ? result.cookies : [];
}

/**
 * Writes matching domain cookies into an Electron session.
 * @param {object} targetSession
 * @param {object[]} cookies
 * @param {string[]} allowedHosts
 * @returns {Promise<number>}
 */
async function importCookiesToSession(targetSession, cookies, allowedHosts) {
  const roots = allowedHosts.map((h) => h.replace(/^\./, '').toLowerCase());
  let count = 0;
  for (const c of cookies) {
    const cleanDomain = String(c.domain || '').replace(/^\./, '').toLowerCase();
    const matches = roots.some((root) => cleanDomain === root || cleanDomain.endsWith(`.${root}`));
    if (!matches || !c.name) continue;
    const url = `https://${cleanDomain}${c.path || '/'}`;
    const details = {
      url,
      name: c.name,
      value: c.value || '',
      domain: c.domain,
      path: c.path || '/',
      secure: Boolean(c.secure),
      httpOnly: Boolean(c.httpOnly),
    };
    if (typeof c.expires === 'number' && c.expires > 0) details.expirationDate = c.expires;
    if (c.sameSite === 'Strict' || c.sameSite === 'Lax' || c.sameSite === 'None') details.sameSite = c.sameSite.toLowerCase();
    try {
      await targetSession.cookies.set(details);
      count += 1;
    } catch (_err) { /* skip invalid cookie attributes */ }
  }
  return count;
}

/**
 * Opens an external Chromium window for login and syncs cookies back into the tab's session.
 * @param {{url: string, hosts: string[], targetSession: object, profileDir: string, onStatus?: (text: string) => void, logger: import('../logger').Logger}} opts
 * @returns {Promise<{ok: boolean, count?: number, error?: string}>}
 */
async function loginViaExternalBrowser({ url, hosts, targetSession, profileDir, onStatus, logger }) {
  const exe = findBrowserExe();
  if (!exe) return { ok: false, error: 'Chrome or Edge not found' };

  fs.mkdirSync(profileDir, { recursive: true });
  const port = 19222 + Math.floor(Math.random() * 1000);
  const child = spawn(exe, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    url,
  ], { stdio: 'ignore', detached: false });

  let closed = false;
  child.on('exit', () => { closed = true; });
  if (typeof onStatus === 'function') onStatus('Complete login in browser, then close it...');

  let initialKeys = new Set();
  for (let i = 0; i < 20; i += 1) {
    await new Promise((r) => setTimeout(r, 300));
    try {
      const boot = await fetchCdpCookies(port);
      if (boot.length || i > 5) {
        initialKeys = new Set(boot.map((c) => `${c.domain}:${c.name}=${c.value}`));
        break;
      }
    } catch (_e) { /* browser still starting */ }
  }

  let latestCookies = [];
  const deadline = Date.now() + 5 * 60 * 1000;
  while (!closed && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200));
    try {
      const current = await fetchCdpCookies(port);
      if (current.length) latestCookies = current;
      const newAuthCookies = current.filter((c) => {
        const key = `${c.domain}:${c.name}=${c.value}`;
        const dom = String(c.domain || '').replace(/^\./, '').toLowerCase();
        const isTarget = hosts.some((h) => dom === h || dom.endsWith(`.${h}`));
        return isTarget && !initialKeys.has(key) && /token|session|auth|sid|jwt|user/i.test(c.name);
      });
      if (newAuthCookies.length > 0) {
        await new Promise((r) => setTimeout(r, 1000));
        latestCookies = await fetchCdpCookies(port);
        try { child.kill(); } catch (_e) { /* ignore */ }
        break;
      }
    } catch (_e) { /* browser closed by user */ }
  }

  const imported = await importCookiesToSession(targetSession, latestCookies, hosts);
  logger.info(`browser-auth: imported ${imported} cookie(s) for ${url}`);
  return imported > 0 ? { ok: true, count: imported } : { ok: false, error: 'No login cookies captured' };
}

module.exports = { loginViaExternalBrowser, findBrowserExe };
