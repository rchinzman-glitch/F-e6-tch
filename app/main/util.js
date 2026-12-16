'use strict';
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');

// Same rules as ConvertTo-E621SafeName in E621.psm1, so folder names match the downloader's.
const BAD = new Set('<>:"/\\|?*'.split(''));
function safeName(name, max = 120) {
  let s = Array.from(String(name), (c) => (BAD.has(c) || c.charCodeAt(0) < 32 ? '_' : c)).join('');
  s = s.trim().replace(/[. ]+$/, '');
  if (s.length > max) s = s.slice(0, max).replace(/[. ]+$/, '');
  return s || '_';
}

function md5File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('md5');
    fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });
}

async function readJson(file, fallback) {
  try {
    let t = await fsp.readFile(file, 'utf8');
    if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
    return JSON.parse(t);
  } catch { return fallback; }
}

async function writeJsonAtomic(file, value, pretty = true) {
  // Unique temp name so overlapping writers never share (and clobber) one temp file.
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fsp.writeFile(tmp, JSON.stringify(value, null, pretty ? 2 : 0), 'utf8');
    await fsp.rename(tmp, file);
  } catch (e) { await fsp.unlink(tmp).catch(() => {}); throw e; }
}

async function exists(p) { try { await fsp.access(p); return true; } catch { return false; } }

const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', swf: 'application/x-shockwave-flash',
};
const mimeOf = (ext) => MIME[String(ext).toLowerCase().replace('.', '')] || 'application/octet-stream';
const isVideoExt = (ext) => ['webm', 'mp4', 'mov', 'mkv'].includes(String(ext).toLowerCase().replace('.', ''));

class Semaphore {
  constructor(limit) { this.limit = limit; this.active = 0; this.waiters = []; }
  setLimit(limit) { this.limit = Math.max(1, limit | 0); this._next(); }
  async acquire() {
    if (this.active < this.limit) { this.active++; return; }
    await new Promise((r) => this.waiters.push(r));
  }
  release() { this.active = Math.max(0, this.active - 1); this._next(); }
  _next() { while (this.active < this.limit && this.waiters.length) { this.active++; this.waiters.shift()(); } }
}

// Runs fn while holding a named lock; calls with the same key run one after another.
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

module.exports = { safeName, md5File, readJson, writeJsonAtomic, exists, mimeOf, isVideoExt, Semaphore, withLock };
