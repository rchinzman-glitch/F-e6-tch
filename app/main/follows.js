'use strict';
// Following: artists, searches, pools, sets and favorites the user follows, checked for
// new posts 30 seconds after start and then every few hours.
//
// A check is one low-priority request through api.js's queue (a few more only when more
// than a page of posts is new), so a round of 60 follows takes about a minute at the
// default spacing and never goes faster than the queue allows. A round stops when e621
// says to slow down, has a server error or can't be reached; the rest are checked next
// time. Nothing downloads unless a follow has auto-save on.

const path = require('path');
const settings = require('./settings');
const api = require('./api');
const library = require('./library');
const jobs = require('./jobs');
const blacklist = require('./blacklist');
const { HttpError, errorMessage, safeName } = require('./util');

const START_DELAY_MS = 30e3;
const TICK_MS = 10 * 60e3;           // how often due follows are looked for
const CHECK_NOW_SKIP_MS = 10 * 60e3; // Check now leaves follows checked this recently
const STOPPED_COOLDOWN_MS = 5 * 60e3; // after a round e621 stopped, Check now waits this long
const NOTICE_MS = 10e3;              // how long an auto-save message stays in the status bar
const MAX_IDS = 300;
const PAGE = 75;
const MAX_PAGES = 4;                 // per follow per round: up to 300 new posts
const MAX_AUTOSAVE = 100;            // per follow per round
const PRIO = 3;                      // after everything the window asks for

/** @type {(s: FollowStatus) => void} */
let onStatus = () => { /* set by start() */ };
/** @type {() => void} */
let onChanged = () => { /* set by start() */ };
/** @type {Promise<FollowRoundResult> | null} */
let running = null;
/** @type {{ done: number, total: number } | null} */
let progress = null;
let saving = '';
/** @type {FollowNotice | null} */
let notice = null;
let lastRound = 0;
let stoppedUntil = 0;
/** @type {NodeJS.Timeout | null} */
let startTimer = null;
/** @type {NodeJS.Timeout | null} */
let tickTimer = null;
/** @type {NodeJS.Timeout | null} */
let clearTimer = null;

// ---------- the list ----------

/**
 * The folder auto-saves go to: the one the user picked, else the category folder for the
 * follow's kind (pools keep reading-order numbering).
 * @param {Follow} f
 * @returns {SaveDest & { mode: 'folder' }}
 */
function destFor(f) {
  if (f.saveTarget) return { mode: 'folder', ...f.saveTarget };
  switch (f.kind) {
    case 'artist': return { mode: 'folder', category: 'Artist', name: f.query };
    case 'pool': return { mode: 'folder', category: 'Pool', name: `${f.query} - ${f.name}`.replace(/ - $/, ''), poolId: Number(f.query) };
    case 'set': return { mode: 'folder', category: 'Set', name: f.query };
    case 'fav': return { mode: 'folder', category: 'Favorites', name: f.query };
    default: return { mode: 'folder', category: 'Tag', name: f.query };
  }
}

/** @param {Follow} f @returns {UiFollow} */
function forUi(f) {
  /** @type {Partial<Follow>} */
  const out = { ...f };
  delete out.knownIds;
  const d = destFor(f);
  const root = settings.get().saveRoots[d.category] || '';
  return { .../** @type {Omit<Follow, 'knownIds'>} */ (out), saveTo: root ? path.join(root, safeName(d.name)) : `${d.category}/${d.name}` };
}

/** @returns {UiFollow[]} */
function list() { return settings.get().follows.map(forUi); }

/** @returns {FollowStatus} */
function status() {
  return { newTotal: settings.get().follows.reduce((a, f) => a + f.newCount, 0), checking: progress, saving, lastRound, notice };
}
function emit() { try { onStatus(status()); } catch { /* the window may be gone */ } }

/**
 * Shows a message about auto-saves: a toast in the window, and the status bar for a while.
 * @param {string} text
 * @param {'ok' | 'err'} kind
 */
function announce(text, kind) {
  saving = text;
  notice = { text, kind, at: Date.now() };
  emit();
  if (clearTimer) clearTimeout(clearTimer);
  clearTimer = setTimeout(() => { if (saving === text) { saving = ''; emit(); } }, NOTICE_MS);
}

