'use strict';
// Compact: pack the media in saved folders into zip files, check every packed file
// against its MD5, write an _archive.json sidecar (zip contents + tags + post info),
// and only then remove the loose files. _posts.json is left in place.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const yazl = require('yazl');
const yauzl = require('yauzl');
const crypto = require('crypto');
const api = require('./api');
const library = require('./library');
const { md5File, readJson, writeJsonAtomic } = require('./util');

const FILE_RE = /^(?:\d+_)?(\d+)\.([a-z0-9]+)$/i;
const MEDIA_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'webm', 'mp4', 'mov', 'mkv', 'swf']);
const PRECOMPRESSED = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'webm', 'mp4', 'mov', 'mkv']);
const PART_LIMIT = 2 * 1024 ** 3; // start a new zip after ~2 GB

async function plan() {
  const out = [];
  for (const t of await library.listTargets()) {
    let names = [];
    try { names = await fsp.readdir(t.folder); } catch { continue; }
    let files = 0, bytes = 0;
    for (const n of names) {
      const m = n.match(FILE_RE);
      if (!m || !MEDIA_EXT.has(m[2].toLowerCase())) continue;
      try { const st = await fsp.stat(path.join(t.folder, n)); files++; bytes += st.size; } catch { }
    }
    const arch = await readJson(path.join(t.folder, '_archive.json'), null);
    const archived = arch?.parts?.reduce((a, p) => a + (p.entries?.length || 0), 0) || 0;
    out.push({ ...t, files, bytes, archived });
  }
  return out;
}

function zipEntriesMd5(zipFile) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipFile, { lazyEntries: true, validateEntrySizes: true }, (err, zf) => {
      if (err) return reject(err);
      const sums = new Map();
      zf.on('error', reject);
      zf.on('end', () => resolve(sums));
      zf.on('entry', (entry) => {
        if (/\/$/.test(entry.fileName)) return zf.readEntry();
        zf.openReadStream(entry, (e2, rs) => {
          if (e2) return reject(e2);
          const h = crypto.createHash('md5');
          rs.on('data', (d) => h.update(d));
          rs.on('error', reject);
          rs.on('end', () => { sums.set(entry.fileName, { md5: h.digest('hex'), size: entry.uncompressedSize, compressed: entry.compressedSize }); zf.readEntry(); });
        });
      });
      zf.readEntry();
    });
  });
}

function writeZip(zipFile, files) {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    // JPEG/PNG/GIF/WebP and video are already compressed; deflating them only costs time
    // (and can make them slightly bigger), so they are stored. Other formats are deflated.
    for (const f of files) zip.addFile(f.path, f.name, { compress: !PRECOMPRESSED.has(f.ext), mtime: f.mtime });
    zip.end();
    const tmp = zipFile + '.part';
    const out = fs.createWriteStream(tmp);
    zip.outputStream.pipe(out).on('error', reject);
    out.on('error', reject);
    out.on('close', () => fsp.rename(tmp, zipFile).then(resolve, reject));
  });
}

