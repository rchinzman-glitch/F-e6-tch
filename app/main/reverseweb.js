'use strict';
// Reverse search from the web: a pasted link, or a picture dragged in from a browser (which
// isn't a file on disk). e621's own links are looked up directly; anything else is fetched
// into a temporary file and then searched like a file the user picked.
//
// Fetching is limited to the public internet: a link (or any redirect on the way) that
// leads to this PC, the local network or other private addresses is refused, and the
// check is made on the address actually connected to, so a name can't change its answer
// between the check and the connection.
const path = require('path');
const os = require('os');
const net = require('net');
const dns = require('dns');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fsp = require('fs').promises;
const fs = require('fs');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { appUserAgent } = require('./util');

/** Largest picture or video taken from the web or a drop. */
const MAX_BYTES = 200 * 1024 * 1024;
/** Temporary files kept at once beyond those still in use (younger than KEEP_MS). */
const KEEP = 8;
const KEEP_MS = 10 * 60e3;
/** No answer at all in this long gives up; nor does a download that stops sending for STALL_MS. */
const FIRST_MS = 30000;
const STALL_MS = 60000;
const MAX_REDIRECTS = 5;
const DIR_PREFIX = 'f-e6-tch-lookup-';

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

// ---------- which addresses may be fetched ----------
const blocked = new net.BlockList();
for (const [a, bits] of /** @type {Array<[string, number]>} */ ([
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
])) blocked.addSubnet(a, bits, 'ipv4');
for (const [a, bits] of /** @type {Array<[string, number]>} */ ([
  ['::', 96], ['2001::', 32], ['64:ff9b:1::', 48], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32], ['100::', 64],
])) blocked.addSubnet(a, bits, 'ipv6');
/** Tests run a picture server on this PC; nothing else may reach loopback. */
const allowLoopback = process.env.F_E6_TCH_TEST_LOOPBACK === '1' && !require('electron').app.isPackaged;

/**
 * Whether an address is on the public internet (an IPv4 address inside IPv6, as in
 * ::ffff:10.0.0.1 or 64:ff9b::a00:1, is judged by that IPv4 address).
 * @param {string} ip
 * @returns {boolean}
 */
