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
  HttpError, withRetry, errorMessage, sleep,
} = require('./util');

// _archive.json comes from disk and may have been edited: archive and entry names must be
// bare file names (no folders, no "..", no 7-Zip wildcards) to be used at all.
// eslint-disable-next-line no-control-regex -- control characters are exactly what it refuses
const BARE_NAME_RE = /^[^\\/:*?"<>|\x00-\x1f]+$/;
/** @param {unknown} n */
const isBareName = (n) => typeof n === 'string' && BARE_NAME_RE.test(n) && n !== '.' && n !== '..' && path.basename(n) === n;

/** @type {Map<number, LibraryRecord>} */
let byId = new Map();
/** @type {Map<string, LibraryRecord>} */
let byMd5 = new Map();
/** @typedef {{ count: number }} ScanResult */
/** @type {Promise<ScanResult> | null} */
let scanning = null;
/** @type {Promise<ScanResult> | null} */
let rescan = null;

/** @returns {Promise<LibraryTarget[]>} */
async function listTargets() {
  const roots = settings.get().saveRoots;
  /** @type {LibraryTarget[]} */
  const out = [];
  for (const [category, root] of Object.entries(roots)) {
    /** @type {import('fs').Dirent[]} */
    let ents;
    try { ents = await fsp.readdir(root, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) if (e.isDirectory()) out.push({ category, name: e.name, folder: path.join(root, e.name) });
  }
  return out;
}

/**
 * Indexes one folder's loose files and archive entries into idMap / md5Map.
 * @param {LibraryTarget} t
 * @param {Map<number, LibraryRecord>} idMap
 * @param {Map<string, LibraryRecord>} md5Map
 * @param {boolean} withPosts  also attach each normalized post
 * @returns {Promise<Map<number, RawPost>>}
 */
async function scanFolder(t, idMap, md5Map, withPosts) {
  const posts = await readJson(path.join(t.folder, '_posts.json'), []);
  /** @type {Map<number, RawPost>} */
  const postById = new Map();
  for (const p of Array.isArray(posts) ? posts : [posts]) if (p && p.id) postById.set(p.id, p);
  /**
   * @param {number} id
   * @param {{ file?: string, zip?: string, entry?: string, md5?: string, ext?: string }} rec
   */
  const add = (id, rec) => {
    const raw = postById.get(id);
    const n = raw ? api.normalizePost(raw, { remember: false }) : null;
    const md5 = rec.md5 || n?.md5 || null;
    /** @type {LibraryRecord} */
    const full = { id, category: t.category, target: t.name, folder: t.folder, ...rec, md5 };
    if (withPosts && n) full.post = n;
    if (!idMap.has(id) || (rec.file && !idMap.get(id)?.file)) idMap.set(id, full);
    if (md5) md5Map.set(md5, full);
  };
  /** @type {string[]} */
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
 * @returns {Promise<ScanResult>}
 */
function scan() {
  if (scanning) {
    if (!rescan) rescan = scanning.catch(() => { /* reported to its own callers */ }).then(() => { rescan = null; return scan(); });
    return rescan;
  }
  scanning = (async () => {
    /** @type {Map<number, LibraryRecord>} */
    const idMap = new Map();
    /** @type {Map<string, LibraryRecord>} */
    const md5Map = new Map();
    for (const t of await listTargets()) await scanFolder(t, idMap, md5Map, false);
    byId = idMap; byMd5 = md5Map;
    return { count: byId.size };
  })().finally(() => { scanning = null; });
  return scanning;
}

/** @param {unknown} id */
function lookupId(id) { return byId.get(Number(id)) || null; }
/** @param {string} md5 */
function lookupMd5(md5) { return byMd5.get(md5) || null; }
/** @param {unknown} ids @returns {number[]} */
function savedIds(ids) { return (Array.isArray(ids) ? ids : []).map(Number).filter((id) => byId.has(id)); }

/**
 * Posts in the library, for offline browsing. Filter by a simple tag list (all must match).
 * @param {LibraryFilter} [filter]
 * @returns {Promise<Post[]>}
 */
async function libraryPosts({ tags = [], exclude = [], target = null } = {}) {
  /** @type {Post[]} */
  const out = [];
  /** @type {Set<number>} */
  const seen = new Set();
  for (const t of await listTargets()) {
    if (target && (t.category !== target.category || t.name !== target.name)) continue;
    /** @type {Map<number, LibraryRecord>} */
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

/**
 * @param {Post} post
 * @returns {Promise<string | null>}
 */
async function firstArtist(post) {
  if (post.tagsByCat?.artist?.length) return post.tagsByCat.artist.find((a) => !ARTIST_SKIP.has(a)) || null;
  const info = await api.tagInfo(post.tags, 1);
  return post.tags.find((t) => info[t]?.category === 'artist' && !ARTIST_SKIP.has(t)) || null;
}

/** @typedef {{ folder: string, label: string, posts: RawPost[] }} SaveGroup */

/**
 * Saves posts into the library.
 * @param {number[]} idList
 * @param {SaveDest} dest
 * @param {(evt: SaveProgress) => void} [progress]
 * @param {{ cancelled?: () => boolean }} [opts]  cancelled: stop after the current file
 * @returns {Promise<SaveSummary>}
 */
async function savePosts(idList, dest, progress = () => { /* no listener */ }, { cancelled = () => false } = {}) {
  const s = settings.get();
  const ids = [...new Set((Array.isArray(idList) ? idList : []).map(Number))];

  // Raw post objects (as the API returned them), fetched again if not in memory.
  /** @type {Map<number, RawPost>} */
  const raws = new Map();
  /** @type {number[]} */
  const missing = [];
  for (const id of ids) { const r = api.getRawPost(id); if (r) raws.set(id, r); else missing.push(id); }
  if (missing.length) {
    await api.getPostsByIds(missing, 0);
    for (const id of missing) { const r = api.getRawPost(id); if (r) raws.set(id, r); }
  }

  // Work out each post's folder.
  /** @type {Map<string, SaveGroup>} folder -> its posts */
  const groups = new Map();
  /** @type {PoolInfo | null} */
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
      const n = api.normalizePost(raw);
      name = (n && await firstArtist(n)) || '_unknown_artist';
    } else {
      category = String(dest.category);
      name = String(dest.name || '');
    }
    if (!Object.hasOwn(s.saveRoots, category)) throw new Error(`Unknown save category: ${category}`);
    const root = s.saveRoots[category];
    if (!root) throw new Error(`No save folder set for ${category}`);
    const folder = path.join(root, safeName(name));
    let g = groups.get(folder);
    if (!g) { g = { folder, label: `${category}/${safeName(name)}`, posts: [] }; groups.set(folder, g); }
    g.posts.push(raw);
  }

  const total = [...groups.values()].reduce((a, g) => a + g.posts.length, 0);
  let done = 0;
  /** @type {SaveSummary} */
  const summary = { saved: 0, already: 0, noUrl: 0, failed: 0, folders: [] };
  const poolOrder = pool ? pool.order : null;

  for (const g of groups.values()) {
    if (cancelled()) break;
    // Compact on the same folder waits for this group (and the other way round).
    await withLock(folderLockKey(g.folder), () => saveGroup(g));
  }
  return summary;

  /** @param {SaveGroup} g */
  async function saveGroup(g) {
    await fsp.mkdir(g.folder, { recursive: true });
    summary.folders.push(g.folder);

    // Merge into _posts.json, keeping what was there.
    const pfile = path.join(g.folder, '_posts.json');
    let existing = await readJson(pfile, []);
    if (!Array.isArray(existing)) existing = [existing];
    /** @type {Map<number, RawPost>} */
    const merged = new Map();
    for (const p of existing) if (p && p.id) merged.set(p.id, p);
    const listedBefore = new Set(merged.keys());
    for (const r of g.posts) merged.set(r.id, r);
    /** @param {Map<number, RawPost>} m */
    const writeList = async (m) => {
      const list = [...m.values()];
      if (poolOrder && poolOrder.length) {
        const rank = new Map(poolOrder.map((id, i) => [id, i]));
        list.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || a.id - b.id);
      } else list.sort((a, b) => b.id - a.id);
      await writeJsonAtomic(pfile, list);
      return list;
    };
    const list = await writeList(merged);

    // Pool folders number files in pool order, like Get-E6 -Pool.
    const width = poolOrder ? Math.max(3, String(poolOrder.length || list.length).length) : 0;
    const rank = poolOrder ? new Map(poolOrder.map((id, i) => [id, i])) : null;

    for (const [i, raw] of g.posts.entries()) {
      if (cancelled()) {
        // Cancelled: _posts.json lists only what was there before or got saved.
        for (const r of g.posts.slice(i)) if (!listedBefore.has(r.id)) merged.delete(r.id);
        await writeList(merged);
        return;
      }
      const evtBase = { id: raw.id, done: ++done, total, folder: g.label };
      const n = api.normalizePost(raw);
      if (!n) { summary.failed++; progress({ ...evtBase, state: 'failed', message: 'unreadable post' }); continue; }
      const evt = evtBase;
      try {
        // Both end up in a file name: refuse anything that isn't a plain id and extension.
        if (!Number.isSafeInteger(n.id) || n.id <= 0) throw new Error('bad post id');
        if (!/^[a-z0-9]{1,8}$/i.test(String(n.ext))) throw new Error(`unexpected file type "${n.ext}"`);
        const pos = rank?.get(n.id);
        const base = pos !== undefined ? `${String(pos + 1).padStart(width, '0')}_${n.id}` : String(n.id);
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
          if (s.downloadDelayMs) await sleep(s.downloadDelayMs);
        }
        const got = await md5File(tmp);
        if (n.md5 && got !== n.md5.toLowerCase()) { await fsp.unlink(tmp).catch(() => { /* already gone */ }); throw new Error(`MD5 mismatch (expected ${n.md5}, got ${got})`); }
        await fsp.rename(tmp, destFile);
        /** @type {LibraryRecord} */
        const rec = { id: n.id, md5: n.md5 ?? null, category: g.label.split('/')[0], target: path.basename(g.folder), folder: g.folder, file: destFile, ext: n.ext };
        byId.set(n.id, rec); if (n.md5) byMd5.set(n.md5, rec);
        summary.saved++;
        progress({ ...evt, state: 'saved', bytes: n.size || 0 });
      } catch (e) {
        summary.failed++;
        progress({ ...evt, state: 'failed', message: errorMessage(e) });
      }
    }
  }
}

const NET_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ECONNREFUSED', 'ECONNABORTED', 'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN', 'ENOTFOUND']);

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
        const network = typeof code === 'string' && (NET_CODES.has(code) || code.startsWith('UND_ERR'));
        const local = typeof code === 'string' && /^E[A-Z]+$/.test(code) && !network;
        throw (local || /larger than/.test(errorMessage(e))) ? e : new HttpError(`Network error: ${errorMessage(e)}`, 0);
      }
    } catch (e) {
      await fsp.unlink(file).catch(() => { /* nothing written */ });
      throw e;
    }
  }, 4, (attempt) => 2000 * 2 ** (attempt - 1));
}

