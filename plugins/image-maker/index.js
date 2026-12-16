'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFile } = require('child_process');

/* ---------- helpers ---------- */
function targetDir(ctx) {
  const base = ctx.inputDir || ctx.dataDir || ctx.pluginDir;
  try { fs.mkdirSync(base, { recursive: true }); } catch (_) {}
  return base;
}
function safeName(name) {
  const cleaned = String(name || '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned.length ? cleaned : 'image';
}
function ensureExt(name, ext) {
  return name.toLowerCase().endsWith(ext) ? name : name + ext;
}
function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function svgWrap(w, h, inner) {
  return `<svg xmlns="http://w3.org" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n${inner}\n</svg>\n`;
}
function ok(payload) {
  return { ok: true, result: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) };
}
function fail(error) {
  return { ok: false, error: String(error) };
}

/* ---------- charts ---------- */
function buildBarChart(title, labels, values) {
  const pad = 40, w = 600, h = 400;
  const chartW = w - pad * 2, chartH = h - pad * 2 - 30;
  const max = Math.max(...values, 1);
  const barW = (chartW / values.length) * 0.7;
  const gap = chartW / values.length;
  let body = `<text x="${w / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="16">${escapeXml(title)}</text>`;
  values.forEach((v, i) => {
    const bh = (v / max) * chartH;
    const x = pad + i * gap + (gap - barW) / 2;
    const y = pad + 30 + (chartH - bh);
    body += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="#4a90d9"/>`;
    body += `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="12">${escapeXml(v)}</text>`;
    body += `<text x="${(x + barW / 2).toFixed(1)}" y="${(pad + 30 + chartH + 18).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="11">${escapeXml(labels[i] || '')}</text>`;
  });
  return svgWrap(w, h, body);
}
function buildLineChart(title, labels, values) {
  const pad = 40, w = 600, h = 400;
  const chartW = w - pad * 2, chartH = h - pad * 2 - 30;
  const max = Math.max(...values, 1), min = Math.min(...values, 0);
  const range = (max - min) || 1;
  const step = values.length > 1 ? chartW / (values.length - 1) : 0;
  const pts = values.map((v, i) => {
    const x = pad + i * step;
    const y = pad + 30 + chartH - ((v - min) / range) * chartH;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  let body = `<text x="${w / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="16">${escapeXml(title)}</text>`;
  body += `<polyline fill="none" stroke="#4a90d9" stroke-width="2" points="${pts}"/>`;
  values.forEach((v, i) => {
    const x = pad + i * step;
    const y = pad + 30 + chartH - ((v - min) / range) * chartH;
    body += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="#4a90d9"/>`;
    body += `<text x="${x.toFixed(1)}" y="${(pad + 30 + chartH + 18).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="11">${escapeXml(labels[i] || '')}</text>`;
  });
  return svgWrap(w, h, body);
}
function buildPieChart(title, labels, values) {
  const w = 600, h = 400, cx = w / 2, cy = h / 2 + 10, r = 130;
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const colors = ['#4a90d9', '#e15759', '#59a14f', '#f28e2b', '#76b7b2', '#b07aa1'];
  let angle = -Math.PI / 2;
  let body = `<text x="${w / 2}" y="24" text-anchor="middle" font-family="sans-serif" font-size="16">${escapeXml(title)}</text>`;
  values.forEach((v, i) => {
    const slice = (v / total) * Math.PI * 2;
    const x1 = cx + r * Math.cos(angle), y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(angle + slice), y2 = cy + r * Math.sin(angle + slice);
    const large = slice > Math.PI ? 1 : 0;
    body += `<path d="M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z" fill="${colors[i % colors.length]}"/>`;
    const mid = angle + slice / 2;
    const lx = cx + (r * 0.65) * Math.cos(mid), ly = cy + (r * 0.65) * Math.sin(mid);
    body += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#fff">${escapeXml(Math.round((v / total) * 100) + '%')}</text>`;
    angle += slice;
  });
  return svgWrap(w, h, body);
}

/* ---------- XPM parser ---------- */
function parseXpm(text) {
  const lines = String(text || '').split(/\r?\n/);
  const valuesStart = lines.findIndex((l) => /=\s*\{/.test(l));
  if (valuesStart === -1) throw new Error('XPM: не найдена строка "static char *...[] = {"');
  const stringRe = /"((?:[^"\\]|\\.)*)"/g;
  const strings = [];
  for (let i = valuesStart; i < lines.length; i++) {
    if (/^\s*\};/.test(lines[i])) break;
    let m;
    stringRe.lastIndex = 0;
    while ((m = stringRe.exec(lines[i])) !== null) strings.push(m[1].replace(/\\(.)/g, '$1'));
  }
  if (strings.length < 3) throw new Error('XPM: слишком мало строк');
  const [wStr, hStr, nStr, cppStr] = strings[0].trim().split(/\s+/);
  const width = parseInt(wStr, 10), height = parseInt(hStr, 10);
  const numColors = parseInt(nStr, 10), cpp = parseInt(cppStr, 10);
  if (!(width > 0 && height > 0 && numColors > 0 && cpp > 0)) throw new Error('XPM: неверный заголовок');
  if (strings.length < 1 + numColors + height) throw new Error('XPM: недостаточно строк данных');
  const palette = new Map();
  for (let i = 0; i < numColors; i++) {
    const line = strings[1 + i];
    const key = line.slice(0, cpp);
    const rest = line.slice(cpp).trim();
    let color = null;
    if (rest.toLowerCase() !== 'none') {
      const cm = rest.match(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})/);
      if (cm) {
        let hex = cm[1];
        if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
        color = { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16) };
      }
    }
    palette.set(key, color);
  }
  const rgba = Buffer.alloc(width * height * 4, 0);
  for (let y = 0; y < height; y++) {
    const row = strings[1 + numColors + y] || '';
    for (let x = 0; x < width; x++) {
      const key = row.slice(x * cpp, x * cpp + cpp);
      const color = palette.has(key) ? palette.get(key) : null;
      const off = (y * width + x) * 4;
      if (color) { rgba[off] = color.r; rgba[off + 1] = color.g; rgba[off + 2] = color.b; rgba[off + 3] = 255; }
    }
  }
  return { width, height, rgba };
}

