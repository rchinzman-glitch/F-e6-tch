'use strict';
// e6media:// protocol, used for every image and video in the UI.
//   e6media://cdn/<path>   -> https://static1.e621.net/<path>, through the 24h media cache
//   e6media://post/<id>    -> a post saved in the offline library (loose file or inside a zip)
//   e6media://pick/<token> -> a file the user picked or dropped for reverse search
//   e6media://help/<path>  -> the user guide bundled with the app (read offline)
// Files already in the library are served from disk instead of the network.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { protocol, app } = require('electron');
const cache = require('./cache');
const settings = require('./settings');
const library = require('./library');
const lock = require('./lock');
const api = require('./api');
const jxl = require('./jxl');
const { extractEntry } = require('./compact');
const { HttpError, withRetry, fetchToFile, errorMessage, mimeOf, isVideoExt, Semaphore } = require('./util');

const CDN = 'https://static1.e621.net';
const gate = new Semaphore(3);
// Archived posts are unpacked by 7-Zip / djxl processes: at most two at a time, and
// one unpack per entry however many requests ask for it.
const unpackGate = new Semaphore(2);
/**
 * Who is waiting for each unpack. keep: someone who can't say they've stopped waiting asked;
 * signals: the grid's and viewer's requests (aborted when the picture leaves the screen);
 * reader: the Reader's latest ask.
 * @typedef {{ keep: boolean, signals: AbortSignal[], reader: { id: number, gen: number } | null }} UnpackWaiters
 * @type {Map<string, { p: Promise<string>, who: UnpackWaiters }>}
 */
const unpacking = new Map();
/**
 * The pages the Reader wants now (post ids), or null when it's closed. Chromium doesn't
 * abort a protocol request when an image loses its src, so the Reader says what it still
 * wants instead, and a Reader-only unpack still waiting for its turn is dropped if the
 * reader has moved on.
 * @type {Set<number> | null}
 */
let readerWanted = null;
/** The Reader's number for that list; each request carries the number of the list it was asked under. */
let wantedGen = 0;
/** @param {number[] | null} ids @param {number} gen */
function setReaderWanted(ids, gen) {
  if (!Number.isSafeInteger(gen) || gen < wantedGen) return; // an older list arriving late
  readerWanted = Array.isArray(ids) ? new Set(ids.filter(Number.isInteger)) : null;
  wantedGen = gen;
}
/** @type {Map<string, Promise<string>>} url -> the cached file it is being fetched into */
const pending = new Map();

/** @type {Map<string, string>} Files picked for reverse search: token -> path. Only the last few are kept. */
const picks = new Map();
/**
 * @param {string} file
 * @returns {string} the token the window reads the file by
 */
function registerPick(file) {
  const token = crypto.randomBytes(12).toString('hex');
  picks.set(token, file);
  while (picks.size > 8) picks.delete(/** @type {string} */ (picks.keys().next().value));
  return token;
}
/** @param {unknown} token */
function pickedFile(token) { return picks.get(String(token)) || null; }

function registerScheme() {
  protocol.registerSchemesAsPrivileged([{
    scheme: 'e6media',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: false },
  }]);
}

/**
 * Serves a file, honouring a Range header so video can seek.
 * @param {string} file
 * @param {Request} req
 * @param {string | null} [type]   Content-Type; guessed from the extension when not given
 * @param {Record<string, string>} [extra]  more response headers
 * @returns {Promise<Response>}
 */
async function serveFile(file, req, type, extra = {}) {
  // Open first, then stat and read through the same handle, so the file can't be
  // swapped between the size check and the read.
  const fh = await fsp.open(file, 'r');
  let st;
  try { st = await fh.stat(); } catch (e) { await fh.close(); throw e; }
  const range = req.headers.get('range');
  const headers = { 'Content-Type': type || mimeOf(path.extname(file)), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ...extra };
  const m = range && range.match(/bytes=(\d*)-(\d*)/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : st.size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : st.size - 1;
    start = Math.max(0, start); end = Math.min(end, st.size - 1);
    if (start > end) { await fh.close(); return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } }); }
    return new Response(/** @type {ReadableStream} */ (Readable.toWeb(fh.createReadStream({ start, end }))), {
      status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': String(end - start + 1) },
    });
  }
  return new Response(/** @type {ReadableStream} */ (Readable.toWeb(fh.createReadStream())), { status: 200, headers: { ...headers, 'Content-Length': String(st.size) } });
}

/**
 * Downloads a CDN file into the media cache (once, however many ask at the same time).
 * @param {string} url
 * @returns {Promise<string>} the cached file
 */
async function fetchToCache(url) {
  const running = pending.get(url);
  if (running) return running;
  const p = (async () => {
    const hit = await cache.freshMedia(url);
    if (hit) return hit.file;
    gate.setLimit(Math.max(1, Math.min(6, settings.get().mediaConcurrency || 3)));
    await gate.acquire();
    try {
      // Streamed to disk, so large originals never sit in memory.
      return await withRetry(() => cache.writeMedia(url, (tmp) => fetchToFile(url, tmp, { headers: { 'User-Agent': api.userAgent() } })),
        3, (attempt) => 1500 * attempt);
    } finally { gate.release(); }
  })();
  pending.set(url, p);
  try { return await p; } finally { pending.delete(url); }
}

