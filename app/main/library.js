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
const record = require('./record');
const { shell } = require('electron');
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
/** @type {LibraryRecord[]} every location of every saved post, from the last scan */
let allRecs = [];
/** @typedef {{ count: number }} ScanResult */
/** @type {Promise<ScanResult> | null} */
let scanning = null;
/** Bumped on every change to the library (a scan, a save, a removal): anything worked out
 * from it (Library stats) is stale once this changes. */
let changes = 0;
const generation = () => changes;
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
 * @param {LibraryRecord[]} [all]  gets every location, duplicates included
 * @returns {Promise<Map<number, RawPost>>}
 */
async function scanFolder(t, idMap, md5Map, withPosts, all) {
  const posts = await readJson(path.join(t.folder, '_posts.json'), []);
  /** @type {Map<number, RawPost>} */
  const postById = new Map();
  for (const p of Array.isArray(posts) ? posts : [posts]) if (p && p.id) postById.set(p.id, p);
  /**
   * @param {number} id
   * @param {{ file?: string, zip?: string, entry?: string, md5?: string, ext?: string, size?: number }} rec
   */
  const add = (id, rec) => {
    if (all) all.push({ id, category: t.category, target: t.name, folder: t.folder, ...rec, md5: rec.md5 || (postById.get(id)?.file?.md5 ?? null) });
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
        add(id, { zip, entry: e.name, md5: typeof e.md5 === 'string' ? e.md5 : undefined, ext, size: Number.isFinite(e.size) ? e.size : undefined });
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
    /** @type {LibraryRecord[]} */
    const all = [];
    for (const t of await listTargets()) await scanFolder(t, idMap, md5Map, false, all);
    byId = idMap; byMd5 = md5Map; allRecs = all;
    changes++;
    record.setSaved(all);
    return { count: byId.size };
  })().finally(() => { scanning = null; });
  return scanning;
}

/**
 * Which of these posts have a loose file, and which are only inside archives (for
 * Remove's confirm).
 * @param {unknown} idList
 * @returns {{ loose: number[], archiveOnly: number[], bytes: number }}
 */
function copiesOf(idList) {
  const ids = new Set((Array.isArray(idList) ? idList : []).map(Number));
  const loose = new Set(), archived = new Set();
  let bytes = 0;
  for (const r of allRecs) {
    if (!ids.has(r.id)) continue;
    if (r.file) { loose.add(r.id); bytes += r.size || 0; } else archived.add(r.id);
  }
  return { loose: [...loose], archiveOnly: [...archived].filter((id) => !loose.has(id)), bytes };
}

/** The saved count as of the last scan. */
const count = () => ({ count: byId.size });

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
 * @param {{ cancelled?: () => boolean, allowRemoved?: boolean, copyAnyway?: boolean }} [opts]  cancelled: stop after the current file;
 *   allowRemoved: save posts you removed before too (asked in the window; never for auto-save);
 *   copyAnyway: save even when the post is in another folder and Settings say skip (Replace)
 * @returns {Promise<SaveSummary>}
 */
