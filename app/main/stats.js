'use strict';
// Library → Stats: what's saved, worked out offline from the folders and their
// _posts.json / _archive.json. Kept until the library is scanned again.

const fsp = require('fs').promises;
const path = require('path');
const api = require('./api');
const library = require('./library');
const settings = require('./settings');
const blacklist = require('./blacklist');
const jobs = require('./jobs');
const { readJson } = require('./util');

/** How much JPEG XL saves on a JPEG, about: for the "still to save" estimate. */
const JXL_SAVING = 0.15;
const TOP = 20;
const TAG_CATS = /** @type {const} */ (['artist', 'species', 'character', 'copyright', 'general']);
/** Tags that say something about a post rather than its art. */
const NOT_ARTISTS = new Set(['conditional_dnp', 'sound_warning', 'unknown_artist', 'anonymous_artist', 'third-party_edit', 'epilepsy_warning', 'avoid_posting']);

/** @type {{ gen: number, value: LibraryStats } | null} */
let cached = null;
/** @type {Promise<LibraryStats> | null} */
let running = null;

/** @param {Map<string, number>} m @param {number} [n] */
const top = (m, n = TOP) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([name, count]) => ({ name, count }));
/** @param {Map<string, number>} m @param {string} k @param {number} [by] */
const bump = (m, k, by = 1) => m.set(k, (m.get(k) || 0) + by);

/**
 * The stats, worked out again only when the library changed. Runs as a job (local lane),
 * so it shows under Jobs and Cancel stops it (then null).
 * @returns {Promise<LibraryStats | null>}
 */
function get() {
  const gen = library.generation();
  if (cached && cached.gen === gen) return Promise.resolve(cached.value);
  if (!running) {
    running = jobs.submit({ kind: 'stats', lane: 'local', label: 'Library stats', run: (ctx) => compute(ctx) }).promise
      .then((value) => { if (value) cached = { gen, value }; return value; })
      .finally(() => { running = null; });
  }
  return running;
}

/** Sizes and dates of many files, a few at a time. @param {string[]} files */
async function statAll(files) {
  /** @type {Array<import('fs').Stats | null>} */
  const out = new Array(files.length).fill(null);
  let next = 0;
  const worker = async () => { while (next < files.length) { const i = next++; try { out[i] = await fsp.stat(files[i]); } catch { /* gone since the scan */ } } };
  await Promise.all(Array.from({ length: Math.min(16, files.length) }, worker));
  return out;
}

