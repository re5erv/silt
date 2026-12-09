'use strict';
/**
 * @module electron/updater
 * Checks GitHub Releases for a newer version of SILT using Electron's Chromium network stack,
 * downloads SILT-Update.exe, and swaps the running executable cleanly via a detached helper script on Windows.
 */
const fs = require('fs');
const path = require('path');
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
 * Queries GitHub API for the latest release metadata and binary asset URL.
 * Prefers SILT-Update.exe for instant binary replacement, falling back to any .exe installer.
 * @returns {Promise<{version: string, url: string, isPortable: boolean, notes: string}|null>}
 */
async function fetchLatestRelease() {
  const doFetch = getFetch();

  const res = await doFetch(`https://api.github.com/repos/re5erv/silt/releases/latest`, {
    headers: { 
      'User-Agent': 'SILT-Updater', 
      Accept: 'application/vnd.github+json' 
    },
  });
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
  const data = await res.json();
  if (!data || !data.tag_name || !Array.isArray(data.assets)) return null;
  
 
  const portable = data.assets.find((a) => 
    typeof a.name === 'string' && /update.*\.exe$/i.test(a.name)
  );

  const setup = data.assets.find((a) => 
    typeof a.name === 'string' && /\.exe$/i.test(a.name)
  );
  const asset = portable || setup;
  if (!asset || !asset.browser_download_url) return null;
  
  return {
    version: String(data.tag_name),
    url: String(asset.browser_download_url),
    isPortable: Boolean(portable),
    notes: String(data.body || '').slice(0, 260),
  };
}

/**
 * Downloads a file from URL to destPath following GitHub CDN redirects.
 * @param {string} url
 * @param {string} destPath
 * @returns {Promise<void>}
 */
async function downloadFile(url, destPath) {
  const doFetch = getFetch();
  const res = await doFetch(url, { headers: { 'User-Agent': 'SILT-Updater' } });
  if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
}

/**
 * Spawns a detached Windows batch helper that waits for the current process to exit,
 * overwrites targetExe with newExe, relaunches it, and cleans itself up.
 * @param {string} newExe
 * @param {string} targetExe
 * @param {string} tmpDir
 */
function launchSelfReplace(newExe, targetExe, tmpDir) {
  const batPath = path.join(tmpDir, 'apply-update.bat');
  const script = [
    '@echo off',
    ':loop',
    'timeout /t 1 /nobreak >nul',
    `move /y "${newExe}" "${targetExe}" >nul 2>&1`,
    'if errorlevel 1 goto loop',
    `start "" "${targetExe}"`,
    'del "%~f0"',
  ].join('\r\n');
  fs.writeFileSync(batPath, script, 'utf8');
  const child = spawn('cmd.exe', ['/c', batPath], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
}

/**
 * Runs the update check, prompts the user, downloads the update, and replaces/installs it.
 * @param {{currentVersion: string, execPath: string, tmpDir: string, isPackaged: boolean, askConfirm: (msg: string) => Promise<boolean>, onStatus?: (text: string) => void, onBeforeInstall?: () => void, logger: import('../logger').Logger}} opts
 */
async function checkForUpdates({ currentVersion, execPath, tmpDir, isPackaged, askConfirm, onStatus, onBeforeInstall, logger }) {
  if (!isPackaged) return;
  try {
    const latest = await fetchLatestRelease();
    if (!latest || !isNewerVersion(currentVersion, latest.version)) return;
    logger.info(`updater: new version found (${latest.version}, current ${currentVersion})`);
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
    const fileName = latest.isPortable ? 'SILT-Update.exe' : 'SILT-Setup-update.exe';
    const downloadedPath = path.join(tmpDir, fileName);
    await downloadFile(latest.url, downloadedPath);
    logger.info(`updater: downloaded ${downloadedPath}`);

    const targetExe = process.env.PORTABLE_EXECUTABLE_FILE || execPath;
    if (latest.isPortable && targetExe) {
      launchSelfReplace(downloadedPath, targetExe, tmpDir);
    } else {
      const child = spawn(downloadedPath, ['/S'], { detached: true, stdio: 'ignore' });
      child.unref();
    }
    if (typeof onBeforeInstall === 'function') onBeforeInstall();
  } catch (err) {
    logger.warn(`updater: check failed: ${err && err.message}`);
  }
}

module.exports = { checkForUpdates, isNewerVersion };
