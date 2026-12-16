'use strict';
// e621 API client.
// Every JSON call goes through one queue that waits at least settings.requestIntervalMs
// (1 s by default) between requests, retries 429 / 5xx with backoff, and checks the
// local cache first. IQDB has its own, slower spacing.

const settings = require('./settings');
const cache = require('./cache');
const pkg = require('../package.json');

const BASE = 'https://e621.net';
const RETRYABLE = new Set([429, 500, 502, 503, 504, 520, 521, 522, 524]);

const TAG_CATEGORIES = { 0: 'general', 1: 'artist', 2: 'contributor', 3: 'copyright', 4: 'character', 5: 'species', 6: 'invalid', 7: 'meta', 8: 'lore' };

function userAgent() {
  const u = settings.get().username;
  return `e6-desktop/${pkg.version} (${u ? `by ${u} on e621` : 'anonymous desktop client'})`;
}

function authHeader() {
  const { username, apiKey } = settings.get();
  if (username && apiKey) return 'Basic ' + Buffer.from(`${username}:${apiKey}`).toString('base64');
  return null;
}

// ---------- the request queue ----------

const queue = [];            // { prio, run, resolve, reject }
let busy = false;
let lastCall = 0;
let pausedUntil = 0;
let listeners = [];
const inflight = new Map();  // url -> promise, so identical calls share one request

function emitStatus() {
  const s = { queued: queue.length, busy, pausedUntil };
  for (const l of listeners) { try { l(s); } catch { } }
}
function onStatus(fn) { listeners.push(fn); }

function enqueue(prio, run) {
  return new Promise((resolve, reject) => {
    queue.push({ prio, run, resolve, reject, t: Date.now() });
    queue.sort((a, b) => a.prio - b.prio || a.t - b.t);
    emitStatus();
    pump();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const wait = Math.max(lastCall + settings.get().requestIntervalMs, pausedUntil) - Date.now();
      if (wait > 0) await sleep(wait);
      const job = queue.shift();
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

class ApiError extends Error {
  constructor(msg, status, body) { super(msg); this.status = status; this.body = body; }
}

async function rawFetch(url, init = {}) {
  const headers = { 'User-Agent': userAgent(), Accept: 'application/json', ...(init.headers || {}) };
  const auth = authHeader();
  if (auth) headers.Authorization = auth;
  return fetch(url, { ...init, headers });
}

// One attempt inside the queue; retries go back through the queue so spacing holds.
async function callOnce(url, init) {
  let res;
  try { res = await rawFetch(url, init); }
  catch (e) { throw new ApiError(`Network error: ${e.message}`, 0); }
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) {
    const msg = (body && (body.message || body.reason)) || `HTTP ${res.status}`;
    throw new ApiError(msg, res.status, body);
  }
  return body;
}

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
    for (let attempt = 1; ; attempt++) {
      try {
        const out = await enqueue(prio, () => callOnce(url, { method, body }));
        if (cacheable) await cache.putApi(cacheKey, out);
        return out;
      } catch (e) {
        const retry = (e.status === 0 || RETRYABLE.has(e.status)) && attempt < maxTries;
        if (!retry) throw e;
        const backoff = 2000 * 2 ** (attempt - 1);
        if (e.status === 429) pausedUntil = Date.now() + backoff;
        await sleep(backoff);
      }
    }
  })();
  if (cacheable) {
    inflight.set(cacheKey, p);
    p.finally(() => inflight.delete(cacheKey)).catch(() => { });
  }
  return p;
}

// ---------- post normalisation (handles both the current and older post formats) ----------

const rawPosts = new Map(); // id -> raw post, kept so saves write the same JSON the API gave
function remember(raw) {
  rawPosts.set(raw.id, raw);
  if (rawPosts.size > 20000) rawPosts.delete(rawPosts.keys().next().value);
}

