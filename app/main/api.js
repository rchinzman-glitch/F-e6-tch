'use strict';
// e621 API client.
// Every JSON call goes through one queue that waits at least settings.requestIntervalMs
// (1 s by default) between requests, retries 429 / 5xx with backoff, and checks the
// local cache first. IQDB has its own, slower spacing.

const settings = require('./settings');
const cache = require('./cache');
const pkg = require('../package.json');
const { HttpError, sleep, withRetry: retry, errorMessage } = require('./util');

const BASE = 'https://e621.net';

/** @type {Record<number, TagCategory>} */
const TAG_CATEGORIES = { 0: 'general', 1: 'artist', 2: 'contributor', 3: 'copyright', 4: 'character', 5: 'species', 6: 'invalid', 7: 'meta', 8: 'lore' };

function userAgent() {
  // Header values must be Latin-1; the username is validated, but strip anything else anyway.
  const u = settings.get().username.replace(/[^\x20-\x7e]/g, '');
  return `F-e6-tch/${pkg.version} (${u ? `by ${u} on e621` : 'anonymous desktop client'})`;
}

/** @returns {string | null} */
function authHeader() {
  const { username, apiKey } = settings.get();
  if (username && apiKey) return 'Basic ' + Buffer.from(`${username}:${apiKey}`).toString('base64');
  return null;
}

// ---------- the request queue ----------

/** @typedef {{ prio: number, t: number, run: () => Promise<any>, resolve: (v: any) => void, reject: (e: unknown) => void }} Job */

/** @type {Job[]} */
const queue = [];
let busy = false;
let lastCall = 0;
let pausedUntil = 0;
const RATE_LIMIT_PAUSE_MS = 30e3;
/** @type {Array<(s: ApiStatus) => void>} */
const listeners = [];
/** @type {Map<string, Promise<any>>} cache key -> promise, so identical calls share one request */
const inflight = new Map();

function emitStatus() {
  const s = { queued: queue.length, busy, pausedUntil };
  for (const l of listeners) { try { l(s); } catch { /* a listener's problem, not the queue's */ } }
}
/** @param {(s: ApiStatus) => void} fn */
function onStatus(fn) { listeners.push(fn); }

/**
 * Runs a job in the queue; lower prio runs first.
 * @template T
 * @param {number} prio
 * @param {() => Promise<T>} run
 * @returns {Promise<T>}
 */
function enqueue(prio, run) {
  return new Promise((resolve, reject) => {
    queue.push({ prio, run, resolve, reject, t: Date.now() });
    queue.sort((a, b) => a.prio - b.prio || a.t - b.t);
    emitStatus();
    pump();
  });
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const wait = Math.max(lastCall + settings.get().requestIntervalMs, pausedUntil) - Date.now();
      if (wait > 0) await sleep(wait);
      const job = /** @type {Job} */ (queue.shift());
      emitStatus();
      lastCall = Date.now();
      try { job.resolve(await job.run()); } catch (e) { job.reject(e); }
      lastCall = Date.now();
    }
  } finally {
    busy = false;
    emitStatus();
  }
}

/**
 * util.withRetry, where a 429 also pauses the whole queue for the wait.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {number} maxTries
 * @param {(attempt: number) => number} backoffMs
 * @returns {Promise<T>}
 */
function withRetry(fn, maxTries, backoffMs) {
  return retry(fn, maxTries, backoffMs, (e, wait) => { if (e.status === 429) pausedUntil = Math.max(pausedUntil, Date.now() + wait); });
}

/**
 * @param {string} url
 * @param {RequestInit} [init]
 */
async function rawFetch(url, init = {}) {
  /** @type {Record<string, string>} */
  const headers = { 'User-Agent': userAgent(), Accept: 'application/json', ...(/** @type {Record<string, string>} */ (init.headers) || {}) };
  const auth = authHeader();
  if (auth) headers.Authorization = auth;
  // One connection that never answers mustn't hold up the queue (or a post's write) for good.
  return fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), ...init, headers });
}
const FETCH_TIMEOUT_MS = 30000;

/**
 * One attempt inside the queue; retries go back through the queue so spacing holds.
 * @param {string} url
 * @param {RequestInit} init
 * @returns {Promise<any>}
 */