/**
 * Changes one follow. Synchronous, so a check round and the window can't overwrite each
 * other's changes. The settings file is written a moment later, once for many changes.
 * @param {string} id
 * @param {(f: Follow) => Follow | null} fn  null removes the follow
 * @returns {Follow | null}
 */
function mutate(id, fn) {
  const all = settings.get().follows;
  const i = all.findIndex((f) => f.id === id);
  if (i < 0) return null;
  const next = fn({ ...all[i] });
  const copy = [...all];
  if (next) copy[i] = next; else copy.splice(i, 1);
  settings.setFollows(copy);
  return next;
}

/**
 * Follows something; following it again only updates its label.
 * @param {unknown} raw
 * @returns {UiFollow}
 */
function add(raw) {
  const r = /** @type {Partial<NewFollow>} */ (raw && typeof raw === 'object' ? raw : {});
  const f = settings.normalizeFollow({
    kind: r.kind, query: r.query, label: r.label, name: r.name, autoSave: r.autoSave,
    lastSeenId: r.lastSeenId, knownIds: r.knownIds, lastChecked: Date.now(),
  });
  if (!f) throw new Error('This view can\'t be followed');
  const all = settings.get().follows;
  if (all.some((x) => x.id === f.id)) {
    const updated = mutate(f.id, (x) => ({ ...x, label: f.label, name: f.name || x.name }));
    onChanged();
    return forUi(/** @type {Follow} */ (updated));
  }
  if (all.length >= settings.MAX_FOLLOWS) throw new Error(`You can follow up to ${settings.MAX_FOLLOWS} things. Unfollow something first.`);
  settings.setFollows([...all, f]);
  onChanged(); emit();
  return forUi(f);
}

/** @type {Follow[]} the last few unfollowed, for Undo */
const removed = [];

/** @param {unknown} id */
function remove(id) {
  const f = settings.get().follows.find((x) => x.id === String(id));
  if (f) { removed.unshift(f); removed.length = Math.min(removed.length, 20); }
  mutate(String(id), () => null);
  onChanged(); emit();
}

/**
 * Undo for an unfollow: the follow comes back as it was, new markers and all.
 * @param {unknown} id
 */
function restore(id) {
  const i = removed.findIndex((f) => f.id === String(id));
  if (i < 0) throw new Error('That follow can\'t be brought back any more; follow it again instead');
  const [f] = removed.splice(i, 1);
  const all = settings.get().follows;
  if (!all.some((x) => x.id === f.id)) {
    if (all.length >= settings.MAX_FOLLOWS) throw new Error(`You can follow up to ${settings.MAX_FOLLOWS} things. Unfollow something first.`);
    settings.setFollows([...all, f]);
  }
  onChanged(); emit();
  return forUi(f);
}

/**
 * @param {unknown} id
 * @param {unknown} on
 */
function setAutoSave(id, on) {
  const f = mutate(String(id), (x) => ({ ...x, autoSave: on === true }));
  onChanged();
  return f ? forUi(f) : null;
}

/**
 * The user has seen these new posts (they left the follow's view after opening it).
 * Posts found since then stay new.
 * @param {unknown} id
 * @param {unknown} ids
 */
function markSeen(id, ids) {
  const seen = new Set(Array.isArray(ids) ? ids.map(Number) : []);
  mutate(String(id), (x) => {
    const newIds = x.newIds.filter((n) => !seen.has(n));
    return { ...x, newIds, newCount: newIds.length };
  });
  onChanged(); emit();
}

// ---------- checking ----------

/** @param {Follow} f */
function searchFor(f) {
  switch (f.kind) {
    case 'artist': case 'tag': return f.query;
    case 'pool': return `pool:${f.query}`;
    case 'set': return `set:${f.query}`;
    default: return `fav:${f.query}`;
  }
}

/** @param {Follow} x @param {Post[]} found */
function withNew(x, found) {
  const newIds = [...new Set([...found.map((p) => p.id), ...x.newIds])].sort((a, b) => b - a).slice(0, MAX_IDS);
  return { newIds, newCount: newIds.length, lastChecked: Date.now(), lastError: '' };
}

/**
 * Checks one follow. Artists, searches and pools page forward from the last post seen
 * (oldest first), so a burst of new posts is never cut to the top 75; sets and
 * favorites compare their newest page with the posts already known. Throws only when
 * the round should stop.
 * @param {Follow} f
 * @returns {Promise<Post[]>} the new posts, newest first
 */
