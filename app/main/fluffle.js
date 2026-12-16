'use strict';
// Fluffle (fluffle.xyz): reverse image search across furry art sites, as a second opinion
// next to e621's IQDB. Off until the user turns it on in Settings, because the picture
// leaves the computer for a service that isn't e621.
//
// API: POST https://api.fluffle.xyz/exact-search-by-file, multipart File + Limit
// (fluffle.readme.io). The picture is shrunk first so its shortest side is 256 px (as
// Fluffle asks), as PNG so transparency survives. At most one search every 5 s, only when
// the user asks; 502/503/504/52x are retried twice, 10 s apart. Never sends e621 login
// details: Fluffle gets its own plain request.

const { nativeImage } = require('electron');
const api = require('./api');
const settings = require('./settings');
const pkg = require('../package.json');
const { HttpError, sleep, errorMessage } = require('./util');

const ENDPOINT = 'https://api.fluffle.xyz/exact-search-by-file';
const LIMIT = 16;
const MIN_GAP_MS = 5000;
const RETRY_WAIT_MS = 10000;
const MAX_RETRIES = 2;
const MAX_UPLOAD = 4 * 1024 * 1024; // Fluffle's own cap
const THUMB_MAX = 300 * 1024;

/** Identifies the app; nothing about the user. */
const userAgent = () => `F-e6-tch/${pkg.version} (desktop app; https://github.com/rchinzman-glitch/F-e6-tch)`;

let lastCall = 0;
/** Searches run one after another: a second one waits its turn. @type {Promise<unknown>} */
let chain = Promise.resolve();
let waiting = 0;
const MAX_SIDE = 8000;

/**
 * Shrinks a picture so its shortest side is 256 px (never enlarges), as PNG.
 * @param {Buffer} buf  a PNG (the window sends PNG); its size is checked before decoding
 * @returns {Buffer}
 */
function prepare(buf) {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error('The picture for Fluffle must be a PNG');
  const w = buf.readUInt32BE(16), hgt = buf.readUInt32BE(20);
  if (!w || !hgt || w > MAX_SIDE || hgt > MAX_SIDE) throw new Error('This picture is too large to send to Fluffle');
  const img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) throw new Error('This picture couldn\'t be read');
  const { width, height } = img.getSize();
  const short = Math.min(width, height);
  if (short <= 256) return img.toPNG();
  const k = 256 / short;
  return img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: 'best' }).toPNG();
}

/** @param {number} status */
const transient = (status) => status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 529);

/**
 * @param {Buffer} png
 * @returns {Promise<any>}
 */
async function post(png) {
  for (let attempt = 0; ; attempt++) {
    const fd = new FormData();
    fd.append('File', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'lookup.png');
    fd.append('Limit', String(LIMIT));
    /** @type {Response} */
    let res;
    try {
      res = await fetch(ENDPOINT, { method: 'POST', body: fd, headers: { 'User-Agent': userAgent(), Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
    } catch (e) {
      throw new HttpError(`Couldn't reach Fluffle: ${errorMessage(e)}`, 0);
    }
    const text = await res.text();
    /** @type {any} */
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* behind Cloudflare, errors can be HTML */ }
    if (res.ok) return body;
    if (transient(res.status) && attempt < MAX_RETRIES) { await sleep(RETRY_WAIT_MS); continue; }
    if (res.status === 429) throw new HttpError('Fluffle is busy right now. Try again in a minute.', 429);
    const msg = body && Array.isArray(body.errors) && body.errors[0] && typeof body.errors[0].message === 'string' ? body.errors[0].message : `HTTP ${res.status}`;
    throw new HttpError(transient(res.status) ? `Fluffle is having trouble (${msg}). Try again later.` : `Fluffle couldn't search this picture: ${msg}`, res.status);
  }
}

/** Only https links are kept (results open in the browser). @param {unknown} u @returns {string | null} */
function httpsUrl(u) {
  if (typeof u !== 'string') return null;
  try { const x = new URL(u); return x.protocol === 'https:' ? x.toString() : null; } catch { return null; }
}

/**
 * Fluffle's own thumbnail as a data: URL (the window only shows local pictures). Only from
 * Fluffle's hosts, https, small.
 * @param {unknown} u
 * @returns {Promise<string | null>}
 */
async function thumb(u) {
  const url = httpsUrl(u);
  if (!url) return null;
  const x = new URL(url);
  if (!(x.hostname === 'fluffle.xyz' || x.hostname.endsWith('.fluffle.xyz'))) return null;
  try {
    // No redirects: a redirect could lead off Fluffle's hosts.
    const res = await fetch(url, { headers: { 'User-Agent': userAgent() }, redirect: 'error', signal: AbortSignal.timeout(15000) });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!res.ok || !res.body || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return null;
    if (Number(res.headers.get('content-length')) > THUMB_MAX) { res.body.cancel().catch(() => { /* gone */ }); return null; }
    // Read with a cap, in case the length isn't given or is wrong.
    /** @type {Buffer[]} */
    const parts = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > THUMB_MAX) { reader.cancel().catch(() => { /* gone */ }); return null; }
      parts.push(Buffer.from(value));
    }
    return `data:${type};base64,${Buffer.concat(parts).toString('base64')}`;
  } catch { return null; }
}