async function callOnce(url, init) {
  let res;
  try { res = await rawFetch(url, init); }
  catch (e) {
    const timedOut = /** @type {any} */ (e)?.name === 'TimeoutError';
    // A write that timed out may still have happened: not retried, and said so.
    if (timedOut && init.method && init.method !== 'GET') throw new HttpError('e621 didn\'t answer in time, so it isn\'t known whether this went through. Refresh to check.', -1);
    throw new HttpError(timedOut ? 'e621 didn\'t answer in time' : `Network error: ${errorMessage(e)}`, 0);
  }
  /** @type {string} */
  let text;
  try { text = await res.text(); } catch (e) { throw new HttpError(`Network error: ${errorMessage(e)}`, init.method && init.method !== 'GET' ? -1 : 0); }
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) {
    // Slow down for everyone, also when the caller won't retry (follow checks).
    if (res.status === 429) pausedUntil = Math.max(pausedUntil, Date.now() + RATE_LIMIT_PAUSE_MS);
    const msg = (body && (body.message || body.reason)) || `HTTP ${res.status}`;
    throw new HttpError(msg, res.status, body);
  }
  return body;
}

/**
 * @typedef {object} RequestOptions
 * @property {Record<string, string | number | undefined | null>} [query]
 * @property {number} [prio]     queue priority; lower runs first
 * @property {number} [ttlMs]    how old a cached response may be
 * @property {string} [method]
 * @property {RequestInit['body']} [body]
 * @property {boolean} [noCache]
 * @property {number} [maxTries]
 */

/**
 * A JSON API call through the cache and the request queue.
 * @param {string} path
 * @param {RequestOptions} [opts]
 * @returns {Promise<any>}
 */
async function request(path, { query = {}, prio = 1, ttlMs = 5 * 60e3, method = 'GET', body, noCache = false, maxTries = 4 } = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') qs.append(k, String(v));
  const url = `${BASE}/${path}${qs.toString() ? '?' + qs : ''}`;
  const cacheable = method === 'GET' && !noCache;
  // Signed-in and anonymous users can get different results, so they are cached apart.
  const cacheKey = `${url}|${settings.get().username || ''}|${authHeader() ? 'auth' : 'anon'}`;

  if (cacheable) {
    const hit = await cache.getApi(cacheKey, ttlMs);
    if (hit !== undefined) return hit;
    if (inflight.has(cacheKey)) return inflight.get(cacheKey);
  }

  const p = (async () => {
    const out = await withRetry(() => enqueue(prio, () => callOnce(url, { method, body })), maxTries, (attempt) => 2000 * 2 ** (attempt - 1));
    if (cacheable) await cache.putApi(cacheKey, out);
    return out;
  })();
  if (cacheable) {
    inflight.set(cacheKey, p);
    p.finally(() => inflight.delete(cacheKey)).catch(() => { /* the caller gets the error from p */ });
  }
  return p;
}

// ---------- post normalisation (handles both the current and older post formats) ----------

/** @type {Map<number, RawPost>} id -> raw post, kept so saves write the same JSON the API gave */
const rawPosts = new Map();
/** @param {RawPost} raw */
function remember(raw) {
  rawPosts.set(raw.id, raw);
  if (rawPosts.size > 20000) rawPosts.delete(/** @type {number} */ (rawPosts.keys().next().value));
}

/** e621's file server. */
const CDN_PREFIX = 'https://static1.e621.net/';
/**
 * The address if it's on e621's file server, else null.
 * @param {unknown} u
 * @returns {string | null}
 */
function cdnUrl(u) {
  return typeof u === 'string' && u.startsWith(CDN_PREFIX) && !/[\s\\]/.test(u) ? u : null;
}

/**
 * Converts a post from either API format into the app's Post shape.
 * remember: keep the raw post so a later save writes exactly what the API returned.
 * Posts read back from local _posts.json files pass remember: false so they never
 * push live API posts out of that map.
 * @param {RawPost | null | undefined} p
 * @param {{ remember?: boolean }} [opts]
 * @returns {Post | null}
 */
