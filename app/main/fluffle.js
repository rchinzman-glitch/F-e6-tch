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
const userAgent = () => `F-e6-tch/${pkg.version} (desktop app)`;

let lastCall = 0;
let busy = false;

/**
 * Shrinks a picture so its shortest side is 256 px (never enlarges), as PNG.
 * @param {Buffer} buf  a picture Electron can decode (the window sends PNG)
 * @returns {Buffer}
 */
function prepare(buf) {
  const img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) throw new Error('This picture could not be read');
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
    throw new HttpError(transient(res.status) ? `Fluffle is having trouble (${msg}). Try again later.` : `Fluffle: ${msg}`, res.status);
  }
}

/** @param {unknown} u @returns {string | null} */
function httpUrl(u) {
  if (typeof u !== 'string') return null;
  try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; }
}

/**
 * Fluffle's own thumbnail as a data: URL (the window only shows local pictures). Only from
 * Fluffle's hosts, https, small.
 * @param {unknown} u
 * @returns {Promise<string | null>}
 */
async function thumb(u) {
  const url = httpUrl(u);
  if (!url) return null;
  const x = new URL(url);
  if (x.protocol !== 'https:' || !(x.hostname === 'fluffle.xyz' || x.hostname.endsWith('.fluffle.xyz'))) return null;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': userAgent() }, signal: AbortSignal.timeout(15000) });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!res.ok || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > THUMB_MAX) return null;
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch { return null; }
}

/**
 * Searches Fluffle with a picture.
 * @param {Buffer} buf
 * @returns {Promise<FluffleHit[]>}
 */
async function search(buf) {
  const s = settings.get();
  if (!s.fluffleEnabled) throw new Error('Fluffle is off. Turn it on in Settings → Reverse search.');
  if (busy) throw new Error('A Fluffle search is already running.');
  busy = true;
  try {
    const wait = lastCall + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const png = prepare(buf);
    if (png.length > MAX_UPLOAD) throw new Error('This picture is too large for Fluffle');
    const body = await post(png);
    const raw = body && Array.isArray(body.results) ? body.results : [];
    /** @type {FluffleHit[]} */
    const hits = [];
    for (const r of raw) {
      if (!r || typeof r !== 'object') continue;
      const url = httpUrl(r.url);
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
        thumbUrl: r.thumbnail && typeof r.thumbnail === 'object' ? r.thumbnail.url : null,
        postId: m ? Number(m[1]) : null,
        post: null,
      });
    }
    // e621 results come back as posts (one batched lookup); the rest get Fluffle's thumbnail.
    const ids = [...new Set(hits.map((h) => h.postId).filter((x) => x !== null))];
    if (ids.length) {
      const got = await api.getPostsByIds(/** @type {number[]} */ (ids), 0).catch(() => []);
      const byId = new Map(got.map((p) => [p.id, p]));
      for (const h of hits) if (h.postId !== null) h.post = byId.get(h.postId) || null;
    }
    await Promise.all(hits.filter((h) => !h.post).map(async (h) => { h.thumb = await thumb(h.thumbUrl); }));
    for (const h of hits) delete h.thumbUrl;
    return hits;
  } finally { busy = false; }
}

module.exports = { search, prepare, userAgent };