/** @param {SaveDest} dest */
function destLabel(dest) {
  return dest.mode === 'byArtist' ? 'artist folders' : `${dest.category}/${safeName(String(dest.name || ''))}`;
}

/**
 * A save as a job for the job manager (main/jobs.js), with Retry failed.
 * @param {number[]} ids
 * @param {SaveDest} dest
 * @param {{ kind?: JobKind, label?: string, onEvent?: (evt: SaveProgress) => void }} [opts]
 * @returns {import('./jobs').JobSpec}
 */
function saveJob(ids, dest, { kind = 'save', label, onEvent = () => { /* no listener */ } } = {}) {
  return {
    kind,
    lane: 'net',
    label: label || `Save ${ids.length} post${ids.length === 1 ? '' : 's'} to ${destLabel(dest)}`,
    total: ids.length,
    run: (ctx) => savePosts(ids, dest, (evt) => {
      onEvent(evt);
      if (evt.done !== undefined) ctx.progress(evt.done, evt.total);
      if (evt.state === 'saved' && evt.bytes) ctx.addBytes(evt.bytes);
      if (evt.state === 'failed' || evt.state === 'nourl') ctx.fail(evt.id, evt.message || evt.state);
    }, { cancelled: ctx.cancelled }),
    retry: (failed) => (failed.length ? saveJob(failed, dest, { kind, label: `Retry ${failed.length} failed: ${destLabel(dest)}` }) : null),
  };
}