async function savePosts(idList, dest, progress = () => { /* no listener */ }, { cancelled = () => false, allowRemoved = false, copyAnyway = false } = {}) {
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
    if (!root) throw new Error(`No save folder is set for ${category}. Choose one in Settings.`);
    const folder = path.join(root, safeName(name));
    let g = groups.get(folder);
    if (!g) { g = { folder, label: `${category}/${safeName(name)}`, posts: [] }; groups.set(folder, g); }
    g.posts.push(raw);
  }

  // Translation notes go into _posts.json with their post (best effort: a save never fails
  // for them).
  const noted = [...groups.values()].flatMap((g) => g.posts).filter((r) => r.has_notes && !Array.isArray(r._notes));
  if (noted.length) {
    try {
      const got = await api.notesFor(noted.map((r) => r.id), 5);
      // Copies: the posts e621 sent (kept in memory) stay as they came.
      for (const g of groups.values()) g.posts = g.posts.map((r) => (got[r.id] ? { ...r, _notes: got[r.id] } : r));
    } catch { /* saved without notes */ }
  }

  const total = [...groups.values()].reduce((a, g) => a + g.posts.length, 0);
  let done = 0;
  /** @type {SaveSummary} */
  const summary = { saved: 0, already: 0, noUrl: 0, failed: 0, skipped: 0, folders: [] };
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
        if (!allowRemoved && record.isRemoved(n.id)) {
          summary.skipped++; progress({ ...evt, state: 'skipped', message: 'you removed it before' }); continue;
        }
        if (known && s.savedElsewhere === 'skip' && !copyAnyway) {
          summary.already++; progress({ ...evt, state: 'already', message: `already in ${known.category}/${known.target}` }); continue;
        }
        if (!n.fileUrl) {
          summary.noUrl++;
          progress({ ...evt, state: 'nourl', message: s.apiKey ? 'hidden or deleted' : 'hidden from guests; add your API key in Settings' });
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
        changes++; // a new file: stats and the like are stale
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

const DL_FIRST_MS = 30000;
const DL_STALL_MS = 60000;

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
    // A server that never answers, or stops sending, gives up (and is retried) instead of
    // holding the job forever.
    const ac = new AbortController();
    let timer = setTimeout(() => ac.abort(new Error('no answer in 30 s')), DL_FIRST_MS);
    const kick = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(new Error('the download stalled for 60 s')), DL_STALL_MS); };
    try {
      let res;
      try { res = await fetch(url, { headers: { 'User-Agent': api.userAgent() }, signal: ac.signal }); }
      catch (e) { throw new HttpError(`Network error: ${errorMessage(ac.signal.aborted ? ac.signal.reason : e)}`, 0); }
      kick();
      if (!res.ok || !res.body) {
        await res.body?.cancel().catch(() => { /* already closed */ }); // free the connection before retrying
        throw new HttpError(`HTTP ${res.status}`, res.status);
      }
      let got = 0;
      const cap = new Transform({
        transform(chunk, _enc, cb) {
          kick();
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
        throw (local || /larger than/.test(errorMessage(e))) ? e : new HttpError(`Network error: ${errorMessage(ac.signal.aborted ? ac.signal.reason : e)}`, 0);
      }
    } catch (e) {
      await fsp.unlink(file).catch(() => { /* nothing written */ });
      throw e;
    } finally { clearTimeout(timer); }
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
 * @param {{ kind?: JobKind, label?: string, onEvent?: (evt: SaveProgress) => void, allowRemoved?: boolean }} [opts]
 * @returns {import('./jobs').JobSpec}
 */
function saveJob(ids, dest, { kind = 'save', label, onEvent = () => { /* no listener */ }, allowRemoved = false } = {}) {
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
    }, { cancelled: ctx.cancelled, allowRemoved }),
    retry: (failed) => (failed.length ? saveJob(failed, dest, { kind, allowRemoved, label: `Retry ${failed.length} failed: ${destLabel(dest)}` }) : null),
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
  const { poolId, name, recs, unlisted } = await folderPages(t);
  const posts = recs.filter((r) => r.post).map((r) => ({ .../** @type {Post} */ (r.post), local: true, savedIn: `${t.category}/${t.name}`, compacted: !r.file }));
  return { poolId, name, posts, unlisted };
}

/**
 * A folder's saved posts in reading order: _posts.json's order (pool order for pools), then
 * the NNN_ prefix of pool files, then id. Each record carries its post when listed.
 * @param {LibraryTarget} t
 * @returns {Promise<{ poolId: number | null, name: string, recs: LibraryRecord[], unlisted: number }>}
 */
async function folderPages(t) {
  /** @type {Map<number, LibraryRecord>} */
  const idMap = new Map();
  await scanFolder(t, idMap, new Map(), true);
  const listed = await readJson(path.join(t.folder, '_posts.json'), []);
  /** @type {Map<number, number>} */
  const rank = new Map();
  if (Array.isArray(listed)) listed.forEach((p, i) => { if (p && p.id && !rank.has(p.id)) rank.set(p.id, i); });
  /** @param {LibraryRecord} r */
  const fileRank = (r) => { const m = path.basename(r.file || r.entry || '').match(/^(\d+)_/); return m ? Number(m[1]) : 1e9; };
  const recs = [...idMap.values()];
  const unlisted = recs.filter((r) => !r.post).length;
  recs.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || fileRank(a) - fileRank(b) || a.id - b.id);
  const posts = recs.filter((r) => r.post).map((r) => /** @type {Post} */ (r.post));
  // The pool: from the folder name (<id> - <name>, as Save and Get-E6 -Pool name them), else
  // the one pool every post is in.
  const m = t.name.match(/^(\d+)(?: - (.*))?$/);
  let poolId = m ? Number(m[1]) : null;
  if (!poolId && posts.length) {
    const common = posts[0].pools.filter((id) => posts.every((p) => p.pools.includes(id)));
    poolId = common.length === 1 ? common[0] : null;
  }
  return { poolId, name: m && m[2] ? m[2] : t.name, recs, unlisted };
}

// ---------- removing, duplicates, better versions (Library → Tidy up) ----------

