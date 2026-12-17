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
 * @param {(e: unknown) => boolean} [shouldRetry]  which failures to retry (default: network errors and busy answers)
 * @returns {Promise<T>}
 */
async function withRetry(fn, maxTries, backoffMs, onRetry, shouldRetry = isRetryable) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!shouldRetry(e) || attempt >= maxTries) throw e;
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
 * A path on this computer: absolute, and not a network (\\server\share, //server) or device
 * (\\?\, \\.\) path. Programs the app runs must come from such a path, and the app never
 * touches a network path it was handed (Windows would send the user's credentials).
 * @param {unknown} p
 */
function isLocalPath(p) {
  if (typeof p !== 'string' || !p || [...p].some((c) => c.charCodeAt(0) < 32)) return false;
  if (/^[\\/]{2}/.test(p)) return false;
  return path.isAbsolute(p);
}

/**
 * Writes JSON through a temp file and a rename, so a crash mid-write can't truncate it.
 * @param {string} file
 * @param {unknown} value
 * @param {boolean} [pretty]
 * @param {number} [mode]  file permissions from the start (the temp file too), e.g. 0o600
 */
async function writeJsonAtomic(file, value, pretty = true, mode) {
  // Unique temp name so overlapping writers never share (and clobber) one temp file.
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fsp.writeFile(tmp, JSON.stringify(value, null, pretty ? 2 : 0), mode === undefined ? 'utf8' : { encoding: 'utf8', mode });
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

// ---------- small JSON files in userData (record.json, viewed.json) ----------

/**
 * Reads a JSON file. Missing: { raw: undefined }. Not JSON: kept as <name>.bad-<time>
 * (moved: 'corrupt'; couldn't be moved: 'stuck'). Busy (antivirus, a sync client) is tried a
 * few times; any other failure is 'error'. Callers must not write a file they couldn't read.
 * @param {string} file
 * @returns {Promise<{ raw: unknown, status: 'ok' | 'missing' | 'corrupt' | 'stuck' | 'error', bad?: string, error?: unknown }>}
 */
async function readJsonFile(file) {
  for (let attempt = 0; ; attempt++) {
    try {
      let text = await fsp.readFile(file, 'utf8');
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      return { raw: JSON.parse(text), status: 'ok' };
    } catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e).code;
      if (code === 'ENOENT') return { raw: undefined, status: 'missing' };
      if (e instanceof SyntaxError) {
        const bad = `${file}.bad-${new Date().toISOString().replace(/[:.]/g, '-')}`;
        try { await fsp.rename(file, bad); return { raw: undefined, status: 'corrupt', bad }; }
        catch (e2) { return { raw: undefined, status: 'stuck', error: e2 }; }
      }
      if ((code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') && attempt < 3) { await sleep(300 * (attempt + 1)); continue; }
      return { raw: undefined, status: 'error', error: e };
    }
  }
}

/**
 * Writes a JSON file at most every delayMs after a change, through a temporary file renamed
 * over it, with a synchronous write for quitting. Nothing is written until open() is
 * called, nor ever when opened read-only.
 * @param {() => unknown} serialize  what to write
 * @param {number} delayMs
 */
function jsonStore(serialize, delayMs) {
  let file = '';
  let readOnly = false;
  /** Bumped on every change; written: the newest version on disk. */
  let version = 0;
  let written = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** @type {Promise<void>} */
  let writing = Promise.resolve();

  /** Writes pending changes now. @returns {Promise<void>} */
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!file || readOnly || version === written) return writing;
    const v = version;
    const text = JSON.stringify(serialize());
    const f = file;
    writing = writing.then(async () => {
      if (v <= written) return; // something newer is on disk already
      const tmp = `${f}.${process.pid}.${v}.tmp`;
      try {
        await fsp.writeFile(tmp, text);
        // Renamed synchronously, so flushSync (on quit) can't slip in between the check and it.
        if (v > written) { fs.renameSync(tmp, f); written = v; } else await fsp.rm(tmp, { force: true });
      } catch { await fsp.rm(tmp, { force: true }).catch(() => { /* nothing to clean */ }); }
    });
    return writing;
  }

  return {
    /** @param {string} f @param {boolean} [ro] */
    open(f, ro = false) { file = f; readOnly = ro; },
    get readOnly() { return readOnly; },
    get opened() { return !!file; },
    schedule() {
      version++;
      if (!timer) timer = setTimeout(() => { timer = null; flush(); }, delayMs);
    },
    flush,
    /**
     * Writes now (on quit, and before Forgot PIN's sign-out goes on).
     * @returns {boolean} false when a change couldn't be written (read-only, or the write failed)
     */
    flushSync() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!file || version <= written) return true;
      if (readOnly) return false;
      const v = version;
      const tmp = `${file}.${process.pid}.sync.tmp`;
      try { fs.writeFileSync(tmp, JSON.stringify(serialize())); fs.renameSync(tmp, file); written = v; return true; }
      catch { try { fs.rmSync(tmp, { force: true }); } catch { /* nothing to clean */ } return false; }
    },
  };
}

