'use strict';
/* global e6, Blacklist, Dialogs, Browse */

// ---------- small helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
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
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
const fmtNum = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
const fmtBytes = (b) => b >= 1 << 30 ? (b / (1 << 30)).toFixed(2) + ' GB' : b >= 1 << 20 ? (b / (1 << 20)).toFixed(1) + ' MB' : (b / 1024).toFixed(0) + ' KB';
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const isVideo = (p) => ['webm', 'mp4'].includes(p.ext);
const prettyTag = (t) => t.replace(/_/g, ' ');

function media(url) { return url ? url.replace(/^https:\/\/static1\.e621\.net\//, 'e6media://cdn/') : null; }
function thumbOf(p) {
  if (p.local && !isVideo(p) && p.ext !== 'swf') return `e6media://post/${p.id}`;
  return media(p.previewUrl);
}
function fullOf(p, original) {
  if (p.local) return `e6media://post/${p.id}`;
  if (isVideo(p) || p.ext === 'gif' || original) return media(p.fileUrl);
  return media(p.sampleUrl || p.fileUrl);
}

function toast(msg, kind = '', ms = 4500) {
  const t = h('div', { class: `toast ${kind}` }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

// ---------- state ----------
const CAT_ORDER = ['artist', 'copyright', 'character', 'species', 'general', 'meta', 'lore', 'contributor', 'invalid'];
const S = {
  settings: null,
  source: { type: 'latest' },
  tagStates: new Map(),        // tag -> 'on' | 'ex'
  ratings: { s: true, q: true, e: true },
  posts: [], postIds: new Set(),
  loading: false, done: false, gen: 0, emptyPages: 0,
  selected: new Set(), anchor: null,
  groupBy: null,
  cats: new Map(),             // tag -> category
  poolNames: new Map(),
  saved: new Set(),
  blRules: [], showHidden: false,
  cells: new Map(),
  view: { list: [], idx: -1, original: false },
};

// ---------- query ----------
function tagTokens() {
  const out = [];
  for (const [t, st] of S.tagStates) out.push(st === 'on' ? t : '-' + t);
  const r = Object.entries(S.ratings).filter(([, v]) => v).map(([k]) => k);
  if (r.length === 1) out.push('rating:' + r[0]);
  else if (r.length === 2) out.push('-rating:' + ['s', 'q', 'e'].find((x) => !S.ratings[x]));
  return out;
}
function sourceTokens() {
  const s = S.source;
  if (s.type === 'set') return ['set:' + s.shortname];
  if (s.type === 'fav') return ['fav:' + s.user];
  if (s.type === 'browse') return Browse.queryTokens();
  return [];
}
const isClientSource = () => ['pool', 'library'].includes(S.source.type);
function queryString() { return [...sourceTokens(), ...(isClientSource() ? [] : tagTokens())].join(' '); }

function passesClient(p) {
  if (!S.ratings[p.rating]) return false;
  if (!isClientSource()) return true;
  const ts = p._tagSet || (p._tagSet = new Set(p.tags));
  for (const [t, st] of S.tagStates) { if (st === 'on' && !ts.has(t)) return false; if (st === 'ex' && ts.has(t)) return false; }
  return true;
}
const isHidden = (p) => Blacklist.matches(S.blRules, p);
function visiblePosts() {
  return S.posts.filter((p) => passesClient(p) && (S.showHidden || !isHidden(p)));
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
function setSource(src, { keepTags = false } = {}) {
  if (S.source.type === 'browse' && src.type !== 'browse') Browse.stop();
  S.source = src;
  if (!keepTags) S.tagStates.clear();
  S.selected.clear();
  reload();
}

function reload() {
  S.gen++;
  S.posts = []; S.postIds = new Set(); S.done = false; S.loading = false; S.emptyPages = 0;
  S.cells.clear();
  $('#grid').innerHTML = '';
  $('#endNote').textContent = '';
  $('#gridWrap').scrollTop = 0;
  $('#sourceLabel').textContent = sourceLabel();
  $('#queryText').textContent = queryString() || '(no tags: newest posts)';
  renderSidebar();
  updateCounts();
  loadMore();
}
const reloadSoon = debounce(reload, 450);

async function loadMore() {
  if (S.loading || S.done) return;
  S.loading = true;
  const gen = S.gen;
  $('#endNote').textContent = 'Loading…';
  try {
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
        if (Browse.wantsPaging() && batch.length < limit) Browse.exhausted();
      } else if (batch.length < limit) S.done = true;
    }
    if (gen !== S.gen) return;
    const added = [];
    for (const p of batch) if (!S.postIds.has(p.id)) { S.postIds.add(p.id); S.posts.push(p); added.push(p); }
    await markSaved(added);
    if (gen !== S.gen) return;
    if (S.source.type === 'browse') Browse.onPostsShown(added.filter((p) => passesClient(p) && !isHidden(p)).length);
    renderGrid();
    renderSidebar();
    updateCounts();
    resolveSidebarCats();
    if (S.source.type === 'post' && S.view.idx < 0 && !S.source.opened) {
      S.source.opened = true;
      const i = visiblePosts().findIndex((p) => p.id === S.source.id);
      if (i >= 0) openViewer(S.source.id);
    }
  } catch (e) {
    if (gen === S.gen) {
      toast(`Couldn't load posts: ${e.message}`, 'err', 8000);
      S.done = true;
      $('#endNote').textContent = 'Load failed. ' + e.message;
    }
    return;
  } finally {
    if (gen === S.gen) S.loading = false;
  }
  if (gen !== S.gen) return;
  const vis = visiblePosts().length;
  $('#endNote').textContent = S.done ? (vis ? 'End of results.' : '') : '';
  if (!vis && S.done) $('#grid').innerHTML = '<div class="empty">Nothing here. Try loosening the tags or ratings.</div>';
  // Keep filling while the bottom of the list is on screen.
  requestAnimationFrame(() => { if (!S.done && sentinelVisible()) setTimeout(loadMore, 50); });
}

function sentinelVisible() {
  const r = $('#sentinel').getBoundingClientRect();
  return r.top < window.innerHeight + 600;
}

async function markSaved(posts) {
  if (!posts.length) return;
  try {
    const ids = await e6.library.saved(posts.map((p) => p.id));
    for (const id of ids) S.saved.add(id);
  } catch { }
}

// ---------- tag categories ----------
function catOf(t, post) {
  if (S.cats.has(t)) return S.cats.get(t);
  if (post && post.tagsByCat) for (const [c, list] of Object.entries(post.tagsByCat)) if (list.includes(t)) return c;
  return null;
}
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
    for (const p of S.posts) if (p.tagsByCat) for (const [c, l] of Object.entries(p.tagsByCat)) for (const t of l) S.cats.set(t, c);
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
function cellFor(p) {
  let c = S.cells.get(p.id);
  if (c) return c;
  const badges = h('div', { class: 'badges' },
    h('span', { class: `b r-${p.rating}` }, p.rating.toUpperCase()),
    isVideo(p) ? h('span', { class: 'b vid' }, p.duration ? `▶ ${Math.round(p.duration)}s` : '▶') : null,
    p.ext === 'gif' ? h('span', { class: 'b gif' }, 'GIF') : null,
    p.ext === 'swf' ? h('span', { class: 'b' }, 'SWF') : null,
    h('span', { class: 'b' }, `★${p.score}`),
    h('span', { class: 'b saved', 'data-saved': '1' }, 'saved'));
  const src = thumbOf(p);
  c = h('div', { class: 'cell', 'data-id': p.id, title: `#${p.id}  ${p.tags.slice(0, 30).join(' ')}` },
    src ? h('img', { src, loading: 'lazy', decoding: 'async', draggable: 'false' }) : h('div', { class: 'empty', style: { padding: '30% 8px', fontSize: '12px' } }, p.deleted ? 'deleted' : 'hidden (log in)'),
    h('div', { class: 'chk' }), badges);
  S.cells.set(p.id, c);
  return c;
}
function paintCell(c, p) {
  c.classList.toggle('sel', S.selected.has(p.id));
  c.classList.toggle('bl', isHidden(p));
  const sv = c.querySelector('[data-saved]');
  if (sv) sv.style.display = S.saved.has(p.id) || p.local ? '' : 'none';
}

function groupKeys(p) {
  const g = S.groupBy;
  if (g === 'rating') return [{ s: 'Safe', q: 'Questionable', e: 'Explicit' }[p.rating] || p.rating];
  if (g === 'pool') return p.pools.length ? [`pool:${p.pools[0]}`] : ['(not in a pool)'];
  const hits = p.tags.filter((t) => catOf(t, p) === g && !['conditional_dnp', 'sound_warning', 'unknown_artist', 'avoid_posting'].includes(t));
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
    const groups = new Map();
    for (const p of vis) for (const k of groupKeys(p)) { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
    let entries = [...groups.entries()];
    entries.sort((a, b) => (a[0].startsWith('(') - b[0].startsWith('(')) || b[1].length - a[1].length);
    const missingPools = entries.map(([k]) => k.startsWith('pool:') ? Number(k.slice(5)) : null).filter((id) => id && !S.poolNames.has(id));
    if (missingPools.length) e6.pools.info(missingPools).then((m) => { for (const [id, info] of Object.entries(m)) S.poolNames.set(Number(id), info.name); renderGrid(); }).catch(() => { });
    for (const [k, list] of entries) {
      let title = k, extra = null;
      if (k.startsWith('pool:')) {
        const id = Number(k.slice(5));
        title = `Pool #${id}${S.poolNames.has(id) ? ': ' + S.poolNames.get(id) : ''}`;
        extra = h('button', { onclick: () => setSource({ type: 'pool', id }) }, 'Open pool');
      } else if (!k.startsWith('(') && S.groupBy !== 'rating') {
        title = prettyTag(k);
        extra = h('button', { onclick: () => { setSource({ type: 'latest' }); S.tagStates.set(k, 'on'); reload(); } }, 'Search');
      }
      frag.append(h('div', { class: 'group-h' }, title, h('span', { class: 'ct' }, `${list.length}`),
        h('button', { onclick: () => { for (const p of list) S.selected.add(p.id); repaint(); } }, 'Select'), extra));
      const cells = h('div', { class: 'cells' });
      for (const p of list) { const c = cellFor(p).cloneNode(true); c.dataset.id = p.id; paintCell(c, p); cells.append(c); }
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
  $('#stCount').textContent = `${vis.length} posts${hidden ? ` · ${hidden} blacklisted` : ''}${S.selected.size ? ` · ${S.selected.size} selected` : ''}`;
  $('#saveSel').disabled = !S.selected.size;
  $('#saveSel').textContent = S.selected.size ? `Save selected (${S.selected.size})` : 'Save selected';
  document.body.classList.toggle('selecting', S.selected.size > 0);
}

function onGridClick(e) {
  const c = e.target.closest('.cell');
  if (!c) return;
  const id = Number(c.dataset.id);
  const order = visiblePosts().map((p) => p.id);
  if (e.shiftKey && S.anchor !== null) {
    const a = order.indexOf(S.anchor), b = order.indexOf(id);
    if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) S.selected.add(order[i]);
  } else if (e.ctrlKey || e.metaKey || e.target.closest('.chk')) {
    if (S.selected.has(id)) S.selected.delete(id); else S.selected.add(id);
    S.anchor = id;
  } else {
    openViewer(id);
    return;
  }
  repaint();
}

// ---------- sidebar ----------
function tagCounts() {
  const counts = new Map();
  for (const p of S.posts) {
    if (!passesClient(p) || isHidden(p)) continue;
    for (const t of p.tags) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return counts;
}

function cycleTag(t, to) {
  const cur = S.tagStates.get(t);
  const next = to !== undefined ? (cur === to ? null : to) : (!cur ? 'on' : cur === 'on' ? 'ex' : null);
  if (next) S.tagStates.set(t, next); else S.tagStates.delete(t);
  if (S.source.type === 'latest' || S.source.type === 'post') S.source = { type: 'latest' };
  $('#sourceLabel').textContent = sourceLabel();
  $('#queryText').textContent = queryString() || '(no tags: newest posts)';
  renderSidebar();
  if (isClientSource()) { renderGrid(); updateCounts(); } else reloadSoon();
}

function tagRow(t, count, extraCls = '') {
  const st = S.tagStates.get(t);
  const cat = catOf(t) || 'general';
  return h('div', {
    class: `tag cat-${cat} ${st || ''} ${extraCls}`, title: `${t}\nclick: cycle on / exclude / off`,
    onclick: () => cycleTag(t),
    oncontextmenu: (e) => { e.preventDefault(); cycleTag(t, 'ex'); },
  }, h('span', { class: 'mk' }, st === 'on' ? '+' : st === 'ex' ? '−' : ''), h('span', { class: 'nm' }, prettyTag(t)), count !== null ? h('span', { class: 'ct' }, fmtNum(count)) : null);
}

function renderSidebar() {
  for (const cb of $$('#ratings input')) cb.checked = !!S.ratings[cb.dataset.r];
  const act = $('#activeSection');
  act.replaceChildren();
  if (S.tagStates.size) {
    act.append(h('div', { class: 'cat-h' }, 'Active tags', h('button', { onclick: () => { S.tagStates.clear(); renderSidebar(); if (isClientSource()) { renderGrid(); updateCounts(); } else reload(); } }, 'Clear')));
    for (const t of S.tagStates.keys()) act.append(tagRow(t, null));
  }
  const counts = tagCounts();
  const filter = $('#tagFilter').value.trim().toLowerCase().replace(/\s+/g, '_');
  let list = [...counts.entries()].filter(([t]) => !S.tagStates.has(t) && (!filter || t.includes(filter)));
  list.sort((a, b) => b[1] - a[1]);
  list = list.slice(0, filter ? 300 : 160);
  const byCat = new Map();
  for (const [t, n] of list) { const c = catOf(t) || 'general'; if (!byCat.has(c)) byCat.set(c, []); byCat.get(c).push([t, n]); }
  const box = $('#tagList');
  box.replaceChildren();
  if (!list.length) { box.append(h('div', { class: 'small' }, S.posts.length ? 'No tags match.' : '')); return; }
  for (const c of CAT_ORDER) {
    const items = byCat.get(c);
    if (!items) continue;
    const cap = c === 'general' ? 80 : 30;
    box.append(h('div', { class: 'cat-h' }, c, h('span', {}, String(items.length))));
    for (const [t, n] of items.slice(0, cap)) box.append(tagRow(t, n));
  }
}

// ---------- tag input with autocomplete ----------
function setupTagInput() {
  const input = $('#tagInput'), ac = $('#ac');
  let items = [], hl = -1;
  const close = () => { ac.classList.remove('open'); hl = -1; };
  const add = (raw) => {
    raw = raw.trim().toLowerCase();
    if (!raw) return;
    for (let tok of raw.split(/\s+/)) {
      const ex = tok.startsWith('-');
      tok = tok.replace(/^-/, '');
      if (!tok) continue;
      S.tagStates.set(tok, ex ? 'ex' : 'on');
    }
    input.value = ''; close();
    if (S.source.type === 'post') S.source = { type: 'latest' };
    renderSidebar();
    if (isClientSource()) { renderGrid(); updateCounts(); } else reload();
  };
  const show = () => {
    ac.replaceChildren(...items.map((it, i) => h('div', { class: i === hl ? 'hl' : '', onmousedown: (e) => { e.preventDefault(); add((input.value.startsWith('-') ? '-' : '') + it.name); } },
      h('span', { class: `cat-${it.category}`, style: { color: `var(--c-${it.category})` } }, prettyTag(it.name), it.alias ? h('small', {}, ` ← ${it.alias}`) : null), h('small', {}, fmtNum(it.count)))));
    ac.classList.toggle('open', items.length > 0);
  };
  const lookup = debounce(async () => {
    const q = input.value.trim().replace(/^-/, '').replace(/\s+/g, '_');
    if (q.length < 3 || q.includes(' ')) { items = []; show(); return; }
    try { items = await e6.tags.autocomplete(q); for (const it of items) S.cats.set(it.name, it.category); } catch { items = []; }
    hl = -1; show();
  }, 300);
  input.addEventListener('input', lookup);
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { hl = Math.min(items.length - 1, hl + 1); show(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { hl = Math.max(-1, hl - 1); show(); e.preventDefault(); }
    else if (e.key === 'Enter') { add(hl >= 0 ? (input.value.startsWith('-') ? '-' : '') + items[hl].name : input.value); }
    else if (e.key === 'Escape') close();
  });
}

// ---------- viewer ----------
function openViewer(id, list) {
  const posts = list || visiblePosts();
  const idx = posts.findIndex((p) => p.id === id);
  if (idx < 0) return;
  S.view = { list: posts, idx, original: false, external: !!list };
  $('#viewer').classList.remove('hidden');
  renderViewer();
}
function closeViewer() {
  $('#viewer').classList.add('hidden');
  const v = $('#vStage video'); if (v) v.pause();
  $('#vStage').replaceChildren();
  S.view.idx = -1;
}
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
function currentPost() { return S.view.list[S.view.idx]; }

async function renderViewer() {
  const p = currentPost();
  if (!p) return closeViewer();
  const stage = $('#vStage');
  const old = stage.querySelector('video'); if (old) old.pause();
  const s = S.settings;
  if (p.ext === 'swf') stage.replaceChildren(h('div', { class: 'msg' }, 'Flash post. Open it on e621 to view.'));
  else if (!p.local && !p.fileUrl) stage.replaceChildren(h('div', { class: 'msg' }, p.deleted ? 'This post was deleted.' : 'This file is hidden from anonymous users. Add your e621 username and API key in Settings to see it.'));
  else if (isVideo(p)) {
    const v = h('video', { src: fullOf(p), controls: true, loop: true, autoplay: s.autoplayVideo, playsinline: true });
    v.muted = !!s.muteVideo;
    stage.replaceChildren(v);
  } else {
    const img = h('img', { src: fullOf(p, S.view.original), title: S.view.original ? 'Original' : 'Click for the original file' });
    img.addEventListener('click', () => { if (!S.view.original && !p.local) { S.view.original = true; renderViewer(); } });
    stage.replaceChildren(img);
  }
  $('#vSel').textContent = S.selected.has(p.id) ? 'Selected ✓' : 'Select';
  $('#vSel').classList.toggle('on', S.selected.has(p.id));
  $('#vSave').textContent = S.saved.has(p.id) || p.local ? 'Saved ✓' : 'Save';
  const kv = [
    ['Post', `#${p.id}${p.pending ? ' (pending)' : ''}`],
    ['Rating', { s: 'Safe', q: 'Questionable', e: 'Explicit' }[p.rating] || p.rating],
    ['Score', `${p.score}  ·  ${p.favs} favs`],
    ['File', `${(p.ext || '').toUpperCase()} ${p.width || '?'}×${p.height || '?'}${p.size ? ' · ' + fmtBytes(p.size) : ''}${p.duration ? ' · ' + Math.round(p.duration) + 's' : ''}`],
    ['Posted', p.created ? new Date(p.created).toLocaleString() : '?'],
  ];
  if (p.savedIn) kv.push(['Saved in', p.savedIn + (p.compacted ? ' (zip)' : '')]);
  const info = h('div', {}, h('div', { class: 'kv' }, kv.flatMap(([k, v]) => [h('span', {}, k), h('span', {}, v)])));
  if (p.pools.length) {
    info.append(h('div', { style: { marginTop: '6px' } }, 'Pools: ', ...p.pools.map((id) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); closeViewer(); setSource({ type: 'pool', id }); } }, `#${id} `))));
  }
  if (p.parentId || p.children.length) {
    const rel = [p.parentId ? ['parent', p.parentId] : null, ...p.children.map((c) => ['child', c])].filter(Boolean);
    info.append(h('div', {}, 'Related: ', ...rel.map(([k, id]) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); closeViewer(); setSource({ type: 'post', id }); } }, `${k} #${id} `))));
  }
  if (p.sources.length) info.append(h('div', { style: { marginTop: '4px' } }, 'Sources: ', ...p.sources.slice(0, 5).map((u) => h('a', { href: '#', title: u, onclick: (e) => { e.preventDefault(); e6.shell.open(u); } }, (() => { try { return new URL(u).hostname + ' '; } catch { return 'link '; } })()))));
  if (p.description) info.append(h('div', { class: 'desc' }, p.description));
  $('#vInfo').replaceChildren(info);
  renderViewerTags(p);
  try { if (await resolveCats(p.tags, 0) && currentPost() === p) renderViewerTags(p); } catch { }
}