function normalizePost(p, { remember: keep = true } = {}) {
  if (!p || typeof p !== 'object' || p.id === undefined) return null;
  if (keep) remember(p);
  /** @type {string | undefined} */ let md5;
  /** @type {string | undefined} */ let ext;
  /** @type {number | undefined} */ let size;
  /** @type {number | undefined} */ let width;
  /** @type {number | undefined} */ let height;
  /** @type {number | null | undefined} */ let duration;
  /** @type {string | null | undefined} */ let fileUrl;
  /** @type {string | null | undefined} */ let previewUrl;
  /** @type {string | null | undefined} */ let sampleUrl;
  /** @type {number | undefined} */ let sampleW;
  /** @type {number | undefined} */ let sampleH;
  if (p.files) {
    const f = p.files;
    md5 = f.meta?.md5; ext = f.meta?.ext; size = f.meta?.size; duration = f.meta?.duration;
    width = f.original?.width; height = f.original?.height; fileUrl = f.original?.url;
    previewUrl = f.preview?.webp || f.preview?.jpg || f.preview?.url;
    sampleUrl = f.sample?.webp || f.sample?.jpg || f.sample?.url;
    sampleW = f.sample?.width; sampleH = f.sample?.height;
  } else {
    md5 = p.file?.md5; ext = p.file?.ext; size = p.file?.size; duration = p.duration;
    width = p.file?.width; height = p.file?.height; fileUrl = p.file?.url;
    previewUrl = p.preview?.url; sampleUrl = p.sample?.url;
  }
  // Files only ever come from e621's own server; any other address in an answer is dropped,
  // so nothing is downloaded (or shown) from elsewhere.
  fileUrl = cdnUrl(fileUrl); previewUrl = cdnUrl(previewUrl); sampleUrl = cdnUrl(sampleUrl);
  // Older format: tags grouped by category. Current format: one flat list.
  /** @type {string[]} */
  let tags;
  /** @type {Record<string, string[]> | null} */
  let tagsByCat = null;
  if (Array.isArray(p.tags)) tags = p.tags.slice();
  else if (p.tags && typeof p.tags === 'object') {
    tagsByCat = p.tags;
    tags = Object.values(p.tags).flat();
  } else tags = [];
  const statsScore = p.stats?.score;
  // null-safe: either field may be missing or null in older or partial posts
  const score = (statsScore && typeof statsScore === 'object' ? statsScore.total : undefined) ?? (p.score && typeof p.score === 'object' ? p.score.total : undefined) ?? (typeof statsScore === 'number' ? statsScore : 0) ?? 0;
  return {
    id: p.id, md5, ext, size, width, height, duration,
    fileUrl, previewUrl, sampleUrl, sampleW, sampleH,
    rating: /** @type {Rating} */ (p.rating), score,
    favs: p.stats?.fav_count ?? p.fav_count ?? 0,
    comments: p.stats?.comment_count ?? p.comment_count ?? 0,
    tags, tagsByCat,
    pools: p.pools || [],
    parentId: p.relationships?.parent_id ?? null,
    children: p.relationships?.children || [],
    created: p.created_at,
    sources: p.sources || [],
    description: p.description || '',
    uploader: p.uploader_name || null,
    pending: !!p.flags?.pending,
    deleted: !!p.flags?.deleted,
    hasNotes: !!p.has_notes || (Array.isArray(p._notes) && p._notes.length > 0),
    // Notes kept with a saved post (savePosts writes them into _posts.json).
    ...(Array.isArray(p._notes) ? { notes: cleanNotes(p._notes) } : {}),
    // Only in answers to signed-in requests.
    ...(typeof p.is_favorited === 'boolean' ? { isFavorited: p.is_favorited } : {}),
  };
}

/**
 * The list in a response that is either a bare array or { [key]: array }.
 * @param {any} r
 * @param {string} key
 * @returns {any[]}
 */
const asList = (r, key) => Array.isArray(r) ? r : (r && Array.isArray(r[key]) ? r[key] : []);

/**
 * @template T
 * @param {T | null | undefined} x
 * @returns {x is T}
 */
const isPresent = (x) => x !== null && x !== undefined;

// ---------- endpoints ----------

/**
 * @param {ApiSearchOptions} [opts]
 * @returns {Promise<Post[]>}
 */
async function searchPosts({ tags = '', page, limit = 75, prio = 0, ttlMs = 3 * 60e3, fresh = false, maxTries = 4 } = {}) {
  // A favorites list cached before you favorited or unfavorited something is out of date.
  if (favsChangedAt && /(^|\s)-?fav:/i.test(tags)) ttlMs = Math.max(0, Math.min(ttlMs, Date.now() - favsChangedAt - 1));
  const r = await request('posts.json', { query: { tags: tags.trim(), page, limit }, prio, ttlMs, noCache: fresh === true, maxTries: Math.min(4, Math.max(1, Math.round(Number(maxTries)) || 4)) });
  if (!Array.isArray(r) && !Array.isArray(r?.posts)) throw new HttpError('e621 didn\'t send a post list', 0, r);
  return asList(r, 'posts').map((p) => normalizePost(p)).filter(isPresent).map(withOverride);
}

/**
 * @param {number} id
 * @returns {Promise<Post | null>}
 */
async function getPost(id) {
  const posts = await searchPosts({ tags: `id:${id}`, limit: 1, ttlMs: 30 * 60e3 });
  return posts[0] || null;
}