/**
 * Removes what an interrupted save or Compact leaves behind (the app quit mid-file):
 * <file>.part downloads and archive .part/.list files. Run once at start, before any job.
 * @returns {Promise<number>} how many were removed
 */
async function cleanLeftovers() {
  let n = 0;
  for (const t of await listTargets()) {
    await withLock(folderLockKey(t.folder), async () => {
      /** @type {string[]} */
      let names;
      try { names = await fsp.readdir(t.folder); } catch { return; }
      for (const f of names) {
        // Saves write <id>.<ext>.part or <nnn>_<id>.<ext>.part; Compact writes archive-NNN.(7z|zip).part and .list.
        if (!/^(\d+_)?\d+\.[a-z0-9]{1,8}\.part$/i.test(f) && !/^archive-\d+\.(7z|zip)\.(part|list)$/i.test(f)) continue;
        try { await fsp.unlink(path.join(t.folder, f)); n++; } catch { /* in use or gone: next start */ }
      }
    });
  }
  return n;
}

/**
 * One saved folder's posts in reading order, for the Reader: the order of _posts.json
 * (pool folders keep it in pool order), then numbered file names. Offline, archives too.
 * @param {{ category: string, name: string }} target
 * @returns {Promise<FolderPool>}
 */
async function folderPool(target) {
  const t = (await listTargets()).find((x) => x.category === target?.category && x.name === target?.name);
  if (!t) throw new Error('That folder is no longer in the library');
  /** @type {Map<number, LibraryRecord>} */
  const idMap = new Map();
  await scanFolder(t, idMap, new Map(), true);
  const listed = await readJson(path.join(t.folder, '_posts.json'), []);
  /** @type {Map<number, number>} */
  const rank = new Map();
  if (Array.isArray(listed)) listed.forEach((p, i) => { if (p && p.id && !rank.has(p.id)) rank.set(p.id, i); });
  /** @param {LibraryRecord} r */
  const fileRank = (r) => { const m = path.basename(r.file || r.entry || '').match(/^(\d+)_/); return m ? Number(m[1]) : 1e9; };
  const recs = [...idMap.values()].filter((r) => r.post);
  recs.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || fileRank(a) - fileRank(b) || a.id - b.id);
  const posts = recs.map((r) => ({ .../** @type {Post} */ (r.post), local: true, savedIn: `${t.category}/${t.name}`, compacted: !r.file }));
  // The pool: from the folder name (<id> - <name>, as Save and Get-E6 -Pool name them), else
  // the one pool every post is in.
  const m = t.name.match(/^(\d+)(?: - (.*))?$/);
  let poolId = m ? Number(m[1]) : null;
  if (!poolId && posts.length) {
    const common = posts[0].pools.filter((id) => posts.every((p) => p.pools.includes(id)));
    poolId = common.length === 1 ? common[0] : null;
  }
  return { poolId, name: m && m[2] ? m[2] : t.name, posts };
}

module.exports = { folderPool, cleanLeftovers, scan, listTargets, lookupId, lookupMd5, savedIds, savePosts, saveJob, libraryPosts, scanFolder };
