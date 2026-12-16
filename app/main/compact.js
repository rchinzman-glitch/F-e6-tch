'use strict';
// Compact: pack the media in saved folders into archives (7z with 7-Zip when it is
// installed, zip otherwise), verify every packed file, write an _archive.json sidecar
// (archive contents + tags + post info), and only then remove the loose files.
// _posts.json is left in place.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const yazl = require('yazl');
const yauzl = require('yauzl');
const crypto = require('crypto');
const api = require('./api');
const library = require('./library');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const sevenzip = require('./sevenzip');
const jxl = require('./jxl');
const { readJson, writeJsonAtomic, exists, withLock, parseMediaName, folderLockKey, errorMessage } = require('./util');

// MD5 and CRC32 of a file in one read.
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
/** @param {Buffer} buf @param {number} [prev] */
function crc32(buf, prev = 0) {
  if (zlib.crc32) return zlib.crc32(buf, prev);
  let c = ~prev;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}
/**
 * @param {string} file
 * @returns {Promise<{ md5: string, crc: string }>}
 */
function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('md5');
    let crc = 0;
    fs.createReadStream(file).on('error', reject)
      .on('data', (d) => { const b = /** @type {Buffer} */ (d); h.update(b); crc = crc32(b, crc); })
      .on('end', () => resolve({ md5: h.digest('hex'), crc: (crc >>> 0).toString(16).padStart(8, '0') }));
  });
}

const MEDIA_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'webm', 'mp4', 'mov', 'mkv', 'swf']);
const PRECOMPRESSED = new Set(['jxl', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'webm', 'mp4', 'mov', 'mkv']);
const PART_LIMIT = 2 * 1024 ** 3; // start a new zip after ~2 GB

/** @returns {Promise<CompactPlanItem[]>} */
async function plan() {
  /** @type {CompactPlanItem[]} */
  const out = [];
  for (const t of await library.listTargets()) {
    /** @type {string[]} */
    let names;
    try { names = await fsp.readdir(t.folder); } catch { continue; }
    let files = 0, bytes = 0;
    for (const n of names) {
      const m = parseMediaName(n);
      if (!m || !MEDIA_EXT.has(m.ext)) continue;
      try { const st = await fsp.stat(path.join(t.folder, n)); files++; bytes += st.size; } catch { /* removed meanwhile */ }
    }
    const arch = await readJson(path.join(t.folder, '_archive.json'), null);
    const archived = Array.isArray(arch?.parts) ? arch.parts.reduce((/** @type {number} */ a, /** @type {any} */ p) => a + (Array.isArray(p?.entries) ? p.entries.length : 0), 0) : 0;
    out.push({ ...t, files, bytes, archived });
  }
  return out;
}

/** @typedef {{ md5: string, size: number, compressed: number }} ZipSum */

/**
 * MD5 of every file inside a zip.
 * @param {string} zipFile
 * @returns {Promise<Map<string, ZipSum>>}
 */
function zipEntriesMd5(zipFile) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipFile, { lazyEntries: true, validateEntrySizes: true }, (err, zf) => {
      if (err || !zf) return reject(err);
      /** @type {Map<string, ZipSum>} */
      const sums = new Map();
      const fail = (/** @type {Error} */ e) => { zf.close(); reject(e); };
      zf.on('error', reject);
      zf.on('end', () => resolve(sums));
      zf.on('entry', (entry) => {
        if (/\/$/.test(entry.fileName)) return zf.readEntry();
        zf.openReadStream(entry, (e2, rs) => {
          if (e2 || !rs) return fail(e2 || new Error('unreadable entry'));
          const h = crypto.createHash('md5');
          rs.on('data', (d) => h.update(d));
          rs.on('error', fail);
          rs.on('end', () => { sums.set(entry.fileName, { md5: h.digest('hex'), size: entry.uncompressedSize, compressed: entry.compressedSize }); zf.readEntry(); });
        });
      });
      zf.readEntry();
    });
  });
}

/**
 * The entry names of a zip (its central directory only; nothing is decompressed).
 * @param {string} zipFile
 * @returns {Promise<Set<string>>}
 */
function zipNames(zipFile) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipFile, { lazyEntries: true }, (err, zf) => {
      if (err || !zf) return reject(err);
      /** @type {Set<string>} */
      const names = new Set();
      zf.on('error', reject);
      zf.on('end', () => resolve(names));
      zf.on('entry', (entry) => { if (!/\/$/.test(entry.fileName)) names.add(entry.fileName); zf.readEntry(); });
      zf.readEntry();
    });
  });
}

/** @typedef {{ name: string, path: string, size: number, md5: string, crc: string, ext: string }} StoredFile */

