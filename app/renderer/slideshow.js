'use strict';
/* global e6, S, h, $, toast, loadMore, errText, visiblePosts, currentPost, closeViewer, fullOf, isVideo, isHidden, Viewed, Keys, Actions, Dialogs, applySettings */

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
  /** The next picture, loading. Kept in a variable so the request isn't dropped as garbage
   *  before it finishes; the browser then has it in memory when it's shown. @type {HTMLImageElement | null} */
  let preloaded = null;
  /** Playing the grid (true: more pages are loaded at the end) or a selection. */
  let fromGrid = true;
  /** When the current video's 60 s cap runs out (paused time not counted). */
  let videoLeftMs = 0;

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
    // Two or more selected: just those. One: the whole grid, starting there.
    fromGrid = sel.length < 2;
    if (sel.length === 1 && !fromId) fromId = sel[0].id;
    let posts = (fromGrid ? grid : sel).filter(showable);
    if (!posts.length) {
      toast(fromGrid ? 'Nothing to play: there are no pictures or videos in the grid. Blacklisted posts and Flash are skipped.'
        : 'Nothing to play: none of the selected posts is a picture or video that can be shown (blacklisted posts and Flash are skipped).', 'err');
      return;
    }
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
    const sel = /** @type {HTMLSelectElement} */ (h('select', { title: 'Seconds per picture (videos and GIFs play to the end)', 'aria-label': 'Seconds per picture' },
      ...[2, 3, 4, 6, 8, 10, 15, 20, 30, 45, 60].map((n) => h('option', { value: String(n), selected: n === Math.round(interval() / 1000) }, `${n} s`))));
    sel.onchange = () => store({ slideInterval: Number(sel.value) }).then(() => { if (playing) schedule(); });
    const shuf = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: S.settings.slideShuffle }));
    shuf.onchange = () => store({ slideShuffle: shuf.checked }).then(() => {
      const cur = list[idx];
      const inList = new Set(list.map((x) => x.id));
      list = shuf.checked ? shuffled(list) : visiblePosts().filter((p) => inList.has(p.id));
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
        h('button', { id: 'ssFull', title: 'Full screen', onclick: () => fullScreen() }, '⛶'),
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
      videoLeftMs = VIDEO_MAX_MS;
      if (playing) armVideo();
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

  /** The 60 s cap for the video shown, counting only playing time. */
  let videoStarted = 0;
  function armVideo() {
    clearTimeout(timer);
    const my = gen;
    videoStarted = Date.now();
    timer = setTimeout(() => { if (my === gen) next(); }, Math.max(1000, videoLeftMs));
  }

  /** At the end of the list: the grid's next page, if there is one. @returns {Promise<boolean>} whether more came */
  /** Why the last more() added nothing: the results ended, or the next page didn't load. */
  let moreFailed = false;
  async function more() {
    moreFailed = false;
    if (!fromGrid || S.done) return false;
    const have = new Set(list.map((p) => p.id));
    $('#ssCount').textContent = `${idx + 1} of ${list.length} · loading the next page…`;
    try { await loadMore(); } catch { /* counted as not loaded below */ }
    const add = visiblePosts().filter((p) => showable(p) && !have.has(p.id));
    if (isOpen()) paintBar();
    if (!add.length) { moreFailed = !S.done; return false; }
    list.push(...(S.settings.slideShuffle ? shuffled(add) : add));
    return true;
  }

  async function next() {
    const my = gen;
    if (idx + 1 >= list.length && await more() && my !== gen) return;
    if (my !== gen || !isOpen()) return;
    if (idx + 1 < list.length) idx++;
    else if (S.settings.slideLoop && !moreFailed) idx = 0;
    else {
      playing = false; paintBar();
      toast(moreFailed ? 'The next page didn\'t load, so the slideshow stopped here. Press → to try again.'
        : fromGrid ? 'End of the slideshow: that was every post in the results.' : 'End of the slideshow: that was every selected post.', moreFailed ? 'err' : 'ok');
      return;
    }
    show();
  }

  /** ← →: round the ends only with Loop on. @param {number} by */
  async function step(by) {
    if (by > 0 && idx + 1 >= list.length) await more();
    const to = idx + by;
    if (to < 0 || to >= list.length) {
      if (!S.settings.slideLoop) { toast(to < 0 ? 'This is the first post.' : 'This is the last post.', 'ok', 2000); return; }
      idx = (to + list.length) % list.length;
    } else idx = to;
    show();
    showBar();
  }

  function toggle() {
    playing = !playing;
    const v = /** @type {HTMLVideoElement | null} */ ($('#ssStage').querySelector('video'));
    if (v) {
      // A video carries on where it was, with what's left of its minute.
      if (playing) { v.play().catch(() => { /* shown paused */ }); armVideo(); }
      else { clearTimeout(timer); v.pause(); videoLeftMs -= Date.now() - videoStarted; }
    } else if (playing) schedule();
    else clearTimeout(timer);
    paintBar();
    showBar();
  }

  function fullScreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => { /* not full screen */ });
    else root()?.requestFullscreen().catch(() => { /* refused */ });
  }

  /** Pauses (the lock screen). */
  function pause() { if (isOpen() && playing) toggle(); }

  function close() {
    clearTimeout(timer); clearTimeout(barTimer);
    gen++;
    preloaded = null;
    const r = root();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => { /* not full screen */ });
    if (r) { const v = r.querySelector('video'); if (v) v.pause(); r.remove(); }
    Viewed.watch(null);
  }

  function setup() {
    Keys.addContext(() => (isOpen() ? 'slideshow' : null));
    Keys.on('slideshow.start', () => { const p = Keys.context() === 'viewer' ? currentPost() : null; start(p?.id); });
    Keys.on('slideshow.toggle', () => toggle());
    Keys.on('slideshow.next', () => { step(1); });
    Keys.on('slideshow.prev', () => { step(-1); });
    // In full screen, Esc only leaves full screen.
    Keys.on('slideshow.close', () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => { /* already out */ }); else close(); });
    // Save: out of full screen (the dialog isn't drawn there) and paused while it's open.
    Keys.on('slideshow.save', () => {
      const p = list[idx];
      if (!p) return;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => { /* already out */ });
      const was = playing;
      pause();
      // Carries on when the dialog closes, if it was playing before.
      Dialogs.save([p.id], { onClose: () => { if (was && isOpen() && !playing) toggle(); } });
    });
    Keys.on('slideshow.favorite', () => { const p = list[idx]; if (p) Actions.favoritePost(p); });
    $('#ssStart').addEventListener('click', () => start());
    $('#vSlides').addEventListener('click', () => start(currentPost()?.id));
  }

  return { setup, start, close, pause, isOpen };
})();