/** Which copy "Keep the first" keeps: the first in this category order. */
const CATEGORY_ORDER = ['Pool', 'Artist', 'Set', 'Favorites', 'Tag'];
/** @param {LibraryRecord} r */
const categoryRank = (r) => { const i = CATEGORY_ORDER.indexOf(r.category); return i < 0 ? CATEGORY_ORDER.length : i; };

const BAK_LEVELS = 3;
/**
 * Keeps the last three versions of a _posts.json before it's rewritten:
 * _posts.json.bak (newest), .bak2, .bak3.
 * @param {string} pfile
 */
async function backupPosts(pfile) {
  try {
    for (let n = BAK_LEVELS; n > 1; n--) {
      const from = `${pfile}.bak${n === 2 ? '' : n - 1}`;
      await fsp.rename(from, `${pfile}.bak${n}`).catch(() => { /* not there yet */ });
    }
    await fsp.copyFile(pfile, `${pfile}.bak`);
    return true;
  } catch { return false; } // callers that rewrite the whole list refuse to go on without one
}

/**
 * Moves loose files to the trash and takes their posts out of the folder's _posts.json,
 * unless the folder still holds the post (another file, or inside an archive). Archive
 * entries are never touched.
 * @param {LibraryRecord[]} recs  loose locations from the index
 * @returns {Promise<{ gone: LibraryRecord[], bytes: number, failed: Array<{ id: number, message: string }> }>}
 */
async function trashLoose(recs) {
  /** @type {Map<string, LibraryRecord[]>} */
  const byFolder = new Map();
  for (const r of recs) if (r.file) { const l = byFolder.get(r.folder) || []; l.push(r); byFolder.set(r.folder, l); }
  /** @type {LibraryRecord[]} */
  const gone = [];
  /** @type {Array<{ id: number, message: string }>} */
  const failed = [];
  let bytes = 0;
  for (const [folder, list] of byFolder) {
    await withLock(folderLockKey(folder), async () => {
      /** @type {LibraryRecord[]} */
      const here = [];
      for (const r of list) {
        try {
          const st = await fsp.stat(/** @type {string} */ (r.file));
          await shell.trashItem(/** @type {string} */ (r.file));
          bytes += st.size; here.push(r);
        } catch (e) {
          // Windows refuses (rather than deleting for good) where there's no Recycle Bin,
          // such as a network drive; nothing was deleted.
          const msg = errorMessage(e);
          failed.push({ id: r.id, message: /aborted/i.test(msg) ? 'this drive has no Recycle Bin or trash (a network drive?), so it was left alone. Delete it yourself if you want it gone' : msg });
        }
      }
      if (!here.length) return;
      gone.push(...here);
      // What's in the folder now (read under the lock, not from the last scan): a post
      // stays in _posts.json while any file of it, or an archive entry, is still here.
      const still = new Set(allRecs.filter((x) => x.folder === folder && x.zip).map((x) => x.id));
      for (const f of await fsp.readdir(folder).catch(() => /** @type {string[]} */ ([]))) {
        const m = f.match(/^(?:\d+_)?(\d+)\.[a-z0-9]{1,8}$/i);
        if (m) still.add(Number(m[1]));
      }
      const drop = new Set(here.map((r) => r.id).filter((id) => !still.has(id)));
      if (!drop.size) return;
      const pfile = path.join(folder, '_posts.json');
      const list0 = await readJson(pfile, null);
      if (!Array.isArray(list0)) return;
      await backupPosts(pfile);
      await writeJsonAtomic(pfile, list0.filter((p) => !(p && drop.has(p.id))));
    });
  }
  const goneSet = new Set(gone);
  allRecs = allRecs.filter((r) => !goneSet.has(r));
  return { gone, bytes, failed };
}

/**
 * Library's Remove: every loose copy of these posts goes to the trash, and the posts are
 * recorded as removed, so nothing fetches them again on its own. Copies inside archives
 * stay (and those posts stay saved).
 * @param {unknown} idList
 * @returns {Promise<RemoveResult>}
 */
async function removePostsNow(idList) {
  await scan();
  const ids = new Set((Array.isArray(idList) ? idList : []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0));
  const recs = allRecs.filter((r) => ids.has(r.id));
  const { gone, bytes, failed } = await trashLoose(recs.filter((r) => r.file));
  const archivedIds = new Set(recs.filter((r) => r.zip).map((r) => r.id));
  const failedIds = new Set(failed.map((f) => f.id));
  // Marked removed (so nothing saves it again) unless a file couldn't be moved; a copy
  // inside an archive stays where it is.
  const removed = [...new Set(recs.map((r) => r.id))].filter((id) => !failedIds.has(id));
  const md5s = new Map(recs.map((r) => [r.id, r.md5]));
  record.addRemoved(removed.map((id) => ({ id, md5: md5s.get(id), reason: archivedIds.has(id) ? 'removed in Library (archived copy kept)' : 'removed in Library' })));
  await scan();
  return { removed: removed.length, files: gone.length, bytes, archived: archivedIds.size, failed };
}