/**
 * Unpacks an archived post into the media cache (streamed to disk; .jxl entries are
 * rebuilt into the original JPEG file to file). Everyone else (the grid, the viewer,
 * Tidy up) waits their turn; nothing is turned away.
 * @param {string} zip
 * @param {string} entry
 * @param {{ id: number, gen: number } | null} reader  set when the Reader asks: the page's post id and its list number
 * @param {AbortSignal} [signal]  a grid or viewer request's: once every such asker has gone (and the
 *   Reader doesn't want the page), an unpack still waiting its turn is dropped
 * @returns {Promise<string>} the cached file
 */
async function unpack(zip, entry, reader = null, signal) {
  const key = `archive:${zip}|${entry}`;
  const hit = await cache.freshMedia(key);
  if (hit) return hit.file;
  /** @param {UnpackWaiters} w */
  const join = (w) => {
    if (reader) w.reader ??= reader; // the Reader's first ask decides, as its list moves on
    else if (signal) w.signals.push(signal);
    else w.keep = true;
  };
  const running = unpacking.get(key);
  if (running) { join(running.who); return running.p; }
  /** @type {UnpackWaiters} */
  const who = { keep: false, signals: [], reader: null };
  join(who);
  const p = (async () => {
    await unpackGate.acquire();
    try {
      const r = who.reader;
      const readerWants = !!r && !(wantedGen > r.gen && (!readerWanted || !readerWanted.has(r.id)));
      if (!who.keep && !readerWants && !who.signals.some((s) => !s.aborted)) throw new HttpError('no longer wanted', 499);
      return await cache.writeMedia(key, async (tmp) => {
        if (!/\.jxl$/i.test(entry)) return extractEntry(zip, entry, tmp);
        // djxl picks its output format from the extension, so decode to .jpg, then move.
        const jxlTmp = tmp + '.jxl', jpgTmp = tmp + '.jpg';
        try {
          await extractEntry(zip, entry, jxlTmp);
          await jxl.decodeFile(jxlTmp, jpgTmp); // stored as lossless JPEG XL
          await fsp.rename(jpgTmp, tmp);
        } finally {
          await fsp.rm(jxlTmp, { force: true });
          await fsp.rm(jpgTmp, { force: true });
        }
      });
    } finally { unpackGate.release(); }
  })();
  unpacking.set(key, { p, who });
  try { return await p; } finally { unpacking.delete(key); }
}

/** @param {string} p */
function md5FromCdnPath(p) {
  const m = p.match(/([0-9a-f]{32})\.[a-z0-9]+$/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Serves a post from the offline library, or null when its file is gone.
 * @param {LibraryRecord} rec
 * @param {Request} req
 * @param {{ id: number, gen: number } | null} [reader]
 * @returns {Promise<Response | null>}
 */
async function serveSaved(rec, req, reader = null) {
  if (rec.file) {
    try { return await serveFile(rec.file, req); } catch { /* moved or removed */ }
  }
  if (rec.zip && rec.entry) {
    // Unpacked once into the media cache (24 h like everything else there), then served
    // from that file, so video seeking (Range) works and repeat requests cost nothing.
    const file = await unpack(rec.zip, rec.entry, reader, req.signal);
    return serveFile(file, req, mimeOf(rec.ext));
  }
  return null;
}

/** The user guide's folder: next to the app when installed, the repo's docs/ when run from source. */
function helpDir() {
  return app.isPackaged ? path.join(process.resourcesPath, 'docs') : path.join(__dirname, '..', '..', 'docs');
}
const HELP_FILE = /^\/(?:USER_GUIDE\.md|images\/[\w.-]+\.png)$/;
/**
 * A file of the bundled user guide: the guide itself or one of its pictures, nothing else.
 * @param {string} pathname
 * @returns {Promise<Response>}
 */
async function serveHelp(pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return new Response('not found', { status: 404 }); }
  if (!HELP_FILE.test(p)) return new Response('not found', { status: 404 });
  const file = path.join(helpDir(), ...p.slice(1).split('/'));
  try {
    const body = await fsp.readFile(file);
    return new Response(body, { headers: { 'Content-Type': p.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'image/png', 'Cache-Control': 'no-store' } });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

/**
 * The e6media:// protocol handler.
 * @param {Request} req
 * @returns {Promise<Response>}
 */
async function handle(req) {
  if (lock.isLocked()) return new Response('locked', { status: 423 });
  try {
    const u = new URL(req.url);
    if (u.host === 'post') {
      const id = Number(u.pathname.slice(1));
      const rec = library.lookupId(id);
      const gen = Number(u.searchParams.get('r'));
      const r = rec && await serveSaved(rec, req, u.searchParams.has('r') && Number.isSafeInteger(gen) ? { id, gen } : null);
      return r || new Response('not saved', { status: 404 });
    }
    if (u.host === 'help') return await serveHelp(u.pathname);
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
      /** @type {Record<string, string>} */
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
    return new Response(errorMessage(e), { status: 502 });
  }
}

function install() {
  protocol.handle('e6media', handle);
}

module.exports = { registerScheme, install, registerPick, pickedFile, setReaderWanted };