async function compactFolder(t, progress) {
  const names = (await fsp.readdir(t.folder)).filter((n) => {
    const m = n.match(FILE_RE);
    return m && MEDIA_EXT.has(m[2].toLowerCase());
  }).sort();
  if (!names.length) return { folder: t.folder, packed: 0, skipped: true };

  const postsRaw = await readJson(path.join(t.folder, '_posts.json'), []);
  const posts = new Map((Array.isArray(postsRaw) ? postsRaw : [postsRaw]).filter((p) => p && p.id).map((p) => [p.id, api.normalizePost(p)]));

  // Tag categories for the sidecar (cached; only unknown tags hit the API).
  const allTags = new Set();
  for (const p of posts.values()) for (const tg of p.tags) allTags.add(tg);
  progress({ folder: t.name, stage: 'tags', message: `looking up ${allTags.size} tag categories` });
  let info = {};
  try { info = await api.tagInfo([...allTags], 1); } catch { /* sidecar still gets flat tags */ }

  const sidecarFile = path.join(t.folder, '_archive.json');
  const sidecar = await readJson(sidecarFile, null) || { format: 'e6-desktop-archive/1', category: t.category, target: t.name, parts: [] };
  let partNo = sidecar.parts.length;

  // Split into parts of about PART_LIMIT bytes.
  const files = [];
  for (const n of names) {
    const p = path.join(t.folder, n);
    const st = await fsp.stat(p);
    files.push({ name: n, path: p, size: st.size, mtime: st.mtime, id: Number(n.match(FILE_RE)[1]), ext: n.match(FILE_RE)[2].toLowerCase() });
  }
  const parts = [];
  let cur = [], curBytes = 0;
  for (const f of files) {
    if (cur.length && curBytes + f.size > PART_LIMIT) { parts.push(cur); cur = []; curBytes = 0; }
    cur.push(f); curBytes += f.size;
  }
  if (cur.length) parts.push(cur);

  let packed = 0;
  for (const part of parts) {
    partNo++;
    const zipName = `archive-${String(partNo).padStart(3, '0')}.zip`;
    const zipPath = path.join(t.folder, zipName);
    progress({ folder: t.name, stage: 'hash', message: `checking ${part.length} files` });
    for (const f of part) f.md5 = await md5File(f.path);
    progress({ folder: t.name, stage: 'zip', message: `writing ${zipName}` });
    await writeZip(zipPath, part);
    progress({ folder: t.name, stage: 'verify', message: `verifying ${zipName}` });
    const sums = await zipEntriesMd5(zipPath);
    for (const f of part) {
      const z = sums.get(f.name);
      if (!z || z.md5 !== f.md5) {
        await fsp.unlink(zipPath).catch(() => { });
        throw new Error(`${t.name}: ${f.name} did not verify inside ${zipName}; nothing was removed`);
      }
      f.compressed = z.compressed;
    }
    const st = await fsp.stat(zipPath);
    const entries = part.map((f) => {
      const p = posts.get(f.id);
      const byCat = {};
      if (p) for (const tg of p.tags) { const c = (p.tagsByCat && Object.keys(p.tagsByCat).find((k) => p.tagsByCat[k].includes(tg))) || info[tg]?.category || 'general'; (byCat[c] ||= []).push(tg); }
      return {
        name: f.name, size: f.size, compressed: f.compressed, md5: f.md5, ext: f.ext, post_id: f.id,
        md5_matches_post: p?.md5 ? p.md5 === f.md5 : null,
        ...(p ? {
          url: `https://e621.net/posts/${p.id}`,
          rating: p.rating, score: p.score, fav_count: p.favs, created_at: p.created,
          width: p.width, height: p.height, duration: p.duration,
          artists: byCat.artist || [], pools: p.pools, sources: p.sources, description: p.description,
          tags: byCat,
        } : { tags: null, note: 'no entry in _posts.json for this file' }),
      };
    });
    sidecar.parts.push({ zip: zipName, created: new Date().toISOString(), bytes: st.size, entries });
    sidecar.updated = new Date().toISOString();
    await writeJsonAtomic(sidecarFile, sidecar);
    for (const f of part) await fsp.unlink(f.path).catch(() => { });
    packed += part.length;
    progress({ folder: t.name, stage: 'done-part', message: `${zipName}: ${part.length} files` });
  }
  return { folder: t.folder, packed };
}

async function compact(folders, progress = () => { }) {
  const targets = (await library.listTargets()).filter((t) => folders.includes(t.folder));
  const results = [];
  for (const t of targets) {
    try { results.push(await compactFolder(t, progress)); }
    catch (e) { results.push({ folder: t.folder, error: e.message }); progress({ folder: t.name, stage: 'error', message: e.message }); }
  }
  await library.scan();
  return results;
}

// Read one entry out of a compacted zip (for viewing archived posts).
function readZipEntry(zipFile, entryName) {
  return new Promise((resolve, reject) => {
    yauzl.open(zipFile, { lazyEntries: true }, (err, zf) => {
      if (err) return reject(err);
      let found = false;
      zf.on('entry', (entry) => {
        if (entry.fileName !== entryName) return zf.readEntry();
        found = true;
        zf.openReadStream(entry, (e2, rs) => {
          if (e2) return reject(e2);
          const chunks = [];
          rs.on('data', (d) => chunks.push(d)).on('error', reject).on('end', () => { zf.close(); resolve(Buffer.concat(chunks)); });
        });
      });
      zf.on('end', () => { if (!found) reject(new Error('entry not found')); });
      zf.on('error', reject);
      zf.readEntry();
    });
  });
}

module.exports = { plan, compact, readZipEntry };