// remember: keep the raw post so a later save writes exactly what the API returned.
// Posts read back from local _posts.json files pass remember: false so they never
// push live API posts out of that map.
function normalizePost(p, { remember: keep = true } = {}) {
  if (!p || typeof p !== 'object' || p.id === undefined) return null;
  if (keep) remember(p);
  let md5, ext, size, width, height, duration, fileUrl, previewUrl, sampleUrl, sampleW, sampleH;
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
  // Older format: tags grouped by category. Current format: one flat list.
  let tags, tagsByCat = null;
  if (Array.isArray(p.tags)) tags = p.tags.slice();
  else if (p.tags && typeof p.tags === 'object') {
    tagsByCat = p.tags;
    tags = Object.values(p.tags).flat();
  } else tags = [];
  const score = typeof p.stats?.score === 'object' ? p.stats.score.total : (p.score?.total ?? p.stats?.score ?? 0);
  return {
    id: p.id, md5, ext, size, width, height, duration,
    fileUrl, previewUrl, sampleUrl, sampleW, sampleH,
    rating: p.rating, score,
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
  };
}

const asList = (r, key) => Array.isArray(r) ? r : (r && Array.isArray(r[key]) ? r[key] : []);

// ---------- endpoints ----------

async function searchPosts({ tags = '', page, limit = 75, prio = 0, ttlMs = 3 * 60e3 } = {}) {
  const r = await request('posts.json', { query: { tags: tags.trim(), page, limit }, prio, ttlMs });
  if (!Array.isArray(r) && !Array.isArray(r?.posts)) throw new ApiError('e621 did not return a post list', 0, r);
  return asList(r, 'posts').map((p) => normalizePost(p)).filter(Boolean);
}

async function getPost(id) {
  const posts = await searchPosts({ tags: `id:${id}`, limit: 1, ttlMs: 30 * 60e3 });
  return posts[0] || null;
}

async function getPostsByIds(ids, prio = 1) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    out.push(...await searchPosts({ tags: `id:${chunk.join(',')} status:any`, limit: 100, prio, ttlMs: 30 * 60e3 }));
  }
  const byId = new Map(out.map((p) => [p.id, p]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

function getRawPost(id) { return rawPosts.get(id) || null; }

// Tag info (category, count, related tags) with a per-tag cache.
const tagMem = new Map();
async function tagInfo(names, prio = 2) {
  const want = [...new Set(names.filter(Boolean))];
  const out = {};
  const missing = [];
  for (const n of want) {
    if (tagMem.has(n)) { out[n] = tagMem.get(n); continue; }
    const hit = await cache.getApi('tag:' + n, 24 * 3600e3);
    if (hit !== undefined) { tagMem.set(n, hit); out[n] = hit; } else missing.push(n);
  }
  // Chunk by encoded length as well as count, to keep each URL well under server limits.
  const chunks = [];
  let cur = [], len = 0;
  for (const n of missing) {
    const l = encodeURIComponent(n).length + 3;
    if (cur.length && (cur.length >= 250 || len + l > 3500)) { chunks.push(cur); cur = []; len = 0; }
    cur.push(n); len += l;
  }
  if (cur.length) chunks.push(cur);
  for (const chunk of chunks) {
    const r = await request('tags.json', {
      query: { 'search[name]': chunk.join(','), limit: 320 }, prio, noCache: true,
    });
    const got = new Map(asList(r, 'tags').map((t) => [t.name, t]));
    for (const n of chunk) {
      const t = got.get(n);
      const info = t
        ? { name: n, category: TAG_CATEGORIES[t.category] || 'general', count: t.post_count, related: parseRelated(t.related_tags) }
        : { name: n, category: 'general', count: 0, related: [] };
      tagMem.set(n, info);
      out[n] = info;
      await cache.putApi('tag:' + n, info);
    }
  }
  return out;
}

function parseRelated(s) {
  if (!s || typeof s !== 'string') return [];
  const parts = s.trim().split(/\s+/);
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ name: parts[i], weight: Number(parts[i + 1]) || 0 });
  return out;
}

async function autocomplete(q) {
  if (!q || q.length < 3) return [];
  const r = await request('tags/autocomplete.json', {
    query: { 'search[name_matches]': q, expiry: 7, limit: 12 }, prio: 0, ttlMs: 24 * 3600e3,
  });
  return asList(r, 'tags').map((t) => ({
    name: t.name, count: t.post_count, category: TAG_CATEGORIES[t.category] || 'general', alias: t.antecedent_name || null,
  }));
}

