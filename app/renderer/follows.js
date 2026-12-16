'use strict';
/* global e6, S, h, $, setSource, toast, prettyTag, catOf, resolveCats, queryString, parseToken, sameSearchKey, errText, Dialogs, TagCheck */

// Following: the star in the toolbar follows the current view (an artist, a search, a
// pool, a set or someone's favorites); the Following panel lists follows with their new
// posts. The checking itself runs in the main process (main/follows.js).

const Follows = (() => {
  /** @type {UiFollow[]} */
  let follows = [];
  /** @type {FollowStatus} */
  let status = { newTotal: 0, checking: null, saving: '', lastRound: 0, notice: null };
  /** @type {(() => void) | null} redraws the panel while it is open */
  let redraw = null;
  /** The follow whose view is open, and the new posts shown there: seen once the user leaves. */
  /** @type {{ id: string, ids: number[] } | null} */
  let viewing = null;
  let lastNotice = 0;

  const KIND = { artist: 'Artist', tag: 'Search', pool: 'Pool', set: 'Set', fav: 'Favorites' };
  const isOrder = (/** @type {string} */ t) => /^-?order:/i.test(t);

  /**
   * What following the current view would follow, or null if it can't be followed.
   * order: terms are left out: new posts are always checked newest first.
   * @returns {(NewFollow & { droppedOrder?: string }) | null}
   */
  function forView() {
    const s = S.source;
    const ids = S.posts.map((p) => p.id).sort((a, b) => b - a);
    const lastSeenId = ids[0] || 0;
    if (s.type === 'pool') return { kind: 'pool', query: String(s.id), label: s.name ? `${s.name} (pool #${s.id})` : `Pool #${s.id}`, name: s.name || '', lastSeenId };
    if (s.type === 'set') return { kind: 'set', query: s.shortname, label: `Set: ${s.name || s.shortname}`, name: s.name || '', knownIds: ids.slice(0, 300) };
    if (s.type === 'fav') return { kind: 'fav', query: s.user, label: `Favorites of ${s.user}`, knownIds: ids.slice(0, 300) };
    if (s.type !== 'latest' || !S.tagStates.size) return null;
    const allRatings = Object.values(S.ratings).every(Boolean);
    const [only] = [...S.tagStates];
    if (allRatings && S.tagStates.size === 1 && only[1] === 'on' && catOf(only[0]) === 'artist') {
      return { kind: 'artist', query: only[0], label: prettyTag(only[0]), lastSeenId };
    }
    const all = queryString().split(' ').filter(Boolean);
    const dropped = all.filter(isOrder);
    const q = all.filter((t) => !isOrder(t)).join(' ');
    if (!q) return null;
    // With an order: on screen, the newest post shown isn't the newest there is: the first
    // check sets the starting point instead.
    return { kind: 'tag', query: q, label: `Search: ${q.split(' ').map(prettyTag).join(', ')}`, lastSeenId: dropped.length ? 0 : lastSeenId, droppedOrder: dropped.join(' ') };
  }

  /** @param {NewFollow} f */
  const idOf = (f) => `${f.kind}:${f.query.trim().replace(/\s+/g, ' ')}`;

  /**
   * The follow for the current view, if there is one. A single tag counts as the artist
   * follow too, so the star doesn't depend on when its category is looked up.
   * @param {NewFollow} f
   */
  function existingFor(f) {
    const ids = [idOf(f)];
    if (f.kind === 'tag' && !f.query.includes(' ')) ids.push(`artist:${f.query}`);
    if (f.kind === 'artist') ids.push(`tag:${f.query}`);
    // A search is the same follow whatever order its tags are in.
    const key = f.kind === 'tag' ? sameSearchKey(f.query) : null;
    return follows.find((x) => ids.includes(x.id) || (key !== null && x.kind === 'tag' && sameSearchKey(x.query) === key)) || null;
  }

  /** For saved searches' ★. @param {FollowKind} kind @param {string} query */
  const isFollowing = (kind, query) => !!existingFor(/** @type {NewFollow} */ ({ kind, query }));

  /** Updates the star for the current view. */
  function refreshStar() {
    const btn = $('#followBtn');
    const f = forView();
    const on = !!f && !!existingFor(f);
    btn.toggleAttribute('disabled', !f);
    btn.classList.toggle('on', on);
    btn.textContent = on ? '★ Following' : '☆ Follow';
    const hours = S.settings.followCheckHours;
    const every = `every ${hours} hour${hours === 1 ? '' : 's'} while it's open`;
    btn.title = !f ? 'Open an artist, a search, a pool, a set or favorites to follow it'
      : on ? 'Stop following this'
        : `Follow this: the app checks it for new posts ${every}` + (f.droppedOrder ? `. Following ignores ${f.droppedOrder}; new posts are checked newest first.` : '');
  }

  /**
   * Unfollows, with Undo in the toast.
   * @param {UiFollow} f
   */
  async function unfollow(f) {
    await e6.follows.remove(f.id);
    await refresh();
    const undo = h('button', { class: 'toast-btn' }, 'Undo');
    undo.onclick = async () => {
      undo.disabled = true;
      try {
        await e6.follows.restore(f.id);
        await refresh();
        toast(`Following ${f.label} again.`, 'ok');
      } catch (e) { toast(errText(e), 'err'); }
    };
    toast(h('span', {}, `Stopped following ${f.label}. `, undo), '', 8000);
  }

  async function toggleStar() {
    // One tag on: find out first whether it's an artist, so it's followed as one.
    const [only] = [...S.tagStates];
    if (S.source.type === 'latest' && S.tagStates.size === 1 && !catOf(only[0])) await resolveCats([only[0]], 0).catch(() => false);
    const f = forView();
    if (!f) return;
    const existing = existingFor(f);
    try {
      if (existing) { await unfollow(existing); return; }
      if ((f.kind === 'tag' || f.kind === 'artist') && !await TagCheck.confirmEmpty([...S.tagStates.keys()], 'Follow')) return;
      const { droppedOrder, ...nf } = f;
      const added = await e6.follows.add(nf);
      await refresh();
      const notes = [];
      if (droppedOrder) notes.push(`Following ignores ${droppedOrder}; new posts are checked newest first.`);
      const artistTag = S.tagStates.size === 1 && only[1] === 'on' && catOf(only[0]) === 'artist';
      if (added.kind === 'tag' && artistTag) notes.push(`Followed as a search because not every rating is on; auto-save would go to ${added.saveTo}.`);
      toast(`Following ${added.label}. New posts show under Following.${notes.length ? ' ' + notes.join(' ') : ''}`, 'ok', notes.length ? 8000 : 4500);
    } catch (e) { toast(errText(e), 'err'); }
  }

  /** Follows the search on screen, unless it's followed already (saved searches' ☆). */
  async function followCurrent() {
    const f = forView();
    if (!f) { toast('This search can\'t be followed (Library, Browse mode and single posts can\'t).', 'err'); return; }
    const had = existingFor(f);
    if (had) { toast(`Already following ${had.label}.`); return; }
    await toggleStar();
  }

  let refreshGen = 0;
  async function refresh() {
    // Two refreshes can overlap (a change event and a "seen"): only the newest answer counts.
    const gen = ++refreshGen;
    try { const list = await e6.follows.list(); if (gen !== refreshGen) return; follows = list; } catch { /* kept as it was */ }
    refreshStar();
    paintStatus();
    if (redraw) redraw();
    Searches.renderPresets(); // their ★
  }

  function paintStatus() {
    const n = follows.reduce((a, f) => a + f.newCount, 0);
    const badge = $('#followBadge');
    badge.textContent = n ? String(n > 999 ? '999+' : n) : '';
    badge.classList.toggle('hidden', !n);
    const st = $('#stFollow');
    st.textContent = status.checking ? `Checking follows ${status.checking.done}/${status.checking.total}…`
      : status.saving || (n ? `${n} new in Following` : '');
    st.title = 'Open Following';
  }

  /** @param {number} t */
  function ago(t) {
    if (!t) return 'not checked yet';
    const m = Math.round((Date.now() - t) / 60e3);
    if (m < 1) return 'checked just now';
    if (m < 60) return `checked ${m} min ago`;
    const hr = Math.round(m / 60);
    return hr < 48 ? `checked ${hr} h ago` : `checked ${Math.round(hr / 24)} days ago`;
  }

  /**
   * Opens a follow's view, with its new posts marked "new". They count as seen once the
   * user moves on to another view.
   * @param {UiFollow} f
   */
  function openFollow(f) {
    const newIds = new Set(f.newIds);
    if (f.kind === 'pool') setSource({ type: 'pool', id: Number(f.query), name: f.name }, { newIds });
    else if (f.kind === 'set') setSource({ type: 'set', shortname: f.query, name: f.name }, { newIds });
    else if (f.kind === 'fav') setSource({ type: 'fav', user: f.query }, { newIds });
    else {
      // The search as it was followed: rating: terms go back to the rating ticks.
      /** @type {Map<string, TagState>} */
      const tags = new Map();
      /** @type {Record<Rating, boolean>} */
      const ratings = { s: true, q: true, e: true };
      for (const tok of f.query.split(' ')) {
        const m = tok.match(/^(-?)rating:([sqe])/);
        if (m) {
          const r = /** @type {Rating} */ (m[2]);
          if (m[1]) ratings[r] = false; else for (const k of /** @type {Rating[]} */ (['s', 'q', 'e'])) ratings[k] = k === r;
        } else {
          const p = parseToken(tok);
          if (p) tags.set(p[0], p[1]);
        }
      }
      S.ratings = ratings;
      for (const cb of /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll('#ratings input')])) cb.checked = ratings[/** @type {Rating} */ (cb.dataset.r)];
      S.tagStates = tags;
      // Known to be an artist, so the star shows it as followed straight away.
      if (f.kind === 'artist') S.cats.set(f.query, 'artist');
      setSource({ type: 'latest' }, { keepTags: true, newIds });
    }
    // Set after setSource, which ends the previous follow's visit.
    viewing = f.newIds.length ? { id: f.id, ids: [...f.newIds] } : null;
  }

  /** Called when the view changes: the follow just left has had its new posts seen. */
  function leaving() {
    if (!viewing) return;
    const v = viewing;
    viewing = null;
    e6.follows.seen(v.id, v.ids).then(refresh).catch(() => { /* still counted as new */ });
  }

  // ---------- the panel ----------
  function panel() {
    const listEl = h('div', { class: 'list follow-list' });
    const note = h('div', { class: 'note' });
    const checkBtn = h('button', {}, 'Check now');
    checkBtn.title = 'Look for new posts now. Follows checked in the last 10 minutes are left out.';
    checkBtn.onclick = async () => {
      checkBtn.disabled = true;
      try {
        const r = await e6.follows.checkNow();
        if (r.stopped && !r.checked && !r.failed) toast(`Not checked: ${r.stopped}.`, 'err', 7000);
        else if (!r.checked && !r.failed && r.skipped) toast('Everything was checked in the last 10 minutes. Nothing new.', 'ok');
        else {
          const parts = [`Checked ${r.checked}`];
          if (r.skipped) parts.push(`${r.skipped} checked recently`);
          if (r.failed) parts.push(`${r.failed} failed`);
          toast(`${parts.join(', ')}. ${r.found ? `${r.found} new post${r.found === 1 ? '' : 's'}.` : 'Nothing new.'}${r.stopped ? ` Stopped early: ${r.stopped}; the rest are checked later.` : ''}`, r.stopped ? 'err' : 'ok', 7000);
        }
      } catch (e) { toast('Couldn\'t check: ' + errText(e), 'err'); }
      finally { checkBtn.disabled = false; }
      await refresh();
    };

    const draw = () => {
      checkBtn.disabled = !!status.checking || !follows.length;
      note.textContent = status.checking ? `Checking ${status.checking.done} of ${status.checking.total}…`
        : `Checked every ${S.settings.followCheckHours} hours while the app is open (change it in Settings). Auto-save downloads new posts as they're found; it's off unless you tick it.`;
      if (!follows.length) {
        listEl.replaceChildren(h('div', { class: 'it' }, 'Nothing followed yet. Open an artist, a search, a pool, a set or favorites, then click ☆ Follow above the grid.'));
        return;
      }
      const sorted = [...follows].sort((a, b) => b.newCount - a.newCount || a.label.localeCompare(b.label));
      listEl.replaceChildren(...sorted.map((f) => {
        const auto = h('input', { type: 'checkbox', checked: f.autoSave });
        auto.onchange = async () => {
          try { await e6.follows.setAutoSave(f.id, auto.checked); await refresh(); }
          catch (e) { auto.checked = !auto.checked; toast(errText(e), 'err'); }
        };
        const x = h('button', { class: 'unfollow', title: `Stop following ${f.label}` }, '×');
        x.onclick = (e) => {
          e.stopPropagation();
          unfollow(f).catch((err) => toast(errText(err), 'err'));
        };
        return h('div', { class: 'it', title: 'Show its posts. New ones are marked "new", and count as seen once you move on.', onclick: () => { Dialogs.close(); openFollow(f); } },
          h('span', { class: 'small kind' }, KIND[f.kind]),
          h('span', { class: 'label' }, f.label),
          f.newCount ? h('span', { class: 'newcount', title: f.newCount >= 300 ? 'At least 300 new; only the newest 300 are kept.' : '' }, `${f.newCount >= 300 ? '300+' : f.newCount} new`) : null,
          h('span', { class: 'grow' }),
          h('span', { class: 'small' + (f.lastError ? ' err' : ''), title: f.lastError || '' }, f.lastError ? 'last check failed' : ago(f.lastChecked)),
          h('label', { class: 'small', title: `Save new posts automatically into ${f.saveTo}. Your blacklist and default ratings still apply.`, onclick: (/** @type {Event} */ e) => e.stopPropagation() }, auto, ' Auto-save'),
          x);
      }));
    };
    redraw = draw;
    draw();
    Dialogs.show('Following', [note, listEl], [checkBtn, h('button', { class: 'accent', onclick: () => Dialogs.close() }, 'Close')], { wide: true, onClose: () => { redraw = null; } });
  }

  /** @param {FollowStatus} s */
  function onStatus(s) {
    status = s;
    if (s.notice && s.notice.at > lastNotice) {
      lastNotice = s.notice.at;
      toast(s.notice.text, s.notice.kind, 7000);
    }
    paintStatus();
    if (redraw) redraw();
  }

  function setup() {
    $('#followBtn').onclick = toggleStar;
    $('#followingBtn').onclick = panel;
    $('#stFollow').onclick = panel;
    e6.follows.onStatus(onStatus);
    e6.follows.onChanged(() => { refresh(); });
    e6.follows.status().then((s) => { status = s; lastNotice = s.notice?.at || 0; paintStatus(); }).catch(() => { /* shown on the next update */ });
    // Leaving the app counts as leaving the view.
    window.addEventListener('beforeunload', leaving);
    refresh();
  }

  return { setup, refresh, refreshStar, panel, leaving, followCurrent, isFollowing };
})();
