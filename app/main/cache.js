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

let root, apiDir, mediaDir;

function init() {
  root = path.join(app.getPath('userData'), 'cache');
  apiDir = path.join(root, 'api');
  mediaDir = path.join(root, 'media');
  fs.mkdirSync(apiDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
}

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex');
const maxAgeMs = () => settings.get().cacheHours * 3600e3;

// ---------- API responses ----------

async function getApi(key, ttlMs) {
  const f = path.join(apiDir, hash(key) + '.json');
  try {
    const st = await fsp.stat(f);
    const age = Date.now() - st.mtimeMs;
    if (age > Math.min(ttlMs, maxAgeMs())) return undefined;
    return JSON.parse(await fsp.readFile(f, 'utf8'));
  } catch { return undefined; }
}

async function putApi(key, value) {
  const f = path.join(apiDir, hash(key) + '.json');
  const tmp = `${f}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.part`;
  try { await fsp.writeFile(tmp, JSON.stringify(value)); await fsp.rename(tmp, f); }
  catch { await fsp.unlink(tmp).catch(() => {}); /* cache is best effort */ }
}

// ---------- media ----------

function mediaPath(url) {
  let pathname = '';
  try { pathname = new URL(url).pathname; } catch { /* not a URL: key only */ }
  const ext = ((path.extname(pathname) || '.bin').slice(0, 6)).replace(/[^.a-z0-9]/gi, '');
  const h = hash(url);
  return path.join(mediaDir, h.slice(0, 2), h + ext);
}

async function freshMedia(url) {
  const f = mediaPath(url);
  try {
    const st = await fsp.stat(f);
    if (Date.now() - st.mtimeMs > maxAgeMs()) return null;
    return { file: f, size: st.size };
  } catch { return null; }
}

async function putMedia(url, buf) {
  const f = mediaPath(url);
  await fsp.mkdir(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.part`;
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, f);
  return f;
}

// ---------- housekeeping ----------

async function walk(dir, out = []) {
  let ents = [];
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else {
      try { const st = await fsp.stat(p); out.push({ p, size: st.size, mtime: st.mtimeMs }); } catch { }
    }
  }
  return out;
}

async function purge() {
  const limit = maxAgeMs();
  const now = Date.now();
  const files = await walk(root);
  let media = [];
  let removed = 0;
  for (const f of files) {
    if (now - f.mtime > limit || f.p.endsWith('.part') && now - f.mtime > 3600e3) {
      try { await fsp.unlink(f.p); removed++; } catch { }
    } else if (f.p.startsWith(mediaDir + path.sep)) media.push(f);
  }
  const cap = settings.get().cacheMaxMB * 1024 * 1024;
  let total = media.reduce((a, f) => a + f.size, 0);
  if (total > cap) {
    media.sort((a, b) => a.mtime - b.mtime);
    for (const f of media) {
      if (total <= cap * 0.9) break;
      try { await fsp.unlink(f.p); total -= f.size; removed++; } catch { }
    }
  }
  return removed;
}

async function stats() {
  const files = await walk(root);
  return { files: files.length, bytes: files.reduce((a, f) => a + f.size, 0), dir: root };
}

async function clear() {
  await fsp.rm(root, { recursive: true, force: true });
  init();
}

module.exports = { init, getApi, putApi, mediaPath, freshMedia, putMedia, purge, stats, clear };
