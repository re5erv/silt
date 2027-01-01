'use strict';
/**
 * @module snapshots/store
 * Folder snapshots: a gzip-compressed copy of roof/ under a time-based id, with a small meta file.
 * Reads both compressed (gzip) and legacy uncompressed snapshots seamlessly.
 * Symlinks are skipped (and counted), top-level excluded names such as node_modules are never touched.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ID_PATTERN = /^s\d{17}(-\d+)?$/;

/**
 * @typedef {object} SnapshotMeta
 * @property {string} id
 * @property {'manual'|'auto'|'safety'} kind
 * @property {'gzip'|undefined} [compression]
 * @property {string} label
 * @property {string} createdAt ISO time.
 * @property {number} files
 * @property {number} bytes
 * @property {number} [compressedBytes]
 * @property {number} skippedSymlinks
 */

/**
 * @typedef {object} Store
 * @property {(label: string, kind?: 'manual'|'auto'|'safety') => SnapshotMeta} create
 * @property {() => SnapshotMeta[]} list Newest first.
 * @property {(kinds?: string[]) => SnapshotMeta|null} latest Newest snapshot of the given kinds (default: manual and auto).
 * @property {(id: string) => {restored: SnapshotMeta, safety: SnapshotMeta}} restore
 */

/**
 * Creates a snapshot store.
 * @param {{roofDir: string, snapshotsDir: string, exclude: string[], keep: number, maxBytes: number, now?: () => Date}} options
 * @returns {Store}
 */
function createStore(options) {
  const { roofDir, snapshotsDir, exclude, keep, maxBytes } = options;
  const now = options.now || (() => new Date());
  const excluded = new Set(exclude);

  function packTree(from, to, stats, budget) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      if (excluded.has(entry.name)) continue;
      const src = path.join(from, entry.name), dst = path.join(to, entry.name);
      if (entry.isSymbolicLink()) { stats.skippedSymlinks++; continue; }
      if (entry.isDirectory()) { packTree(src, dst, stats, budget); continue; }
      if (!entry.isFile()) continue;
      const raw = fs.readFileSync(src);
      const gz = zlib.gzipSync(raw, { level: 6 });
      stats.bytes += raw.length;
      stats.compressedBytes += gz.length;
      stats.files++;
      if (budget && stats.compressedBytes > budget) throw new Error(`the project folder is larger than the snapshot limit of ${budget} bytes`);
      fs.writeFileSync(dst + '.gz', gz);
    }
  }

  function unpackTree(from, to, isGzip) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      if (excluded.has(entry.name)) continue;
      const src = path.join(from, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { unpackTree(src, path.join(to, entry.name), isGzip); continue; }
      if (!entry.isFile()) continue;
      if (isGzip && entry.name.endsWith('.gz')) {
        fs.writeFileSync(path.join(to, entry.name.slice(0, -3)), zlib.gunzipSync(fs.readFileSync(src)));
      } else {
        fs.copyFileSync(src, path.join(to, entry.name));
      }
    }
  }

  function uniqueId() {
    const base = `s${now().toISOString().replace(/\D/g, '').slice(0, 17)}`;
    let id = base, n = 1;
    while (fs.existsSync(path.join(snapshotsDir, id))) id = `${base}-${n++}`;
    return id;
  }

  const metaFile = (id) => path.join(snapshotsDir, id, 'meta.json');
  const filesDir = (id) => path.join(snapshotsDir, id, 'files');

  function make(label, kind) {
    fs.mkdirSync(roofDir, { recursive: true });
    const id = uniqueId();
    const stats = { files: 0, bytes: 0, compressedBytes: 0, skippedSymlinks: 0 };
    try {
      packTree(roofDir, filesDir(id), stats, maxBytes);
    } catch (err) {
      fs.rmSync(path.join(snapshotsDir, id), { recursive: true, force: true });
      throw err;
    }
    /** @type {SnapshotMeta} */
    const meta = { id, kind, compression: 'gzip', label: String(label || '').slice(0, 200), createdAt: now().toISOString(), ...stats };
    fs.writeFileSync(metaFile(id), JSON.stringify(meta, null, 2));
    return meta;
  }

  function create(label, kind = 'manual') {
    const meta = make(label, kind);
    prune();
    return meta;
  }

  function readMeta(id) {
    try { return JSON.parse(fs.readFileSync(metaFile(id), 'utf8')); } catch (err) { throw new Error(`snapshot ${id} has a damaged meta.json: ${err.message}`); }
  }

  function list() {
    if (!fs.existsSync(snapshotsDir)) return [];
    const out = [];
    for (const name of fs.readdirSync(snapshotsDir)) {
      if (!ID_PATTERN.test(name) || !fs.existsSync(metaFile(name))) continue;
      out.push(readMeta(name));
    }
    return out.sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
  }

  function latest(kinds = ['manual', 'auto']) {
    return list().find((m) => kinds.includes(m.kind)) || null;
  }

  function prune() {
    for (const meta of list().slice(keep)) fs.rmSync(path.join(snapshotsDir, meta.id), { recursive: true, force: true });
  }

  function clearRoof() {
    for (const entry of fs.readdirSync(roofDir)) if (!excluded.has(entry)) fs.rmSync(path.join(roofDir, entry), { recursive: true, force: true });
  }

  function restore(id) {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error(`"${id}" is not a snapshot id`);
    if (!fs.existsSync(metaFile(id))) throw new Error(`snapshot ${id} does not exist`);
    const restored = readMeta(id);
    const safety = make(`before rollback to ${id}`, 'safety');
    try {
      clearRoof();
      unpackTree(filesDir(id), roofDir, restored.compression === 'gzip');
    } catch (err) {
      try { clearRoof(); unpackTree(filesDir(safety.id), roofDir, safety.compression === 'gzip'); } catch (again) {
        throw new Error(`rollback failed (${err.message}) and the automatic recovery failed too (${again.message}); your files are safe in ${path.join(snapshotsDir, safety.id, 'files')}`);
      }
      throw new Error(`rollback failed (${err.message}); the previous state was put back`);
    }
    prune();
    return { restored, safety };
  }

  return { create, list, latest, restore };
}

module.exports = { createStore, ID_PATTERN };
