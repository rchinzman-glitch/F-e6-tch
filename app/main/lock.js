'use strict';
// The PIN lock. The PIN (4 to 8 digits) is kept only as a salted scrypt hash in settings. With
// a PIN set the app starts locked, and locks again after the chosen idle time (system-wide
// idle), when the computer locks or sleeps, or on Ctrl+Shift+L. While locked the window's
// calls to the main process are refused (except the lock's own), media isn't served, the
// title is plain and the window's content is protected from screen capture.
//
// It hides the app; it doesn't encrypt anything. Saved posts are ordinary files.

const crypto = require('crypto');
const { powerMonitor } = require('electron');
const settings = require('./settings');

const PIN_RE = /^\d{4,8}$/;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
/** Waits after wrong tries: the 5th wrong one waits 5 s, the 6th 30 s, then 2 min each. */
const WAITS_MS = [5000, 30000, 120000];
const FREE_TRIES = 4;

let locked = false;
/** Wrong tries in a row, and when the next try is allowed; kept across restarts. */
let fails = 0;
let waitUntil = 0;
/** @type {(locked: boolean) => void} */
let onChange = () => { /* set by start() */ };
/** @type {ReturnType<typeof setInterval> | null} */
let idleTimer = null;

const hasPin = () => !!settings.get().pinHash;
const isLocked = () => locked;