/**
 * Posts by id, in the order given; ids e621 doesn't return are left out.
 * @param {number[]} ids
 * @param {number} [prio]
 * @returns {Promise<Post[]>}
 * @param {number} [ttlMs]  how long the answer is cached
 */
async function getPostsByIds(ids, prio = 1, ttlMs = 30 * 60e3) {
  /** @type {Post[]} */
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    out.push(...await searchPosts({ tags: `id:${chunk.join(',')} status:any`, limit: 100, prio, ttlMs }));
  }
  const byId = new Map(out.map((p) => [p.id, p]));
  return ids.map((id) => byId.get(id)).filter(isPresent);
}

/** @param {number} id */
function getRawPost(id) { return rawPosts.get(id) || null; }

/** @type {Map<string, TagInfo>} */
const tagMem = new Map();
const TAG_MEM_MAX = 20000;
/** @param {string} n @param {TagInfo} info */
function rememberTag(n, info) {
  tagMem.delete(n);
  tagMem.set(n, info);
  if (tagMem.size > TAG_MEM_MAX) tagMem.delete(/** @type {string} */ (tagMem.keys().next().value)); // oldest first
}
/**
 * Tag categories the app already knows (memory or the cache, however old): no network.
 * @param {string[]} names
 * @returns {Promise<Record<string, TagInfo>>}
 */
async function cachedTagInfo(names) {
  /** @type {Record<string, TagInfo>} */
  const out = {};
  for (const n of new Set(names.filter(Boolean))) {
    const known = tagMem.get(n) || await cache.getApi('tag:' + n, Infinity);
    if (known) out[n] = known;
  }
  return out;
}

/**
 * Tag info (category, count, related tags) with a per-tag cache.
 * @param {string[]} names
 * @param {number} [prio]
 * @returns {Promise<Record<string, TagInfo>>}
 */
async function tagInfo(names, prio = 2) {
  const want = [...new Set(names.filter(Boolean))];
  /** @type {Record<string, TagInfo>} */
  const out = {};
  /** @type {string[]} */
  const missing = [];
  for (const n of want) {
    const known = tagMem.get(n);
    if (known) { out[n] = known; continue; }
    const hit = await cache.getApi('tag:' + n, 24 * 3600e3);
    if (hit !== undefined) { rememberTag(n, hit); out[n] = hit; } else missing.push(n);
  }
  // A name already being looked up (by another window part asking at the same moment)
  // waits for that answer instead of asking again.
  /** @type {Array<[string, Promise<TagInfo | undefined>]>} */
  const waits = [];
  /** @type {string[]} */
  const fresh = [];
  for (const n of missing) {
    const p = tagInflight.get(n);
    if (p) waits.push([n, p]); else fresh.push(n);
  }
  // Chunk by encoded length as well as count, to keep each URL well under server limits.
  /** @type {string[][]} */
  const chunks = [];
  /** @type {string[]} */
  let cur = [];
  let len = 0;
  for (const n of fresh) {
    const l = encodeURIComponent(n).length + 3;
    if (cur.length && (cur.length >= 250 || len + l > 3500)) { chunks.push(cur); cur = []; len = 0; }
    cur.push(n); len += l;
  }
  if (cur.length) chunks.push(cur);
  const jobs = chunks.map((chunk) => {
    const job = tagChunk(chunk, prio);
    /** @type {Map<string, Promise<TagInfo | undefined>>} */
    const mine = new Map();
    for (const n of chunk) { const p = job.then((m) => m[n], () => undefined); mine.set(n, p); tagInflight.set(n, p); }
    return job.finally(() => { for (const [n, p] of mine) if (tagInflight.get(n) === p) tagInflight.delete(n); });
  });
  for (const m of await Promise.all(jobs)) Object.assign(out, m);
  for (const [n, p] of waits) { const i = await p; if (i) out[n] = i; }
  return out;
}

/** @type {Map<string, Promise<TagInfo | undefined>>} */
const tagInflight = new Map();

/** @param {string[]} chunk @param {number} prio @returns {Promise<Record<string, TagInfo>>} */
async function tagChunk(chunk, prio) {
  const r = await request('tags.json', {
    query: { 'search[name]': chunk.join(','), limit: 320 }, prio, noCache: true,
  });
  /** @type {Map<string, any>} */
  const got = new Map(asList(r, 'tags').map((t) => [t.name, t]));
  /** @type {Record<string, TagInfo>} */
  const out = {};
  for (const n of chunk) {
    const t = got.get(n);
    /** @type {TagInfo} */
    const info = t
      ? { name: n, category: TAG_CATEGORIES[t.category] || 'general', count: t.post_count, related: parseRelated(t.related_tags) }
      : { name: n, category: 'general', count: 0, related: [] };
    rememberTag(n, info);
    out[n] = info;
    await cache.putApi('tag:' + n, info);
  }
  return out;
}