async function pools(ids) {
  const out = {};
  const want = [...new Set(ids)];
  for (let i = 0; i < want.length; i += 75) {
    const chunk = want.slice(i, i + 75);
    const r = await request('pools.json', { query: { 'search[id]': chunk.join(','), limit: 100 }, prio: 2, ttlMs: 60 * 60e3 });
    for (const p of asList(r, 'pools')) out[p.id] = poolInfo(p);
  }
  return out;
}

function poolInfo(p) {
  const order = (p.post_ids || (Array.isArray(p.posts) && typeof p.posts[0] === 'number' ? p.posts : [])) || [];
  return { id: p.id, name: String(p.name || '').replace(/_/g, ' '), count: p.post_count ?? order.length, order, category: p.category };
}

async function findPool(text) {
  text = String(text).trim();
  const m = text.match(/\/pools\/(\d+)/);
  if (m) text = m[1];
  if (/^\d+$/.test(text)) {
    const r = await request('pools.json', { query: { 'search[id]': text, limit: 1 }, prio: 0, ttlMs: 30 * 60e3 });
    return asList(r, 'pools').map(poolInfo);
  }
  const r = await request('pools.json', { query: { 'search[name_matches]': `*${text.replace(/\s+/g, '_')}*`, limit: 30 }, prio: 0, ttlMs: 30 * 60e3 });
  return asList(r, 'pools').map(poolInfo);
}

// All posts of a pool, in pool order.
async function poolPosts(poolId) {
  const [info] = await findPool(String(poolId));
  if (!info) throw new ApiError(`Pool ${poolId} not found`, 404);
  const posts = await getPostsByIds(info.order, 0);
  return { pool: info, posts };
}

async function findSet(text) {
  text = String(text).trim();
  const m = text.match(/\/post_sets\/(\d+)/);
  if (m) text = m[1];
  const key = /^\d+$/.test(text) ? 'search[id]' : 'search[shortname]';
  const r = await request('post_sets.json', { query: { [key]: text, limit: 1 }, prio: 0, ttlMs: 30 * 60e3 });
  const s = asList(r, 'post_sets')[0];
  return s ? { id: s.id, name: s.name, shortname: s.shortname, count: s.post_count } : null;
}

async function md5Lookup(md5) {
  const posts = await searchPosts({ tags: `md5:${md5} status:any`, limit: 1, ttlMs: 10 * 60e3 });
  return posts[0] || null;
}

// IQDB reverse image search. Calls run one at a time, at least 4 s apart, on top of
// the general queue; each one reserves its slot before waiting.
let iqdbChain = Promise.resolve();
let nextIqdb = 0;
function iqdbSlot() {
  const slot = iqdbChain.then(async () => {
    const wait = nextIqdb - Date.now();
    if (wait > 0) await sleep(wait);
    nextIqdb = Date.now() + 4000;
  });
  iqdbChain = slot.catch(() => {});
  return slot;
}

async function iqdb({ buffer, filename = 'upload.jpg', mime = 'image/jpeg', url }) {
  await iqdbSlot();
  let r;
  if (url) {
    r = await request('iqdb_queries.json', { query: { url }, prio: 0, noCache: true, maxTries: 3 });
  } else {
    const run = async () => {
      const fd = new FormData();
      fd.append('file', new Blob([buffer], { type: mime }), filename);
      return callOnce(`${BASE}/iqdb_queries.json`, { method: 'POST', body: fd });
    };
    for (let attempt = 1; ; attempt++) {
      try { r = await enqueue(0, run); break; } catch (e) {
        if (!(e.status === 0 || RETRYABLE.has(e.status)) || attempt >= 3) throw e;
        const backoff = 5000 * attempt;
        if (e.status === 429) pausedUntil = Date.now() + backoff;
        await sleep(backoff);
      }
    }
  }
  const list = Array.isArray(r) ? r : (r && Array.isArray(r.posts) ? r.posts : []);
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
  return hits.filter((h) => h.post).sort((a, b) => b.score - a.score);
}

module.exports = {
  searchPosts, getPost, getPostsByIds, getRawPost, normalizePost,
  tagInfo, autocomplete, pools, findPool, poolPosts, findSet, md5Lookup, iqdb,
  userAgent, onStatus, TAG_CATEGORIES,
};