/**
 * @typedef {object} PackFile  a media file being packed
 * @property {string} name
 * @property {string} path
 * @property {number} size
 * @property {Date} mtime
 * @property {number} id
 * @property {string} ext
 * @property {string} md5
 * @property {string} crc
 * @property {StoredFile} stored     what goes into the archive (the file, or its .jxl)
 * @property {number | null} [compressed]
 */

/**
 * Writes a zip through <zipFile>.part, renamed when complete.
 * @param {string} zipFile
 * @param {Array<StoredFile & { mtime: Date }>} files
 * @returns {Promise<void>}
 */
function writeZip(zipFile, files) {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    const tmp = zipFile + '.part';
    const out = fs.createWriteStream(tmp);
    let failed = false;
    // A file deleted or locked mid-run makes yazl fail: stop writing and remove the .part.
    const fail = (/** @type {Error} */ e) => {
      if (failed) return;
      failed = true;
      out.destroy();
      fsp.rm(tmp, { force: true }).finally(() => reject(e));
    };
    zip.on('error', fail);
    zip.outputStream.on('error', fail);
    out.on('error', fail);
    // JPEG/PNG/GIF/WebP and video are already compressed; deflating them only costs time
    // (and can make them slightly bigger), so they are stored. Other formats are deflated.
    try {
      for (const f of files) zip.addFile(f.path, f.name, { compress: !PRECOMPRESSED.has(f.ext), mtime: f.mtime });
      zip.end();
    } catch (e) { return fail(/** @type {Error} */ (e)); }
    zip.outputStream.pipe(out);
    out.on('close', () => { if (!failed) fsp.rename(tmp, zipFile).then(resolve, reject); });
  });
}

/**
 * @param {LibraryTarget} t
 * @param {(evt: CompactProgress) => void} progress
 * @param {ArchiveFormat} format
 * @param {boolean} useJxl
 * @returns {Promise<CompactResult>}
 */