// A tag name as these lookups take it: no spaces, commas (the list separator) or wildcards.
const TAG_NAME_RE = /^[^\s,*]{1,100}$/;
/** @type {Map<string, string | null>} */
const aliasMem = new Map();
/**
 * What each name is an alias of on e621 (active aliases only), or null if it isn't one.
 * Cached for a day; looked up 100 names at a time.
 * @param {string[]} names
 * @param {number} [prio]
 * @returns {Promise<Record<string, string | null>>}
 */
async function aliases(names, prio = 2) {
  const want = [...new Set(names.map((n) => String(n).toLowerCase()).filter((n) => TAG_NAME_RE.test(n)))];
  /** @type {Record<string, string | null>} */
  const out = {};
  /** @type {string[]} */
  const missing = [];
  for (const n of want) {
    if (aliasMem.has(n)) { out[n] = /** @type {string | null} */ (aliasMem.get(n)); continue; }
    const hit = await cache.getApi('alias:' + n, 24 * 3600e3);
    if (hit !== undefined) { aliasMem.set(n, hit); out[n] = hit; } else missing.push(n);
  }
  for (let i = 0; i < missing.length; i += 100) {
    const chunk = missing.slice(i, i + 100);
    const r = await request('tag_aliases.json', {
      query: { 'search[antecedent_name]': chunk.join(','), 'search[status]': 'active', limit: 320 }, prio, noCache: true,
    });
    /** @type {Map<string, string>} */
    const got = new Map();
    for (const a of asList(r, 'tag_aliases')) if (a && typeof a.antecedent_name === 'string' && typeof a.consequent_name === 'string') got.set(a.antecedent_name, a.consequent_name);
    for (const n of chunk) {
      const to = got.get(n) || null;
      if (aliasMem.size > TAG_MEM_MAX) aliasMem.delete(/** @type {string} */ (aliasMem.keys().next().value));
      aliasMem.set(n, to);
      out[n] = to;
      await cache.putApi('alias:' + n, to);
    }
  }
  return out;
}

/** Edit distance (Levenshtein), stopping early past max. @param {string} a @param {string} b @param {number} max */
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Up to 5 existing tags close to a name with no posts ("Did you mean…"): tags starting with
 * its first 3 letters, ranked by edit distance, then post count.
 * @param {string} name
 * @returns {Promise<AutocompleteItem[]>}
 */
async function suggestTags(name) {
  const n = String(name).toLowerCase();
  if (n.length < 3 || !TAG_NAME_RE.test(n)) return [];
  const prefix = n.slice(0, 3).replace(/[*\\]/g, '');
  const r = await request('tags.json', {
    query: { 'search[name_matches]': prefix + '*', 'search[hide_empty]': 'true', 'search[order]': 'count', limit: 320 }, prio: 1, ttlMs: 24 * 3600e3,
  });
  const max = Math.max(2, Math.floor(n.length / 3));
  return asList(r, 'tags')
    .filter((t) => t && typeof t.name === 'string' && t.name !== n && t.post_count > 0)
    .map((t) => ({ t, d: editDistance(n, t.name, max) }))
    .filter((x) => x.d <= max)
    .sort((a, b) => a.d - b.d || b.t.post_count - a.t.post_count)
    .slice(0, 5)
    .map(({ t }) => /** @type {AutocompleteItem} */ ({ name: t.name, count: t.post_count, category: TAG_CATEGORIES[t.category] || 'general', alias: null }));
}

/**
 * e621 gives related tags as "name weight name weight ...".
 * @param {unknown} s
 * @returns {RelatedTag[]}
 */
function parseRelated(s) {
  if (!s || typeof s !== 'string') return [];
  const parts = s.trim().split(/\s+/);
  /** @type {RelatedTag[]} */
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ name: parts[i], weight: Number(parts[i + 1]) || 0 });
  return out;
}

/**
 * @param {string} q
 * @returns {Promise<AutocompleteItem[]>}
 */
async function autocomplete(q) {
  if (!q || q.length < 3) return [];
  const r = await request('tags/autocomplete.json', {
    query: { 'search[name_matches]': q, expiry: 7, limit: 12 }, prio: 0, ttlMs: 24 * 3600e3,
  });
  return asList(r, 'tags').map((t) => /** @type {AutocompleteItem} */ ({
    name: t.name, count: t.post_count, category: TAG_CATEGORIES[t.category] || 'general', alias: t.antecedent_name || null,
  }));
}

