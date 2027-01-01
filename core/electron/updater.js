'use strict';
/**
 * @module electron/updater
 * Checks GitHub Releases for a newer version of SILT, prefers the lightweight silt-core.asar.gz patch
 * (~120 KB, swaps resources/app.asar in 2 seconds), and falls back to the full Windows installer.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const electron = require('electron');

const REPO = 're5erv/silt';

/**
 * Returns Electron's net.fetch (respects Windows proxy/VPN) with global fetch fallback for unit tests.
 * @returns {Function}
 */
function getFetch() {
  return (electron && electron.net && typeof electron.net.fetch === 'function')
    ? electron.net.fetch.bind(electron.net)
    : global.fetch;
}

/**
 * Compares two semver strings (e.g. "2.0.0" vs "2.5.0"). Returns true if remote > local.
 * @param {string} localVer
 * @param {string} remoteTag
 * @returns {boolean}
 */
function isNewerVersion(localVer, remoteTag) {
  const parse = (v) => String(v || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const a = parse(localVer);
  const b = parse(remoteTag);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (y > x) return true;
    if (y < x) return false;
  }
  return false;
}

/**
 * Queries GitHub API for the latest release metadata and asset URL.
 * Prefers silt-core.asar.gz for instant updates, falling back to any .exe installer.
 * @returns {Promise<{version: string, url: string, kind: 'asar'|'portable'|'setup', notes: string}|null>}
 */
async function fetchLatestRelease() {
  const doFetch = getFetch();
  const res = await doFetch(`https://github.com{REPO}/releases/latest`, {
    headers: { 'User-Agent': 'SILT-Updater', Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
  const data = await res.json();
  if (!data || !data.tag_name || !Array.isArray(data.assets)) return null;

  const findAsset = (re) => data.assets.find((a) => typeof a.name === 'string' && re.test(a.name) && a.browser_download_url);
  const asar = findAsset(/^silt-core\.asar\.gz$/i);
  const portable = findAsset(/update.*\.exe$/i);
  const setup = findAsset(/\.exe$/i);

  const asset = asar || portable || setup;
  if (!asset) return null;
  const kind = asar ? 'asar' : portable ? 'portable' : 'setup';

  return {
    version: String(data.tag_name),
    url: String(asset.browser_download_url),
    kind,
    notes: String(data.body || '').slice(0, 260),
  };
}

/**
 * Downloads a file from URL to destPath and reports progress (0..100). If ungzip is true, decompresses it.
 * @param {string} url
 * @param {string} destPath
 * @param {{ungzip?: boolean, onProgress?: (pct: number) => void}} [opts]
 * @returns {Promise<void>}
 */
async function downloadFile(url, destPath, { ungzip = false, onProgress } = {}) {
  const doFetch = getFetch();
  const res = await doFetch(url, { headers: { 'User-Agent': 'SILT-Updater' } });
  if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
  const total = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : 0) || 0;
  let buf;
  if (res.body && typeof res.body.getReader === 'function' && total > 0 && typeof onProgress === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    onProgress(0);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      received += value.length;
      onProgress(Math.min(99, Math.round((received / total) * 100)));
    }
    buf = Buffer.concat(chunks);
    onProgress(100);
  } else {
    buf = Buffer.from(await res.arrayBuffer());
  }
  if (ungzip) buf = zlib.gunzipSync(buf);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
}

/**
 * Spawns a detached Windows batch helper that waits for SILT to exit, swaps targetFile with newFile, and relaunches relaunchExe.
 * @param {string} newFile
 * @param {string} targetFile
 * @param {string} relaunchExe
 * @param {string} tmpDir
 */
function launchSelfReplace(newFile, targetFile, relaunchExe, tmpDir) {
  const batPath = path.join(tmpDir, 'apply-update.bat');
  const script = [
    '@echo off',
    ':loop',
    'timeout /t 1 /nobreak >nul',
    `move /y "${newFile}" "${targetFile}" >nul 2>&1`,
    'if errorlevel 1 goto loop',
    `start "" "${relaunchExe}"`,
    'del "%~f0"',
  ].join('\r\n');
  fs.writeFileSync(batPath, script, 'utf8');
  const child = spawn('cmd.exe', ['/c', batPath], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
}

/**
 * Runs the update check, prompts the user, downloads the update, and replaces/installs it.
 * @param {{currentVersion: string, execPath: string, tmpDir: string, isPackaged: boolean, askConfirm: (msg: string) => Promise<boolean>, onStatus?: (text: string) => void, onProgress?: (pct: number) => void, onBeforeInstall?: () => void, logger: import('../logger').Logger}} opts
 */
async function checkForUpdates({ currentVersion, execPath, tmpDir, isPackaged, askConfirm, onStatus, onProgress, onBeforeInstall, logger }) {
  if (!isPackaged) return;
  try {
    const latest = await fetchLatestRelease();
    if (!latest || !isNewerVersion(currentVersion, latest.version)) return;
    logger.info(`updater: new version found (${latest.version}, current ${currentVersion}, kind ${latest.kind})`);
    if (typeof onStatus === 'function') onStatus(`Update available: ${latest.version}`);

    const prompt = [
      `[SILT Update: ${latest.version}]`,
      `Current version: v${currentVersion}`,
      latest.notes ? `\n${latest.notes}` : '',
      '\nDownload and update now?',
    ].filter(Boolean).join('\n');

    const allow = await askConfirm(prompt);
    if (!allow) return;

    if (typeof onStatus === 'function') onStatus(`Downloading ${latest.version}...`);
    const targetExe = process.env.PORTABLE_EXECUTABLE_FILE || execPath;
    const targetAsar = path.join(path.dirname(execPath), 'resources', 'app.asar');

    if (latest.kind === 'asar' && fs.existsSync(targetAsar)) {
      const downloadedAsar = path.join(tmpDir, 'app.asar');
      await downloadFile(latest.url, downloadedAsar, { ungzip: true, onProgress });
      logger.info(`updater: downloaded lightweight core patch ${downloadedAsar}`);
      launchSelfReplace(downloadedAsar, targetAsar, targetExe, tmpDir);
    } else if (latest.kind === 'portable' && targetExe) {
      const downloadedPath = path.join(tmpDir, 'SILT-Update.exe');
      await downloadFile(latest.url, downloadedPath, { onProgress });
      launchSelfReplace(downloadedPath, targetExe, targetExe, tmpDir);
    } else {
      const downloadedPath = path.join(tmpDir, 'SILT-Setup-update.exe');
      await downloadFile(latest.url, downloadedPath, { onProgress });
      const child = spawn(downloadedPath, ['/S'], { detached: true, stdio: 'ignore' });
      child.unref();
    }
    if (typeof onBeforeInstall === 'function') onBeforeInstall();
  } catch (err) {
    logger.warn(`updater: check failed: ${err && err.message}`);
  }
}

module.exports = { checkForUpdates, isNewerVersion };
