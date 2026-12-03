'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SVG = `<svg xmlns="http://w3.org" width="512" height="512" viewBox="0 0 1244 1244" style="display:block">
  <path fill="#141517" d="M339.46 24.9A85 85 0 0 1 399.57 0L844.43 0A85 85 0 0 1 904.54 24.9L1219.1 339.46A85 85 0 0 1 1244 399.57L1244 844.43A85 85 0 0 1 1219.1 904.54L904.54 1219.1A85 85 0 0 1 844.43 1244L399.57 1244A85 85 0 0 1 339.46 1219.1L24.9 904.54A85 85 0 0 1 0 844.43L0 399.57A85 85 0 0 1 24.9 339.46Z"/>
  <path fill="#E4E6EB" fill-rule="evenodd" d="M339.46 24.9A85 85 0 0 1 399.57 0L844.43 0A85 85 0 0 1 904.54 24.9L1219.1 339.46A85 85 0 0 1 1244 399.57L1244 844.43A85 85 0 0 1 1219.1 904.54L904.54 1219.1A85 85 0 0 1 844.43 1244L399.57 1244A85 85 0 0 1 339.46 1219.1L24.9 904.54A85 85 0 0 1 0 844.43L0 399.57A85 85 0 0 1 24.9 339.46ZM408.29 154.06A48 48 0 0 1 442.23 140L461.08 140A16 16 0 0 1 472.39 144.69L643.39 315.69A16 16 0 0 1 632.08 343L477 343A20 20 0 0 0 457 363L457 421A20 20 0 0 0 477 441L818 441A20 20 0 0 0 838 421L838 194.98A16 16 0 0 1 865.31 183.66L1089.94 408.29A48 48 0 0 1 1104 442.23L1104 801.77A48 48 0 0 1 1089.94 835.71L865.31 1060.34A16 16 0 0 1 838 1049.02L838 823A20 20 0 0 0 818 803L477 803A20 20 0 0 0 457 823L457 881A20 20 0 0 0 477 901L632.08 901A16 16 0 0 1 643.39 928.31L472.39 1099.31A16 16 0 0 1 461.08 1104L442.23 1104A48 48 0 0 1 408.29 1089.94L154.06 835.71A48 48 0 0 1 140 801.77L140 442.23A48 48 0 0 1 154.06 408.29ZM633.61 167.31A16 16 0 0 1 644.92 140L724 140A16 16 0 0 1 740 156L740 235.08A16 16 0 0 1 712.69 246.39ZM633.61 1076.69A16 16 0 0 0 644.92 1104L724 1104A16 16 0 0 0 740 1088L740 1008.92A16 16 0 0 0 712.69 997.61Z"/>
</svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  const html = `<!doctype html><html style="overflow:hidden"><body style="margin:0;overflow:hidden;background:transparent">${SVG}</body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((r) => setTimeout(r, 200));
  const img = await win.webContents.capturePage();
  const png = img.toPNG();
  fs.writeFileSync(path.join(__dirname, 'icon.png'), png);
  fs.writeFileSync(path.join(__dirname, '..', 'core', 'electron', 'ui', 'icon.png'), png);
  app.quit();
});