/**
 * @param {number[]} ids
 * @returns {Promise<Record<number, PoolInfo>>}
 */
async function pools(ids) {
  /** @type {Record<number, PoolInfo>} */
  const out = {};
  const want = [...new Set(ids)];
  for (let i = 0; i < want.length; i += 75) {
    const chunk = want.slice(i, i + 75);
    const r = await request('pools.json', { query: { 'search[id]': chunk.join(','), limit: 100 }, prio: 2, ttlMs: 60 * 60e3 });
    for (const p of asList(r, 'pools')) out[p.id] = poolInfo(p);
  }
  return out;
}

/**
 * @param {any} p a pool as the API returns it
 * @returns {PoolInfo}
 */
function poolInfo(p) {
  const order = (p.post_ids || (Array.isArray(p.posts) && typeof p.posts[0] === 'number' ? p.posts : [])) || [];
  return { id: p.id, name: String(p.name || '').replace(/_/g, ' '), count: p.post_count ?? order.length, order, category: p.category, description: typeof p.description === 'string' ? p.description : '' };
}

/**
 * Pools by id, pool URL, or part of the name.
 * @param {string} input
 * @returns {Promise<PoolInfo[]>}
 */
async function findPool(input) {
  let text = String(input).trim();
  const m = text.match(/\/pools\/(\d+)/);
  if (m) text = m[1];
  if (/^\d+$/.test(text)) {
    const r = await request('pools.json', { query: { 'search[id]': text, limit: 1 }, prio: 0, ttlMs: 30 * 60e3 });
    return asList(r, 'pools').map(poolInfo);
  }
  const r = await request('pools.json', { query: { 'search[name_matches]': `*${text.replace(/\s+/g, '_')}*`, limit: 30 }, prio: 0, ttlMs: 30 * 60e3 });
  return asList(r, 'pools').map(poolInfo);
}

/**
 * All posts of a pool, in pool order.
 * @param {number} poolId
 * @returns {Promise<PoolPosts>}
 */
async function poolPosts(poolId) {
  const [info] = await findPool(String(poolId));
  if (!info) throw new HttpError(`Pool #${poolId} wasn't found`, 404);
  const posts = await getPostsByIds(info.order, 0);
  return { pool: info, posts };
}

/**
 * A post set by id, URL, or short name.
 * @param {string} input
 * @returns {Promise<PostSetInfo | null>}
 */
async function findSet(input) {
  let text = String(input).trim();
  const m = text.match(/\/post_sets\/(\d+)/);
  if (m) text = m[1];
  const key = /^\d+$/.test(text) ? 'search[id]' : 'search[shortname]';
  const r = await request('post_sets.json', { query: { [key]: text, limit: 1 }, prio: 0, ttlMs: 30 * 60e3 });
  const s = asList(r, 'post_sets')[0];
  return s ? { id: s.id, name: s.name, shortname: s.shortname, count: s.post_count } : null;
}

/**
 * Artist pages whose name matches (e621's own search; callers check for the exact name).
 * Not cached here: main/artists.js keeps them.
 * @param {string} name @param {number} [prio]
 * @returns {Promise<any[]>}
 */
async function artistSearch(name, prio = 6) {
  // * is a wildcard there, and the exact name isn't always first: ask for a few.
  const r = await request('artists.json', { query: { 'search[name]': name.replace(/\*/g, ''), limit: 10 }, prio, noCache: true });
  return Array.isArray(r) ? r : [];
}

/**
 * Notes as the window needs them, checked (they may come from an edited file).
 * @param {unknown[]} list @returns {Note[]}
 */
function cleanNotes(list) {
  /** @type {Note[]} */
  const out = [];
  for (const n of list.slice(0, 200)) {
    const o = /** @type {any} */ (n);
    if (!o || typeof o !== 'object') continue;
    const num = (/** @type {unknown} */ v) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, n) : 0; };
    const body = String(o.body ?? '').slice(0, 5000);
    if (!body.trim() || num(o.width) <= 0 || num(o.height) <= 0) continue;
    out.push({ id: Number(o.id) || 0, x: num(o.x), y: num(o.y), width: num(o.width), height: num(o.height), body });
  }
  return out;
}

const NOTES_TTL = 24 * 3600e3;
/**
 * The active notes of posts (only ask for posts with has_notes). Asked in batches of 50
 * at the given priority, one post at a time if a batch is refused; kept a day.
 * @param {number[]} ids @param {number} [prio]
 * @returns {Promise<Record<number, Note[]>>}
 */