// ---------- downloads ----------

const NET_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ECONNREFUSED', 'ECONNABORTED', 'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN', 'ENOTFOUND']);

/**
 * Writes a stream into file, stopping past maxBytes. The file is deleted if anything fails.
 * @param {import('stream').Readable} body
 * @param {string} file
 * @param {{ maxBytes?: number, tooBig?: string, onData?: () => void }} [opts]
 *   tooBig: the error message past maxBytes; onData: called on every chunk (to restart a stall timer)
 */
async function streamToFile(body, file, { maxBytes = Infinity, tooBig = 'The file is larger than expected', onData } = {}) {
  const { Transform } = require('stream');
  const { pipeline } = require('stream/promises');
  let got = 0;
  const cap = new Transform({
    transform(chunk, _enc, done) {
      onData?.();
      got += chunk.length;
      done(got > maxBytes ? new Error(tooBig) : null, chunk);
    },
  });
  try { await pipeline(body, cap, fs.createWriteStream(file)); }
  catch (e) {
    await fs.promises.rm(file, { force: true }).catch(() => { /* nothing written */ });
    throw e;
  }
}

/**
 * Downloads url into file once (callers retry with withRetry). Gives up after firstMs with
 * no answer or stallMs without data, and stops past maxBytes. A network failure or a bad
 * status throws an HttpError (retryable by its status); a disk error (ENOSPC...) or the size
 * cap is thrown as it is. The file is deleted if anything fails.
 * @param {string} url
 * @param {string} file
 * @param {{ headers?: Record<string, string>, maxBytes?: number, tooBig?: string, firstMs?: number, stallMs?: number }} [opts]
 */
async function fetchToFile(url, file, { headers = {}, maxBytes = Infinity, tooBig, firstMs = 30000, stallMs = 60000 } = {}) {
  const { Readable } = require('stream');
  // A server that never answers, or stops sending, gives up instead of holding things forever.
  const ac = new AbortController();
  let timer = setTimeout(() => ac.abort(new Error(`no answer in ${firstMs / 1000} s`)), firstMs);
  const kick = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(new Error(`the download stalled for ${stallMs / 1000} s`)), stallMs); };
  try {
    let res;
    try { res = await fetch(url, { headers, signal: ac.signal }); }
    catch (e) { throw new HttpError(`Network error: ${errorMessage(ac.signal.aborted ? ac.signal.reason : e)}`, 0); }
    kick();
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => { /* already closed */ }); // frees the connection before a retry
      throw new HttpError(`HTTP ${res.status}`, res.status);
    }
    try { await streamToFile(Readable.fromWeb(/** @type {any} */ (res.body)), file, { maxBytes, tooBig, onData: kick }); }
    catch (e) {
      // A dropped connection is worth retrying; a disk error or the size cap is not.
      const code = /** @type {{ code?: unknown }} */ (e).code;
      const network = typeof code === 'string' && (NET_CODES.has(code) || code.startsWith('UND_ERR'));
      const local = typeof code === 'string' && /^E[A-Z]+$/.test(code) && !network;
      const capped = errorMessage(e) === (tooBig || 'The file is larger than expected');
      throw (local || capped) ? e : new HttpError(`Network error: ${errorMessage(ac.signal.aborted ? ac.signal.reason : e)}`, 0);
    }
  } finally { clearTimeout(timer); }
}

/**
 * Tags in e621's artist category that say something about a post rather than who drew it.
 * One list for artist folders, stats, CBZ details and grouping (the renderer gets it from app:info).
 */
const NOT_ARTISTS = new Set(['conditional_dnp', 'sound_warning', 'unknown_artist', 'anonymous_artist', 'third-party_edit', 'avoid_posting', 'epilepsy_warning', 'unknown_artist_signature']);

/** The User-Agent for requests to sites other than e621 (which gets the signed-in one from api.js). */
function appUserAgent() {
  return `F-e6-tch/${require('../package.json').version} (desktop app; https://github.com/rchinzman-glitch/F-e6-tch)`;
}

module.exports = {
  appUserAgent, NOT_ARTISTS, fetchToFile, streamToFile, RETRYABLE_STATUS, HttpError, isRetryable, sleep, withRetry, errorMessage,
  parseMediaName, safeName, md5File, readJson, writeJsonAtomic, exists,
  mimeOf, isVideoExt, Semaphore, withLock, folderLockKey, readJsonFile, jsonStore, isLocalPath,
};
