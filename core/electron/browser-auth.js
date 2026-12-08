'use strict';
/**
 * @module electron/browser-auth
 * Launches a clean system Chromium browser (Chrome or Edge) with CDP enabled so the user can pass
 * Google OAuth natively, then imports cookies and localStorage into the active SILT tab session.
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
 * @param {object} [params]
 * @returns {Promise<object>}
 */
function sendCdpCommand(wsUrl, method, params = {}) {
  return new Promise((resolve, reject) => {
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      reject(err);
      return;
    }
    const timer = setTimeout(() => { try { ws.close(); } catch (_e) { /* ignore */ } reject(new Error('CDP timeout')); }, 4000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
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
 * Fetches browser cookies and page localStorage via Chrome DevTools Protocol.
 * @param {number} port
 * @param {string[]} allowedHosts
 * @returns {Promise<{cookies: object[], localStorage: Record<string, string>}>}
 */
async function fetchCdpState(port, allowedHosts) {
  const verRes = await fetch(`http://127.0.0.1:${port}/json/version`);
  if (!verRes.ok) return { cookies: [], localStorage: {} };
  const info = await verRes.json();
  if (!info.webSocketDebuggerUrl) return { cookies: [], localStorage: {} };
  const cookieRes = await sendCdpCommand(info.webSocketDebuggerUrl, 'Storage.getCookies');
  const cookies = Array.isArray(cookieRes.cookies) ? cookieRes.cookies : [];

  let localStorage = {};
  try {
    const listRes = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = listRes.ok ? await listRes.json() : [];
    const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && allowedHosts.some((h) => String(t.url || '').includes(h)));
    if (page) {
      const evalRes = await sendCdpCommand(page.webSocketDebuggerUrl, 'Runtime.evaluate', {
        expression: 'JSON.stringify(Object.assign({}, window.localStorage))',
        returnByValue: true,
      });
      const raw = evalRes && evalRes.result && evalRes.result.value;
      if (typeof raw === 'string') localStorage = JSON.parse(raw);
    }
  } catch (_e) { /* page target unavailable */ }

  return { cookies, localStorage };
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
 * Opens an external Chromium window for login and syncs cookies + localStorage back into the tab.
 * @param {{url: string, hosts: string[], targetSession: object, profileDir: string, onStatus?: (text: string) => void, logger: import('../logger').Logger}} opts
 * @returns {Promise<{ok: boolean, count?: number, localStorage?: Record<string, string>, error?: string}>}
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

  let latest = { cookies: [], localStorage: {} };
  const deadline = Date.now() + 10 * 60 * 1000;
  while (!closed && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 800));
    try {
      const current = await fetchCdpState(port, hosts);
      if (current.cookies.length || Object.keys(current.localStorage).length) latest = current;
    } catch (_e) { /* browser closed by user */ }
  }

  const imported = await importCookiesToSession(targetSession, latest.cookies, hosts);
  const lsCount = Object.keys(latest.localStorage).length;
  logger.info(`browser-auth: imported ${imported} cookie(s) and ${lsCount} storage key(s) for ${url}`);
  return (imported > 0 || lsCount > 0)
    ? { ok: true, count: imported + lsCount, localStorage: latest.localStorage }
    : { ok: false, error: 'No login data captured' };
}

module.exports = { loginViaExternalBrowser, findBrowserExe };
