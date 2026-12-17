'use strict';

// ---------- small helpers ----------
/** The message of anything thrown. @param {unknown} e */
const errText = (e) => (e instanceof Error ? e.message : e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e));
/**
 * The element matching a selector. Throws when there is none: every $() lookup is of an
 * element the page always has, so a miss is a bug. Use querySelector for optional ones.
 * @template {Element} [T=HTMLElement]
 * @param {string} s
 * @param {ParentNode} [r]
 * @returns {T}
 */
function $(s, r = document) {
  const el = r.querySelector(s);
  if (!el) throw new Error(`Missing element: ${s}`);
  return /** @type {T} */ (/** @type {unknown} */ (el));
}
/**
 * @template {Element} [T=HTMLElement]
 * @param {string} s
 * @param {ParentNode} [r]
 * @returns {T[]}
 */
const $$ = (s, r = document) => /** @type {T[]} */ ([...r.querySelectorAll(s)]);
/**
 * Builds an element. attrs: class, text, style (object), on<event> handlers, anything else
 * as an attribute (true = present, false/null/undefined = left out).
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Record<string, any> | null} [attrs]
 * @param {...(Kid | Kid[])} kids
 * @returns {HTMLElementTagNameMap[K]}
 */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
/** Notes with a button kept on screen at once. */
const TOASTS_KEPT = 3;
/** A paused note stays at least this long after the pointer or focus leaves it. */
const TOAST_MIN_REST_MS = 1500;
let labelIds = 0;
/**
 * A form row's label, tied to the first control in it, so screen readers name the control
 * and a click on the label focuses it.
 * @param {string} text
 * @param {unknown[]} parts what follows the label in the row
 */
function labelFor(text, parts) {
  const l = h('label', {}, text);
  for (const p of parts.flat()) {
    if (!(p instanceof HTMLElement)) continue;
    const c = p.matches('input, select, textarea') ? p : p.querySelector('input, select, textarea');
    if (!c) continue;
    if (!c.id) c.id = `field-${++labelIds}`;
    l.htmlFor = c.id;
    break;
  }
  return l;
}
/**
 * What a post is called to screen readers: its number, artists, rating, and if it's a video.
 * @param {Post} p
 */
function postName(p) {
  const artists = p.tags.filter((t) => catOf(t, p) === 'artist' && !S.notArtists.has(t)).slice(0, 3);
  const by = artists.length ? `, by ${artists.join(', ').replace(/_/g, ' ')}` : '';
  const rating = { s: 'safe', q: 'questionable', e: 'explicit' }[p.rating] || '';
  return `Post #${p.id}${by}${rating ? `, ${rating}` : ''}${isVideo(p) ? ', video' : ''}`;
}
/** @param {number} n */
const fmtNum = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
/** @param {number} b */
const fmtBytes = (b) => b >= 1 << 30 ? (b / (1 << 30)).toFixed(2) + ' GB' : b >= 1 << 20 ? (b / (1 << 20)).toFixed(1) + ' MB' : (b / 1024).toFixed(0) + ' KB';
/**
 * @template {unknown[]} A
 * @param {(...a: A) => void} fn
 * @param {number} ms
 * @returns {(...a: A) => void}
 */
const debounce = (fn, ms) => {
  /** @type {number | undefined} */
  let t = undefined;
  return (...a) => { clearTimeout(t); t = window.setTimeout(() => fn(...a), ms); };
};
/** @param {Post} p */
const isVideo = (p) => ['webm', 'mp4'].includes(p.ext || '');
/** @param {string} t */
const prettyTag = (t) => t.replace(/_/g, ' ');