/**
 * Searches Fluffle with a picture.
 * @param {Buffer} buf
 * @returns {Promise<FluffleHit[]>}
 */
function search(buf) {
  if (!settings.get().fluffleEnabled) return Promise.reject(new Error('Fluffle is off. Turn it on in Settings → Reverse search.'));
  if (waiting >= 2) return Promise.reject(new Error('Two Fluffle searches are already waiting. Try again in a moment.'));
  waiting++;
  const run = chain.then(() => searchNow(buf)).finally(() => { waiting--; });
  chain = run.catch(() => { /* the next one runs anyway */ });
  return run;
}

/** @param {Buffer} buf @returns {Promise<FluffleHit[]>} */
async function searchNow(buf) {
  const s = settings.get();
  if (!s.fluffleEnabled) throw new Error('Fluffle is off. Turn it on in Settings → Reverse search.');
  {
    const wait = lastCall + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const png = prepare(buf);
    if (png.length > MAX_UPLOAD) throw new Error('This picture is too large for Fluffle');
    const body = await post(png);
    const raw = body && Array.isArray(body.results) ? body.results : [];
    /** @type {FluffleHit[]} */
    const hits = [];
    /** @type {Map<FluffleHit, unknown>} */
    const thumbUrls = new Map();
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      const url = httpsUrl(r.url);
      if (!url) continue;
      const isSfw = r.isSfw === true;
      // Twitter and other sites that don't say count as not safe for work (Fluffle's rule).
      if (!isSfw && !s.fluffleNsfw) continue;
      const m = /^https?:\/\/(?:www\.)?e621\.net\/posts\/(\d+)/i.exec(url);
      hits.push({
        platform: typeof r.platform === 'string' && r.platform.trim() ? r.platform.trim().slice(0, 40) : 'unknown site',
        url,
        match: r.match === 'exact' || r.match === 'probable' || r.match === 'unlikely' ? r.match : 'unlikely',
        distance: Number.isFinite(Number(r.distance)) ? Number(r.distance) : null,
        isSfw,
        authors: Array.isArray(r.authors) ? r.authors.map((/** @type {any} */ a) => (a && typeof a.name === 'string' ? a.name.trim().slice(0, 80) : '')).filter(Boolean).slice(0, 5) : [],
        thumb: null,
        postId: m ? Number(m[1]) : null,
        post: null,
      });
      thumbUrls.set(hits[hits.length - 1], r.thumbnail && typeof r.thumbnail === 'object' ? r.thumbnail.url : null);
    }
    // e621 results come back as posts (one batched lookup); the rest get Fluffle's thumbnail.
    const ids = [...new Set(hits.map((h) => h.postId).filter((x) => x !== null))];
    if (ids.length) {
      const got = await api.getPostsByIds(/** @type {number[]} */ (ids), 0).catch(() => []);
      const byId = new Map(got.map((p) => [p.id, p]));
      for (const h of hits) if (h.postId !== null) h.post = byId.get(h.postId) || null;
    }
    await Promise.all(hits.filter((h) => !h.post).map(async (h) => { h.thumb = await thumb(thumbUrls.get(h)); }));
    // Best first: exact, probable, unlikely.
    const rank = { exact: 0, probable: 1, unlikely: 2 };
    return hits.sort((a, b) => rank[a.match] - rank[b.match]);
  }
}

module.exports = { search, prepare, userAgent };
