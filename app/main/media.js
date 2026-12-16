'use strict';
// e6media:// protocol, used for every image and video in the UI.
//   e6media://cdn/<path>   -> https://static1.e621.net/<path>, through the 24h media cache
//   e6media://post/<id>    -> a post saved in the offline library (loose file or inside a zip)
//   e6media://pick/<token> -> a file the user picked or dropped for reverse search
// Files already in the library are served from disk instead of the network.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { Readable } = require('stream');
const { protocol } = require('electron');
const cache = require('./cache');
const settings = require('./settings');
const library = require('./library');
const api = require('./api');
const { mimeOf, isVideoExt, Semaphore } = require('./util');

const CDN = 'https://static1.e621.net';
const gate = new Semaphore(3);
const pending = new Map(); // url -> Promise<file>

// Files picked for reverse search: token -> path. Only the last few are kept.
const picks = new Map();
function registerPick(file) {
  const token = require('crypto').randomBytes(12).toString('hex');
  picks.set(token, file);
  while (picks.size > 8) picks.delete(picks.keys().next().value);
  return token;
}
function pickedFile(token) { return picks.get(String(token)) || null; }

function registerScheme() {
  protocol.registerSchemesAsPrivileged([{
    scheme: 'e6media',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: false },
  }]);
}

async function serveFile(file, req, type, extra = {}) {
  const st = await fsp.stat(file);
  const range = req.headers.get('range');
  const headers = { 'Content-Type': type || mimeOf(path.extname(file)), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ...extra };
  const m = range && range.match(/bytes=(\d*)-(\d*)/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : st.size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : st.size - 1;
    start = Math.max(0, start); end = Math.min(end, st.size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
      status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': String(end - start + 1) },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...headers, 'Content-Length': String(st.size) } });
}

async function fetchToCache(url) {
  if (pending.has(url)) return pending.get(url);
  const p = (async () => {
    const hit = await cache.freshMedia(url);
    if (hit) return hit.file;
    gate.setLimit(Math.max(1, Math.min(6, settings.get().mediaConcurrency || 3)));
    await gate.acquire();
    try {
      for (let attempt = 1; ; attempt++) {
        const res = await fetch(url, { headers: { 'User-Agent': api.userAgent() } });
        if (res.ok) return await cache.putMedia(url, Buffer.from(await res.arrayBuffer()));
        if (![429, 500, 502, 503, 504].includes(res.status) || attempt >= 3) throw new Error(`HTTP ${res.status}`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    } finally { gate.release(); }
  })();
  pending.set(url, p);
  try { return await p; } finally { pending.delete(url); }
}

function md5FromCdnPath(p) {
  const m = p.match(/([0-9a-f]{32})\.[a-z0-9]+$/i);
  return m ? m[1].toLowerCase() : null;
}

async function serveSaved(rec, req) {
  if (rec.file) {
    try { return await serveFile(rec.file, req); } catch { /* moved or removed */ }
  }
  if (rec.zip) {
    // Unpacked once into the media cache (24 h like everything else there), then served
    // from that file, so video seeking (Range) works and repeat requests cost nothing.
    const key = `archive:${rec.zip}|${rec.entry}`;
    let file = (await cache.freshMedia(key))?.file;
    if (!file) {
      const { readZipEntry } = require('./compact');
      let buf = await readZipEntry(rec.zip, rec.entry);
      if (/\.jxl$/i.test(rec.entry)) buf = await require('./jxl').decode(buf); // stored as lossless JPEG XL
      file = await cache.putMedia(key, buf);
    }
    return serveFile(file, req, mimeOf(rec.ext));
  }
  return null;
}

async function handle(req) {
  try {
    const u = new URL(req.url);
    if (u.host === 'post') {
      const rec = library.lookupId(Number(u.pathname.slice(1)));
      const r = rec && await serveSaved(rec, req);
      return r || new Response('not saved', { status: 404 });
    }
    if (u.host === 'pick') {
      const file = pickedFile(u.pathname.slice(1));
      // CORS header so the page can draw it on a canvas (to make the IQDB JPEG).
      return file ? serveFile(file, req, null, { 'Access-Control-Allow-Origin': '*' }) : new Response('gone', { status: 404 });
    }
    if (u.host !== 'cdn') return new Response('bad host', { status: 400 });
    const remote = CDN + u.pathname;

    // Originals we already have offline come from disk.
    const isOriginal = !/\/data\/(preview|sample|crop)\//.test(u.pathname);
    if (isOriginal) {
      const md5 = md5FromCdnPath(u.pathname);
      const rec = md5 && library.lookupMd5(md5);
      if (rec) { const r = await serveSaved(rec, req); if (r) return r; }
    }

    const hit = await cache.freshMedia(remote);
    if (hit) return serveFile(hit.file, req);

    // Video streams straight through (with Range) so playback can start at once.
    if (isVideoExt(path.extname(u.pathname))) {
      const headers = { 'User-Agent': api.userAgent() };
      const range = req.headers.get('range');
      if (range) headers.Range = range;
      const res = await fetch(remote, { headers, signal: req.signal }); // stops when the player goes away
      const out = new Headers();
      for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const v = res.headers.get(k); if (v) out.set(k, v);
      }
      return new Response(res.body, { status: res.status, headers: out });
    }

    const file = await fetchToCache(remote);
    return serveFile(file, req);
  } catch (e) {
    return new Response(String(e.message || e), { status: 502 });
  }
}

function install() {
  protocol.handle('e6media', handle);
}

module.exports = { registerScheme, install, registerPick, pickedFile };
