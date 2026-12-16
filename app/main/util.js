'use strict';
// Small helpers shared by the main-process modules.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

/** HTTP statuses worth retrying: rate limits and transient server or CDN errors. */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504, 520, 521, 522, 524]);

/** An HTTP or network failure. status 0 means the request never got a response. */
class HttpError extends Error {
  /**
   * @param {string} message
   * @param {number} status
   * @param {unknown} [body]
   */
  constructor(message, status, body) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.body = body;
  }
}

/**
 * True when a failed request may succeed if tried again: a network failure (status 0)
 * or a retryable status. Anything that is not an HttpError is a bug, not a hiccup.
 * @param {unknown} e
 */
function isRetryable(e) {
  return e instanceof HttpError && (e.status === 0 || RETRYABLE_STATUS.has(e.status));
}

/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Calls fn until it succeeds, a failure isn't retryable, or maxTries is reached,
 * waiting backoffMs(attempt) between tries. onRetry sees each failure before the wait.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {number} maxTries
 * @param {(attempt: number) => number} backoffMs
 * @param {(e: HttpError, waitMs: number) => void} [onRetry]
 * @returns {Promise<T>}
 */
async function withRetry(fn, maxTries, backoffMs, onRetry) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!isRetryable(e) || attempt >= maxTries) throw e;
      const wait = backoffMs(attempt);
      if (onRetry) onRetry(/** @type {HttpError} */ (e), wait);
      await sleep(wait);
    }
  }
}

/**
 * The message of anything thrown.
 * @param {unknown} e
 */
const errorMessage = (e) => (e instanceof Error ? e.message : String(e));

// Saved media file names: <postid>.<ext>, or NNN_<postid>.<ext> in pool folders.
const MEDIA_FILE_RE = /^(?:\d+_)?(\d+)\.([a-z0-9]+)$/i;

/**
 * Post id and extension of a saved media file name, or null for any other file.
 * @param {string} name
 * @returns {{ id: number, ext: string } | null}
 */
function parseMediaName(name) {
  const m = name.match(MEDIA_FILE_RE);
  return m && !name.endsWith('.json') ? { id: Number(m[1]), ext: m[2].toLowerCase() } : null;
}

// Same rules as ConvertTo-E621SafeName in E621.psm1, so folder names match the downloader's.
const BAD = new Set('<>:"/\\|?*'.split(''));
const DEVICE_RE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
/**
 * @param {string} name
 * @param {number} [max]
 */
function safeName(name, max = 120) {
  let s = Array.from(String(name), (c) => (BAD.has(c) || c.charCodeAt(0) < 32 ? '_' : c)).join('');
  s = s.trim().replace(/[. ]+$/, '');
  if (s.length > max) s = s.slice(0, max).replace(/[. ]+$/, '');
  // Windows reserves device names (CON, NUL, COM1...) even with an extension ("con.txt"),
  // so the '_' goes right after the device part: "con_", "con_.txt".
  s = s.replace(DEVICE_RE, '$1_$2');
  return s || '_';
}

/**
 * MD5 of a file, streamed so large videos don't sit in memory.
 * @param {string} file
 * @returns {Promise<string>}
 */
function md5File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('md5');
    fs.createReadStream(file)
      .on('error', reject)
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')));
  });
}

/**
 * Reads a JSON file (a UTF-8 BOM is allowed), or returns fallback when it is missing or unreadable.
 * @template T
 * @param {string} file
 * @param {T} fallback
 * @returns {Promise<any>}
 */
async function readJson(file, fallback) {
  try {
    let text = await fsp.readFile(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/**
 * Writes JSON through a temp file and a rename, so a crash mid-write can't truncate it.
 * @param {string} file
 * @param {unknown} value
 * @param {boolean} [pretty]
 */
async function writeJsonAtomic(file, value, pretty = true) {
  // Unique temp name so overlapping writers never share (and clobber) one temp file.
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fsp.writeFile(tmp, JSON.stringify(value, null, pretty ? 2 : 0), 'utf8');
    await fsp.rename(tmp, file);
  } catch (e) {
    await fsp.unlink(tmp).catch(() => { /* never written */ });
    throw e;
  }
}

/** @param {string} p */
async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

/** @type {Record<string, string>} */
const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime',
  mkv: 'video/x-matroska', swf: 'application/x-shockwave-flash',
};
/** @param {string} ext */
const bareExt = (ext) => String(ext).toLowerCase().replace('.', '');
/** @param {string | undefined} ext */
const mimeOf = (ext) => MIME[bareExt(ext || '')] || 'application/octet-stream';
/** @param {string} ext */
const isVideoExt = (ext) => ['webm', 'mp4', 'mov', 'mkv'].includes(bareExt(ext));

/** Limits how many async jobs run at once. */
class Semaphore {
  /** @param {number} limit */
  constructor(limit) {
    this.limit = limit;
    this.active = 0;
    /** @type {Array<() => void>} */
    this.waiters = [];
  }

  /** @param {number} limit */
  setLimit(limit) {
    this.limit = Math.max(1, limit | 0);
    this.next();
  }

  async acquire() {
    if (this.active < this.limit) {
      this.active++;
      return;
    }
    await new Promise((resolve) => this.waiters.push(() => resolve(undefined)));
  }

  release() {
    this.active = Math.max(0, this.active - 1);
    this.next();
  }

  /** @private */
  next() {
    while (this.active < this.limit && this.waiters.length) {
      this.active++;
      /** @type {() => void} */ (this.waiters.shift())();
    }
  }
}

/** @type {Map<string, Promise<unknown>>} */
const locks = new Map();
/**
 * Runs fn while holding a named lock; calls with the same key run one after another.
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const run = prev.catch(() => { /* the previous holder's error is its caller's */ }).then(fn);
  const tail = run.catch(() => { /* reported to this caller through run */ });
  locks.set(key, tail);
  tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return run;
}

/**
 * The lock that saving and compacting take on a library folder, so they never overlap.
 * @param {string} folder
 */
const folderLockKey = (folder) => 'folder:' + path.resolve(folder).toLowerCase();

module.exports = {
  RETRYABLE_STATUS, HttpError, isRetryable, sleep, withRetry, errorMessage,
  parseMediaName, safeName, md5File, readJson, writeJsonAtomic, exists,
  mimeOf, isVideoExt, Semaphore, withLock, folderLockKey,
};