async function checkOne(f) {
  /** @param {string | undefined} page */
  const fetchPage = (page) => api.searchPosts({ tags: searchFor(f), page, limit: PAGE, prio: PRIO, fresh: true, maxTries: 1 });
  if (f.kind === 'set' || f.kind === 'fav') {
    const posts = await fetchPage(undefined);
    const known = new Set(f.knownIds);
    // With nothing known yet, this check only sets the starting point.
    const found = known.size ? posts.filter((p) => !known.has(p.id)).sort((a, b) => b.id - a.id) : [];
    const ids = posts.map((p) => p.id).sort((a, b) => b - a);
    mutate(f.id, (x) => ({ ...x, knownIds: [...new Set([...ids, ...x.knownIds])].slice(0, MAX_IDS), ...withNew(x, found) }));
    return found;
  }
  if (!f.lastSeenId) {
    // Followed without a starting point (or by an older version): the newest post becomes it.
    const posts = await fetchPage(undefined);
    const top = Math.max(0, ...posts.map((p) => p.id));
    mutate(f.id, (x) => ({ ...x, lastSeenId: Math.max(x.lastSeenId, top), ...withNew(x, []) }));
    return [];
  }
  /** @type {Post[]} */
  const found = [];
  let cursor = f.lastSeenId;
  for (let n = 0; n < MAX_PAGES; n++) {
    const posts = await fetchPage(`a${cursor}`);
    found.push(...posts.filter((p) => p.id > cursor));
    const top = Math.max(cursor, ...posts.map((p) => p.id));
    // Saved after every page, so a round stopped halfway keeps what it found.
    mutate(f.id, (x) => ({ ...x, lastSeenId: Math.max(x.lastSeenId, top), ...withNew(x, found) }));
    if (posts.length < PAGE || top === cursor) break;
    cursor = top;
  }
  return found.sort((a, b) => b.id - a.id);
}

/**
 * Whether a failure should end the round: e621 asked to slow down, had a server error, or
 * couldn't be reached. Anything else (a bad search, a deleted pool) is that follow's alone.
 * @param {unknown} e
 * @returns {e is InstanceType<typeof HttpError>}
 */
function stopsRound(e) {
  if (!(e instanceof HttpError)) return false;
  return e.status === 429 || e.status >= 500 || (e.status === 0 && /^Network error/.test(e.message));
}

/**
 * Saves a follow's new posts (auto-save): not blacklisted, not in a rating unticked
 * under Default ratings, and at most MAX_AUTOSAVE a round.
 * @param {Follow} f
 * @param {Post[]} posts newest first
 */
async function saveNewPosts(f, posts) {
  const s = settings.get();
  const rules = blacklist.parse(s.blacklist);
  const wanted = posts.filter((p) => s.defaultRatings[p.rating] && !blacklist.matches(rules, p));
  const skipped = posts.length - wanted.length;
  const skipNote = skipped ? ` ${skipped} skipped by your blacklist or default ratings.` : '';
  if (!wanted.length) { announce(`Auto-save: all ${skipped} new from ${f.label} skipped by your blacklist or default ratings.`, 'ok'); return; }
  // The oldest first, so what's left over is the newest, still marked new in the list.
  const ids = wanted.map((p) => p.id).sort((a, b) => a - b).slice(0, MAX_AUTOSAVE);
  const left = wanted.length - ids.length;
  saving = `Saving ${ids.length} new from ${f.label}…`; emit();
  try {
    const sum = await jobs.submit(library.saveJob(ids, destFor(f), {
      kind: 'autosave',
      label: `Auto-save ${ids.length} new from ${f.label}`,
      onEvent: (evt) => { if (evt.total) { saving = `Saving new from ${f.label}: ${evt.done}/${evt.total}`; emit(); } },
    })).promise;
    if (!sum) { saving = ''; emit(); return; }
    const more = left ? ` ${left} more are marked new in Following; open it and use Select all, then Save selected, to get them.` : '';
    announce(`Auto-saved ${sum.saved} new post${sum.saved === 1 ? '' : 's'} from ${f.label}.${sum.failed ? ` ${sum.failed} failed (see Jobs).` : ''}${skipNote}${more}`, sum.failed ? 'err' : 'ok');
  } catch (e) {
    announce(`Couldn't auto-save from ${f.label}: ${errorMessage(e)}`, 'err');
  }
}

