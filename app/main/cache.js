'use strict';
// Local expiring cache: API responses and media files under userData\cache.
// Nothing is kept longer than settings.cacheHours (capped at 24h), and media is
// also trimmed to settings.cacheMaxMB, oldest first.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { app } = require('electron');
const settings = require('./settings');

let root = '';
let apiDir = '';
let mediaDir = '';

function init() {
  root = path.join(app.getPath('userData'), 'cache');
  apiDir = path.join(root, 'api');
  mediaDir = path.join(root, 'media');
  fs.mkdirSync(apiDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
}

/** @param {string} s */
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex');
const maxAgeMs = () => settings.get().cacheHours * 3600e3;

// ---------- API responses ----------

/**
 * A cached API response, or undefined when there is none younger than ttlMs.
 * @param {string} key
 * @param {number} ttlMs
 * @returns {Promise<any>}
 */
async function getApi(key, ttlMs) {
  const f = path.join(apiDir, hash(key) + '.json');
  try {
    const st = await fsp.stat(f);
    const age = Date.now() - st.mtimeMs;
    if (age > Math.min(ttlMs, maxAgeMs())) return undefined;
    return JSON.parse(await fsp.readFile(f, 'utf8'));
  } catch { return undefined; }
}

/**
 * @param {string} key
 * @param {unknown} value
 */
async function putApi(key, value) {
  const f = path.join(apiDir, hash(key) + '.json');
  const tmp = `${f}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.part`;
  try { await fsp.writeFile(tmp, JSON.stringify(value)); await fsp.rename(tmp, f); }
  catch { await fsp.unlink(tmp).catch(() => { /* never written */ }); /* cache is best effort */ }
}

// ---------- media ----------

/** @param {string} url */
function mediaPath(url) {
  let pathname = '';
  try { pathname = new URL(url).pathname; } catch { /* not a URL: key only */ }
  const ext = ((path.extname(pathname) || '.bin').slice(0, 6)).replace(/[^.a-z0-9]/gi, '');
  const h = hash(url);
  return path.join(mediaDir, h.slice(0, 2), h + ext);
}

/**
 * @param {string} url
 * @returns {Promise<{ file: string, size: number } | null>}
 */
async function freshMedia(url) {
  const f = mediaPath(url);
  try {
    const st = await fsp.stat(f);
    if (Date.now() - st.mtimeMs > maxAgeMs()) return null;
    return { file: f, size: st.size };
  } catch { return null; }
}

/**
 * @param {string} url
 * @param {Buffer} buf
 * @returns {Promise<string>} the cached file
 */
async function putMedia(url, buf) {
  return writeMedia(url, (tmp) => fsp.writeFile(tmp, buf));
}

/**
 * Fills a cache entry through write(tmpFile), which writes the whole file; it is renamed
 * into place only when write succeeds, and the temp file is removed when it fails.
 * @param {string} key
 * @param {(tmpFile: string) => Promise<unknown>} write
 * @returns {Promise<string>} the cached file
 */
async function writeMedia(key, write) {
  const f = mediaPath(key);
  await fsp.mkdir(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.part`;
  try {
    await write(tmp);
    await fsp.rename(tmp, f);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => { /* best effort */ });
    throw e;
  }
  return f;
}

// ---------- housekeeping ----------

/** @typedef {{ p: string, size: number, mtime: number }} CacheFile */

/**
 * @param {string} dir
 * @param {CacheFile[]} [out]
 * @returns {Promise<CacheFile[]>}
 */
async function walk(dir, out = []) {
  /** @type {import('fs').Dirent[]} */
  let ents;
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else {
      try { const st = await fsp.stat(p); out.push({ p, size: st.size, mtime: st.mtimeMs }); } catch { /* removed meanwhile */ }
    }
  }
  return out;
}

/**
 * Removes expired files, then trims media to the size cap, oldest first.
 * @returns {Promise<number>} how many files were removed
 */
async function purge() {
  const limit = maxAgeMs();
  const now = Date.now();
  const files = await walk(root);
  /** @type {CacheFile[]} */
  const media = [];
  let removed = 0;
  for (const f of files) {
    if (now - f.mtime > limit || (f.p.endsWith('.part') && now - f.mtime > 3600e3)) {
      try { await fsp.unlink(f.p); removed++; } catch { /* in use or gone */ }
    } else if (f.p.startsWith(mediaDir + path.sep)) media.push(f);
  }
  const cap = settings.get().cacheMaxMB * 1024 * 1024;
  let total = media.reduce((a, f) => a + f.size, 0);
  if (total > cap) {
    media.sort((a, b) => a.mtime - b.mtime);
    for (const f of media) {
      if (total <= cap * 0.9) break;
      try { await fsp.unlink(f.p); total -= f.size; removed++; } catch { /* in use or gone */ }
    }
  }
  return removed;
}

/** @returns {Promise<CacheStats>} */
async function stats() {
  const files = await walk(root);
  return { files: files.length, bytes: files.reduce((a, f) => a + f.size, 0), dir: root };
}

async function clear() {
  // A write may land while the folder is being removed: retry, then leave what's left.
  await fsp.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => { /* emptied as far as possible */ });
  init();
}

module.exports = { init, getApi, putApi, mediaPath, freshMedia, putMedia, writeMedia, purge, stats, clear };