async function compactFolder(t, progress, format, useJxl) {
  const names = (await fsp.readdir(t.folder)).filter((n) => {
    const m = parseMediaName(n);
    return m && MEDIA_EXT.has(m.ext);
  }).sort();
  if (!names.length) return { folder: t.folder, packed: 0, skipped: true };

  const postsRaw = await readJson(path.join(t.folder, '_posts.json'), []);
  /** @type {Map<number, Post>} */
  const posts = new Map();
  for (const raw of Array.isArray(postsRaw) ? postsRaw : [postsRaw]) {
    const n = raw && raw.id ? api.normalizePost(raw, { remember: false }) : null;
    if (n) posts.set(n.id, n);
  }

  // Tag categories for the sidecar (cached; only unknown tags hit the API).
  /** @type {Set<string>} */
  const allTags = new Set();
  for (const p of posts.values()) for (const tg of p.tags) allTags.add(tg);
  progress({ folder: t.name, stage: 'tags', message: `looking up ${allTags.size} tag categories` });
  /** @type {Record<string, TagInfo>} */
  let info = {};
  try { info = await api.tagInfo([...allTags], 1); } catch { /* sidecar still gets flat tags */ }

  const sidecarFile = path.join(t.folder, '_archive.json');
  const sidecar = await readJson(sidecarFile, null) || { format: 'e6-desktop-archive/1', category: t.category, target: t.name, parts: [] };
  let partNo = sidecar.parts.length;

  // Split into parts of about PART_LIMIT bytes.
  /** @type {PackFile[]} */
  const files = [];
  for (const n of names) {
    const p = path.join(t.folder, n);
    const st = await fsp.stat(p);
    const m = /** @type {{ id: number, ext: string }} */ (parseMediaName(n));
    // md5, crc and stored are filled in just before packing.
    files.push({ name: n, path: p, size: st.size, mtime: st.mtime, id: m.id, ext: m.ext, md5: '', crc: '', stored: { name: n, path: p, size: st.size, md5: '', crc: '', ext: m.ext } });
  }
  /** @type {PackFile[][]} */
  const parts = [];
  /** @type {PackFile[]} */
  let cur = [];
  let curBytes = 0;
  for (const f of files) {
    if (cur.length && curBytes + f.size > PART_LIMIT) { parts.push(cur); cur = []; curBytes = 0; }
    cur.push(f); curBytes += f.size;
  }
  if (cur.length) parts.push(cur);

  let packed = 0, saved = 0;
  for (const part of parts) {
    // Never reuse an archive name that is already on disk, even if _archive.json doesn't
    // know about it (lost, edited, or from another tool).
    /** @type {string} */
    let zipName;
    /** @type {string} */
    let zipPath;
    do {
      partNo++;
      zipName = `archive-${String(partNo).padStart(3, '0')}.${format}`;
      zipPath = path.join(t.folder, zipName);
    } while (await exists(zipPath) || await exists(path.join(t.folder, `archive-${String(partNo).padStart(3, '0')}.${format === '7z' ? 'zip' : '7z'}`)));
    progress({ folder: t.name, stage: 'hash', message: `checking ${part.length} files` });
    for (const f of part) { Object.assign(f, await hashFile(f.path)); f.stored = { name: f.name, path: f.path, size: f.size, md5: f.md5, crc: f.crc, ext: f.ext }; }
    /** @type {string[]} */
    const jxlTemps = [];
    let created = false, committed = false;
    try {
      // JPEGs -> lossless JPEG XL, each one rebuilt and checked byte for byte first.
      if (useJxl) {
        const jpgs = part.filter((f) => f.ext === 'jpg' || f.ext === 'jpeg');
        let n = 0;
        const worker = async () => {
          for (let f = jpgs.shift(); f; f = jpgs.shift()) {
            const r = await jxl.encodeVerified(f.path, f.md5);
            if (r) {
              jxlTemps.push(r.path);
              f.stored = { name: f.name + '.jxl', path: r.path, size: r.size, ext: 'jxl', ...(await hashFile(r.path)) };
            }
            if (++n % 25 === 0) progress({ folder: t.name, stage: 'jxl', message: `JPEG XL: ${n} JPEGs converted and checked` });
          }
        };
        if (jpgs.length) {
          progress({ folder: t.name, stage: 'jxl', message: `converting ${jpgs.length} JPEGs to JPEG XL (lossless)` });
          // Wait for every worker, even after a failure, so no worker is still writing
          // a .jxl file when the cleanup below runs.
          const rs = await Promise.allSettled([worker(), worker(), worker()]);
          const failed = rs.find((x) => x.status === 'rejected');
          if (failed) throw failed.reason;
        }
      }
      const stored = part.map((f) => ({ ...f.stored, mtime: f.mtime }));
      progress({ folder: t.name, stage: 'zip', message: `writing ${zipName}${format === '7z' ? ' with 7-Zip (maximum compression, this takes a while)' : ''}` });
      const bad = (/** @type {PackFile} */ f) => new Error(`${t.name}: ${f.name} didn't check out inside ${zipName}; nothing was removed`);
      if (format === '7z') {
        await sevenzip.create(zipPath, t.folder, stored.map((f) => f.name));
        created = true;
        progress({ folder: t.name, stage: 'verify', message: `testing ${zipName}` });
        // 7-Zip's test decompresses every file against its stored CRC; the CRC and size
        // must also equal what was read from the original file.
        const listed = await sevenzip.testAndList(zipPath);
        for (const f of part) {
          const z = listed.get(f.stored.name);
          if (!z || z.crc !== f.stored.crc || z.size !== f.stored.size) throw bad(f);
          f.compressed = z.packed;
        }
      } else {
        await writeZip(zipPath, stored);
        created = true;
        progress({ folder: t.name, stage: 'verify', message: `verifying ${zipName}` });
        const sums = await zipEntriesMd5(zipPath);
        for (const f of part) {
          const z = sums.get(f.stored.name);
          if (!z || z.md5 !== f.stored.md5) throw bad(f);
          f.compressed = z.compressed;
        }
      }
      const st = await fsp.stat(zipPath);
      const entries = part.map((f) => {
        const p = posts.get(f.id);
        /** @type {Record<string, string[]>} */
        const byCat = {};
        const known = p?.tagsByCat;
        if (p) for (const tg of p.tags) { const c = (known && Object.keys(known).find((k) => known[k].includes(tg))) || info[tg]?.category || 'general'; (byCat[c] ||= []).push(tg); }
        return {
          name: f.stored.name, size: f.size, compressed: f.compressed, md5: f.md5, crc32: f.crc, ext: f.ext, post_id: f.id,
          ...(f.stored.name !== f.name ? {
            original_name: f.name,
            transform: 'jpeg-xl-lossless', // rebuild the exact original with: djxl <name> <original_name>
            stored_size: f.stored.size, stored_md5: f.stored.md5,
          } : {}),
          md5_matches_post: p?.md5 ? p.md5 === f.md5 : null,
          ...(p ? {
            url: `https://e621.net/posts/${p.id}`,
            rating: p.rating, score: p.score, fav_count: p.favs, created_at: p.created,
            width: p.width, height: p.height, duration: p.duration,
            artists: byCat.artist || [], pools: p.pools, sources: p.sources, description: p.description,
            tags: byCat,
            ...(p.notes && p.notes.length ? { notes: p.notes } : {}),
          } : { tags: null, note: 'no entry in _posts.json for this file' }),
        };
      });
      const original = part.reduce((a, f) => a + f.size, 0);
      sidecar.parts.push({ archive: zipName, zip: zipName, format, created: new Date().toISOString(), bytes: st.size, original_bytes: original, entries });
      sidecar.updated = new Date().toISOString();
      await writeJsonAtomic(sidecarFile, sidecar);
      committed = true; // the archive is recorded: from here it is kept whatever happens
      for (const f of part) await fsp.unlink(f.path).catch(() => { /* already gone */ });
      packed += part.length;
      progress({ folder: t.name, stage: 'done-part', message: `${zipName}: ${part.length} files, ${(original / 1048576).toFixed(1)} MB -> ${(st.size / 1048576).toFixed(1)} MB` });
      saved += original - st.size;
    } catch (e) {
      // Only an archive this run created and never recorded is removed.
      if (created && !committed) await fsp.rm(zipPath, { force: true }).catch(() => { /* cleanup is best effort */ });
      throw e;
    } finally {
      for (const j of jxlTemps) await fsp.rm(j, { force: true }).catch(() => { /* cleanup is best effort */ });
    }
  }
  return { folder: t.folder, packed, saved };
}