/* ---------- PNG encoder (zlib) ---------- */
function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xFF;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePng(rgba, width, height) {
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

/* ---------- SVG -> PNG via Electron child process ---------- */
function svgToPngElectron(svgPath, outPath) {
  return new Promise((resolve) => {
    const tmpScript = path.join(os.tmpdir(), `silt-svg2png-${process.pid}-${Date.now()}.js`);
    const runner = `'use strict';
const fs = require('fs');
const { app, BrowserWindow, nativeImage } = require('electron');
const [svgFile, pngFile] = process.argv.slice(2);
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  try {
    const svg = fs.readFileSync(svgFile, 'utf8');
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { offscreen: true } });
    await win.loadURL('about:blank');
    const pngDataUrl = await win.webContents.executeJavaScript(\`
      new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => {
          const w = img.naturalWidth || 800, h = img.naturalHeight || 600;
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, 0, 0, w, h);
          res(c.toDataURL('image/png'));
        };
        img.onerror = () => rej(new Error('SVG image load failed'));
        img.src = \${JSON.stringify(url)};
      })
    \`);
    fs.writeFileSync(pngFile, nativeImage.createFromDataURL(pngDataUrl).toPNG());
    app.exit(0);
  } catch (e) {
    process.stderr.write(String(e && e.message || e));
    app.exit(1);
  }
});`;
    fs.writeFileSync(tmpScript, runner, 'utf8');
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    execFile(process.execPath, [tmpScript, svgPath, outPath], { env, timeout: 25000, windowsHide: true }, (err, _out, stderr) => {
      try { fs.unlinkSync(tmpScript); } catch (_) {}
      if (err) return resolve({ ok: false, error: (stderr || err.message || 'Electron render failed').trim() });
      resolve({ ok: true });
    });
  });
}

/* ---------- module ---------- */
module.exports = {
  tools: {
    create_svg: {
      description: 'Создаёт SVG-файл. Аргументы: filename, svg (полный валидный SVG-код).',
      inputSchema: { type: 'object', required: ['filename', 'svg'], properties: { filename: { type: 'string' }, svg: { type: 'string' } } },
      async handler(args, ctx) {
        const filename = ensureExt(safeName(args.filename || 'image.svg'), '.svg');
        const svg = String(args.svg || '');
        if (!svg.includes('<svg')) return fail('svg должен содержать тег <svg>');
        const full = path.join(targetDir(ctx), filename);
        fs.writeFileSync(full, svg, 'utf8');
        return ok({ path: full, format: 'svg', bytes: Buffer.byteLength(svg) });
      },
    },

    create_xpm: {
      description: 'Создаёт XPM-файл. Аргументы: filename, xpm (полный XPM-код).',
      inputSchema: { type: 'object', required: ['filename', 'xpm'], properties: { filename: { type: 'string' }, xpm: { type: 'string' } } },
      async handler(args, ctx) {
        const filename = ensureExt(safeName(args.filename || 'image.xpm'), '.xpm');
        const xpm = String(args.xpm || '');
        if (!xpm.includes('/* XPM */')) return fail('XPM: отсутствует заголовок "/* XPM */"');
        try { parseXpm(xpm); } catch (e) { return fail('XPM невалиден: ' + (e.message || e)); }
        const full = path.join(targetDir(ctx), filename);
        fs.writeFileSync(full, xpm, 'utf8');
        return ok({ path: full, format: 'xpm', bytes: Buffer.byteLength(xpm) });
      },
    },

    create_chart: {
      description: 'Creates an SVG chart. Arguments: type (bar|line|pie), title, labels (comma-separated string, e.g. "A, B, C"), values (comma-separated numbers, e.g. "10, 20, 30"), filename.',
      inputSchema: {
        type: 'object',
        required: ['values'],
        properties: {
          type: { type: 'string' },
          title: { type: 'string' },
          labels: { type: 'string' },
          values: { type: 'string' },
          filename: { type: 'string' },
        },
      },
      async handler(args, ctx) {
        const type = String(args.type || 'bar').toLowerCase();
        const title = String(args.title || 'Chart');
        const labels = Array.isArray(args.labels)
          ? args.labels.map(String)
          : String(args.labels || '').split(',').map((s) => s.trim()).filter(Boolean);
        const rawVals = Array.isArray(args.values)
          ? args.values
          : String(args.values || '').split(',').map((s) => s.trim()).filter(Boolean);
        const values = rawVals.map(Number).filter((n) => !Number.isNaN(n));
        if (!values.length) return fail('values must contain at least one number (e.g. "10, 25, 40")');
        let svg;
        if (type === 'line') svg = buildLineChart(title, labels, values);
        else if (type === 'pie') svg = buildPieChart(title, labels, values);
        else svg = buildBarChart(title, labels, values);
        const filename = ensureExt(safeName(args.filename || 'chart.svg'), '.svg');
        const full = path.join(targetDir(ctx), filename);
        fs.writeFileSync(full, svg, 'utf8');
        return ok({ path: full, format: 'svg', type, bytes: Buffer.byteLength(svg) });
      },
    },


    create_ascii_art: {
      description: 'Сохраняет ASCII-арт в .txt. Аргументы: filename, art (строка).',
      inputSchema: { type: 'object', required: ['art'], properties: { filename: { type: 'string' }, art: { type: 'string' } } },
      async handler(args, ctx) {
        const art = String(args.art || '');
        if (!art.trim()) return fail('art пуст');
        const filename = ensureExt(safeName(args.filename || 'art.txt'), '.txt');
        const full = path.join(targetDir(ctx), filename);
        fs.writeFileSync(full, art, 'utf8');
        return ok({ path: full, format: 'txt', bytes: Buffer.byteLength(art) });
      },
    },

    convert_to_png: {
      description: 'Конвертирует .svg или .xpm в .png. Аргументы: path (файл), enabled (bool, опционально), filename (опционально).',
      inputSchema: { type: 'object', required: ['path'], properties: { path: { type: 'string' }, enabled: { type: 'boolean' }, filename: { type: 'string' } } },
      async handler(args, ctx) {
        const switchDefault = ctx.switches && typeof ctx.switches.autoPng === 'boolean' ? ctx.switches.autoPng : true;
        const enabled = args.enabled === undefined ? switchDefault : Boolean(args.enabled);
        const rawPath = String(args.path || '');
        if (!rawPath) return fail('path обязателен');
        const inputPath = path.isAbsolute(rawPath) ? rawPath : path.join(targetDir(ctx), rawPath);
        const ext = path.extname(inputPath).toLowerCase();
        if (ext !== '.svg' && ext !== '.xpm') return fail('Поддерживаются только .svg и .xpm, получено: ' + ext);
        if (!enabled) return ok({ skipped: true, source: inputPath, reason: 'Автоконвертация в PNG выключена тумблером' });
        if (!fs.existsSync(inputPath)) return fail('Файл не найден: ' + inputPath);
        const outName = ensureExt(safeName(args.filename || (path.basename(inputPath, ext) + '.png')), '.png');
        const outPath = path.join(path.dirname(inputPath), outName);
        if (ext === '.xpm') {
          try {
            const img = parseXpm(fs.readFileSync(inputPath, 'utf8'));
            const png = encodePng(img.rgba, img.width, img.height);
            fs.writeFileSync(outPath, png);
            return ok({ source: inputPath, path: outPath, format: 'png', width: img.width, height: img.height, bytes: png.length, engine: 'builtin-zlib' });
          } catch (e) {
            return fail('XPM->PNG: ' + (e.message || e));
          }
        }
        const r = await svgToPngElectron(inputPath, outPath);
        if (!r.ok) return fail('SVG->PNG: ' + r.error);
        const stat = fs.statSync(outPath);
        return ok({ source: inputPath, path: outPath, format: 'png', bytes: stat.size, engine: 'electron' });
      },
    },

    list_images: {
      description: 'Список файлов изображений (.svg, .xpm, .png, .txt) в целевой папке.',
      inputSchema: { type: 'object', required: [], properties: {} },
      async handler(_args, ctx) {
        const dir = targetDir(ctx);
        try {
          const entries = fs.readdirSync(dir).filter((f) => /\.(svg|xpm|png|txt)$/i.test(f));
          return ok({ dir, files: entries });
        } catch (e) {
          return fail(String(e.message || e));
        }
      },
    },
  },
};