/** @param {{ progress: (done: number, total: number) => void, cancelled: () => boolean }} ctx @returns {Promise<LibraryStats | null>} */
async function compute(ctx) {
  const targets = await library.listTargets();
  ctx.progress(0, targets.length);
  let tDone = 0;
  const rules = blacklist.parse(settings.get().blacklist);
  /** @type {Map<number, Post>} one post per id, across folders */
  const posts = new Map();
  /** @type {Record<string, { posts: number, files: number, bytes: number, folders: number }>} */
  const byCategory = {};
  /** @type {LibraryStats['folders']} */
  const folders = [];
  const types = new Map(), months = new Map();
  let files = 0, bytes = 0, archived = 0, compactOriginal = 0, compactNow = 0, looseJpeg = 0;

  for (const t of targets) {
    /** @type {Map<number, LibraryRecord>} */
    const idMap = new Map();
    /** @type {LibraryRecord[]} */
    const all = [];
    await library.scanFolder(t, idMap, new Map(), true, all);
    if (ctx.cancelled()) return null;
    let fBytes = 0, fFiles = 0;
    const sts = await statAll(all.map((r) => r.file || ''));
    for (const [i, r] of all.entries()) {
      let size = r.size || 0;
      const ext = String(r.ext || path.extname(r.file || r.entry || '').slice(1)).toLowerCase() || '?';
      if (r.file) {
        const st = sts[i];
        if (st) {
          size = st.size;
          const d = st.mtime;
          bump(months, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
        }
        if (ext === 'jpg' || ext === 'jpeg') looseJpeg += size;
      } else archived++;
      bump(types, ext === 'jpeg' ? 'jpg' : ext);
      fBytes += size; fFiles++;
    }
    for (const [id, r] of idMap) if (r.post && !posts.has(id)) posts.set(id, r.post);
    // Archives: what they hold, what they take, and when they were made (for the months
    // chart: when compacted, as the save date isn't kept).
    const arch = await readJson(path.join(t.folder, '_archive.json'), null);
    let compacted = false;
    if (arch && Array.isArray(arch.parts)) {
      for (const part of arch.parts) {
        if (!part) continue;
        compacted = true;
        if (Number.isFinite(part.original_bytes) && Number.isFinite(part.bytes)) { compactOriginal += part.original_bytes; compactNow += part.bytes; }
        const d = new Date(part.created || 0);
        const n = Array.isArray(part.entries) ? part.entries.length : 0;
        if (n && !Number.isNaN(d.getTime()) && d.getFullYear() > 2000) bump(months, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, n);
      }
    }
    const c = (byCategory[t.category] ||= { posts: 0, files: 0, bytes: 0, folders: 0 });
    c.posts += idMap.size; c.files += fFiles; c.bytes += fBytes; c.folders++;
    files += fFiles; bytes += fBytes;
    folders.push({ category: t.category, name: t.name, posts: idMap.size, bytes: fBytes, compacted });
    ctx.progress(++tDone, targets.length);
  }

  // Tags by category: as saved (grouped), else what the app already knows (no network).
  /** @type {Set<string>} */
  const flat = new Set();
  for (const p of posts.values()) if (!p.tagsByCat) for (const tg of p.tags) flat.add(tg);
  const known = await api.cachedTagInfo([...flat]);
  /** @type {Record<string, Map<string, number>>} */
  const tags = Object.fromEntries(TAG_CATS.map((c) => [c, new Map()]));
  const ratings = new Map([['s', 0], ['q', 0], ['e', 0]]);
  let hidden = 0;
  /** Distinct tags whose kind isn't known offline. @type {Set<string>} */
  const uncategorized = new Set();
  for (const p of posts.values()) {
    bump(ratings, p.rating);
    if (rules.length && blacklist.matches(rules, p)) hidden++;
    if (p.tagsByCat) {
      for (const c of TAG_CATS) for (const tg of p.tagsByCat[c] || []) if (c !== 'artist' || !NOT_ARTISTS.has(tg)) bump(tags[c], tg);
    } else {
      for (const tg of p.tags) {
        const c = known[tg]?.category;
        if (!c) { uncategorized.add(tg); continue; }
        if (c in tags && (c !== 'artist' || !NOT_ARTISTS.has(tg))) bump(tags[c], tg);
      }
    }
  }

  return {
    at: Date.now(),
    totals: { posts: posts.size, files, bytes, folders: targets.length, archived },
    byCategory,
    folders: folders.sort((a, b) => b.bytes - a.bytes).slice(0, TOP),
    compact: { original: compactOriginal, now: compactNow, saved: Math.max(0, compactOriginal - compactNow) },
    estimate: { looseJpeg, saving: Math.round(looseJpeg * JXL_SAVING) },
    tags: /** @type {LibraryStats['tags']} */ (Object.fromEntries(TAG_CATS.map((c) => [c, top(tags[c])]))),
    uncategorizedTags: uncategorized.size,
    ratings: { s: ratings.get('s') || 0, q: ratings.get('q') || 0, e: ratings.get('e') || 0 },
    types: top(types, 12),
    months: [...months].sort((a, b) => a[0].localeCompare(b[0])).slice(-36).map(([month, count]) => ({ month, count })),
    monthsCut: months.size > 36,
    blacklisted: hidden,
  };
}

module.exports = { get, JXL_SAVING };
