'use strict';
/* global e6, S, h, $, toast, errText, visiblePosts, currentPost, closeViewer, fullOf, isVideo, isHidden, Viewed, Keys, Actions, Dialogs, applySettings */

// Slideshow: the selected posts (or the whole grid), full-window. Pictures stay for the
// interval in Settings (2 to 60 s, 6 by default); GIFs at least their length when e621 gives
// it; videos play to the end, at most 60 s. Shuffle and loop. Blacklisted posts, Flash and
// posts without a file are skipped. Each post shown for a second counts as viewed. The next
// picture loads while this one shows, so saved and cached posts work offline.
//
// Keys: Space pause, ← → previous and next, S save this post, F favorite, Esc close.

const Slideshow = (() => {
  const VIDEO_MAX_MS = 60000;
  /** @type {Post[]} */
  let list = [];
  let idx = 0;
  let playing = true;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let barTimer;
  let gen = 0;
  /** @type {HTMLImageElement | null} */
  let preloaded = null;

  const root = () => /** @type {HTMLElement | null} */ (document.getElementById('slideshow'));
  const isOpen = () => !!root();
  const showable = (/** @type {Post} */ p) => !isHidden(p) && p.ext !== 'swf' && !!(p.local || p.fileUrl);
  const interval = () => Math.min(60, Math.max(2, S.settings.slideInterval || 6)) * 1000;

  /** @param {Post[]} posts */
  function shuffled(posts) {
    const a = posts.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /**
   * Starts the slideshow: the selection (in grid order) if there is one, else the grid.
   * @param {number} [fromId]  start at this post (from the viewer)
   */
  function start(fromId) {
    const grid = visiblePosts();
    const sel = grid.filter((p) => S.selected.has(p.id));
    let posts = (sel.length > 1 ? sel : grid).filter(showable);
    if (!posts.length) { toast('Nothing to show: no pictures or videos here (blacklisted posts are skipped).', 'err'); return; }
    if (S.settings.slideShuffle) {
      posts = shuffled(posts);
      if (fromId) { const i = posts.findIndex((p) => p.id === fromId); if (i > 0) posts.unshift(...posts.splice(i, 1)); }
    }
    list = posts;
    idx = fromId ? Math.max(0, list.findIndex((p) => p.id === fromId)) : 0;
    if (!$('#viewer').classList.contains('hidden')) closeViewer();
    Actions.closeZoom();
    build();
    playing = true;
    show();
  }

  function build() {
    root()?.remove();
    const sel = /** @type {HTMLSelectElement} */ (h('select', { title: 'Seconds per picture', 'aria-label': 'Seconds per picture' },
      ...[2, 3, 4, 6, 8, 10, 15, 20, 30, 45, 60].map((n) => h('option', { value: String(n), selected: n === Math.round(interval() / 1000) }, `${n} s`))));
    sel.onchange = () => store({ slideInterval: Number(sel.value) }).then(() => { if (playing) schedule(); });
    const shuf = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: S.settings.slideShuffle }));
    shuf.onchange = () => store({ slideShuffle: shuf.checked }).then(() => {
      const cur = list[idx];
      list = shuf.checked ? shuffled(list) : visiblePosts().filter((p) => list.some((x) => x.id === p.id));
      idx = Math.max(0, list.findIndex((p) => p.id === cur?.id));
      if (shuf.checked && idx > 0) { list.unshift(...list.splice(idx, 1)); idx = 0; }
      paintBar();
    });
    const loop = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: S.settings.slideLoop }));
    loop.onchange = () => { store({ slideLoop: loop.checked }); };
    const el = h('div', { id: 'slideshow', class: 'slideshow', role: 'dialog', 'aria-label': 'Slideshow' },
      h('div', { class: 'ss-stage', id: 'ssStage' }),
      h('div', { class: 'ss-bar', id: 'ssBar' },
        h('button', { id: 'ssPrev', title: 'Previous (←)', onclick: () => step(-1) }, '‹'),
        h('button', { id: 'ssPlay', title: 'Pause (Space)', onclick: () => toggle() }, '❚❚'),
        h('button', { id: 'ssNext', title: 'Next (→)', onclick: () => step(1) }, '›'),
        h('span', { id: 'ssCount', class: 'small' }),
        sel,
        h('label', { class: 'small' }, shuf, ' Shuffle'),
        h('label', { class: 'small' }, loop, ' Loop'),
        h('button', { title: 'Close (Esc)', onclick: () => close() }, '✕')));
    el.addEventListener('mousemove', showBar);
    document.body.append(el);
    showBar();
  }

  /** @param {Partial<UiSettings>} patch */
  async function store(patch) {
    try { applySettings(await e6.settings.set(patch)); } catch (e) { toast(errText(e), 'err'); }
  }

  function showBar() {
    const r = root();
    if (!r) return;
    r.classList.add('bar-on');
    clearTimeout(barTimer);
    barTimer = setTimeout(() => root()?.classList.remove('bar-on'), 2500);
  }

  function paintBar() {
    const p = list[idx];
    $('#ssCount').textContent = `${idx + 1} of ${list.length}${p ? ` · #${p.id}` : ''}${playing ? '' : ' · paused'}`;
    $('#ssPlay').textContent = playing ? '❚❚' : '▶';
    $('#ssPlay').title = playing ? 'Pause (Space)' : 'Play (Space)';
  }

  /** Shows list[idx] and, when playing, schedules the next. */
  function show() {
    clearTimeout(timer);
    const p = list[idx];
    if (!p) return close();
    const my = ++gen;
    const stage = $('#ssStage');
    const old = stage.querySelector('video'); if (old) old.pause();
    Viewed.watch(p.id);
    paintBar();
    if (isVideo(p)) {
      const v = /** @type {HTMLVideoElement} */ (h('video', { src: fullOf(p), autoplay: true, playsinline: true }));
      v.muted = !!S.settings.muteVideo;
      v.addEventListener('ended', () => { if (my === gen && playing) next(); });
      v.addEventListener('error', () => { if (my === gen && playing) timer = setTimeout(next, 1500); });
      stage.replaceChildren(v);
      if (playing) timer = setTimeout(() => { if (my === gen) next(); }, VIDEO_MAX_MS);
    } else {
      const img = /** @type {HTMLImageElement} */ (h('img', { src: fullOf(p), alt: '' }));
      // Not loadable (offline and not cached): move on.
      img.addEventListener('error', () => { if (my === gen && playing) { clearTimeout(timer); timer = setTimeout(next, 1500); } });
      stage.replaceChildren(img);
      if (playing) schedule();
    }
    preload();
  }

  /** The time for the picture shown now. */
  function schedule() {
    clearTimeout(timer);
    const p = list[idx];
    if (!p || isVideo(p)) return;
    const my = gen;
    // A GIF plays through at least once, when e621 says how long it is.
    const ms = p.ext === 'gif' && p.duration ? Math.max(interval(), Math.ceil(p.duration * 1000)) : interval();
    timer = setTimeout(() => { if (my === gen) next(); }, ms);
  }

  function preload() {
    const n = list[idx + 1] || (S.settings.slideLoop ? list[0] : null);
    if (!n || isVideo(n) || n === list[idx]) { preloaded = null; return; }
    preloaded = new Image();
    preloaded.src = fullOf(n) || '';
  }

  function next() {
    if (idx + 1 < list.length) idx++;
    else if (S.settings.slideLoop) idx = 0;
    else { playing = false; paintBar(); toast('End of the slideshow.', 'ok'); return; }
    show();
  }

  /** @param {number} by */
  function step(by) {
    idx = (idx + by + list.length) % list.length;
    show();
    showBar();
  }

  function toggle() {
    playing = !playing;
    const v = /** @type {HTMLVideoElement | null} */ ($('#ssStage').querySelector('video'));
    if (playing) { if (v) v.play().catch(() => { /* shown paused */ }); show(); }
    else { clearTimeout(timer); if (v) v.pause(); paintBar(); }
    showBar();
  }

  /** Pauses (the lock screen). */
  function pause() { if (isOpen() && playing) toggle(); }

  function close() {
    clearTimeout(timer); clearTimeout(barTimer);
    gen++;
    preloaded = null;
    const r = root();
    if (r) { const v = r.querySelector('video'); if (v) v.pause(); r.remove(); }
    Viewed.watch(null);
  }

  function setup() {
    Keys.addContext(() => (isOpen() ? 'slideshow' : null));
    Keys.on('slideshow.start', () => { const p = Keys.context() === 'viewer' ? currentPost() : null; start(p?.id); });
    Keys.on('slideshow.toggle', () => toggle());
    Keys.on('slideshow.next', () => step(1));
    Keys.on('slideshow.prev', () => step(-1));
    Keys.on('slideshow.close', () => close());
    Keys.on('slideshow.save', () => { const p = list[idx]; if (p) Dialogs.save([p.id]); });
    Keys.on('slideshow.favorite', () => { const p = list[idx]; if (p) Actions.favoritePost(p); });
    $('#ssStart').addEventListener('click', () => start());
    $('#vSlides').addEventListener('click', () => start(currentPost()?.id));
  }

  return { setup, start, close, pause, isOpen };
})();