function renderViewerTags(p) {
  const by = new Map();
  for (const t of p.tags) { const c = catOf(t, p) || 'general'; if (!by.has(c)) by.set(c, []); by.get(c).push(t); }
  const box = $('#vTags');
  box.replaceChildren();
  for (const c of CAT_ORDER) {
    const list = by.get(c);
    if (!list) continue;
    box.append(h('div', { class: 'cat-h' }, c));
    for (const t of list) {
      const st = S.tagStates.get(t);
      box.append(h('div', { class: `tag cat-${c} ${st || ''}`, title: 'click: search only this tag' },
        h('span', { class: 'mk' }, st === 'on' ? '+' : st === 'ex' ? '−' : ''),
        h('span', { class: 'nm', onclick: () => { closeViewer(); S.source = { type: 'latest' }; S.tagStates.clear(); S.tagStates.set(t, 'on'); reload(); } }, prettyTag(t)),
        h('span', { class: 'pm' },
          h('button', { title: 'Add to search', onclick: (e) => { e.stopPropagation(); cycleTag(t, 'on'); renderViewerTags(p); } }, '+'),
          h('button', { title: 'Exclude', onclick: (e) => { e.stopPropagation(); cycleTag(t, 'ex'); renderViewerTags(p); } }, '−'))));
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
  $('#vBrowse').onclick = () => { const p = currentPost(); if (p) Dialogs.browse(p); };
  $('#vStage').addEventListener('click', (e) => { if (e.target === $('#vStage')) closeViewer(); });
  document.addEventListener('keydown', (e) => {
    if ($('#viewer').classList.contains('hidden') || !$('#modal').classList.contains('hidden')) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.key === 'Escape') closeViewer();
    else if (e.key === 'ArrowRight' || e.key === 'd') stepViewer(1);
    else if (e.key === 'ArrowLeft' || e.key === 'a') stepViewer(-1);
    else if (e.key === ' ' && !$('#vStage video')) { e.preventDefault(); $('#vSel').click(); }
    else if (e.key === 's') $('#vSave').click();
  });
}

// ---------- status ----------
function setupStatus() {
  e6.onApiStatus((s) => {
    const paused = s.pausedUntil > Date.now();
    $('#stApi').textContent = paused ? 'API: rate limited, waiting…' : s.queued ? `API: ${s.queued} queued` : s.busy ? 'API: working' : 'API idle';
  });
  e6.library.onChanged(async () => { await refreshLibraryCount(); });
}
async function refreshLibraryCount() {
  try { const r = await e6.library.scan(); $('#stLib').textContent = `Library: ${r.count} saved`; } catch { }
  await markSaved(S.posts); repaint();
}
function setUserStatus() {
  const s = S.settings;
  $('#stUser').textContent = s.username && s.hasApiKey ? `Logged in as ${s.username}` : s.username ? `${s.username} (no API key)` : 'Anonymous';
}

function applySettings(s) {
  S.settings = s;
  S.blRules = Blacklist.parse(s.blacklist);
  setUserStatus();
}

// ---------- startup ----------
async function init() {
  applySettings(await e6.settings.get());
  S.ratings = { ...S.settings.defaultRatings };
  setupTagInput();
  setupViewer();
  setupStatus();

  $('#grid').addEventListener('click', onGridClick);
  $('#brand').onclick = () => setSource({ type: 'latest' });
  $('#tagFilter').addEventListener('input', debounce(renderSidebar, 150));
  for (const cb of $$('#ratings input')) cb.addEventListener('change', () => {
    S.ratings[cb.dataset.r] = cb.checked;
    if (!Object.values(S.ratings).some(Boolean)) { S.ratings[cb.dataset.r] = true; cb.checked = true; return; }
    if (isClientSource()) { renderGrid(); renderSidebar(); updateCounts(); } else reloadSoon();
  });
  for (const b of $$('#groupBtns button')) b.addEventListener('click', () => {
    S.groupBy = S.groupBy === b.dataset.g ? null : b.dataset.g;
    for (const x of $$('#groupBtns button')) x.classList.toggle('on', x.dataset.g === S.groupBy);
    renderGrid();
    resolveSidebarCats();
  });
  $('#showHidden').addEventListener('change', (e) => { S.showHidden = e.target.checked; renderGrid(); renderSidebar(); updateCounts(); });
  $('#thumbSize').addEventListener('input', (e) => document.documentElement.style.setProperty('--thumb', e.target.value + 'px'));
  $('#selAll').onclick = () => { for (const p of visiblePosts()) S.selected.add(p.id); repaint(); };
  $('#selNone').onclick = () => { S.selected.clear(); repaint(); };
  $('#saveSel').onclick = () => Dialogs.save([...S.selected]);
  for (const b of $$('[data-open]')) b.addEventListener('click', () => Dialogs.open(b.dataset.open));

  new IntersectionObserver((ents) => { if (ents.some((e) => e.isIntersecting)) loadMore(); }, { root: $('#gridWrap'), rootMargin: '600px' }).observe($('#sentinel'));

  refreshLibraryCount();
  reload();
  if (S.settings.firstRun && !S.settings.hasApiKey) setTimeout(() => Dialogs.welcome(), 400);
}

window.addEventListener('DOMContentLoaded', init);