/**
 * Compacts the given library folders, one after another.
 * @param {string[]} folders
 * @param {{ format?: string, useJxl?: boolean }} [opts]  format '7z' or 'zip' (default:
 *   7z when 7-Zip is found); useJxl defaults to on when the JPEG XL tools are found
 * @param {(evt: CompactProgress) => void} [progress]
 * @param {{ cancelled?: () => boolean, done?: (n: number, total: number) => void }} [job]
 *   cancelled: stop before the next folder; done: folders finished so far
 * @returns {Promise<CompactResult[]>}
 */
async function compact(folders, opts = {}, progress = () => { /* no listener */ }, job = {}) {
  const cancelled = job.cancelled || (() => false);
  const done = job.done || (() => { /* no listener */ });
  const format = opts.format === undefined ? (sevenzip.find() ? '7z' : 'zip') : String(opts.format);
  if (format !== '7z' && format !== 'zip') throw new Error(`Unknown archive format: ${format}`);
  const useJxl = opts.useJxl === undefined ? !!jxl.find() : opts.useJxl === true;
  if (useJxl && !jxl.find()) throw new Error('JPEG XL tools (cjxl/djxl) weren\'t found.');
  if (format === '7z' && !sevenzip.find()) throw new Error('7-Zip was not found. Install it (Linux: sudo apt install 7zip) or set its path in Settings.');
  const wanted = new Set((Array.isArray(folders) ? folders : []).map(String));
  const targets = (await library.listTargets()).filter((t) => wanted.has(t.folder));
  /** @type {CompactResult[]} */
  const results = [];
  for (const [i, t] of targets.entries()) {
    if (cancelled()) break;
    // Saving into the same folder waits for this (and the other way round).
    try { results.push(await withLock(folderLockKey(t.folder), () => compactFolder(t, progress, format, useJxl))); }
    catch (e) { results.push({ folder: t.folder, error: errorMessage(e) }); progress({ folder: t.name, stage: 'error', message: errorMessage(e) }); }
    // Re-index after each folder so its posts open from the archive straight away.
    await library.scan();
    done(i + 1, targets.length);
  }
  return results;
}

/**
 * Extracts one entry of a compacted archive into dest, streamed (never held in memory).
 * @param {string} archive
 * @param {string} entryName
 * @param {string} dest
 */
function extractEntry(archive, entryName, dest) {
  if (/\.7z$/i.test(archive)) return sevenzip.extractTo(archive, entryName, dest);
  return new Promise((resolve, reject) => {
    yauzl.open(archive, { lazyEntries: true }, (err, zf) => {
      if (err) return reject(err);
      let found = false;
      const fail = (/** @type {Error} */ e) => { zf.close(); reject(e); };
      zf.on('entry', (entry) => {
        if (entry.fileName !== entryName) return zf.readEntry();
        found = true;
        zf.openReadStream(entry, (e2, rs) => {
          if (e2) return fail(e2);
          pipeline(rs, fs.createWriteStream(dest)).then(() => { zf.close(); resolve(undefined); }, fail);
        });
      });
      // autoClose (yauzl's default) closes the file on 'end' and on its own errors.
      zf.on('end', () => { if (!found) reject(new Error('entry not found')); });
      zf.on('error', reject);
      zf.readEntry();
    });
  });
}

function tools() {
  const p = sevenzip.find();
  const j = jxl.find();
  return { sevenZip: p, defaultFormat: p ? '7z' : 'zip', jxl: j ? j.dir : null };
}

// TODO (planned): a "Decompress" action per folder that extracts the archive parts,
// rebuilds the original JPEGs from .jxl entries (djxl), checks each against its md5
// from _archive.json, restores the loose files and removes the archives + sidecar.

module.exports = { plan, compact, extractEntry, tools, zipNames, zipEntriesMd5 };