/** @param {string} pin @param {string} saltHex @returns {Promise<Buffer>} */
function hash(pin, saltHex) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(pin, Buffer.from(saltHex, 'hex'), 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** @param {unknown} pin */
async function matches(pin) {
  const s = settings.get();
  if (!s.pinHash || !s.pinSalt || typeof pin !== 'string' || !PIN_RE.test(pin)) return false;
  const want = Buffer.from(s.pinHash, 'hex');
  const got = await hash(pin, s.pinSalt);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

function persistTries() { settings.setLockState({ pinFails: fails, pinWaitUntil: waitUntil }); }

/** @param {boolean} on */
function set(on) {
  if (locked === on) return;
  locked = on;
  onChange(on);
}

/** Locks now (no PIN: the screen is covered, and a click opens it). */
function lock() { set(true); return status(); }

/** One PIN check at a time, so parallel tries can't skip the waits. @type {Promise<unknown>} */
let checking = Promise.resolve();

/**
 * Checks a PIN against the wait and the counter: every try is counted (and saved) before
 * the hash runs, and taken back only when it was right.
 * @param {unknown} pin
 * @returns {Promise<{ ok: boolean, waitMs: number, left: number | null }>}
 */
function tryPin(pin) {
  const run = checking.then(async () => {
    const now = Date.now();
    if (waitUntil > now) return { ok: false, waitMs: waitUntil - now, left: 0 };
    fails++;
    if (fails > FREE_TRIES) waitUntil = now + WAITS_MS[Math.min(fails - FREE_TRIES - 1, WAITS_MS.length - 1)];
    persistTries();
    if (await matches(pin)) {
      fails = 0; waitUntil = 0; persistTries();
      return { ok: true, waitMs: 0, left: null };
    }
    return { ok: false, waitMs: Math.max(0, waitUntil - Date.now()), left: Math.max(0, FREE_TRIES + 1 - fails) };
  });
  checking = run.catch(() => { /* the next try goes ahead */ });
  return run;
}

/**
 * @param {unknown} pin
 * @returns {Promise<{ ok: boolean, waitMs: number, left: number | null }>}
 */
async function unlock(pin) {
  if (!locked) return { ok: true, waitMs: 0, left: null };
  if (!hasPin()) { set(false); return { ok: true, waitMs: 0, left: null }; }
  const r = await tryPin(pin);
  if (r.ok) set(false);
  return r;
}

/**
 * Sets or changes the PIN. Changing or removing one needs the current PIN, checked with the
 * same counter and waits as unlocking. Never while locked.
 * @param {unknown} current @param {unknown} next  '' removes it
 */
async function setPin(current, next) {
  if (locked) throw new Error('The app is locked');
  if (hasPin()) {
    const r = await tryPin(current);
    if (!r.ok) throw new Error(r.waitMs ? `Too many wrong PINs: wait ${Math.ceil(r.waitMs / 1000)} s.` : 'The current PIN isn\'t right.');
  }
  if (next === '') { settings.setLockState({ pinHash: '', pinSalt: '', pinFails: 0, pinWaitUntil: 0 }); fails = 0; waitUntil = 0; return status(); }
  if (typeof next !== 'string' || !PIN_RE.test(next)) throw new Error('A PIN is 4 to 8 digits.');
  const salt = crypto.randomBytes(16).toString('hex');
  const key = await hash(next, salt);
  settings.setLockState({ pinHash: key.toString('hex'), pinSalt: salt, pinFails: 0, pinWaitUntil: 0 });
  fails = 0; waitUntil = 0;
  return status();
}

function clearPin() {
  settings.setLockState({ pinHash: '', pinSalt: '', pinFails: 0, pinWaitUntil: 0 });
  fails = 0; waitUntil = 0;
}

/** Whether a sign-in is saved, so Forgot PIN can ask for its API key. */
const hasKey = () => !!(settings.get().username && settings.get().apiKey);

/**
 * Forgot PIN, first way: the saved e621 API key unlocks it. Tries count with the PIN's (same
 * waits). Right: the PIN is removed (nothing else) and the app restarts.
 * @param {unknown} key
 * @returns {Promise<{ ok: boolean, waitMs: number, left: number | null }>}
 */
function forgotWithKey(key) {
  const run = checking.then(async () => {
    if (!hasKey()) throw new Error('No API key is saved: use "Sign out and remove the PIN" instead.');
    const now = Date.now();
    if (waitUntil > now) return { ok: false, waitMs: waitUntil - now, left: 0 };
    fails++;
    if (fails > FREE_TRIES) waitUntil = now + WAITS_MS[Math.min(fails - FREE_TRIES - 1, WAITS_MS.length - 1)];
    persistTries();
    const sha = (/** @type {string} */ v) => crypto.createHash('sha256').update(v).digest();
    const right = typeof key === 'string' && crypto.timingSafeEqual(sha(key.trim()), sha(settings.get().apiKey));
    if (right) { clearPin(); return { ok: true, waitMs: 0, left: null }; }
    return { ok: false, waitMs: Math.max(0, waitUntil - Date.now()), left: Math.max(0, FREE_TRIES + 1 - fails) };
  });
  checking = run.catch(() => { /* the next try goes ahead */ });
  return run;
}

/**
 * Forgot PIN, second way (no key, or it's not known): the PIN goes, and so does what it
 * kept private. main.js first clears the viewed list and the cache (and stops if the viewed
 * list can't be written); this clears the sign-in and search history in one write, and the
 * PIN last, so a failure on the way never leaves the PIN gone with the private data still there.
 */
function forgotReset() {
  settings.update({ username: '', apiKey: '', searchHistory: [] });
  clearPin();
}

function status() {
  return { hasPin: hasPin(), hasKey: hasKey(), locked, idleMin: settings.get().lockIdleMin, waitMs: Math.max(0, waitUntil - Date.now()) };
}

/** @param {(locked: boolean) => void} changed */
function start(changed) {
  onChange = changed;
  const s = settings.get();
  fails = Number(s.pinFails) || 0;
  waitUntil = Number(s.pinWaitUntil) || 0;
  if (waitUntil > Date.now() + WAITS_MS[WAITS_MS.length - 1]) waitUntil = Date.now() + WAITS_MS[WAITS_MS.length - 1]; // a clock moved back
  locked = hasPin();
  const lockIfPin = () => { if (hasPin()) set(true); };
  powerMonitor.on('lock-screen', lockIfPin);
  powerMonitor.on('suspend', lockIfPin);
  if (!idleTimer) {
    idleTimer = setInterval(() => {
      const min = settings.get().lockIdleMin;
      if (!locked && hasPin() && min > 0 && powerMonitor.getSystemIdleTime() >= min * 60) set(true);
    }, 15000);
  }
}

module.exports = { start, lock, unlock, setPin, forgotWithKey, forgotReset, hasKey, status, isLocked, hasPin, PIN_RE };
