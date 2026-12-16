'use strict';
/* global e6, S, h, $, toast, errText, fullOf, thumbOf, isVideo, isHidden, closeViewer, Keys, Viewed, Cbz, Notes */

// Reader: a pool full-window, a page at a time (fit page, fit width) or as one long
// scroll. Remembers where each pool was left. Online pages come through the media cache;
// saved pool folders read from disk with no network.
//
// Loading: at most 3 page images load at once, the current page first, then the next two
// and the one before. Pages further away are dropped as you move on.

const Reader = (() => {
  const MAX_LOADS = 3;
  const KEEP_BEHIND = 3, KEEP_AHEAD = 4;  // loaded pages kept around the current one
  /** @type {ReaderFit[]} */
  const FITS = ['page', 'width', 'scroll'];
  const FIT_NAMES = { page: 'Fit page', width: 'Fit width', scroll: 'Scroll' };

  /**
   * @typedef {{ img: HTMLImageElement, done: boolean, failed: boolean }} Load
   * @typedef {{
   *   poolId: number | null, name: string, ids: number[], pages: Array<Post | null>,
   *   idx: number, fit: ReaderFit, rtl: boolean, offline: boolean,
   *   loads: Map<number, Load>, shown: Set<number>, showAnyway: Set<number>,
   *   followId: string | null, newIds: Set<number>, seenNew: Set<number>,
   *   observer: IntersectionObserver | null, wheelAt: number,
   * }} ReaderState
   */
  /** @type {ReaderState | null} */
  let R = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let hideTimer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let saveTimer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let settleTimer;
  let lastWanted = '';
  let wantedGen = 0;  // numbers each list sent to main; page requests carry it (?r=)  // the pages last told to main (readerWanted)
  /** Counts opens, so an open that finishes after another began (or after Close) gives up. */
  let openGen = 0;
  // Pages near the current one start loading only once it has stayed current this long,
  // so holding → (or a fast scroll) doesn't start a load, or an unpack, for every page passed.
  const SETTLE_MS = 180;

  const root = () => $('#reader');
  const stage = () => $('#rStage');

  // ---------- loading ----------

  /** @param {number} i */
  const pageAt = (i) => (R && i >= 0 && i < R.pages.length ? R.pages[i] : null);
  /** Pages that load as images (not videos, Flash, hidden files or blacklisted). @param {number} i */
  function isImagePage(i) {
    const p = pageAt(i);
    if (!p || p.ext === 'swf' || isVideo(p) || (!p.local && !p.fileUrl)) return false;
    return !(isHidden(p) && !R?.showAnyway.has(p.id));
  }

  /** In the order they should load. */
  function wanted() {
    if (!R) return [];
    const i = R.idx;
    return [i, i + 1, i + 2, i - 1].filter(isImagePage);
  }

  /** Saved pages: main drops unpacking one the Reader has moved on from. */
  function tellWanted() {
    const local = wanted().map((i) => pageAt(i)).filter((p) => p && p.local).map((p) => /** @type {Post} */ (p).id);
    const key = local.join();
    if (key !== lastWanted) { lastWanted = key; wantedGen++; e6.media.readerWanted(local, wantedGen).catch(() => { /* only an optimisation */ }); }
  }

  function pump() {
    if (!R) return;
    const want = wanted();
    tellWanted();
    // Drop loads no longer wanted (unfinished) or far away (finished).
    for (const [i, L] of R.loads) {
      const far = i < R.idx - KEEP_BEHIND || i > R.idx + KEEP_AHEAD;
      if ((!L.done && !want.includes(i)) || far) { L.img.removeAttribute('src'); L.img.remove(); R.loads.delete(i); }
    }
    for (const i of want) {
      if (R.loads.has(i)) continue;
      const busy = [...R.loads].filter(([, L]) => !L.done);
      if (busy.length >= MAX_LOADS) {
        // Make room by stopping the least wanted load, if it's less wanted than this one.
        const worst = busy.map(([j]) => j).sort((a, b) => want.indexOf(b) - want.indexOf(a))[0];
        if (want.indexOf(worst) < want.indexOf(i)) break;
        const W = /** @type {Load} */ (R.loads.get(worst));
        W.img.removeAttribute('src'); W.img.remove(); R.loads.delete(worst);
      }
      start(i);
    }
  }

  /** @param {number} i */
  function start(i) {
    const st = R;
    const p = /** @type {Post} */ (pageAt(i));
    if (!st) return;
    const img = h('img', { class: 'r-img', alt: `Page ${i + 1}`, decoding: 'async', draggable: 'false' });
    /** @type {Load} */
    const L = { img, done: false, failed: false };
    const end = (/** @type {boolean} */ failed) => {
      if (R !== st || st.loads.get(i) !== L) return;
      L.done = true; L.failed = failed;
      if (failed) placeFailed(i);
      pump();
    };
    img.addEventListener('load', () => end(false));
    img.addEventListener('error', () => end(true));
    st.loads.set(i, L);
    // ?r=1: asked for by the Reader, so main can drop it once the Reader moves on.
    if (p.local) tellWanted();
    img.src = /** @type {string} */ (fullOf(p)) + (p.local ? `?r=${wantedGen}` : '');
    place(i);
  }

  /** Puts a page's image where it shows: the stage (page and width modes) or its slot. @param {number} i */
  function place(i) {
    if (!R) return;
    const L = R.loads.get(i);
    if (!L) return;
    const p = pageAt(i);
    if (R.fit === 'scroll') { const slot = slotOf(i); if (slot && L.img.parentElement !== slot) { slot.replaceChildren(L.img); if (p) Notes.attach(L.img, p); } }
    else if (i === R.idx) { const box = $('#rPage'); if (box && L.img.parentElement !== box) { box.replaceChildren(L.img); if (p) Notes.attach(L.img, p); } }
  }

  /** @param {number} i */
  function placeFailed(i) {
    if (!R) return;
    const msg = h('div', { class: 'r-msg' }, `Page ${i + 1} didn't load. `, h('button', { onclick: () => { if (!R) return; R.loads.delete(i); pump(); stage().focus(); } }, 'Try again'));
    if (R.fit === 'scroll') slotOf(i)?.replaceChildren(msg);
    else if (i === R.idx) $('#rPage')?.replaceChildren(msg);
  }

  // ---------- pages that aren't plain images ----------

  /**
   * What a non-image page shows instead, or null for an image page.
   * @param {number} i
   * @param {boolean} current  videos only play on the current page
   * @returns {HTMLElement | null}
   */
  function special(i, current) {
    const p = pageAt(i);
    if (!R) return null;
    if (!p) return h('div', { class: 'r-msg' }, `Page ${i + 1} (post #${R.ids[i]}) isn't available: it may have been deleted, or it's hidden from guests.`);
    if (isHidden(p) && !R.showAnyway.has(p.id)) {
      // Saved pages have no small thumbnail: showing one would read (or unpack) the full file.
      const thumb = p.local ? null : thumbOf(p);
      return h('div', { class: 'r-hidden' },
        thumb ? h('img', { src: thumb, alt: '' }) : null,
        h('div', {}, 'Hidden by your blacklist. ', h('button', { onclick: () => { if (!R) return; R.showAnyway.add(p.id); render(); stage().focus(); } }, 'Show anyway')));
    }
    if (p.ext === 'swf') return h('div', { class: 'r-msg' }, 'Flash pages can\'t play here. Open this one on e621.');
    if (!p.local && !p.fileUrl) return h('div', { class: 'r-msg' }, 'e621 hides this file from guests. Add your username and API key in Settings to see it.');
    if (isVideo(p)) {
      const vthumb = p.local ? null : thumbOf(p);
      if (!current) return h('div', { class: 'r-msg r-vid' }, vthumb ? h('img', { src: vthumb, alt: '' }) : null, h('span', {}, '▶ Video'));
      const v = h('video', { src: fullOf(p), controls: true, loop: true, autoplay: S.settings.autoplayVideo, playsinline: true, class: 'r-img' });
      v.muted = !!S.settings.muteVideo;
      return v;
    }
    return null;
  }

  // ---------- drawing ----------

  /** @param {number} i */
  const slotOf = (i) => /** @type {HTMLElement | null} */ (stage().querySelector(`.r-slot[data-i="${i}"]`));

  function render() {
    if (!R) return;
    const st = stage();
    st.className = 'r-stage fit-' + R.fit;
    if (R.observer) { R.observer.disconnect(); R.observer = null; }
    for (const v of st.querySelectorAll('video')) v.pause();
    if (R.fit === 'scroll') renderStrip();
    else {
      const box = h('div', { id: 'rPage', class: 'r-page' });
      st.replaceChildren(box);
      st.scrollTop = 0;
      const sp = special(R.idx, true);
      if (sp) box.append(sp);
      else if (!R.loads.has(R.idx)) box.append(h('div', { class: 'r-msg' }, 'Loading…'));
    }
    schedulePump();
    if (R.fit !== 'scroll') place(R.idx);
    pageChanged();
  }

  /** Loads the current page now (if nothing else is loading it), the others once it settles. */
  function schedulePump() {
    clearTimeout(settleTimer);
    const st = R;
    if (!st) return;
    const busy = [...st.loads.values()].some((L) => !L.done);
    if (!busy && isImagePage(st.idx) && !st.loads.has(st.idx)) { start(st.idx); }
    settleTimer = setTimeout(() => { if (R === st) pump(); }, SETTLE_MS);
  }

  function renderStrip() {
    if (!R) return;
    const st = stage();
    const slots = R.pages.map((p, i) => {
      const ratio = p && p.width && p.height ? `${p.width} / ${p.height}` : '3 / 4';
      const slot = h('div', { class: 'r-slot', 'data-i': String(i), style: { aspectRatio: ratio } });
      const sp = special(i, false);
      if (sp) slot.append(sp);
      return slot;
    });
    st.replaceChildren(...slots);
    // The current page is the one across the middle of the window.
    const obs = new IntersectionObserver((entries) => {
      if (!R) return;
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const i = Number(/** @type {HTMLElement} */ (e.target).dataset.i);
        if (i !== R.idx) { R.idx = i; schedulePump(); pageChanged(); }
      }
    }, { root: st, rootMargin: '-50% 0px -50% 0px' });
    for (const s of slots) obs.observe(s);
    R.observer = obs;
    for (const i of R.loads.keys()) place(i);
    slots[R.idx]?.scrollIntoView({ block: 'start' });
  }

  /** Header text, slider, progress, "new" bookkeeping. */
  function pageChanged() {
    if (!R) return;
    const n = R.pages.length;
    $('#rCount').textContent = `page ${R.idx + 1} of ${n}`;
    const slider = /** @type {HTMLInputElement} */ ($('#rSlider'));
    slider.max = String(Math.max(0, n - 1));
    slider.value = String(R.idx);
    slider.style.direction = R.rtl ? 'rtl' : 'ltr';
    $('#rFit').textContent = FIT_NAMES[R.fit];
    $('#rDir').textContent = R.rtl ? 'Right to left' : 'Left to right';
    $('#rDir').classList.toggle('on', R.rtl);
    const id = R.ids[R.idx];
    // Notes: this page's count, and the pages around it asked for ahead.
    const cur = pageAt(R.idx);
    const nb = $('#rNotes');
    nb.classList.add('hidden');
    if (cur) Notes.of(cur).then((l) => { if (R && pageAt(R.idx) === cur) { nb.textContent = `Notes (${l.length})`; nb.classList.toggle('hidden', !l.length); } });
    Notes.prefetch(/** @type {Post[]} */ ([-2, -1, 1, 2].map((d) => pageAt(R ? R.idx + d : -1)).filter(Boolean)));
    R.shown.add(id);
    Viewed.watch(id);
    if (R.newIds.has(id)) R.seenNew.add(id);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveProgress, 1000);
  }

  function saveProgress() {
    clearTimeout(saveTimer);
    if (!R || !R.poolId) return;
    e6.reader.setProgress({ poolId: R.poolId, page: R.idx, total: R.pages.length, rtl: R.rtl, fitMode: R.fit }).catch(() => { /* progress is a nicety */ });
  }

  // ---------- moving ----------

  /**
   * @param {number} i
   * @param {{ atBottom?: boolean, jump?: boolean }} [opts]  atBottom: show the end of a tall page
   *   (reading upward); jump: show the bar, so the new page number is seen
   */
  function go(i, { atBottom = false, jump = false } = {}) {
    if (!R) return;
    if (i >= R.pages.length && R.idx === R.pages.length - 1) { lastPage(); return; }
    i = Math.max(0, Math.min(R.pages.length - 1, i));
    if (i === R.idx) return;
    R.idx = i;
    if (jump) showBar();
    if (R.fit === 'scroll') { slotOf(i)?.scrollIntoView({ block: 'start' }); return; }
    render();
    if (atBottom && R.fit === 'width') { const st = stage(); const img = st.querySelector('img'); const end = () => { st.scrollTop = st.scrollHeight; }; end(); img?.addEventListener('load', end, { once: true }); }
  }
  const next = () => { if (R) go(R.idx + 1); };
  const prev = (/** @type {boolean} */ atBottom = false) => { if (R) go(R.idx - 1, { atBottom }); };

  function lastPage() {
    const closeBtn = h('button', { class: 'toast-btn' }, 'Close');
    closeBtn.onclick = () => close();
    toast(h('span', {}, 'That\'s the last page. ', closeBtn), 'ok', 4000);
  }

  /** Space and Page Down: a screen further where the page is longer than the window, else the next page. @param {number} sign */
  function screenOrPage(sign) {
    if (!R) return;
    const st = stage();
    if (R.fit !== 'page') {
      const room = sign > 0 ? st.scrollHeight - st.clientHeight - st.scrollTop : st.scrollTop;
      if (R.fit === 'scroll' || room > 4) { st.scrollBy({ top: sign * st.clientHeight * 0.9 }); return; }
    }
    if (sign > 0) next(); else prev(true);
  }

  /** @param {WheelEvent} e */
  function onWheel(e) {
    if (!R || R.fit === 'scroll' || e.ctrlKey) return;
    const st = stage();
    if (R.fit === 'width') {
      const atEnd = e.deltaY > 0 ? st.scrollTop + st.clientHeight >= st.scrollHeight - 2 : st.scrollTop <= 0;
      if (!atEnd) return;
    }
    e.preventDefault();
    const now = Date.now();
    if (now - R.wheelAt < 300 || Math.abs(e.deltaY) < 4) return;
    R.wheelAt = now;
    if (e.deltaY > 0) next(); else prev(true);
  }

  /** Clicks on the left or right half turn the page (the other way round right to left). @param {MouseEvent} e */
  function onClick(e) {
    if (!R || R.fit === 'scroll') return;
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.closest('button, video, a, input')) return;
    const r = stage().getBoundingClientRect();
    const right = e.clientX > r.left + r.width / 2;
    if (right !== R.rtl) next(); else prev();
  }

  // ---------- the header bar ----------

  function showBar() {
    root().classList.add('bar-on');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!$('#rBar').matches(':hover')) root().classList.remove('bar-on'); }, 2000);
  }

  // ---------- open and close ----------

  /** @returns {Promise<UiFollow | null>} */
  async function followOf(/** @type {number} */ poolId) {
    try { return (await e6.follows.list()).find((f) => f.kind === 'pool' && Number(f.query) === poolId) || null; } catch { return null; }
  }

  /**
   * Opens a pool. Online by id (falls back to a saved copy when e621 can't be reached), or a
   * saved folder by its category and name.
   * @param {{ poolId?: number, name?: string, target?: { category: string, name: string }, startAt?: number }} opts
   */
  async function open(opts) {
    if (R) close();
    const gen = ++openGen;
    const stale = () => gen !== openGen || root().classList.contains('hidden');
    if (!$('#viewer').classList.contains('hidden')) closeViewer();
    const el = root();
    el.classList.remove('hidden');
    $('#rTitle').textContent = opts.name || (opts.poolId ? `Pool #${opts.poolId}` : 'Reader');
    $('#rCount').textContent = '';
    stage().className = 'r-stage';
    stage().replaceChildren(h('div', { class: 'r-msg' }, 'Opening…'));
    showBar();
    /** @type {{ poolId: number | null, name: string, ids: number[], pages: Array<Post | null>, offline: boolean }} */
    let got;
    try { got = await load(opts); }
    catch (e) {
      if (stale()) return;
      stage().replaceChildren(h('div', { class: 'r-msg' }, `Couldn't open the pool: ${errText(e)} `, h('button', { onclick: () => close() }, 'Close')));
      return;
    }
    if (stale()) return; // closed, or another pool opened, while loading
    if (!got.pages.length) { stage().replaceChildren(h('div', { class: 'r-msg' }, 'This pool has no pages. ', h('button', { onclick: () => close() }, 'Close'))); return; }
    $('#rTitle').textContent = got.name;

    const progress = got.poolId ? await e6.reader.progress(got.poolId).catch(() => null) : null;
    if (stale()) return;
    const follow = got.poolId ? await followOf(got.poolId) : null;
    if (stale()) return;
    R = {
      ...got, idx: 0, fit: progress?.fitMode || 'page', rtl: !!progress?.rtl,
      loads: new Map(), shown: new Set(), showAnyway: new Set(),
      followId: follow ? follow.id : null, newIds: new Set(follow ? follow.newIds : []), seenNew: new Set(),
      observer: null, wheelAt: 0,
    };
    const at = opts.startAt ? got.ids.indexOf(opts.startAt) : -1;
    const firstNew = got.ids.findIndex((id) => R?.newIds.has(id));
    if (at >= 0) R.idx = at;
    else if (firstNew >= 0) { R.idx = firstNew; toast(`Opened at the first new page (${firstNew + 1}).`, 'ok'); }
    else if (progress && progress.page > 0 && progress.page < got.pages.length - 1) {
      askWhere(Math.min(progress.page, got.pages.length - 1));
      return;
    }
    render();
    stage().focus();
  }

  /** "Continue from page X" or "Start over". @param {number} page */
  function askWhere(page) {
    const cont = h('button', { class: 'accent' }, `Continue from page ${page + 1}`);
    const over = h('button', {}, 'Start over');
    const st = R;
    const pick = (/** @type {number} */ i) => { if (!R || R !== st) return; R.idx = i; render(); stage().focus(); };
    cont.onclick = () => pick(page);
    over.onclick = () => pick(0);
    stage().replaceChildren(h('div', { class: 'r-msg r-ask' }, h('div', {}, `You were on page ${page + 1} of ${R?.pages.length}.`), h('div', { class: 'row' }, cont, over)));
    cont.focus();
  }

  /**
   * @param {{ poolId?: number, name?: string, target?: { category: string, name: string } }} opts
   */
  async function load(opts) {
    if (opts.target) return fromFolder(opts.target);
    const poolId = Number(opts.poolId);
    try {
      const r = await e6.pools.posts(poolId);
      const by = new Map(r.posts.map((p) => [p.id, p]));
      return { poolId, name: r.pool.name || `Pool #${poolId}`, ids: r.pool.order, pages: r.pool.order.map((id) => by.get(id) || null), offline: false };
    } catch (e) {
      // e621 can't be reached (no connection, rate limit, server trouble): read a saved
      // copy if there is one. Other answers (a deleted pool) are shown as they are.
      const status = Number(/** @type {{ status?: unknown }} */ (e).status) || 0;
      if (!(status === 0 || status === 429 || status >= 500)) throw e;
      const saved = (await e6.library.targets().catch(() => [])).find((t) => t.category === 'Pool' && (t.name === String(poolId) || t.name.startsWith(`${poolId} - `)));
      if (!saved) throw e;
      toast('e621 can\'t be reached, so this is your saved copy.', 'ok');
      return fromFolder(saved);
    }
  }

  /** @param {{ category: string, name: string }} target */
  async function fromFolder(target) {
    const fp = await e6.library.folderPool({ category: target.category, name: target.name });
    if (fp.unlisted) toast(`${fp.unlisted} file${fp.unlisted === 1 ? ' isn\'t' : 's aren\'t'} in this folder's _posts.json, so ${fp.unlisted === 1 ? 'it\'s' : 'they\'re'} left out. Library check and repair can fix that.`, 'err', 8000);
    return { poolId: fp.poolId, name: fp.name, ids: fp.posts.map((p) => p.id), pages: fp.posts, offline: true };
  }

  function close() {
    openGen++;
    Viewed.watch(null);
    clearTimeout(settleTimer);
    const el = root();
    if (el.classList.contains('hidden') && !R) return;
    el.classList.add('hidden');
    for (const v of stage().querySelectorAll('video')) v.pause();
    stage().replaceChildren();
    if (R) {
      saveProgress();
      R.observer?.disconnect();
      for (const L of R.loads.values()) L.img.removeAttribute('src');
      if (R.followId && R.seenNew.size) e6.follows.seen(R.followId, [...R.seenNew]).catch(() => { /* marked next time */ });
    }
    R = null;
    lastWanted = '';
    wantedGen++;
    e6.media.readerWanted(null, wantedGen).catch(() => { /* only an optimisation */ });
  }

  /** @param {ReaderFit} [fit] */
  function setFit(fit) {
    if (!R) return;
    R.fit = fit || FITS[(FITS.indexOf(R.fit) + 1) % FITS.length];
    render();
    stage().focus();
  }

  function toggleRtl() {
    if (!R) return;
    R.rtl = !R.rtl;
    pageChanged();
    stage().focus();
    toast(R.rtl ? 'Right to left: ← and the left half go to the next page.' : 'Left to right.', 'ok', 2500);
  }

  function setup() {
    const slider = h('input', { type: 'range', id: 'rSlider', min: '0', max: '0', value: '0', title: 'Go to a page', 'aria-label': 'Page' });
    slider.addEventListener('input', () => { if (R) $('#rCount').textContent = `page ${Number(slider.value) + 1} of ${R.pages.length}`; });
    slider.addEventListener('change', () => { go(Number(slider.value), { jump: true }); stage().focus(); });
    const el = h('div', { id: 'reader', class: 'reader hidden' },
      h('div', { id: 'rBar', class: 'r-bar' },
        h('span', { id: 'rTitle', class: 'r-title' }),
        h('span', { id: 'rCount', class: 'r-count' }),
        slider,
        h('button', { id: 'rFit', 'data-key': 'reader.fit', 'data-tip': 'Fit page, fit width, or one long scroll', onclick: () => setFit() }, 'Fit page'),
        h('button', { id: 'rNotes', class: `notes-chip hidden${Notes.shown ? ' on' : ''}`, 'data-key': 'notes.toggle', 'data-tip': Notes.TIP, onclick: () => { Notes.toggle(); } }, 'Notes'),
        h('button', { id: 'rCbz', title: 'Export this pool as a comic archive (CBZ) for comic reader apps', onclick: () => { if (R) Cbz.open({ kind: 'posts', ids: R.ids, name: R.name, poolId: R.poolId, rtl: R.rtl }, `Pool: ${R.name}`); } }, 'Export CBZ'),
        h('button', { id: 'rDir', 'data-key': 'reader.rtl', 'data-tip': 'Reading direction (for this pool)', onclick: () => toggleRtl() }, 'Left to right'),
        h('button', { 'data-key': 'reader.close', 'data-tip': 'Back to the grid', onclick: () => close() }, 'Close')),
      h('div', { id: 'rStage', class: 'r-stage', tabindex: '-1' }));
    document.body.append(el);
    el.addEventListener('mousemove', showBar);
    stage().addEventListener('wheel', onWheel, { passive: false });
    stage().addEventListener('click', onClick);

    Keys.addContext(() => (root().classList.contains('hidden') ? null : 'reader'));
    Keys.on('reader.right', () => (R?.rtl ? prev() : next()));
    Keys.on('reader.left', () => (R?.rtl ? next() : prev()));
    Keys.on('reader.next', (e) => {
      // Space on a video page plays or pauses it, as in the viewer.
      const v = /** @type {HTMLVideoElement | null} */ (R && R.fit !== 'scroll' ? stage().querySelector('video') : null);
      if (v && e.key === ' ') { if (v.paused) v.play().catch(() => { /* blocked */ }); else v.pause(); return; }
      screenOrPage(1);
    });
    Keys.on('reader.prev', () => screenOrPage(-1));
    Keys.on('reader.first', () => go(0, { jump: true }));
    Keys.on('reader.last', () => { if (R) go(R.pages.length - 1, { jump: true }); });
    Keys.on('reader.fit', () => setFit());
    Keys.on('reader.rtl', () => toggleRtl());
    Keys.on('reader.close', () => close());
    // On quit, the page is sent synchronously so it isn't lost with the window.
    window.addEventListener('beforeunload', () => { if (R && R.poolId) e6.reader.setProgressNow({ poolId: R.poolId, page: R.idx, total: R.pages.length, rtl: R.rtl, fitMode: R.fit }); });
    Keys.refreshTooltips();
  }

  return { setup, open, close, isOpen: () => !!R };
})();