async function notesFor(ids, prio = 6) {
  /** @type {Record<number, Note[]>} */
  const out = {};
  /** @type {number[]} */
  const ask = [];
  for (const id of [...new Set(ids)].filter((x) => Number.isSafeInteger(x) && x > 0)) {
    const hit = await cache.getApi('notes:' + id, NOTES_TTL);
    if (Array.isArray(hit)) out[id] = hit; else ask.push(id);
  }
  /** @param {number[]} chunk */
  const one = async (chunk) => {
    const r = await request('notes.json', { query: { 'search[post_id]': chunk.join(','), 'search[is_active]': 'true', limit: 1000 }, prio, noCache: true, maxTries: 2 });
    /** @type {Map<number, unknown[]>} */
    const by = new Map(chunk.map((id) => [id, []]));
    for (const n of asList(r, 'notes')) { const l = by.get(Number(n?.post_id)); if (l && n?.is_active !== false) l.push(n); }
    for (const [id, l] of by) { const c = cleanNotes(l); out[id] = c; await cache.putApi('notes:' + id, c); }
  };
  for (let i = 0; i < ask.length; i += 50) {
    const chunk = ask.slice(i, i + 50);
    try { await one(chunk); } catch (e) {
      // Only a refused batch (a 4xx other than 429) is worth asking for one at a time;
      // no connection, rate limiting or a server error would fail the same way again.
      const st = e instanceof HttpError ? e.status : 0;
      const refused = st >= 400 && st < 500 && st !== 429;
      // Not reachable now: what was found so far is returned; the rest is asked again later.
      if (!refused) { if (Object.keys(out).length) break; throw e; }
      if (chunk.length === 1) continue;
      for (const id of chunk) { try { await one([id]); } catch { /* left out: shown as none */ } }
    }
  }
  return out;
}

/**
 * @param {string} md5
 * @returns {Promise<Post | null>}
 */
async function md5Lookup(md5) {
  const posts = await searchPosts({ tags: `md5:${md5} status:any`, limit: 1, ttlMs: 10 * 60e3 });
  return posts[0] || null;
}

// IQDB reverse image search. Lookups run one at a time, each at least 4 s after the last
// one finished, on top of the general queue (whose own wait can't shorten the gap).
/** @type {Promise<unknown>} */
let iqdbChain = Promise.resolve();
let nextIqdb = 0;
/**
 * @template T
 * @param {() => Promise<T>} run
 * @returns {Promise<T>}
 */
function inIqdbSlot(run) {
  const slot = iqdbChain.then(async () => {
    const wait = nextIqdb - Date.now();
    if (wait > 0) await sleep(wait);
    try { return await run(); } finally { nextIqdb = Date.now() + 4000; }
  });
  iqdbChain = slot.catch(() => { /* a failed lookup must not block the next one */ });
  return slot;
}

/**
 * @typedef {object} IqdbQuery
 * @property {string} [url]          a web image to look up, or
 * @property {Buffer} [buffer]       the image itself
 * @property {string} [filename]
 * @property {string} [mime]
 */

/**
 * IQDB reverse image search: similar posts, best match first.
 * @param {IqdbQuery} q
 * @returns {Promise<IqdbHit[]>}
 */
async function iqdb({ buffer, filename = 'upload.jpg', mime = 'image/jpeg', url }) {
  if (!url && !buffer) throw new Error('No image given');
  const r = await inIqdbSlot(() => {
    if (url) return request('iqdb_queries.json', { query: { url }, prio: 0, noCache: true, maxTries: 3 });
    const upload = () => {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(/** @type {Buffer} */ (buffer))], { type: mime }), filename);
      return callOnce(`${BASE}/iqdb_queries.json`, { method: 'POST', body: fd });
    };
    return withRetry(() => enqueue(0, upload), 3, (attempt) => 5000 * attempt);
  });
  /** @type {any[]} */
  const list = asList(r, 'posts');
  /** @type {Array<{ postId: number, score: number, post: Post | null }>} */
  const hits = [];
  for (const h of list) {
    const rawPost = h.post?.posts || h.post || null;
    const post = rawPost && rawPost.id !== undefined ? normalizePost(rawPost) : null;
    hits.push({ postId: h.post_id ?? post?.id, score: h.score, post });
  }
  const need = hits.filter((h) => !h.post && h.postId).map((h) => h.postId);
  if (need.length) {
    const got = await getPostsByIds(need, 0);
    const map = new Map(got.map((p) => [p.id, p]));
    for (const h of hits) if (!h.post) h.post = map.get(h.postId) || null;
  }
  return hits.filter(/** @returns {h is IqdbHit} */ (h) => h.post !== null).sort((a, b) => b.score - a.score);
}