/**
 * Tidy up's "Keep this one": removes the given loose copies (by path, which must be in the
 * library index). A post left with no copy at all is recorded as removed.
 * @param {unknown} files
 * @returns {Promise<RemoveResult>}
 */
async function removeCopiesNow(files) {
  await scan();
  const want = new Set((Array.isArray(files) ? files : []).filter((f) => typeof f === 'string'));
  const recs = allRecs.filter((r) => r.file && want.has(r.file));
  const { gone, bytes, failed } = await trashLoose(recs);
  const left = new Set(allRecs.map((r) => r.id));
  const lost = [...new Set(gone.map((r) => r.id))].filter((id) => !left.has(id));
  record.addRemoved(lost.map((id) => ({ id, md5: gone.find((r) => r.id === id)?.md5, reason: 'duplicate removed in Tidy up' })));
  await scan();
  return { removed: lost.length, files: gone.length, bytes, archived: 0, failed };
}

/**
 * Posts saved more than once: the same post in several folders, or the same file (MD5)
 * under different post ids. Offline.
 * @returns {Promise<DuplicateReport>}
 */
async function duplicates() {
  await scan();
  /** @type {Map<string, LibraryRecord[]>} */
  const groups = new Map();
  for (const r of allRecs) {
    const k = r.md5 ? `md5:${r.md5.toLowerCase()}` : `id:${r.id}`;
    const l = groups.get(k) || []; l.push(r); groups.set(k, l);
  }
  /** @type {DuplicateGroup[]} */
  const out = [];
  let reclaimable = 0;
  for (const [key, recs] of groups) {
    if (recs.length < 2) continue;
    recs.sort((a, b) => categoryRank(a) - categoryRank(b) || a.target.localeCompare(b.target) || Number(!!a.zip) - Number(!!b.zip));
    /** @type {DuplicateCopy[]} */
    const copies = [];
    for (const r of recs) {
      const size = r.file ? (await fsp.stat(r.file).catch(() => null))?.size ?? 0 : r.size ?? 0;
      copies.push({ id: r.id, category: r.category, target: r.target, file: r.file || null, archived: !r.file, size });
    }
    const loose = copies.filter((c) => !c.archived);
    const save = loose.slice(copies[0].archived ? 0 : 1).reduce((a, c) => a + c.size, 0);
    reclaimable += save;
    out.push({ key, ids: [...new Set(copies.map((c) => c.id))], copies, reclaimable: save });
  }
  out.sort((a, b) => b.reclaimable - a.reclaimable);
  return { groups: out, reclaimable };
}

const TIDY_PRIO = 6;             // behind everything you asked for
const TIDY_TTL = 24 * 3600e3;    // answers kept a day
const BETTER_AREA = 1.2;         // at least 20% more pixels

/** @param {Post} p */
const area = (p) => (p.width || 0) * (p.height || 0);

/**
 * Tidy up's "Better versions": asks e621 about every saved post, 100 at a time, at low
 * priority. Flags posts deleted on e621, and posts with a parent or child at least 20%
 * larger (fetched in one more pass).
 * @returns {import('./jobs').JobSpec}
 */
