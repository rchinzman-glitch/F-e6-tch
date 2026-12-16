'use strict';
// Offline library: the save folders (Artist, Tag, Pool, Favorites, Set by default).
// Layout matches E621.psm1: <root>\<Category>\<target>\<postid>.<ext> (pools: NNN_<postid>.<ext>)
// plus _posts.json holding the raw post objects. Compacted folders also hold
// archive-NNN.zip files and an _archive.json sidecar.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const settings = require('./settings');
const api = require('./api');
const cache = require('./cache');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const {
  safeName, md5File, readJson, writeJsonAtomic, exists, withLock, parseMediaName, folderLockKey,
  HttpError, withRetry, errorMessage,
} = require('./util');

// _archive.json comes from disk and may have been edited: archive and entry names must be
// bare file names (no folders, no "..", no 7-Zip wildcards) to be used at all.
const BARE_NAME_RE = /^[^\\/:*?"<>|\x00-\x1f]+$/;
/** @param {unknown} n */
const isBareName = (n) => typeof n === 'string' && BARE_NAME_RE.test(n) && n !== '.' && n !== '..' && path.basename(n) === n;

// id -> { id, md5, category, folder, file?, zip?, entry?, post? }
let byId = new Map();
let byMd5 = new Map();
let scanning = null;
let rescan = null;

async function listTargets() {
  const roots = settings.get().saveRoots;
  const out = [];
  for (const [category, root] of Object.entries(roots)) {
    let ents = [];
    try { ents = await fsp.readdir(root, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) if (e.isDirectory()) out.push({ category, name: e.name, folder: path.join(root, e.name) });
  }
  return out;
}

async function scanFolder(t, idMap, md5Map, withPosts) {
  const posts = await readJson(path.join(t.folder, '_posts.json'), []);
  const postById = new Map((Array.isArray(posts) ? posts : [posts]).filter((p) => p && p.id).map((p) => [p.id, p]));
  const add = (id, rec) => {
    const raw = postById.get(id);
    const n = raw ? api.normalizePost(raw, { remember: false }) : null;
    const md5 = rec.md5 || n?.md5 || null;
    const full = { id, md5, category: t.category, target: t.name, folder: t.folder, ...rec };
    if (withPosts && n) full.post = n;
    if (!idMap.has(id) || (rec.file && !idMap.get(id).file)) idMap.set(id, full);
    if (md5) md5Map.set(md5, full);
  };
  let names = [];
  try { names = await fsp.readdir(t.folder); } catch { /* folder removed meanwhile */ }
  for (const f of names) {
    const m = parseMediaName(f);
    if (m) add(m.id, { file: path.join(t.folder, f), ext: m.ext });
  }
  const arch = await readJson(path.join(t.folder, '_archive.json'), null);
  if (arch && Array.isArray(arch.parts)) {
    for (const part of arch.parts) {
      const name = part?.archive || part?.zip;
      if (!isBareName(name)) continue;
      const zip = path.join(t.folder, name);
      if (!await exists(zip)) continue; // archive moved or deleted
      for (const e of Array.isArray(part.entries) ? part.entries : []) {
        const id = Number(e?.post_id);
        if (!Number.isSafeInteger(id) || id <= 0 || !isBareName(e.name)) continue;
        const ext = typeof e.ext === 'string' && /^[a-z0-9]{1,8}$/i.test(e.ext) ? e.ext.toLowerCase() : undefined;
        add(id, { zip, entry: e.name, md5: typeof e.md5 === 'string' ? e.md5 : undefined, ext });
      }
    }
  }
  return postById;
}

/**
 * Re-indexes the library. A scan asked for while one runs gets a fresh scan after it
 * (one, however many ask), so callers never get results from before their change.
 */
function scan() {
  if (scanning) {
    if (!rescan) rescan = scanning.catch(() => { /* reported to its own callers */ }).then(() => { rescan = null; return scan(); });
    return rescan;
  }
  scanning = (async () => {
    const idMap = new Map();
    const md5Map = new Map();
    for (const t of await listTargets()) await scanFolder(t, idMap, md5Map, false);
    byId = idMap; byMd5 = md5Map;
    return { count: byId.size };
  })().finally(() => { scanning = null; });
  return scanning;
}

function lookupId(id) { return byId.get(Number(id)) || null; }
function lookupMd5(md5) { return byMd5.get(md5) || null; }
function savedIds(ids) { return ids.filter((id) => byId.has(Number(id))); }

// Posts in the library, for offline browsing. Filter by a simple tag list (all must match).
async function libraryPosts({ tags = [], exclude = [], target = null } = {}) {
  const out = [];
  const seen = new Set();
  for (const t of await listTargets()) {
    if (target && (t.category !== target.category || t.name !== target.name)) continue;
    const idMap = new Map();
    await scanFolder(t, idMap, new Map(), true);
    for (const rec of idMap.values()) {
      if (seen.has(rec.id) || !rec.post) continue;
      const tg = new Set(rec.post.tags);
      if (tags.some((x) => !tg.has(x)) || exclude.some((x) => tg.has(x))) continue;
      seen.add(rec.id);
      out.push({ ...rec.post, local: true, savedIn: `${t.category}/${t.name}`, compacted: !rec.file });
    }
  }
  out.sort((a, b) => b.id - a.id);
  return out;
}

// ---------- saving ----------

const ARTIST_SKIP = new Set(['conditional_dnp', 'sound_warning', 'unknown_artist', 'anonymous_artist', 'third-party_edit', 'avoid_posting', 'epilepsy_warning', 'unknown_artist_signature']);

async function firstArtist(post) {
  if (post.tagsByCat?.artist?.length) return post.tagsByCat.artist.find((a) => !ARTIST_SKIP.has(a)) || null;
  const info = await api.tagInfo(post.tags, 1);
  return post.tags.find((t) => info[t]?.category === 'artist' && !ARTIST_SKIP.has(t)) || null;
}

/**
 * dest: { mode: 'folder', category, name, poolId? } or { mode: 'byArtist' }
 * progress(evt) gets { done, total, id, state, message }
 */
async function savePosts(ids, dest, progress = () => { }) {
  const s = settings.get();
  ids = [...new Set(ids.map(Number))];

  // Raw post objects (as the API returned them), fetched again if not in memory.
  const raws = new Map();
  const missing = [];
  for (const id of ids) { const r = api.getRawPost(id); if (r) raws.set(id, r); else missing.push(id); }
  if (missing.length) {
    await api.getPostsByIds(missing, 0);
    for (const id of missing) { const r = api.getRawPost(id); if (r) raws.set(id, r); }
  }

  // Work out each post's folder.
  const groups = new Map(); // folder -> { folder, label, posts: [raw], pool }
  let pool = null;
  if (dest.mode === 'folder' && dest.poolId) {
    const found = await api.findPool(String(dest.poolId));
    pool = found[0] || null;
  }
  for (const id of ids) {
    const raw = raws.get(id);
    if (!raw) { progress({ id, state: 'failed', message: 'post not found' }); continue; }
    let category, name;
    if (dest.mode === 'byArtist') {
      category = 'Artist';
      name = (await firstArtist(api.normalizePost(raw))) || '_unknown_artist';
    } else {
      category = String(dest.category);
      name = String(dest.name || '');
    }
    if (!Object.hasOwn(s.saveRoots, category)) throw new Error(`Unknown save category: ${category}`);
    const root = s.saveRoots[category];
    if (!root) throw new Error(`No save folder set for ${category}`);
    const folder = path.join(root, safeName(name));
    if (!groups.has(folder)) groups.set(folder, { folder, label: `${category}/${safeName(name)}`, posts: [] });
    groups.get(folder).posts.push(raw);
  }

  const total = [...groups.values()].reduce((a, g) => a + g.posts.length, 0);
  let done = 0;
  const summary = { saved: 0, already: 0, noUrl: 0, failed: 0, folders: [] };

  for (const g of groups.values()) {
    // Compact on the same folder waits for this group (and the other way round).
    await withLock(folderLockKey(g.folder), () => saveGroup(g));
  }
  return summary;

  async function saveGroup(g) {
    await fsp.mkdir(g.folder, { recursive: true });
    summary.folders.push(g.folder);

    // Merge into _posts.json, keeping what was there.
    const pfile = path.join(g.folder, '_posts.json');
    let existing = await readJson(pfile, []);
    if (!Array.isArray(existing)) existing = [existing];
    const merged = new Map(existing.filter((p) => p && p.id).map((p) => [p.id, p]));
    for (const r of g.posts) merged.set(r.id, r);
    let list = [...merged.values()];
    if (pool && pool.order.length) {
      const rank = new Map(pool.order.map((id, i) => [id, i]));
      list.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || a.id - b.id);
    } else list.sort((a, b) => b.id - a.id);
    await writeJsonAtomic(pfile, list);

    // Pool folders number files in pool order, like Get-E6 -Pool.
    const width = pool ? Math.max(3, String(pool.order.length || list.length).length) : 0;
    const rank = pool ? new Map(pool.order.map((id, i) => [id, i])) : null;

    for (const raw of g.posts) {
      const n = api.normalizePost(raw);
      const evt = { id: n.id, done: ++done, total, folder: g.label };
      try {
        // Both end up in a file name: refuse anything that isn't a plain id and extension.
        if (!Number.isSafeInteger(n.id) || n.id <= 0) throw new Error('bad post id');
        if (!/^[a-z0-9]{1,8}$/i.test(String(n.ext))) throw new Error(`unexpected file type "${n.ext}"`);
        const base = pool && rank.has(n.id) ? `${String(rank.get(n.id) + 1).padStart(width, '0')}_${n.id}` : String(n.id);
        const destFile = path.join(g.folder, `${base}.${n.ext}`);
        const known = byId.get(n.id);
        if (await exists(destFile) || (known && known.folder === g.folder)) {
          summary.already++; progress({ ...evt, state: 'already' }); continue;
        }
        if (!n.fileUrl) {
          summary.noUrl++;
          progress({ ...evt, state: 'nourl', message: s.apiKey ? 'hidden or deleted' : 'hidden from anonymous users; add your API key in Settings' });
          continue;
        }
        const tmp = destFile + '.part';
        const cached = await cache.freshMedia(n.fileUrl);
        const elsewhere = known?.file && await exists(known.file) ? known.file : null;
        if (cached) await fsp.copyFile(cached.file, tmp);
        else if (elsewhere) await fsp.copyFile(elsewhere, tmp);
        else {
          await download(n.fileUrl, tmp, n.size);
          if (s.downloadDelayMs) await new Promise((r) => setTimeout(r, s.downloadDelayMs));
        }
        const got = await md5File(tmp);
        if (n.md5 && got !== n.md5.toLowerCase()) { await fsp.unlink(tmp).catch(() => { }); throw new Error(`MD5 mismatch (expected ${n.md5}, got ${got})`); }
        await fsp.rename(tmp, destFile);
        const rec = { id: n.id, md5: n.md5, category: g.label.split('/')[0], target: path.basename(g.folder), folder: g.folder, file: destFile, ext: n.ext };
        byId.set(n.id, rec); if (n.md5) byMd5.set(n.md5, rec);
        summary.saved++;
        progress({ ...evt, state: 'saved' });
      } catch (e) {
        summary.failed++;
        progress({ ...evt, state: 'failed', message: errorMessage(e) });
      }
    }
  }
}

/**
 * Downloads url into file, retrying network errors and transient statuses. When the
 * post's size is known, a response that runs well past it is cut off.
 * @param {string} url
 * @param {string} file
 * @param {number} [expectSize]
 */
async function download(url, file, expectSize) {
  const limit = expectSize && expectSize > 0 ? expectSize + 1024 * 1024 : Infinity;
  await withRetry(async () => {
    try {
      let res;
      try { res = await fetch(url, { headers: { 'User-Agent': api.userAgent() } }); }
      catch (e) { throw new HttpError(`Network error: ${errorMessage(e)}`, 0); }
      if (!res.ok || !res.body) {
        await res.body?.cancel().catch(() => { /* already closed */ }); // free the connection before retrying
        throw new HttpError(`HTTP ${res.status}`, res.status);
      }
      let got = 0;
      const cap = new Transform({
        transform(chunk, _enc, cb) {
          got += chunk.length;
          cb(got > limit ? new Error(`download is larger than the post's ${expectSize} bytes`) : null, chunk);
        },
      });
      try { await pipeline(Readable.fromWeb(/** @type {any} */ (res.body)), cap, fs.createWriteStream(file)); }
      catch (e) {
        // A dropped connection is worth retrying; a disk error (ENOSPC...) or the size cap is not.
        const code = /** @type {{ code?: unknown }} */ (e).code;
        const local = typeof code === 'string' && /^E[A-Z]+$/.test(code);
        throw local || /larger than/.test(errorMessage(e)) ? e : new HttpError(`Network error: ${errorMessage(e)}`, 0);
      }
    } catch (e) {
      await fsp.unlink(file).catch(() => { /* nothing written */ });
      throw e;
    }
  }, 4, (attempt) => 2000 * 2 ** (attempt - 1));
}

module.exports = { scan, listTargets, lookupId, lookupMd5, savedIds, savePosts, libraryPosts, scanFolder };