/** @param {string | null | undefined} url */
function media(url) { return url ? url.replace(/^https:\/\/static1\.e621\.net\//, 'e6media://cdn/') : null; }
/** @param {Post} p */
function thumbOf(p) {
  if (p.local && !isVideo(p) && p.ext !== 'swf') return `e6media://post/${p.id}`;
  return media(p.previewUrl);
}
/** @param {Post} p @param {boolean} [original] */
function fullOf(p, original) {
  if (p.local) return `e6media://post/${p.id}`;
  if (isVideo(p) || p.ext === 'gif' || original) return media(p.fileUrl);
  return media(p.sampleUrl || p.fileUrl);
}

/** A larger still for hover zoom: the sample (a video's sample is its still). @param {Post} p */
function sampleOf(p) {
  if (p.local && !isVideo(p) && p.ext !== 'swf') return `e6media://post/${p.id}`;
  if (isVideo(p) || p.ext === 'swf' || p.ext === 'gif') return media(p.sampleUrl) || thumbOf(p);
  return media(p.sampleUrl || p.fileUrl);
}

/** @param {string | Node} msg @param {string} [kind] @param {number} [ms] */
function toast(msg, kind = '', ms = 4500) {
  // A note with a button (Undo, Show in folder…) stays until it's closed, so it can be reached
  // from the keyboard however slowly (WCAG 2.2.1); only the last few such notes are kept.
  const action = msg instanceof Element && !!msg.querySelector('button');
  const t = h('div', { class: `toast ${kind}` }, msg);
  // Errors are read out at once, from their own region (the notes region is polite); the
  // note itself shows in the usual place.
  if (kind === 'err' && !action) t.setAttribute('aria-hidden', 'true'); // read from #alerts instead
  if (kind === 'err') { const a = $('#alerts'); a.textContent = ''; setTimeout(() => { a.textContent = t.textContent || ''; }, 50); }
  if (action) {
    t.classList.add('stays');
    t.append(h('button', { class: 'toast-x', title: 'Close this message', 'aria-label': 'Close this message', onclick: () => t.remove() }, '×'));
    const kept = $$('#toasts .toast.stays');
    for (const old of kept.slice(0, Math.max(0, kept.length - (TOASTS_KEPT - 1)))) old.remove();
  }
  $('#toasts').append(t);
  if (action) return;
  // Plain notes go after a while, but not while they're pointed at or have the focus.
  let left = ms, started = Date.now();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer = setTimeout(() => t.remove(), left);
  const pause = () => { if (timer === undefined) return; clearTimeout(timer); timer = undefined; left -= Date.now() - started; };
  const resume = () => { if (timer !== undefined || t.matches(':hover, :focus-within')) return; started = Date.now(); timer = setTimeout(() => t.remove(), Math.max(left, TOAST_MIN_REST_MS)); };
  t.addEventListener('mouseenter', pause); t.addEventListener('focusin', pause);
  t.addEventListener('mouseleave', resume); t.addEventListener('focusout', () => setTimeout(resume, 0));
}


// ---------- state ----------
const CAT_ORDER = ['artist', 'copyright', 'character', 'species', 'general', 'meta', 'lore', 'contributor', 'invalid'];
/** @type {AppState} */
const S = {
  // Filled in by init() before anything reads it.
  settings: /** @type {UiSettings} */ (/** @type {unknown} */ (null)),
  /** Artist-category tags that aren't artists (from the main process). @type {Set<string>} */
  notArtists: new Set(),
  source: { type: 'latest' },
  tagStates: new Map(),        // tag -> 'on' | 'ex'
  ratings: { s: true, q: true, e: true },
  posts: [], postIds: new Set(),
  loading: false, done: false, gen: 0, emptyPages: 0,
  /** Pages in a row that Hide (viewed) left empty; paging pauses after 3. */
  viewedEmpty: 0, viewedPaused: false,
  selected: new Set(), anchor: null,
  groupBy: null,
  cats: new Map(),             // tag -> category
  poolNames: new Map(),
  saved: new Set(),
  removed: new Set(),          // posts removed from the library before (the record)
  newIds: new Set(),           // posts marked "new" (opened from Following)
  focusId: null,               // the post with the keyboard focus ring
  blRules: [], showHidden: false,
  cells: new Map(),
  view: { list: [], idx: -1, original: false },
};

// ---------- query ----------
/** A tag as typed in a search: wolf, -wolf (exclude) or ~wolf (any of). @param {string} t @param {TagState} st */
const tokenOf = (t, st) => (st === 'on' ? t : st === 'ex' ? '-' + t : '~' + t);
/** The other way round. @param {string} tok @returns {[string, TagState] | null} */
function parseToken(tok) {
  const m = tok.match(/^([-~]?)(.+)$/);
  if (!m || !m[2] || /^[-~]/.test(m[2])) return null;
  return [m[2], m[1] === '-' ? 'ex' : m[1] === '~' ? 'any' : 'on'];
}
/**
 * The tags and ratings of a search as e621 gets them. The one place that decides this,
 * for the search itself, saved searches and follows.
 * @param {Map<string, TagState>} states @param {Record<Rating, boolean>} ratings @returns {string[]}
 */
function stateTokens(states, ratings) {
  /** @type {string[]} */
  const out = [];
  // One "any of" tag on its own is just a tag e621 has to match.
  const anyCount = [...states.values()].filter((v) => v === 'any').length;
  for (const [t, st] of states) out.push(st === 'any' && anyCount === 1 ? t : tokenOf(t, st));
  const r = /** @type {Rating[]} */ (['s', 'q', 'e']).filter((k) => ratings[k]);
  if (r.length === 1) out.push('rating:' + r[0]);
  else if (r.length === 2) out.push('-rating:' + /** @type {Rating[]} */ (['s', 'q', 'e']).find((x) => !ratings[x]));
  return out;
}
/** @returns {string[]} */
const tagTokens = () => stateTokens(S.tagStates, S.ratings);
/** The same tokens in any order count as the same search. @param {string} q */
const sameSearchKey = (q) => q.trim().split(/\s+/).filter(Boolean).sort().join(' ');
/** @returns {string[]} */
function sourceTokens() {
  const s = S.source;
  if (s.type === 'set') return ['set:' + s.shortname];
  if (s.type === 'fav') return ['fav:' + s.user];
  if (s.type === 'browse') return Browse.queryTokens();
  return [];
}
const isClientSource = () => ['pool', 'library'].includes(S.source.type);
function queryString() { return [...sourceTokens(), ...(isClientSource() ? [] : tagTokens())].join(' '); }

// e621 refuses a search with more than 40 tags (config tag_query_limit). Everything
// counts except rating:s, status:deleted and limit:, as in e621ng's is_unlimited_tag?
// (config/danbooru_default_config.rb; counted in app/logical/tag_query.rb).
// Keep the pattern below in step with it.
const TAG_LIMIT = 40;
/** @param {string} q */
const tagCount = (q) => q.split(' ').filter((t) => t && !/^(-?status:deleted|rating:s.*|limit:.+)$/i.test(t)).length;
/** How many tags the search sends, or 0 when it's filtered here (pool, library). */
const searchTagCount = () => (isClientSource() ? 0 : tagCount(queryString()));

/** @param {Post} p */
function passesClient(p) {
  if (!S.ratings[p.rating]) return false;
  if (!isClientSource()) return true;
  const ts = Blacklist.tagSetOf(p);
  let any = 0, anyHit = false;
  for (const [t, st] of S.tagStates) {
    if (st === 'on' && !ts.has(t)) return false;
    if (st === 'ex' && ts.has(t)) return false;
    if (st === 'any') { any++; if (ts.has(t)) anyHit = true; }
  }
  return !any || anyHit;
}
/** @param {Post} p */
const isHidden = (p) => Blacklist.matches(S.blRules, p);
function visiblePosts() {
  return S.posts.filter((p) => passesClient(p) && (S.showHidden || !isHidden(p)) && !Viewed.hidden(p.id));
}

function sourceLabel() {
  const s = S.source;
  switch (s.type) {
    case 'pool': return `Pool #${s.id}: ${s.name || ''}`;
    case 'set': return `Set: ${s.name || s.shortname}`;
    case 'fav': return `Favorites of ${s.user}`;
    case 'post': return `From post #${s.id}`;
    case 'browse': return 'Browse mode (drifting)';
    case 'library': return 'Offline library';
    default: {
      const on = [...S.tagStates].filter(([, v]) => v === 'on').map(([k]) => k);
      return on.length ? 'Search: ' + on.map(prettyTag).join(', ') : 'Latest posts';
    }
  }
}

// ---------- loading ----------
/**
 * @param {Source} src
 * @param {{ keepTags?: boolean, newIds?: Set<number> }} [opts]  newIds: posts to mark "new"
 */
function setSource(src, { keepTags = false, newIds = new Set() } = {}) {
  if (S.source.type === 'browse' && src.type !== 'browse') Browse.stop();
  Follows.leaving();
  S.source = src;
  S.newIds = newIds;
  if (!keepTags) S.tagStates.clear();
  S.selected.clear();
  reload();
}

function reload() {
  S.gen++;
  Viewed.newView();
  S.posts = []; S.postIds = new Set(); S.done = false; S.loading = false; S.emptyPages = 0; S.viewedEmpty = 0; S.viewedPaused = false;
  S.cells.clear();
  $('#grid').replaceChildren();
  $('#endNote').textContent = '';
  $('#gridWrap').scrollTop = 0;
  $('#sourceLabel').textContent = sourceLabel();
  $('#queryText').textContent = queryString() || '(no tags: newest posts first)';
  renderSidebar();
  updateCounts();
  Follows.refreshStar();
  refreshReadBtn();
  ArtistCard.update();
  loadMore();
}

/** The Read button: for a pool, or a saved pool folder. */
function refreshReadBtn() {
  const s = S.source;
  $('#readBtn').classList.toggle('hidden', !(s.type === 'pool' || (s.type === 'library' && s.target?.category === 'Pool')));
}
function readCurrent() {
  const s = S.source;
  if (s.type === 'pool') Reader.open({ poolId: s.id, name: s.name });
  else if (s.type === 'library' && s.target) Reader.open({ target: s.target });
}
const reloadSoon = debounce(reload, 450);

async function loadMore() {
  if (S.loading || S.done || S.viewedPaused) return;
  if (searchTagCount() > TAG_LIMIT) {
    S.done = true;
    $('#endNote').textContent = `This search has ${searchTagCount()} tags; e621 takes at most ${TAG_LIMIT}. Remove some in the sidebar to search.`;
    return;
  }
  S.loading = true;
  const gen = S.gen;
  $('#endNote').textContent = 'Loading…';
  try {
    /** @type {Post[]} */
    let batch = [];
    const s = S.source;
    if (s.type === 'pool') {
      const r = await e6.pools.posts(s.id);
      if (gen !== S.gen) return;
      s.name = r.pool.name;
      S.poolNames.set(r.pool.id, r.pool.name);
      $('#sourceLabel').textContent = sourceLabel();
      batch = r.posts; S.done = true;
    } else if (s.type === 'library') {
      const on = [...S.tagStates].filter(([, v]) => v === 'on').map(([k]) => k);
      const ex = [...S.tagStates].filter(([, v]) => v === 'ex').map(([k]) => k);
      batch = await e6.library.posts({ tags: on, exclude: ex, target: s.target || null });
      S.done = true;
    } else {
      // Browse mode fetches about one drift step at a time, so a tag is added every N posts.
      const limit = s.type === 'browse' ? Browse.pageSize(S.settings.postsPerPage) : S.settings.postsPerPage;
      let page;
      if (s.type === 'browse') page = Browse.pageParam();
      else if (S.posts.length) page = 'b' + S.posts.reduce((m, p) => Math.min(m, p.id), Infinity); // no spread: lists can be huge
      else if (s.type === 'post') page = 'b' + (s.id + 1);
      // Random order: a fresh random page each time, so skip the response cache.
      const q = queryString();
      batch = await e6.posts.search({ tags: q, page, limit, ttlMs: q.includes('order:random') ? 0 : undefined });
      if (gen !== S.gen) return;
      if (s.type === 'browse') {
        Browse.onBatch(batch);
        const fresh = batch.filter((p) => !S.postIds.has(p.id));
        if (!fresh.length) { S.emptyPages++; if (S.emptyPages >= 3) { await Browse.stuck(); } }
        else S.emptyPages = 0;
        if (Browse.wantsPaging() && batch.length < limit) await Browse.exhausted();
      } else if (batch.length < limit) S.done = true;
    }
    if (gen !== S.gen) return;
    /** @type {Post[]} */
    const added = [];
    for (const p of batch) if (!S.postIds.has(p.id)) { S.postIds.add(p.id); S.posts.push(p); added.push(p); }
    await markSaved(added);
    if (gen !== S.gen) return;
    // Hide: a long run of posts you've viewed would page through the whole search; pause after 3 pages.
    if (added.length && Viewed.mode() === 'hide' && added.every((p) => Viewed.hidden(p.id) || !passesClient(p))) {
      if (++S.viewedEmpty >= 3 && !S.done) S.viewedPaused = true;
    } else if (added.length) S.viewedEmpty = 0;
    if (S.source.type === 'browse') Browse.onPostsShown(added.filter((p) => passesClient(p) && !isHidden(p)).length);
    renderGrid();
    renderSidebar();
    updateCounts();
    resolveSidebarCats();
    const src = S.source;
    if (src.type === 'post' && S.view.idx < 0 && !src.opened) {
      src.opened = true;
      const i = visiblePosts().findIndex((p) => p.id === src.id);
      if (i >= 0) openViewer(src.id);
    }
  } catch (e) {
    if (gen === S.gen) {
      toast(`Couldn't load posts: ${errText(e)}`, 'err', 8000);
      S.done = true;
      $('#endNote').replaceChildren(`Couldn't load posts: ${errText(e)} `, h('button', { onclick: () => reload() }, 'Try again'));
      if (!S.posts.length) $('#endNote').replaceChildren(h('span', { class: 'small' }, errText(e))); // the buttons are on the screen below
      if (!S.posts.length) $('#grid').replaceChildren(h('div', { class: 'empty' }, h('div', { class: 'empty-art offline', 'aria-hidden': 'true' }), h('div', {}, 'Couldn\'t reach e621. Your saved posts are still in Library.'),
        h('div', { class: 'empty-actions' }, h('button', { class: 'accent', onclick: () => reload() }, 'Try again'), h('button', { onclick: () => setSource({ type: 'library' }) }, 'Open Library'))));
    }
    return;
  } finally {
    if (gen === S.gen) S.loading = false;
  }
  if (gen !== S.gen) return;
  ArtistCard.update();
  const vis = visiblePosts().length;
  if (S.viewedPaused) {
    const n = Viewed.hiddenCount(S.posts.filter(passesClient));
    $('#endNote').replaceChildren(`${fmtNum(n)} viewed posts hidden so far. `,
      h('button', { onclick: () => { S.viewedPaused = false; S.viewedEmpty = 0; loadMore(); } }, 'Load more'), ' ',
      h('button', { onclick: () => Viewed.setMode('dim') }, 'Dim them instead'));
  } else $('#endNote').textContent = S.done ? (vis ? 'End of results.' : '') : '';
  if (!vis && (S.done || S.viewedPaused)) $('#grid').replaceChildren(h('div', { class: 'empty' }, h('div', { class: 'empty-art', 'aria-hidden': 'true' }), h('div', {}, emptyMessage())));
  // Keep filling while the bottom of the list is on screen.
  requestAnimationFrame(() => { if (!S.done && sentinelVisible()) setTimeout(loadMore, 50); });
}

/** @returns {string | Node} */
function emptyMessage() {
  const loaded = S.posts.filter(passesClient);
  const viewedN = Viewed.hiddenCount(loaded);
  if (viewedN && loaded.every((p) => Viewed.hidden(p.id) || (!S.showHidden && isHidden(p)))) {
    return h('span', {}, `You've viewed all ${fmtNum(viewedN)} posts ${S.viewedPaused ? 'loaded so far' : 'here'}, and Hide is on. `,
      h('button', { onclick: () => Viewed.setMode('dim') }, 'Dim them instead'));
  }
  if (loaded.length && !S.showHidden && loaded.every(isHidden)) return `Your blacklist hides all ${loaded.length} posts here. Tick "Show blacklisted" to see them blurred, or edit the blacklist in Settings.`;
  if (S.source.type === 'library') return S.tagStates.size ? 'No saved posts match these tags. Clear the sidebar tags to see everything you saved.' : 'Nothing saved here yet. Select posts and use "Save selected", or press S in the viewer. Click the F-e6-tch logo to go back to e621.';
  if (S.source.type === 'fav') return 'No favorites to show. This user may have none, or keeps them private (yours need your API key in Settings).';
  if (S.source.type === 'set') return 'This set is empty, or its posts are hidden by your ratings or tags.';
  return 'Nothing matches. Try fewer tags, untick an excluded tag, or turn on more ratings.';
}

function sentinelVisible() {
  const r = $('#sentinel').getBoundingClientRect();
  return r.top < window.innerHeight + 600;
}

/** @param {Post[]} posts @param {{ fresh?: boolean }} [opts] */
async function markSaved(posts, { fresh = false } = {}) {
  if (!posts.length) return;
  try {
    const all = posts.map((p) => p.id);
    const [ids, gone] = await Promise.all([e6.library.saved(all), e6.record.removedOf(all)]);
    // fresh: the library changed, so marks for posts no longer saved (or removed) go too.
    if (fresh) { S.saved.clear(); S.removed.clear(); }
    for (const id of ids) S.saved.add(id);
    for (const id of gone) S.removed.add(id);
  } catch { /* the saved marks are a nicety; posts show without them */ }
}

// ---------- tag categories ----------
/**
 * A tag's category, from the lookups so far or the post's own grouping; null if unknown.
 * @param {string} t
 * @param {Post} [post]
 * @returns {string | null}
 */
function catOf(t, post) {
  const known = S.cats.get(t);
  if (known) return known;
  if (post && post.tagsByCat) for (const [c, list] of Object.entries(post.tagsByCat)) if (list.includes(t)) return c;
  return null;
}
/**
 * Looks up categories of tags not known yet; true when any were looked up.
 * @param {string[]} names
 * @param {number} [prio]
 */
async function resolveCats(names, prio = 2) {
  const need = [...new Set(names)].filter((n) => !S.cats.has(n));
  if (!need.length) return false;
  const info = await e6.tags.info(need, prio);
  for (const [n, i] of Object.entries(info)) S.cats.set(n, i.category);
  return true;
}
let catBusy = false;
async function resolveSidebarCats() {
  if (catBusy) return;
  catBusy = true;
  try {
    const counts = tagCounts();
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 160).map(([t]) => t);
    const active = [...S.tagStates.keys()];
    // Old-format posts carry categories already.
    for (const p of S.posts) if (p.tagsByCat) for (const [c, l] of Object.entries(p.tagsByCat)) for (const t of l) S.cats.set(t, /** @type {TagCategory} */ (c));
    if (await resolveCats([...active, ...top], 2)) renderSidebar();
    if (S.groupBy && !['pool', 'rating'].includes(S.groupBy)) {
      const all = S.posts.flatMap((p) => p.tags).filter((t) => !S.cats.has(t));
      if (all.length) {
        $('#stJob').textContent = `Looking up ${new Set(all).size} tag categories for grouping…`;
        try { if (await resolveCats(all, 1)) renderGrid(); } finally { $('#stJob').textContent = ''; }
      }
    }
  } catch (e) { /* categories are cosmetic; the next load retries */ }
  finally { catBusy = false; }
}

// ---------- grid ----------
/** @param {Post} p @returns {HTMLElement} */
function cellFor(p) {
  let c = S.cells.get(p.id);
  if (c) return c;
  const badges = h('div', { class: 'badges' },
    h('span', { class: `b r-${p.rating}` }, p.rating.toUpperCase()),
    isVideo(p) ? h('span', { class: 'b vid' }, p.duration ? `▶ ${Math.round(p.duration)}s` : '▶') : null,
    p.ext === 'gif' ? h('span', { class: 'b gif' }, 'GIF') : null,
    p.ext === 'swf' ? h('span', { class: 'b' }, 'SWF') : null,
    h('span', { class: 'b', 'data-score': '1' }, `★${p.score}`),
    h('span', { class: 'b saved', 'data-saved': '1' }, 'saved'),
    h('span', { class: 'b removed', 'data-removed': '1', title: 'You removed this from your library before' }, 'removed'),
    S.newIds.has(p.id) ? h('span', { class: 'b new', title: 'New since you last opened this from Following' }, 'new') : null);
  const src = thumbOf(p);
  // A checkbox to screen readers: arrow keys move the focus to it, Space selects it, Enter opens it.
  c = h('div', { class: 'cell', 'data-id': p.id, role: 'checkbox', tabindex: '-1', 'aria-label': postName(p), 'aria-description': 'Enter opens it, Space selects it', title: `#${p.id}  ${p.tags.slice(0, 30).join(' ')}` },
    src ? h('img', { src, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' }) : h('div', { class: 'empty', style: { padding: '30% 8px', fontSize: '12px' }, title: p.deleted ? 'This post was deleted on e621.' : 'e621 hides this post from guests. Add your username and API key in Settings to see it.' }, p.deleted ? 'Deleted' : 'Hidden from guests'),
    h('div', { class: 'chk' }), badges);
  S.cells.set(p.id, c);
  return c;
}
/** @param {HTMLElement} c @param {Post} p */
function paintCell(c, p) {
  c.classList.toggle('sel', S.selected.has(p.id));
  c.setAttribute('aria-checked', String(S.selected.has(p.id)));
  c.classList.toggle('focus', S.focusId === p.id);
  c.classList.toggle('bl', isHidden(p));
  c.classList.toggle('viewed', Viewed.dimmed(p.id));
  Actions.paintCell(c, p);
  const sv = c.querySelector('[data-saved]');
  if (!(sv instanceof HTMLElement)) return;
  sv.style.display = S.saved.has(p.id) || p.local ? '' : 'none';
  const rm = c.querySelector('[data-removed]');
  if (rm instanceof HTMLElement) rm.style.display = S.removed.has(p.id) && !S.saved.has(p.id) && !p.local ? '' : 'none';
}

/** @param {Post} p @returns {string[]} */
function groupKeys(p) {
  const g = S.groupBy;
  /** @type {Record<Rating, string>} */
  const names = { s: 'Safe', q: 'Questionable', e: 'Explicit' };
  if (g === 'rating') return [names[p.rating] || p.rating];
  if (g === 'pool') return p.pools.length ? [`pool:${p.pools[0]}`] : ['(not in a pool)'];
  const hits = p.tags.filter((t) => catOf(t, p) === g && !S.notArtists.has(t));
  if (!hits.length && p.tags.some((t) => catOf(t, p) === null)) return ['(looking up tags…)'];
  return [hits[0] || `(no ${g} tag)`];
}

function renderGrid() {
  const grid = $('#grid');
  const vis = visiblePosts();
  const frag = document.createDocumentFragment();
  if (!S.groupBy) {
    const cells = h('div', { class: 'cells' });
    for (const p of vis) { const c = cellFor(p); paintCell(c, p); cells.append(c); }
    frag.append(cells);
  } else {
    /** @type {Map<string, Post[]>} */
    const groups = new Map();
    for (const p of vis) for (const k of groupKeys(p)) { let l = groups.get(k); if (!l) { l = []; groups.set(k, l); } l.push(p); }
    const entries = [...groups.entries()];
    entries.sort((a, b) => (Number(a[0].startsWith('(')) - Number(b[0].startsWith('('))) || b[1].length - a[1].length);
    /** @type {number[]} */
    const missingPools = [];
    for (const [k] of entries) { const id = k.startsWith('pool:') ? Number(k.slice(5)) : 0; if (id && !S.poolNames.has(id)) missingPools.push(id); }
    if (missingPools.length) e6.pools.info(missingPools).then((m) => { for (const [id, info] of Object.entries(m)) S.poolNames.set(Number(id), info.name); renderGrid(); }).catch(() => { /* pool names are optional labels */ });
    for (const [k, list] of entries) {
      let title = k, extra = null;
      if (k.startsWith('pool:')) {
        const id = Number(k.slice(5));
        title = `Pool #${id}${S.poolNames.has(id) ? ': ' + S.poolNames.get(id) : ''}`;
        extra = h('span', {}, h('button', { onclick: () => setSource({ type: 'pool', id }) }, 'Open pool'),
          h('button', { title: 'Read the whole pool full-window, a page at a time', onclick: () => Reader.open({ poolId: id, name: S.poolNames.get(id) }) }, 'Read'));
      } else if (!k.startsWith('(') && S.groupBy !== 'rating') {
        title = prettyTag(k);
        extra = h('button', { onclick: () => { setSource({ type: 'latest' }); S.tagStates.set(k, 'on'); reload(); } }, 'Search');
      }
      frag.append(h('div', { class: 'group-h' }, title, h('span', { class: 'ct' }, `${list.length}`),
        h('button', { onclick: () => { for (const p of list) S.selected.add(p.id); repaint(); } }, 'Select'), extra));
      const cells = h('div', { class: 'cells' });
      for (const p of list) { const c = /** @type {HTMLElement} */ (cellFor(p).cloneNode(true)); c.dataset.id = String(p.id); paintCell(c, p); cells.append(c); }
      frag.append(cells);
    }
  }
  grid.replaceChildren(frag);
}

function repaint() {
  const byId = new Map(S.posts.map((p) => [p.id, p]));
  for (const c of $$('#grid .cell')) { const p = byId.get(Number(c.dataset.id)); if (p) paintCell(c, p); }
  updateCounts();
}

function updateCounts() {
  const vis = S.posts.filter(passesClient);
  const hidden = vis.filter(isHidden).length;
  const seenHidden = Viewed.hiddenCount(vis);
  $('#stCount').replaceChildren(`${vis.length} posts${hidden ? ` · ${hidden} blacklisted` : ''}`,
    seenHidden ? h('span', {}, ' · ', h('button', { class: 'link', title: 'Viewed posts are hidden. Click to dim them instead.', onclick: () => Viewed.setMode('dim') }, `${seenHidden} viewed, hidden`)) : '',
    S.selected.size ? ` · ${S.selected.size} selected` : '');
  $('#saveSel').toggleAttribute('disabled', !S.selected.size);
  // Remove: for saved posts (Library, or posts here that are saved).
  const savedSel = [...S.selected].filter((id) => S.saved.has(id) || S.source.type === 'library');
  $('#removeSel').classList.toggle('hidden', !savedSel.length);
  $('#cbzSel').classList.toggle('hidden', !S.selected.size);
  $('#removeSel').textContent = `Remove (${savedSel.length})`;
  $('#saveSel').textContent = S.selected.size ? `Save selected (${S.selected.size})` : 'Save selected';
  $('#saveSel').title = S.selected.size ? 'Save the selected posts to a folder on your computer' : 'Select posts first: Ctrl+click, Shift+click for a range, or the circle in a thumbnail\'s corner';
  document.body.classList.toggle('selecting', S.selected.size > 0);
}

/** @param {MouseEvent} e */
function onGridClick(e) {
  if (Actions.onGridClick(e)) return;
  const target = e.target instanceof Element ? e.target : null;
  const c = /** @type {HTMLElement | null} */ (target?.closest('.cell') ?? null);
  if (!c) return;
  const id = Number(c.dataset.id);
  // In the order shown (groups included), so a range is what you see between the two.
  const order = gridCells().map((x) => Number(x.dataset.id));
  if (e.shiftKey && S.anchor !== null) {
    const a = order.indexOf(S.anchor), b = order.indexOf(id);
    if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) S.selected.add(order[i]);
  } else if (e.ctrlKey || e.metaKey || target?.closest('.chk')) {
    if (S.selected.has(id)) S.selected.delete(id); else S.selected.add(id);
    S.anchor = id;
  } else {
    S.focusId = id;
    openViewer(id);
    return;
  }
  repaint();
}

// ---------- sidebar ----------
/** @returns {Map<string, number>} tag -> how many visible loaded posts have it */
function tagCounts() {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const p of S.posts) {
    if (!passesClient(p) || isHidden(p)) continue;
    for (const t of p.tags) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return counts;
}

/** @param {string} t @param {TagState} [to] */
function cycleTag(t, to) {
  const cur = S.tagStates.get(t);
  /** @type {TagState | null} */
  const next = to !== undefined ? (cur === to ? null : to) : (!cur ? 'on' : cur === 'on' ? 'ex' : null);
  if (next && next !== cur && searchTagCount() >= TAG_LIMIT && !cur && !isClientSource()) {
    toast(`e621 takes at most ${TAG_LIMIT} tags in a search. Remove one first.`, 'err');
    return;
  }
  if (next) S.tagStates.set(t, next); else S.tagStates.delete(t);
  if (S.source.type === 'latest' || S.source.type === 'post') S.source = { type: 'latest' };
  $('#sourceLabel').textContent = sourceLabel();
  $('#queryText').textContent = queryString() || '(no tags: newest posts first)';
  renderSidebar();
  if (isClientSource()) { renderGrid(); updateCounts(); } else reloadSoon();
}

/** @param {string} t @param {number | null} count @param {string} [extraCls] */
function tagRow(t, count, extraCls = '') {
  const st = S.tagStates.get(t);
  const cat = catOf(t) || 'general';
  // Active tags also show what e621 knows of them (renderer/tagcheck.js).
  const check = st ? TagCheck.cls(t) : '';
  const about = st ? TagCheck.title(t) : '';
  return h('div', {
    class: `tag cat-${cat} ${st || ''} ${check} ${extraCls}`, title: `${t}${about ? `\n${about}` : ''}${count !== null ? `\n${count} of the loaded posts have this tag` : ''}\nClick: on → exclude → off. Right-click: exclude. Shift+click: any of (posts need at least one of the ~ tags).`,
    onclick: (/** @type {MouseEvent} */ e) => cycleTag(t, e.shiftKey ? 'any' : undefined),
    oncontextmenu: (/** @type {MouseEvent} */ e) => { e.preventDefault(); cycleTag(t, 'ex'); },
  }, h('span', { class: 'mk' }, st === 'on' ? '+' : st === 'ex' ? '−' : st === 'any' ? '~' : ''), h('span', { class: 'nm' }, prettyTag(t)), count !== null ? h('span', { class: 'ct' }, fmtNum(count)) : null);
}

function renderSidebar() {
  for (const cb of $$('#ratings input').map((x) => /** @type {HTMLInputElement} */ (x))) cb.checked = !!S.ratings[/** @type {Rating} */ (cb.dataset.r)];
  const act = $('#activeSection');
  act.replaceChildren();
  const saveBtn = h('button', { title: 'Save this search (where it starts, tags, ratings and grouping) to the Saved searches list', onclick: () => Searches.saveCurrent() }, 'Save search');
  if (S.tagStates.size) {
    act.append(h('div', { class: 'cat-h' }, 'Active tags', h('span', { class: 'btnpair' }, saveBtn, h('button', { onclick: () => { S.tagStates.clear(); renderSidebar(); if (isClientSource()) { renderGrid(); updateCounts(); } else reload(); } }, 'Clear'))));
    const anyTags = [...S.tagStates].filter(([, v]) => v === 'any').map(([k]) => k);
    /** @param {string} t */
    const withHint = (t) => { act.append(tagRow(t, null)); const hn = TagCheck.hint(t); if (hn) act.append(hn); };
    for (const [t, v] of S.tagStates) if (v !== 'any') withHint(t);
    if (anyTags.length) {
      act.append(h('div', { class: 'any-h', title: 'Posts need every + tag, none of the − tags, and at least one ~ tag.' }, anyTags.length === 1 ? 'Any of (add another ~ tag; one on its own works like a normal tag):' : 'Any of:'));
      for (const t of anyTags) withHint(t);
    }
    TagCheck.ensure([...S.tagStates.keys()]);
    const n = searchTagCount();
    if (n > TAG_LIMIT - 5) act.append(h('div', { class: `limit ${n > TAG_LIMIT ? 'over' : ''}` }, n > TAG_LIMIT ? `${n} tags: e621 takes at most ${TAG_LIMIT}. Remove ${n - TAG_LIMIT} to search.` : `${n} of e621's ${TAG_LIMIT} tags used.`));
  } else if (S.source.type !== 'latest' && S.source.type !== 'browse') {
    act.append(h('div', { class: 'cat-h' }, 'This search', saveBtn));
  }
  Searches.noticed();
  Searches.renderPresets();
  const counts = tagCounts();
  const filter = /** @type {HTMLInputElement} */ ($('#tagFilter')).value.trim().toLowerCase().replace(/\s+/g, '_');
  let list = [...counts.entries()].filter(([t]) => !S.tagStates.has(t) && (!filter || t.includes(filter)));
  list.sort((a, b) => b[1] - a[1]);
  list = list.slice(0, filter ? 300 : 160);
  /** @type {Map<string, Array<[string, number]>>} */
  const byCat = new Map();
  for (const [t, n] of list) { const c = catOf(t) || 'general'; let l = byCat.get(c); if (!l) { l = []; byCat.set(c, l); } l.push([t, n]); }
  const box = $('#tagList');
  box.replaceChildren();
  if (!list.length) { box.append(h('div', { class: 'small' }, S.posts.length ? 'No tags match.' : '')); Follows.refreshStar(); return; }
  for (const c of CAT_ORDER) {
    const items = byCat.get(c);
    if (!items) continue;
    const cap = c === 'general' ? 80 : 30;
    box.append(h('div', { class: 'cat-h' }, c, h('span', {}, String(items.length))));
    for (const [t, n] of items.slice(0, cap)) box.append(tagRow(t, n));
  }
  Follows.refreshStar();
}

// ---------- tag input with autocomplete ----------
function setupTagInput() {
  /** @type {HTMLInputElement} */
  const input = $('#tagInput');
  const ac = $('#ac');
  /** @type {AutocompleteItem[]} */
  let items = [];
  let hl = -1;
  const close = () => { ac.classList.remove('open'); hl = -1; };
  /** @param {string} text */
  const add = async (text) => {
    const raw = text.trim().toLowerCase();
    if (!raw) return;
    input.value = ''; close();
    const typed = /** @type {Array<[string, TagState]>} */ (raw.split(/\s+/).map(parseToken).filter(Boolean));
    for (const [t, st] of await TagCheck.resolveTyped(typed)) S.tagStates.set(t, st);
    if (S.source.type === 'post') S.source = { type: 'latest' };
    renderSidebar();
    if (isClientSource()) { renderGrid(); updateCounts(); } else reload();
  };
  const show = () => {
    ac.replaceChildren(...items.map((it, i) => h('div', { class: i === hl ? 'hl' : '', onmousedown: (/** @type {MouseEvent} */ e) => { e.preventDefault(); add((input.value.match(/^[-~]/)?.[0] || '') + it.name); } },
      h('span', { class: `cat-${it.category}`, style: { color: `var(--c-${it.category})` } }, prettyTag(it.name), it.alias ? h('small', {}, ` ← ${it.alias}`) : null), h('small', {}, fmtNum(it.count)))));
    ac.classList.toggle('open', items.length > 0);
  };
  const lookup = debounce(async () => {
    const q = input.value.trim().replace(/^[-~]/, '').replace(/\s+/g, '_');
    if (q.length < 3 || q.includes(' ')) { items = []; show(); return; }
    try { items = await e6.tags.autocomplete(q); for (const it of items) S.cats.set(it.name, it.category); TagCheck.note(items); } catch { items = []; }
    hl = -1; show();
  }, 300);
  input.addEventListener('input', lookup);
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { hl = Math.min(items.length - 1, hl + 1); show(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { hl = Math.max(-1, hl - 1); show(); e.preventDefault(); }
    else if (e.key === 'Enter') { add(hl >= 0 ? (input.value.match(/^[-~]/)?.[0] || '') + items[hl].name : input.value); }
    else if (e.key === 'Escape') close();
  });
}

// ---------- viewer ----------
/** @param {number} id @param {Post[]} [list] */
function openViewer(id, list) {
  const posts = list || visiblePosts();
  const idx = posts.findIndex((p) => p.id === id);
  if (idx < 0) return;
  S.view = { list: posts, idx, original: false, external: !!list };
  $('#viewer').classList.remove('hidden');
  renderViewer();
}
function closeViewer() {
  Viewed.watch(null);
  $('#viewer').classList.add('hidden');
  const v = document.querySelector('#vStage video'); if (v instanceof HTMLVideoElement) v.pause();
  $('#vStage').replaceChildren();
  S.view.idx = -1;
}
/** @param {number} d */
function stepViewer(d) {
  const v = S.view;
  if (!v.external) v.list = visiblePosts();
  const cur = v.list[v.idx];
  let i = cur ? v.list.findIndex((p) => p.id === cur.id) : v.idx;
  i = Math.max(0, Math.min(v.list.length - 1, i + d));
  v.idx = i; v.original = false;
  renderViewer();
  if (!v.external && v.list.length - i < 8) loadMore();
}
/** @returns {Post | undefined} */
function currentPost() { return S.view.list[S.view.idx]; }

async function renderViewer() {
  const p = currentPost();
  if (!p) return closeViewer();
  Viewed.watch(p.id);
  Actions.paintViewer(p);
  const stage = $('#vStage');
  const old = stage.querySelector('video'); if (old) old.pause();
  const s = S.settings;
  if (p.ext === 'swf') stage.replaceChildren(h('div', { class: 'msg' }, 'Flash posts can\'t play here. Open this one on e621.'));
  else if (!p.local && !p.fileUrl) stage.replaceChildren(h('div', { class: 'msg' }, p.deleted ? 'This post was deleted.' : 'e621 hides this file from guests. Add your username and API key in Settings to see it.'));
  else if (isVideo(p)) {
    const v = h('video', { src: fullOf(p), controls: true, loop: true, autoplay: s.autoplayVideo, playsinline: true });
    v.muted = !!s.muteVideo;
    stage.replaceChildren(v);
  } else {
    const img = h('img', { src: fullOf(p, S.view.original), alt: postName(p), title: S.view.original ? 'Original' : 'Click for the original file' });
    img.addEventListener('click', () => { if (!S.view.original && !p.local) { S.view.original = true; renderViewer(); } });
    stage.replaceChildren(img);
    Notes.attach(/** @type {HTMLImageElement} */ (img), p, (n) => { if (currentPost() !== p) return; const c = $('#vInfo .notes-chip'); if (c) { c.textContent = `Notes (${n})`; c.classList.toggle('hidden', !n); } });
  }
  $('#vSel').textContent = S.selected.has(p.id) ? 'Selected ✓' : 'Select';
  $('#vSel').classList.toggle('on', S.selected.has(p.id));
  $('#vSave').textContent = S.saved.has(p.id) || p.local ? 'Saved ✓' : 'Save';
  $('#vRemove').classList.toggle('hidden', !(S.saved.has(p.id) || p.local));
  /** @type {Array<[string, string]>} */
  const kv = [
    ['Post', `#${p.id}${p.pending ? ' (pending)' : ''}`],
    ['Rating', /** @type {Record<Rating, string>} */ ({ s: 'Safe', q: 'Questionable', e: 'Explicit' })[p.rating] || p.rating],
    ['Score', `${p.score}  ·  ${p.favs} favs`],
    ['File', `${(p.ext || '').toUpperCase()} ${p.width || '?'}×${p.height || '?'}${p.size ? ' · ' + fmtBytes(p.size) : ''}${p.duration ? ' · ' + Math.round(p.duration) + 's' : ''}`],
    ['Posted', p.created ? new Date(p.created).toLocaleString() : '?'],
  ];
  if (p.savedIn) kv.push(['Saved in', p.savedIn + (p.compacted ? ' (zip)' : '')]);
  const info = h('div', {}, h('div', { class: 'kv' }, kv.flatMap(([k, v]) => [h('span', {}, k), h('span', {}, v)])), Notes.chip(Array.isArray(p.notes) ? p.notes.length : 0));
  if (p.pools.length) {
    info.append(h('div', { style: { marginTop: '6px' } }, 'Pools: ', ...p.pools.map((id) => h('span', {},
      h('a', { href: '#', onclick: (/** @type {Event} */ e) => { e.preventDefault(); closeViewer(); setSource({ type: 'pool', id }); } }, `#${id}`), ' ',
      h('button', { class: 'mini', title: 'Read this pool full-window, starting at this post', onclick: () => Reader.open({ poolId: id, name: S.poolNames.get(id), startAt: p.id }) }, 'Read pool from here'), ' '))));
  }
  if (p.parentId || p.children.length) {
    /** @type {Array<[string, number]>} */
    const rel = [...(p.parentId ? [/** @type {[string, number]} */ (['parent', p.parentId])] : []), ...p.children.map((c) => /** @type {[string, number]} */ (['child', c]))];
    info.append(h('div', {}, 'Related: ', ...rel.map(([k, id]) => h('a', { href: '#', onclick: (/** @type {Event} */ e) => { e.preventDefault(); closeViewer(); setSource({ type: 'post', id }); } }, `${k} #${id} `))));
  }
  if (p.sources.length) info.append(h('div', { style: { marginTop: '4px' } }, 'Sources: ', ...p.sources.slice(0, 5).map((u) => h('a', { href: '#', title: u, onclick: (/** @type {Event} */ e) => { e.preventDefault(); e6.shell.open(u); } }, (() => { try { return new URL(u).hostname + ' '; } catch { return 'link '; } })()))));
  if (p.description) info.append(h('div', { class: 'desc' }, p.description));
  $('#vInfo').replaceChildren(info);
  renderViewerTags(p);
  try { if (await resolveCats(p.tags, 0) && currentPost() === p) renderViewerTags(p); } catch { /* the tags stay uncategorised */ }
}

/** @param {Post} p */
function renderViewerTags(p) {
  /** @type {Map<string, string[]>} */
  const by = new Map();
  for (const t of p.tags) { const c = catOf(t, p) || 'general'; let l = by.get(c); if (!l) { l = []; by.set(c, l); } l.push(t); }
  const box = $('#vTags');
  box.replaceChildren();
  for (const c of CAT_ORDER) {
    const list = by.get(c);
    if (!list) continue;
    box.append(h('div', { class: 'cat-h' }, c));
    for (const t of list) {
      const st = S.tagStates.get(t);
      box.append(h('div', { class: `tag cat-${c} ${st || ''}`, title: 'Click the name to search for only this tag (replaces your search). Use + or − to add it to your search instead.' },
        h('span', { class: 'mk' }, st === 'on' ? '+' : st === 'ex' ? '−' : st === 'any' ? '~' : ''),
        h('span', { class: 'nm', onclick: () => { closeViewer(); S.source = { type: 'latest' }; S.tagStates.clear(); S.tagStates.set(t, 'on'); reload(); } }, prettyTag(t)),
        c === 'artist' ? h('button', { class: 'ai', title: 'Artist info: other names, links', 'aria-label': `Artist info for ${prettyTag(t)}`, onclick: (/** @type {Event} */ e) => { e.stopPropagation(); ArtistCard.popover(t, /** @type {HTMLElement} */ (e.currentTarget), p); } }, 'ⓘ') : '',
        h('span', { class: 'pm' },
          h('button', { title: 'Add to your search (posts must have it)', onclick: (/** @type {Event} */ e) => { e.stopPropagation(); cycleTag(t, 'on'); renderViewerTags(p); } }, '+'),
          h('button', { title: 'Exclude from your search (posts must not have it)', onclick: (/** @type {Event} */ e) => { e.stopPropagation(); cycleTag(t, 'ex'); renderViewerTags(p); } }, '−'),
          h('button', { title: 'Any of: posts need at least one of your ~ tags', onclick: (/** @type {Event} */ e) => { e.stopPropagation(); cycleTag(t, 'any'); renderViewerTags(p); } }, '~'))));
    }
  }
}

function setupViewer() {
  $('#vClose').onclick = closeViewer;
  $('#vPrev').onclick = () => stepViewer(-1);
  $('#vNext').onclick = () => stepViewer(1);
  $('#vOpen').onclick = () => { const p = currentPost(); if (p) e6.shell.open(`https://e621.net/posts/${p.id}`); };
  $('#vSel').onclick = () => { const p = currentPost(); if (!p) return; if (S.selected.has(p.id)) S.selected.delete(p.id); else S.selected.add(p.id); repaint(); renderViewer(); };
  $('#vSave').onclick = () => { const p = currentPost(); if (p) Dialogs.save([p.id]); };
  $('#vRemove').onclick = async () => {
    const p = currentPost();
    if (p && await Tidy.remove([p])) { if (S.source.type === 'library') closeViewer(); else renderViewer(); }
  };
  $('#vBrowse').onclick = () => { const p = currentPost(); if (p) Dialogs.browse(p); };
  $('#vStage').addEventListener('click', (e) => { if (e.target === $('#vStage')) closeViewer(); });
  Keys.addContext(() => ($('#viewer').classList.contains('hidden') ? null : 'viewer'));
  Keys.on('viewer.close', () => closeViewer());
  Keys.on('viewer.next', () => stepViewer(1));
  Keys.on('viewer.prev', () => stepViewer(-1));
  // Space plays and pauses a video instead.
  Keys.on('viewer.select', () => (document.querySelector('#vStage video') ? false : $('#vSel').click()));
}

// ---------- keyboard: the grid ----------
/** The thumbnails as shown (a post can appear in more than one group). */
const gridCells = () => $$('#grid .cell');

/** The cell with the focus ring, if it's still on screen. */
function focusedCell() {
  const c = /** @type {HTMLElement | null} */ (document.querySelector('#grid .cell.focus'));
  if (c) return c;
  return S.focusId === null ? null : gridCells().find((x) => Number(x.dataset.id) === S.focusId) || null;
}

/**
 * Moves the focus ring.
 * @param {HTMLElement | null} c
 * @param {{ extend?: boolean }} [opts]  extend: select everything from the anchor to here
 */
function setFocus(c, { extend = false } = {}) {
  if (!c) return;
  for (const x of $$('#grid .cell.focus')) x.classList.remove('focus');
  for (const x of $$('#grid .cell[tabindex="0"]')) x.tabIndex = -1;
  c.tabIndex = 0;
  c.classList.add('focus');
  const id = Number(c.dataset.id);
  const prev = S.focusId;
  S.focusId = id;
  c.scrollIntoView({ block: 'nearest' });
  // The real focus moves too (not only the ring), so screen readers follow it.
  if (!c.contains(document.activeElement)) c.focus({ preventScroll: true });
  if (extend) {
    const order = gridCells().map((x) => Number(x.dataset.id));
    if (S.anchor === null) S.anchor = prev ?? id;
    const a = order.indexOf(S.anchor), b = order.indexOf(id);
    if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) S.selected.add(order[i]);
    repaint();
  } else S.anchor = id;
  if (sentinelVisible()) loadMore();
}

/**
 * The cell next to `c` in a direction, by where cells sit on screen (so it works with
 * any column count and with group headings in between).
 * @param {HTMLElement} c
 * @param {'left' | 'right' | 'up' | 'down'} dir
 */
function neighbour(c, dir) {
  const cells = gridCells();
  const i = cells.indexOf(c);
  if (dir === 'left') return cells[i - 1] || null;
  if (dir === 'right') return cells[i + 1] || null;
  const r = c.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const rows = cells.map((x) => x.getBoundingClientRect()).map((b, k) => ({ k, b }))
    .filter(({ b }) => (dir === 'down' ? b.top > r.top + 2 : b.top < r.top - 2));
  if (!rows.length) return null;
  const rowTop = dir === 'down' ? Math.min(...rows.map((x) => x.b.top)) : Math.max(...rows.map((x) => x.b.top));
  const row = rows.filter((x) => Math.abs(x.b.top - rowTop) < 2);
  row.sort((a, b) => Math.abs(a.b.left + a.b.width / 2 - cx) - Math.abs(b.b.left + b.b.width / 2 - cx));
  return cells[row[0].k];
}

/** @param {'left' | 'right' | 'up' | 'down'} dir @param {boolean} extend */
function moveFocus(dir, extend) {
  const cur = focusedCell();
  if (!cur) { setFocus(firstOnScreen()); return; }
  setFocus(neighbour(cur, dir), { extend });
}

/** The first cell in view, so the first arrow press doesn't jump back to the top. */
function firstOnScreen() {
  const top = $('#gridWrap').getBoundingClientRect().top;
  const cells = gridCells();
  return cells.find((c) => c.getBoundingClientRect().bottom > top + 4) || cells[0] || null;
}

/** @param {number} sign 1 for Page Down, -1 for Page Up */
function pageFocus(sign) {
  let c = focusedCell();
  if (!c) { setFocus(firstOnScreen()); return; }
  const wrap = $('#gridWrap').getBoundingClientRect();
  const start = c.getBoundingClientRect().top;
  for (;;) {
    const n = neighbour(c, sign > 0 ? 'down' : 'up');
    if (!n || Math.abs(n.getBoundingClientRect().top - start) > wrap.height - c.offsetHeight) { if (n) c = n; break; }
    c = n;
  }
  setFocus(c);
}

function setupGridKeys() {
  Keys.on('grid.left', () => moveFocus('left', false));
  Keys.on('grid.right', () => moveFocus('right', false));
  Keys.on('grid.up', () => moveFocus('up', false));
  Keys.on('grid.down', () => moveFocus('down', false));
  Keys.on('grid.extendLeft', () => moveFocus('left', true));
  Keys.on('grid.extendRight', () => moveFocus('right', true));
  Keys.on('grid.extendUp', () => moveFocus('up', true));
  Keys.on('grid.extendDown', () => moveFocus('down', true));
  Keys.on('grid.first', () => setFocus(gridCells()[0] || null));
  Keys.on('grid.last', () => setFocus(gridCells().at(-1) || null));
  Keys.on('grid.pageUp', () => pageFocus(-1));
  Keys.on('grid.pageDown', () => pageFocus(1));
  Keys.on('grid.open', () => { const c = focusedCell(); if (!c) return false; openViewer(Number(c.dataset.id)); return true; });
  Keys.on('grid.toggle', () => {
    const c = focusedCell(); if (!c) return false;
    const id = Number(c.dataset.id);
    if (S.selected.has(id)) S.selected.delete(id); else S.selected.add(id);
    S.anchor = id; repaint();
    return true;
  });
  Keys.on('grid.clear', () => { if (!S.selected.size) return false; S.selected.clear(); repaint(); return true; });
  Keys.on('grid.findTag', () => { $('#tagInput').focus(); });
  Keys.on('viewer.favorite', () => Actions.viewerFav());
  Keys.on('viewer.voteUp', () => Actions.viewerVote(1));
  Keys.on('viewer.voteDown', () => Actions.viewerVote(-1));
  Keys.on('grid.zoom', () => Actions.zoomFocus());
  Keys.on('save', () => {
    if (Keys.context() === 'viewer') { $('#vSave').click(); return true; }
    const c = focusedCell();
    const ids = S.selected.size ? [...S.selected] : c ? [Number(c.dataset.id)] : [];
    if (!ids.length) return false;
    Dialogs.save(ids);
    return true;
  });
}

// ---------- status ----------
function setupStatus() {
  e6.onApiStatus((s) => {
    const paused = s.pausedUntil > Date.now();
    $('#stApi').textContent = paused ? 'e621 asked us to slow down, waiting…' : s.queued ? `e621: ${s.queued} request${s.queued === 1 ? '' : 's'} waiting` : s.busy ? 'e621: loading…' : 'e621: ready';
  });
  e6.library.onChanged(async (r) => {
    await refreshLibraryCount(r);
    recordProblem();
  });
  recordProblem();
}
/** Once each: the removed list or the viewed list couldn't be read at start. */
function recordProblem() {
  for (const ask of [e6.record.problem, e6.viewed.problem]) {
    ask().then((p) => {
      if (p) toast(h('span', {}, p.message + ' ', h('button', { class: 'toast-btn', onclick: () => e6.shell.openPath(p.folder).catch(() => { /* shown in the folder dialog */ }) }, 'Open folder')), 'err', 20000);
    }).catch(() => { /* nothing to show */ });
  }
}
/** @param {{ count: number }} [known]  the count main just sent; otherwise scanned */
async function refreshLibraryCount(known) {
  try { const r = known || await e6.library.scan(); $('#stLib').textContent = `Library: ${r.count} saved`; } catch { /* the count updates on the next scan */ }
  await markSaved(S.posts, { fresh: true }); repaint();
}
function setUserStatus() {
  const s = S.settings;
  $('#stUser').textContent = s.username && s.hasApiKey ? `Signed in as ${s.username}` : s.username ? `${s.username} (no API key, some posts hidden)` : 'Not signed in';
  $('#stUser').title = s.hasApiKey ? '' : 'Add your e621 username and API key in Settings to see posts hidden from guests';
}

/** Theme and font on <html>: the CSS does the rest. @param {Appearance} a */
function applyAppearance(a) {
  document.documentElement.dataset.theme = a.dark ? 'dark' : 'light';
  document.documentElement.dataset.font = a.font;
}

/** @param {UiSettings} s */
function applySettings(s) {
  S.settings = s;
  S.blRules = Blacklist.parse(s.blacklist);
  setUserStatus();
  Keys.refreshTooltips();
}

// ---------- startup ----------
/**
 * Keeps one post in the grid reachable with Tab (the one in focus, else the first), so the
 * grid is one stop in the Tab order and the arrow keys move inside it.
 */
function keepGridTabStop() {
  const grid = $('#grid');
  const want = focusedCell() || /** @type {HTMLElement | null} */ (grid.querySelector('.cell'));
  for (const x of $$('#grid .cell[tabindex="0"]')) if (x !== want) x.tabIndex = -1;
  if (want && want.tabIndex !== 0) want.tabIndex = 0;
}

async function init() {
  new MutationObserver(debounce(keepGridTabStop, 50)).observe($('#grid'), { childList: true, subtree: true });
  $('#grid').addEventListener('focusin', (e) => {
    const c = e.target instanceof HTMLElement && e.target.classList.contains('cell') ? e.target : null;
    if (c && !c.classList.contains('focus')) setFocus(c);
  });
  // Theme and font first, so the lock screen uses them too (the size is the window's zoom).
  e6.settings.onAppearance(applyAppearance);
  await e6.settings.appearance().then(applyAppearance).catch(() => { /* the dark theme and default font */ });
  await PinLock.gate(); // with a PIN: nothing loads until it's unlocked
  applySettings(await e6.settings.get());
  await e6.app.info().then((i) => { S.notArtists = new Set(i.notArtists); }).catch(() => { /* every tag groups */ });
  S.ratings = { ...S.settings.defaultRatings };
  setupTagInput();
  setupViewer();
  setupStatus();
  Keys.setup();
  setupGridKeys();
  Follows.setup();
  Jobs.setup();
  Reader.setup();
  Searches.setup();
  Actions.setup();
  Slideshow.setup();
  Cbz.setup();
  ArtistCard.setup();
  Notes.setup();
  Keys.on('notes.toggle', () => { Notes.toggle(); });
  PinLock.setup();
  Viewed.setup();
  $('#readBtn').addEventListener('click', readCurrent);

  $('#grid').addEventListener('click', onGridClick);
  $('#brand').onclick = () => setSource({ type: 'latest' });
  $('#tagFilter').addEventListener('input', debounce(renderSidebar, 150));
  for (const cb of $$('#ratings input').map((x) => /** @type {HTMLInputElement} */ (x))) cb.addEventListener('change', () => {
    const rt = /** @type {Rating} */ (cb.dataset.r);
    S.ratings[rt] = cb.checked;
    if (!Object.values(S.ratings).some(Boolean)) { S.ratings[rt] = true; cb.checked = true; toast('At least one rating has to stay on.'); return; }
    Searches.noticed();
    if (isClientSource()) { renderGrid(); renderSidebar(); updateCounts(); } else reloadSoon();
  });
  for (const b of $$('#groupBtns button')) b.addEventListener('click', () => {
    S.groupBy = S.groupBy === b.dataset.g ? null : (b.dataset.g || null);
    for (const x of $$('#groupBtns button')) x.classList.toggle('on', x.dataset.g === S.groupBy);
    renderGrid();
    resolveSidebarCats();
    Searches.noticed();
  });
  /** @type {HTMLInputElement} */
  const showHidden = $('#showHidden');
  showHidden.addEventListener('change', () => { S.showHidden = showHidden.checked; renderGrid(); renderSidebar(); updateCounts(); });
  /** @type {HTMLInputElement} */
  const thumbSize = $('#thumbSize');
  const sizeThumbs = () => {
    document.documentElement.style.setProperty('--thumb', thumbSize.value + 'px');
    $('#grid').classList.toggle('small-cells', Number(thumbSize.value) < 140);
  };
  thumbSize.addEventListener('input', sizeThumbs);
  sizeThumbs();
  $('#selAll').onclick = () => { for (const p of visiblePosts()) S.selected.add(p.id); repaint(); };
  $('#selNone').onclick = () => { S.selected.clear(); repaint(); };
  $('#saveSel').onclick = () => Dialogs.save([...S.selected]);
  $('#removeSel').onclick = () => {
    const ids = new Set([...S.selected].filter((id) => S.saved.has(id) || S.source.type === 'library'));
    Tidy.remove(S.posts.filter((p) => ids.has(p.id)));
  };
  for (const b of $$('[data-open]')) b.addEventListener('click', () => Dialogs.open(b.dataset.open));
  $('#helpBtn').addEventListener('click', () => Help.open());
  Keys.on('guide', () => { Help.open(); });

  new IntersectionObserver((ents) => { if (ents.some((e) => e.isIntersecting)) loadMore(); }, { root: $('#gridWrap'), rootMargin: '600px' }).observe($('#sentinel'));

  refreshLibraryCount();
  reload();
  if ((S.settings.firstRun || S.settings.keyReentry) && !S.settings.hasApiKey) setTimeout(() => Dialogs.welcome(), 400);
  setTimeout(() => { WhatsNew.check().catch(() => { /* next start */ }); }, 600);
}

window.addEventListener('DOMContentLoaded', init);
