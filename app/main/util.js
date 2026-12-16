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
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(value, null, pretty ? 2 : 0), 'utf8');
  await fsp.rename(tmp, file);
}

async function exists(p) { try { await fsp.access(p); return true; } catch { return false; } }

const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', webm: 'video/webm', mp4: 'video/mp4', swf: 'application/x-shockwave-flash',
};
const mimeOf = (ext) => MIME[String(ext).toLowerCase().replace('.', '')] || 'application/octet-stream';
const isVideoExt = (ext) => ['webm', 'mp4', 'mov', 'mkv'].includes(String(ext).toLowerCase().replace('.', ''));

class Semaphore {
  constructor(n) { this.n = n; this.waiters = []; }
  setLimit(n) { this.n = n; this._next(); }
  async acquire() {
    if (this.n > 0) { this.n--; return; }
    await new Promise((r) => this.waiters.push(r));
  }
  release() { this.n++; this._next(); }
  _next() { while (this.n > 0 && this.waiters.length) { this.n--; this.waiters.shift()(); } }
}

module.exports = { safeName, md5File, readJson, writeJsonAtomic, exists, mimeOf, isVideoExt, Semaphore };
