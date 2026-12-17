'use strict';
// Reverse search from the web: a pasted link, or a picture dragged in from a browser (which
// isn't a file on disk). e621's own links are looked up directly; anything else is fetched
// into a temporary file and then searched like a file the user picked.
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const fsp = require('fs').promises;
const fs = require('fs');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const pkg = require('../package.json');

/** Largest picture or video taken from the web or a drop. */
const MAX_BYTES = 200 * 1024 * 1024;
/** Temporary files kept at once; older ones are deleted as new ones arrive. */
const KEEP = 8;
const FETCH_TIMEOUT_MS = 60000;

const TYPE_EXT = /** @type {Record<string, string>} */ ({
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/avif': '.avif', 'image/bmp': '.bmp',
  'video/webm': '.webm', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/x-matroska': '.mkv',
});
const MEDIA_EXT = /\.(jpe?g|png|gif|webp|avif|bmp|webm|mp4|mov|mkv)$/i;

const E621_HOSTS = /^(?:www\.)?(?:e621|e926)\.net$/i;
const E621_CDN = /^static\d*\.(?:e621|e926)\.net$/i;

/**
 * What an e621 link points at: a post (by number) or a file (by its MD5, which e621's
 * samples and previews share with the original). Null for any other link.
 * @param {string} raw
 * @returns {{ postId: number } | { md5: string } | null}
 */
function parseE621(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (E621_HOSTS.test(u.hostname)) {
    const m = u.pathname.match(/^\/posts\/(\d+)\/?$/);
    if (m) { const id = Number(m[1]); return Number.isSafeInteger(id) && id > 0 ? { postId: id } : null; }
    const md5 = u.searchParams.get('md5');
    if (u.pathname.replace(/\/$/, '') === '/posts' && md5 && /^[0-9a-f]{32}$/i.test(md5)) return { md5: md5.toLowerCase() };
    return null;
  }
  if (E621_CDN.test(u.hostname)) {
    const m = u.pathname.match(/\/([0-9a-f]{32})\.[a-z0-9]+$/i);
    return m ? { md5: m[1].toLowerCase() } : null;
  }
  return null;
}

/** @type {string | null} */
let dir = null;
async function tempDir() {
  if (!dir) {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'f-e6-tch-lookup-'));
  }
  return dir;
}
/** @type {string[]} */
const made = [];
/** @param {string} file */
async function remember(file) {
  made.push(file);
  while (made.length > KEEP) await fsp.rm(/** @type {string} */ (made.shift()), { force: true }).catch(() => {});
}

/**
 * A name for the temporary file, with an extension the rest of reverse search knows.
 * @param {string} name @param {string} type
 */
function fileName(name, type) {
  const base = path.basename(String(name || '')).replace(/[^\w.-]+/g, '_').slice(-80);
  const ext = MEDIA_EXT.test(base) ? '' : (TYPE_EXT[String(type || '').toLowerCase().split(';')[0].trim()] || '');
  if (!ext && !MEDIA_EXT.test(base)) throw new Error('That isn\'t a picture or video');
  return `${crypto.randomBytes(4).toString('hex')}-${base || 'lookup'}${ext}`;
}

/**
 * Bytes dropped from a browser, kept as a temporary file.
 * @param {Uint8Array} bytes @param {string} name @param {string} type
 * @returns {Promise<string>}
 */
async function saveBytes(bytes, name, type) {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength) throw new Error('That picture is empty');
  if (bytes.byteLength > MAX_BYTES) throw new Error('That file is over 200 MB');
  const file = path.join(await tempDir(), fileName(name, type));
  await fsp.writeFile(file, bytes);
  await remember(file);
  return file;
}

/**
 * Fetches a picture or video from the web into a temporary file.
 * @param {string} raw
 * @returns {Promise<string>}
 */
async function download(raw) {
  const u = new URL(raw);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only web links (http or https) can be looked up');
  const res = await fetch(u, {
    headers: { 'User-Agent': `F-e6-tch/${pkg.version} (desktop app; https://github.com/rchinzman-glitch/F-e6-tch)`, Accept: 'image/*,video/*' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: 'follow',
  });
  if (!res.ok || !res.body) throw new Error(`The link answered ${res.status}`);
  const type = res.headers.get('content-type') || '';
  if (!/^(image|video)\//i.test(type)) throw new Error('That link isn\'t a picture or video (it may be a web page: open it and copy the picture\'s own address)');
  const len = Number(res.headers.get('content-length'));
  if (len > MAX_BYTES) throw new Error('That file is over 200 MB');
  const file = path.join(await tempDir(), fileName(path.basename(u.pathname), type));
  let got = 0;
  const limit = new Transform({
    transform(chunk, _enc, done) {
      got += chunk.length;
      done(got > MAX_BYTES ? new Error('That file is over 200 MB') : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(/** @type {import('stream/web').ReadableStream} */ (res.body)), limit, fs.createWriteStream(file));
  } catch (e) {
    await fsp.rm(file, { force: true }).catch(() => {});
    throw e;
  }
  await remember(file);
  return file;
}

/** Deletes the temporary files (at quit). */
function cleanupSync() {
  if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } }
}

module.exports = { parseE621, saveBytes, download, cleanupSync, MAX_BYTES };