/**
 * One round: checks follows not checked within `minAgeMs`, one at a time.
 * @param {number} minAgeMs
 * @returns {Promise<FollowRoundResult>}
 */
async function round(minAgeMs) {
  const now = Date.now();
  const all = settings.get().follows;
  const due = all.filter((f) => now - f.lastChecked >= minAgeMs);
  /** @type {FollowRoundResult} */
  const res = { checked: 0, skipped: all.length - due.length, failed: 0, found: 0, stopped: null };
  progress = { done: 0, total: due.length }; emit();
  /** @type {Array<[Follow, Post[]]>} */
  const toSave = [];
  try {
    for (const f0 of due) {
      // It may have been unfollowed while earlier ones were checked.
      const f = settings.get().follows.find((x) => x.id === f0.id);
      if (!f) continue;
      try {
        const found = await checkOne(f);
        res.checked++; res.found += found.length;
        if (found.length) onChanged();
        if (found.length && f.autoSave) toSave.push([f, found]);
      } catch (e) {
        if (stopsRound(e)) {
          res.stopped = e.status === 429 ? 'e621 asked the app to slow down' : `e621 isn't answering (${errorMessage(e)})`;
          // This one waits for its next turn instead of being asked again at once.
          mutate(f.id, (x) => ({ ...x, lastChecked: Date.now(), lastError: res.stopped || '' }));
          stoppedUntil = Date.now() + STOPPED_COOLDOWN_MS;
          break;
        }
        // A bad search or a deleted pool or set: note it and go on.
        res.failed++;
        mutate(f.id, (x) => ({ ...x, lastChecked: Date.now(), lastError: errorMessage(e) }));
      }
      progress = { done: res.checked + res.failed, total: due.length }; emit();
    }
  } finally {
    progress = null; lastRound = Date.now();
    settings.flush();
    onChanged(); emit();
  }
  // Saves start after the checks, so downloads never hold the checks up.
  for (const [f, posts] of toSave) await saveNewPosts(f, posts);
  return res;
}

/** @param {number} minAgeMs */
function runRound(minAgeMs) {
  if (!running) running = round(minAgeMs).finally(() => { running = null; });
  return running;
}

/**
 * Check now: everything not checked in the last 10 minutes, unless e621 stopped the
 * last round a moment ago.
 * @returns {Promise<FollowRoundResult>}
 */
async function checkNow() {
  const wait = stoppedUntil - Date.now();
  if (!running && wait > 0) {
    return { checked: 0, skipped: settings.get().follows.length, failed: 0, found: 0, stopped: `e621 stopped the last check; try again in ${Math.ceil(wait / 60e3)} min` };
  }
  return runRound(CHECK_NOW_SKIP_MS);
}

/** The timer: follows due under the interval setting. */
function tick() {
  if (!settings.get().follows.length || Date.now() < stoppedUntil) return;
  const every = settings.get().followCheckHours * 3600e3;
  // Some slack, so a follow checked just after the last round isn't left a whole cycle.
  runRound(every - TICK_MS).catch(() => { /* tried again next tick */ });
}

/**
 * @param {{ status: (s: FollowStatus) => void, changed: () => void }} hooks
 */
function start(hooks) {
  onStatus = hooks.status;
  onChanged = hooks.changed;
  // At start, everything not checked in the last 10 minutes; after that, what's due.
  startTimer = setTimeout(() => { if (settings.get().follows.length) checkNow().catch(() => { /* tried again next tick */ }); }, START_DELAY_MS);
  tickTimer = setInterval(tick, TICK_MS);
}

function stop() {
  if (startTimer) clearTimeout(startTimer);
  if (tickTimer) clearInterval(tickTimer);
  if (clearTimer) clearTimeout(clearTimer);
  startTimer = tickTimer = clearTimer = null;
  settings.flush();
}

/** Follows were replaced from a backup: tell the window and check soon. */
function restored() { onChanged(); emit(); }

module.exports = { restored, start, stop, list, add, remove, restore, setAutoSave, markSeen, checkNow, status, destFor };