function betterJob() {
  return {
    kind: 'check', lane: 'net', label: 'Check for better versions',
    run: async (ctx) => {
      await scan();
      // One row per post: a loose copy if there is one (that's what Replace changes).
      /** @type {Map<number, LibraryRecord>} */
      const local = new Map();
      for (const r of allRecs) { const had = local.get(r.id); if (!had || (!had.file && r.file)) local.set(r.id, r); }
      const ids = [...local.keys()].sort((a, b) => a - b);
      ctx.progress(0, ids.length);
      /** @type {Map<number, Post>} */
      const remote = new Map();
      let requests = 0;
      /** @type {string | undefined} */
      let stopped;
      /** @param {number[]} list */
      const fetchAll = async (list) => {
        for (let i = 0; i < list.length; i += 100) {
          if (ctx.cancelled()) { stopped = 'Stopped.'; return; }
          const chunk = list.slice(i, i + 100);
          try { for (const p of await api.getPostsByIds(chunk, TIDY_PRIO, TIDY_TTL)) remote.set(p.id, p); }
          catch (e) { stopped = `e621 stopped answering (${errorMessage(e)}). What was checked is kept for a day; Check again later to go on.`; return; }
          requests++;
          ctx.progress(Math.min(remote.size, ids.length), ids.length);
        }
      };
      await fetchAll(ids);
      // One more pass for parents and children that aren't saved.
      if (!stopped) {
        const rel = new Set();
        for (const id of ids) { const p = remote.get(id); if (!p) continue; for (const r of [p.parentId, ...p.children]) if (r && !local.has(r) && !remote.has(r)) rel.add(r); }
        await fetchAll([...rel]);
      }
      /** @type {BetterItem[]} */
      const items = [];
      for (const id of ids) {
        const p = remote.get(id);
        if (!p) continue;
        const loc = /** @type {LibraryRecord} */ (local.get(id));
        const base = { id, folder: `${loc.category}/${loc.target}`, file: loc.file || null, archived: !loc.file, post: p };
        const cands = [p.parentId, ...p.children].map((r) => (r ? remote.get(r) : undefined))
          .filter(/** @returns {c is Post} */ (c) => !!c && !c.deleted && !local.has(c.id) && !record.isIgnored(id, c.id));
        const better = cands.filter((c) => area(c) >= area(p) * BETTER_AREA).sort((a, b) => area(b) - area(a))[0];
        if (better) items.push({ ...base, kind: 'better', better, reason: `${better.id === p.parentId ? 'Its parent' : 'A child'} has ${Math.round((area(better) / Math.max(1, area(p)) - 1) * 100)}% more pixels.` });
        else if (p.deleted) {
          const parent = p.parentId ? remote.get(p.parentId) : undefined;
          const repl = parent && !parent.deleted && !local.has(parent.id) && !record.isIgnored(id, parent.id) ? parent : undefined;
          items.push({ ...base, kind: 'deleted', better: repl, reason: repl ? 'Deleted on e621; its parent may be the replacement.' : 'Deleted on e621: you may hold the only copy.' });
        }
      }
      return { items, checked: remote.size, total: ids.length, requests, stopped, at: Date.now() };
    },
  };
}

/**
 * Replace: saves the better post into the folder of the copy shown (MD5-checked, even if
 * Settings say to skip posts saved elsewhere), then moves only that copy to the trash.
 * Other copies of the old post stay; it's recorded as removed only when none is left.
 * Not for archived copies.
 * @param {unknown} oldId
 * @param {unknown} newId
 * @param {unknown} file  the old copy's file, from the Better versions row
 * @returns {Promise<ReplaceResult>}
 */
async function replaceNow(oldId, newId, file) {
  await scan();
  const o = Number(oldId), n = Number(newId);
  const loc = allRecs.find((r) => r.id === o && r.file && r.file === file);
  if (!loc) throw new Error(`That copy of #${o} isn't in the library any more`);
  const m = loc.category === 'Pool' ? loc.target.match(/^(\d+)(?: - |$)/) : null;
  /** @type {SaveDest} */
  const dest = { mode: 'folder', category: loc.category, name: loc.target, ...(m ? { poolId: Number(m[1]) } : {}) };
  const sum = await savePosts([n], dest, () => { /* summary below */ }, { allowRemoved: true, copyAnyway: true });
  if (!sum.saved && !sum.already) throw new Error(`Couldn't save #${n}; the old post was kept`);
  const { bytes, failed } = await trashLoose([loc]);
  if (failed.length) throw new Error(`#${n} was saved, but #${o} couldn't be moved to the trash: ${failed[0].message}`);
  const others = allRecs.filter((r) => r.id === o).map((r) => `${r.category}/${r.target}${r.zip ? ' (in an archive)' : ''}`);
  if (!others.length) record.addRemoved([{ id: o, md5: loc.md5, reason: `replaced by #${n}` }]);
  await scan();
  return { folder: `${loc.category}/${loc.target}`, bytes, others };
}

// Library changes count once they're done, so stats worked out meanwhile aren't kept.
/** @type {typeof removePostsNow} */
const removePosts = async (...a) => { try { return await removePostsNow(...a); } finally { changes++; } };
/** @type {typeof removeCopiesNow} */
const removeCopies = async (...a) => { try { return await removeCopiesNow(...a); } finally { changes++; } };
/** @type {typeof replaceNow} */
const replace = async (...a) => { try { return await replaceNow(...a); } finally { changes++; } };

module.exports = { generation, folderPages, download, backupPosts, isBareName, count, copiesOf, removePosts, removeCopies, duplicates, betterJob, replace, folderPool, cleanLeftovers, scan, listTargets, lookupId, lookupMd5, savedIds, savePosts, saveJob, libraryPosts, scanFolder };
