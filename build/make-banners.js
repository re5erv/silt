'use strict';
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const PATH_D = 'M339.46 24.9A85 85 0 0 1 399.57 0L844.43 0A85 85 0 0 1 904.54 24.9L1219.1 339.46A85 85 0 0 1 1244 399.57L1244 844.43A85 85 0 0 1 1219.1 904.54L904.54 1219.1A85 85 0 0 1 844.43 1244L399.57 1244A85 85 0 0 1 339.46 1219.1L24.9 904.54A85 85 0 0 1 0 844.43L0 399.57A85 85 0 0 1 24.9 339.46ZM408.29 154.06A48 48 0 0 1 442.23 140L461.08 140A16 16 0 0 1 472.39 144.69L643.39 315.69A16 16 0 0 1 632.08 343L477 343A20 20 0 0 0 457 363L457 421A20 20 0 0 0 477 441L818 441A20 20 0 0 0 838 421L838 194.98A16 16 0 0 1 865.31 183.66L1089.94 408.29A48 48 0 0 1 1104 442.23L1104 801.77A48 48 0 0 1 1089.94 835.71L865.31 1060.34A16 16 0 0 1 838 1049.02L838 823A20 20 0 0 0 818 803L477 803A20 20 0 0 0 457 823L457 881A20 20 0 0 0 477 901L632.08 901A16 16 0 0 1 643.39 928.31L472.39 1099.31A16 16 0 0 1 461.08 1104L442.23 1104A48 48 0 0 1 408.29 1089.94L154.06 835.71A48 48 0 0 1 140 801.77L140 442.23A48 48 0 0 1 154.06 408.29ZM633.61 167.31A16 16 0 0 1 644.92 140L724 140A16 16 0 0 1 740 156L740 235.08A16 16 0 0 1 712.69 246.39ZM633.61 1076.69A16 16 0 0 0 644.92 1104L724 1104A16 16 0 0 0 740 1088L740 1008.92A16 16 0 0 0 712.69 997.61Z';

function toBmp24(img, width, height) {
  const bgra = img.toBitmap();
  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const pixelBytes = rowSize * height;
  const buf = Buffer.alloc(54 + pixelBytes);
  buf.write('BM', 0);
  buf.writeUInt32LE(54 + pixelBytes, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(pixelBytes, 34);
  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width * 4;
    const dstRow = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      buf[dstRow + x * 3] = bgra[srcRow + x * 4];
      buf[dstRow + x * 3 + 1] = bgra[srcRow + x * 4 + 1];
      buf[dstRow + x * 3 + 2] = bgra[srcRow + x * 4 + 2];
    }
  }
  return buf;
}

function pngToIco256(pngBuf) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt8(0, 6);
  header.writeUInt8(0, 7);
  header.writeUInt8(0, 8);
  header.writeUInt8(0, 9);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(pngBuf.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, pngBuf]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  const page = `<!doctype html><script>
    window.renderBmp = function(w, h, bg, fg, logoSize, logoX, logoY, withText) {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.translate(logoX, logoY);
      const s = logoSize / 1244;
      ctx.scale(s, s);
      ctx.fillStyle = fg;
      ctx.fill(new Path2D('${PATH_D}'), 'evenodd');
      ctx.restore();
      if (withText) {
        ctx.fillStyle = fg;
        ctx.font = '700 16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('S I L T', w / 2, logoY + logoSize + 28);
        ctx.globalAlpha = 0.5;
        ctx.font = '400 10px system-ui, sans-serif';
        ctx.fillText('v1.0.0', w / 2, logoY + logoSize + 46);
      }
      return c.toDataURL('image/png');
    };

    window.renderFolderIcon = function() {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 256;
      const ctx = c.getContext('2d');

      // Back folder tab
      ctx.fillStyle = '#23262B';
      ctx.beginPath();
      ctx.roundRect(16, 36, 102, 44, [14, 14, 0, 0]);
      ctx.fill();

      // Main folder body
      ctx.fillStyle = '#141517';
      ctx.strokeStyle = '#383C44';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(16, 56, 224, 164, [0, 18, 18, 18]);
      ctx.fill();
      ctx.stroke();

      // SILT octagon emblem centered inside folder
      ctx.save();
      ctx.translate(82, 92);
      const s = 92 / 1244;
      ctx.scale(s, s);
      ctx.fillStyle = '#E4E6EB';
      ctx.fill(new Path2D('${PATH_D}'), 'evenodd');
      ctx.restore();

      return c.toDataURL('image/png');
    };
  </script>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);

  const sideUrl = await win.webContents.executeJavaScript('renderBmp(164, 314, "#141517", "#E4E6EB", 64, 50, 96, true)');
  fs.writeFileSync(path.join(__dirname, 'installerSidebar.bmp'), toBmp24(nativeImage.createFromDataURL(sideUrl), 164, 314));

  const headUrl = await win.webContents.executeJavaScript('renderBmp(150, 57, "#F3F3F3", "#141517", 30, 104, 13, false)');
  fs.writeFileSync(path.join(__dirname, 'installerHeader.bmp'), toBmp24(nativeImage.createFromDataURL(headUrl), 150, 57));

  const folderUrl = await win.webContents.executeJavaScript('renderFolderIcon()');
  fs.writeFileSync(path.join(__dirname, 'roof.ico'), pngToIco256(nativeImage.createFromDataURL(folderUrl).toPNG()));

  app.quit();
});
