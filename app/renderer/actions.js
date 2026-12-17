'use strict';

// Hover zoom on thumbnails, and favorite / vote on your e621 account (signed in only).
//
// Zoom: rest the mouse on a thumbnail (400 ms by default; Settings: off, 400, 800) or press
// Z on the post in focus. A larger picture floats over the grid, about 60% of the window;
// videos show their still with ▶. It goes on mouse-out, scrolling or Esc. Never for posts
// the blacklist hides.
//
// ♥ / ▲ / ▼ act on the user's e621 account straight away, shown at once and put back if
// e621 says no. One change per post at a time; no retries beyond waiting out a 429.

const Actions = (() => {
  // ---------- hover zoom ----------
  /** @type {HTMLElement | null} */
  let pop = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  let overId = 0;

  const delay = () => { const d = S.settings.zoomDelay; return d === 0 || d === 400 || d === 800 ? d : 400; };

  /** @param {number} id */
  const postOf = (id) => S.posts.find((p) => p.id === id) || null;

  function closeZoom() {
    clearTimeout(timer);
    if (pop) { pop.remove(); pop = null; }
  }

  /** @param {Post} p @param {HTMLElement} cell */
  function zoom(p, cell) {
    closeZoom();
    if (isHidden(p)) return; // blacklisted: never shown larger
    if (p.compacted) return; // would unpack the whole archive for a glance
    const src = sampleOf(p) || thumbOf(p);
    if (!src) return;
    const r = cell.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const maxW = vw * 0.6, maxH = vh * 0.6;
    const ar = p.width && p.height ? p.width / p.height : 1;
    const w = Math.min(maxW, maxH * ar), hgt = w / ar;
    // Beside the thumbnail, on whichever side has room; kept inside the window.
    let left = r.right + 12 + w <= vw ? r.right + 12 : r.left - 12 - w;
    left = Math.max(8, Math.min(vw - w - 8, left));
    const top = Math.max(8, Math.min(vh - hgt - 8, r.top + r.height / 2 - hgt / 2));
    pop = h('div', { class: 'zoom-pop', style: { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${hgt}px` }, 'aria-hidden': 'true' },
      h('img', { src, alt: '', draggable: 'false' }),
      isVideo(p) ? h('div', { class: 'zoom-play' }, '▶') : null);
    document.body.append(pop);
  }

  /** Z: zoom the post in focus (again to close). */
  function zoomFocus() {
    if (pop) { closeZoom(); return; }
    const id = S.focusId;
    const p = id ? postOf(id) : null;
    const cell = id ? S.cells.get(id) : null;
    if (p && cell) zoom(p, cell);
  }

  // ---------- favorite and vote ----------
  const signedIn = () => !!(S.settings.username && S.settings.hasApiKey);

  /** Favorite state per post (from e621's is_favorited, then your changes). @type {Map<number, boolean>} */
  const fav = new Map();
  /** Your vote per post this session: 1, -1 or 0. @type {Map<number, number>} */
  const myVote = new Map();
  /** @type {Set<string>} */
  const busy = new Set();

  /** @param {Post} p */
  const isFav = (p) => fav.get(p.id) ?? p.isFavorited ?? false;

  /** @param {unknown} e */
  function failMsg(e) {
    const st = /** @type {Partial<BridgeFailure>} */ (e)?.status;
    if (st === 401 || st === 403) return 'e621 refused it. Check your API key in Settings.';
    return errText(e);
  }

  /** Repaints the buttons for a post wherever they are. @param {Post} p */
  function paint(p) {
    const c = S.cells.get(p.id);
    if (c) paintCell(c, p);
    const cur = currentPost();
    if (cur && cur.id === p.id) paintViewer(p);
  }

  /** @param {Post} p */
  async function toggleFav(p) {
    if (!signedIn()) { toast('Sign in first: add your username and API key in Settings.', 'err'); return; }
    const k = `fav:${p.id}`;
    if (busy.has(k)) return;
    const was = isFav(p);
    busy.add(k);
    fav.set(p.id, !was); // straight away; put back if e621 says no
    p.favs = Math.max(0, p.favs + (was ? -1 : 1));
    paint(p);
    try {
      const r = await e6.posts.favorite(p.id, !was);
      if (r.favs !== null) p.favs = r.favs;
    } catch (e) {
      fav.set(p.id, was);
      p.favs = Math.max(0, p.favs + (was ? 1 : -1));
      toast(`Couldn't ${was ? 'unfavorite' : 'favorite'} #${p.id}: ${failMsg(e)}`, 'err', 7000);
    } finally { busy.delete(k); paint(p); }
  }

  /** @param {Post} p @param {1 | -1} dir */
  async function vote(p, dir) {
    if (!signedIn()) { toast('Sign in first: add your username and API key in Settings.', 'err'); return; }
    const k = `vote:${p.id}`;
    if (busy.has(k)) return;
    const before = { score: p.score, mine: myVote.get(p.id) || 0 };
    busy.add(k);
    // The same vote again takes it back (no_unvote=false).
    const next = before.mine === dir ? 0 : dir;
    myVote.set(p.id, next);
    p.score = before.score - before.mine + next;
    paint(p);
    try {
      const r = await e6.posts.vote(p.id, dir);
      if (r.score !== null) p.score = r.score;
      myVote.set(p.id, r.ourScore === 1 || r.ourScore === -1 ? r.ourScore : 0);
    } catch (e) {
      myVote.set(p.id, before.mine); p.score = before.score;
      toast(`Couldn't vote on #${p.id}: ${failMsg(e)}`, 'err', 7000);
    } finally { busy.delete(k); paint(p); }
  }

  // ---------- buttons ----------
  /** The ♥ ▲ ▼ on a thumbnail (shown on hover, signed in only). @param {Post} p */
  function cellButtons(p) {
    return h('div', { class: 'acts-cell' },
      h('button', { 'data-act': 'fav', title: 'Favorite on e621 (your account)', 'aria-label': 'Favorite' }, '♥'),
      h('button', { 'data-act': 'up', title: 'Vote up on e621 (your account; click again to take it back)', 'aria-label': 'Vote up' }, '▲'),
      h('button', { 'data-act': 'down', title: 'Vote down on e621 (your account; click again to take it back)', 'aria-label': 'Vote down' }, '▼'));
  }

  /** @param {HTMLElement} c @param {Post} p */
  function paintCell(c, p) {
    let box = /** @type {HTMLElement | null} */ (c.querySelector('.acts-cell'));
    if (!signedIn() || p.deleted) { if (box) box.remove(); return; }
    if (!box) { box = cellButtons(p); c.append(box); }
    box.querySelector('[data-act=fav]')?.classList.toggle('on', isFav(p));
    box.querySelector('[data-act=up]')?.classList.toggle('on', myVote.get(p.id) === 1);
    box.querySelector('[data-act=down]')?.classList.toggle('on', myVote.get(p.id) === -1);
    const sc = c.querySelector('[data-score]');
    if (sc) sc.textContent = `★${p.score}`;
  }

  /** The viewer's ♥ ▲ score ▼. @param {Post} p */
  function paintViewer(p) {
    const box = $('#vActs');
    if (!box) return;
    box.classList.toggle('hidden', !signedIn() || p.deleted);
    $('#vFav').classList.toggle('on', isFav(p));
    $('#vFav').textContent = isFav(p) ? '♥ Favorited' : '♡ Favorite';
    $('#vUp').classList.toggle('on', myVote.get(p.id) === 1);
    $('#vDown').classList.toggle('on', myVote.get(p.id) === -1);
    $('#vScore').textContent = fmtNum(p.score);
  }

  /**
   * A click on a thumbnail's ♥ ▲ ▼: handled here, so it doesn't open or select the post.
   * @param {MouseEvent} e @returns {boolean} handled
   */
  function onGridClick(e) {
    const btn = e.target instanceof Element ? e.target.closest('[data-act]') : null;
    if (!btn) return false;
    e.preventDefault(); e.stopPropagation();
    const c = /** @type {HTMLElement | null} */ (btn.closest('.cell'));
    const p = c ? postOf(Number(c.dataset.id)) : null;
    if (!p) return true;
    const act = /** @type {HTMLElement} */ (btn).dataset.act;
    if (act === 'fav') toggleFav(p); else vote(p, act === 'up' ? 1 : -1);
    return true;
  }

  function setup() {
    const grid = $('#grid');
    grid.addEventListener('mouseover', (e) => {
      const c = e.target instanceof Element ? /** @type {HTMLElement | null} */ (e.target.closest('.cell')) : null;
      const id = c ? Number(c.dataset.id) : 0;
      if (id === overId) return;
      overId = id;
      closeZoom();
      if (!c || !id || delay() === 0 || (e.target instanceof Element && e.target.closest('[data-act], .chk'))) return;
      timer = setTimeout(() => { const p = postOf(id); if (p && overId === id && c.isConnected) zoom(p, c); }, delay());
    });
    grid.addEventListener('mouseleave', () => { overId = 0; closeZoom(); });
    $('#gridWrap').addEventListener('scroll', closeZoom, { passive: true });
    window.addEventListener('blur', closeZoom);
    // Esc closes the zoom, or stops one that's about to open; it comes back only on another post.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (pop) { e.preventDefault(); e.stopPropagation(); }
      closeZoom();
    }, true);
    $('#vFav').addEventListener('click', () => { const p = currentPost(); if (p) toggleFav(p); });
    $('#vUp').addEventListener('click', () => { const p = currentPost(); if (p) vote(p, 1); });
    $('#vDown').addEventListener('click', () => { const p = currentPost(); if (p) vote(p, -1); });
  }

  /** For the viewer's keys. */
  const viewerFav = () => { const p = currentPost(); if (p && signedIn()) toggleFav(p); else if (p) toast('Sign in first: add your username and API key in Settings.', 'err'); };
  /** @param {1 | -1} dir */
  const viewerVote = (dir) => { const p = currentPost(); if (p && signedIn()) vote(p, dir); else if (p) toast('Sign in first: add your username and API key in Settings.', 'err'); };

  /** F in the slideshow. @param {Post} p */
  const favoritePost = (p) => { if (signedIn()) toggleFav(p); else toast('Sign in first: add your username and API key in Settings.', 'err'); };

  return { favoritePost, setup, zoomFocus, closeZoom, paintCell, paintViewer, onGridClick, viewerFav, viewerVote, isFav };
})();