function isPublic(ip) {
  const fam = net.isIP(ip);
  if (!fam) return false;
  if (fam === 6) {
    const low = ip.toLowerCase();
    const m = low.match(/^(?:::ffff:(?:0:)?|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return isPublic(m[1]);
    const hex = low.match(/^(?:::ffff:(?:0:)?|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const hi = parseInt(hex[1], 16); const lo = parseInt(hex[2], 16);
      return isPublic([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
    }
    if (low.startsWith('2002:')) return false; // 6to4 can wrap any IPv4 address
    return !blocked.check(ip, 'ipv6');
  }
  if (allowLoopback && ip === '127.0.0.1') return true;
  return !blocked.check(ip, 'ipv4');
}

const PRIVATE = 'That link points to this computer or a local network, which isn\'t looked up';

/**
 * dns.lookup that only answers with public addresses: the connection uses what it returns.
 * @param {string} host @param {any} opts @param {any} cb
 */
function publicLookup(host, opts, cb) {
  dns.lookup(host, { ...(opts || {}), all: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = /** @type {dns.LookupAddress[]} */ (/** @type {unknown} */ (addrs));
    if (!list.length || !list.every((a) => isPublic(a.address))) return cb(Object.assign(new Error(PRIVATE), { code: 'E_PRIVATE' }));
    if (opts && opts.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

/**
 * Words for an HTTP status that stopped a download.
 * @param {number} code
 */
function statusText(code) {
  if (code === 404 || code === 410) return 'Nothing is at that link anymore';
  if (code === 401 || code === 403) return 'That site doesn\'t let apps download this file. Save it, then drop the file in instead';
  if (code === 429) return 'That site is busy (too many requests). Try again in a minute';
  return `That site answered with an error (${code})`;
}

/**
 * One GET, no redirects followed, to a public address only.
 * @param {URL} u
 * @param {AbortSignal} signal
 * @returns {Promise<import('http').IncomingMessage>}
 */
function getOnce(u, signal) {
  return new Promise((resolve, reject) => {
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && !isPublic(host)) { reject(new Error(PRIVATE)); return; }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, {
      headers: { 'User-Agent': appUserAgent(), Accept: 'image/*,video/*' },
      lookup: /** @type {any} */ (publicLookup),
      signal,
    }, resolve);
    req.on('error', (e) => reject(/** @type {any} */ (e).code === 'E_PRIVATE' ? new Error(PRIVATE) : e));
  });
}

/** @type {string | null} */
let dir = null;
async function tempDir() {
  if (!dir) {
    await cleanStale();
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), DIR_PREFIX));
  }
  return dir;
}
/** @type {Array<{ file: string, at: number }>} */
const made = [];
/** Keeps the newest files, and any made in the last few minutes (a search may still be reading them). @param {string} file */
async function remember(file) {
  made.push({ file, at: Date.now() });
  while (made.length > KEEP && Date.now() - made[0].at > KEEP_MS) await fsp.rm(/** @type {{ file: string }} */ (made.shift()).file, { force: true }).catch(() => {});
}

/** Lookup folders a crash left behind (older than a day). */
async function cleanStale() {
  const tmp = os.tmpdir();
  let names;
  try { names = await fsp.readdir(tmp); } catch { return; }
  for (const d of names) {
    if (!d.startsWith(DIR_PREFIX)) continue;
    try {
      const st = await fsp.lstat(path.join(tmp, d));
      if (st.isDirectory() && Date.now() - st.mtimeMs > 24 * 3600e3) await fsp.rm(path.join(tmp, d), { recursive: true, force: true });
    } catch { /* in use or gone */ }
  }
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
 * Fetches a picture or video from the web into a temporary file. Redirects are followed
 * (up to 5, never from https to http), each one checked like the link itself. Gives up
 * after 30 s with no answer, or 60 s without data; a large video can take as long as it needs.
 * @param {string} raw
 * @returns {Promise<string>}
 */
async function download(raw) {
  const u = new URL(raw);
  const ac = new AbortController();
  const signal = ac.signal;
  let timer = setTimeout(() => ac.abort(new Error('That site didn\'t answer in 30 s')), FIRST_MS);
  const kick = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(new Error('The download stalled for 60 s')), STALL_MS); };
  try {
    return await fetchTo(u, signal, kick);
  } catch (e) {
    throw signal.aborted && signal.reason instanceof Error ? signal.reason : e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {URL} u @param {AbortSignal} signal @param {() => void} kick  restarts the stall timer
 * @returns {Promise<string>}
 */
async function fetchTo(u, signal, kick) {
  /** @type {import('http').IncomingMessage} */
  let res;
  for (let hop = 0; ; hop++) {
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only web links (http or https) can be looked up');
    res = await getOnce(u, signal);
    const code = res.statusCode || 0;
    if (code >= 300 && code < 400 && res.headers.location) {
      res.resume();
      if (hop >= MAX_REDIRECTS) throw new Error('That link redirects too many times');
      const next = new URL(res.headers.location, u);
      if (u.protocol === 'https:' && next.protocol !== 'https:') throw new Error('That link redirects from a secure (https) address to an insecure one, which isn\'t followed');
      u = next;
      continue;
    }
    if (code < 200 || code >= 300) { res.resume(); throw new Error(statusText(code)); }
    break;
  }
  kick();
  const type = String(res.headers['content-type'] || '');
  if (!/^(image|video)\//i.test(type)) { res.resume(); throw new Error('That link isn\'t a picture or video (it may be a web page: open it and copy the picture\'s own address)'); }
  if (Number(res.headers['content-length']) > MAX_BYTES) { res.resume(); throw new Error('That file is over 200 MB'); }
  const file = path.join(await tempDir(), fileName(path.basename(u.pathname), type));
  let got = 0;
  const limit = new Transform({
    transform(chunk, _enc, done) {
      kick();
      got += chunk.length;
      done(got > MAX_BYTES ? new Error('That file is over 200 MB') : null, chunk);
    },
  });
  try {
    await pipeline(res, limit, fs.createWriteStream(file));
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

module.exports = { parseE621, saveBytes, download, cleanupSync, isPublic, MAX_BYTES };