// ---------- writes: favorites and votes (act on the user's account) ----------

let favsChangedAt = 0;

/**
 * What your writes changed, laid over posts from the cache for a while, so a list fetched
 * before a favorite or vote doesn't show the old state. @type {Map<number, { at: number, isFavorited?: boolean, favs?: number, score?: number }>}
 */
const overrides = new Map();
const OVERRIDE_MS = 30 * 60e3;
/** @param {number} id @param {{ isFavorited?: boolean, favs?: number, score?: number }} o */
function override(id, o) {
  overrides.set(id, { ...overrides.get(id), ...o, at: Date.now() });
  if (overrides.size > 2000) overrides.delete(/** @type {number} */ (overrides.keys().next().value));
}
/** @param {Post} p @returns {Post} */
function withOverride(p) {
  const o = overrides.get(p.id);
  if (!o) return p;
  if (Date.now() - o.at > OVERRIDE_MS) { overrides.delete(p.id); return p; }
  return { ...p, ...(o.isFavorited !== undefined ? { isFavorited: o.isFavorited } : {}), ...(o.favs !== undefined ? { favs: o.favs } : {}), ...(o.score !== undefined ? { score: o.score } : {}) };
}
/** One write per post at a time. @type {Set<string>} */
const writing = new Set();

/**
 * A write to e621: never cached, retried only when e621 says to slow down (429).
 * @param {string} path @param {string} method @param {Record<string, string> | null} form
 */
async function write(path, method, form) {
  if (!authHeader()) throw new HttpError('Sign in first: add your username and API key in Settings.', 401);
  const body = form ? new URLSearchParams(form) : undefined;
  const url = `${BASE}/${path}`;
  return retry(() => enqueue(0, () => callOnce(url, { method, body, headers: body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : undefined })), 3,
    () => 5000, undefined, (e) => e instanceof HttpError && e.status === 429); // the queue also waits out the 429 pause
}

/** @param {number} id @param {string} what @param {() => Promise<any>} fn */
async function once(id, what, fn) {
  const k = `${what}:${id}`;
  if (writing.has(k)) throw new HttpError('Still working on the last change to this post.', 409);
  writing.add(k);
  try { return await fn(); } finally { writing.delete(k); }
}

/**
 * Favorites or unfavorites a post. @param {number} id @param {boolean} on
 * @returns {Promise<{ favorited: boolean, favs: number | null }>}
 */
async function setFavorite(id, on) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Bad post id');
  return once(id, 'fav', async () => {
    /** @type {any} */
    let r;
    try {
      r = on ? await write('favorites.json', 'POST', { post_id: String(id) }) : await write(`favorites/${id}.json`, 'DELETE', null);
    } catch (e) {
      // Already in the state asked for: e621 says so with 422 "already favorited" or 404.
      // Other 422s (the favorites limit, a bad post) are real failures.
      const err = /** @type {any} */ (e);
      const already = on ? err.status === 422 && /already/i.test(`${err.message} ${JSON.stringify(err.body ?? '')}`) : err.status === 404;
      if (!already) throw e;
    }
    favsChangedAt = Date.now();
    const p = r && (r.post || r);
    const favs = p && typeof p === 'object' ? (p.stats?.fav_count ?? p.fav_count ?? null) : null;
    override(id, { isFavorited: on, ...(typeof favs === 'number' ? { favs } : {}) });
    return { favorited: on, favs: typeof favs === 'number' ? favs : null };
  });
}

/**
 * Votes a post up (1) or down (-1); voting the same way again takes the vote back.
 * @param {number} id @param {1 | -1} score
 * @returns {Promise<{ score: number | null, up: number | null, down: number | null, ourScore: number }>}
 */
async function vote(id, score) {
  if (!Number.isSafeInteger(id) || id <= 0 || (score !== 1 && score !== -1)) throw new Error('Bad vote');
  return once(id, 'vote', async () => {
    const r = await write(`posts/${id}/votes.json`, 'POST', { score: String(score), no_unvote: 'false' });
    const num = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const out = { score: num(r?.score), up: num(r?.up), down: num(r?.down), ourScore: num(r?.our_score) ?? 0 };
    if (out.score !== null) override(id, { score: out.score });
    return out;
  });
}

module.exports = {
  setFavorite, vote,
  searchPosts, getPost, getPostsByIds, getRawPost, normalizePost,
  notesFor, cleanNotes, artistSearch, cachedTagInfo, tagInfo, autocomplete, aliases, suggestTags, editDistance, pools, findPool, poolPosts, findSet, md5Lookup, iqdb,
  userAgent, onStatus, TAG_CATEGORIES,
};
