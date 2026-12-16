'use strict';
/* global e6, S, h, $, setSource, toast, prettyTag, catOf, resolveCats, queryString, errText, Dialogs */

// Following: the star in the toolbar follows the current view (an artist, a search, a
// pool, a set or someone's favorites); the Following panel lists follows with their new
// posts. The checking itself runs in the main process (main/follows.js).

const Follows = (() => {
  /** @type {UiFollow[]} */
  let follows = [];
  /** @type {FollowStatus} */
  let status = { newTotal: 0, checking: null, saving: '', lastRound: 0 };
  /** @type {(() => void) | null} redraws the panel while it is open */
  let redraw = null;

  const KIND = { artist: 'Artist', tag: 'Search', pool: 'Pool', set: 'Set', fav: 'Favorites' };

  /**
   * What following the current view would follow, or null if it can't be followed.
   * @returns {NewFollow | null}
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
    const q = queryString();
    return { kind: 'tag', query: q, label: `Search: ${q.split(' ').map(prettyTag).join(', ')}`, lastSeenId };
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
    return follows.find((x) => ids.includes(x.id)) || null;
  }

  /** Updates the star for the current view. */
  function refreshStar() {
    const btn = $('#followBtn');
    const f = forView();
    const on = !!f && !!existingFor(f);
    btn.toggleAttribute('disabled', !f);
    btn.classList.toggle('on', on);
    btn.textContent = on ? '★ Following' : '☆ Follow';
    btn.title = !f ? 'Open an artist, a search, a pool, a set or favorites to follow it'
      : on ? 'Stop following this' : 'Follow this: the app checks it for new posts every few hours';
  }

  async function toggleStar() {
    // One tag on: find out first whether it's an artist, so it's followed as one.
    const [only] = [...S.tagStates];
    if (S.source.type === 'latest' && S.tagStates.size === 1 && !catOf(only[0])) await resolveCats([only[0]], 0).catch(() => false);
    const f = forView();
    if (!f) return;
    const existing = existingFor(f);
    try {
      if (existing) { await e6.follows.remove(existing.id); toast(`Stopped following ${existing.label}.`); }
      else { const added = await e6.follows.add(f); toast(`Following ${added.label}. New posts show under Following.`, 'ok'); }
      await refresh();
    } catch (e) { toast(errText(e), 'err'); }
  }

  async function refresh() {
    try { follows = await e6.follows.list(); } catch { /* kept as it was */ }
    refreshStar();
    paintStatus();
    if (redraw) redraw();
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
   * Opens a follow's view, with its new posts marked "new".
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
        } else if (tok.startsWith('-') && tok.length > 1) tags.set(tok.slice(1), 'ex');
        else if (tok) tags.set(tok, 'on');
      }
      S.ratings = ratings;
      for (const cb of /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll('#ratings input')])) cb.checked = ratings[/** @type {Rating} */ (cb.dataset.r)];
      S.tagStates = tags;
      setSource({ type: 'latest' }, { keepTags: true, newIds });
    }
    if (f.newCount) e6.follows.seen(f.id).then(refresh).catch(() => { /* still counted as new */ });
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
        const parts = [`Checked ${r.checked}`];
        if (r.skipped) parts.push(`${r.skipped} checked recently`);
        if (r.failed) parts.push(`${r.failed} failed`);
        toast(`${parts.join(', ')}. ${r.found ? `${r.found} new post${r.found === 1 ? '' : 's'}.` : 'Nothing new.'}${r.stopped ? ` Stopped early: ${r.stopped}; the rest are checked later.` : ''}`, r.stopped ? 'err' : 'ok', 7000);
      } catch (e) { toast('Check failed: ' + errText(e), 'err'); }
      checkBtn.disabled = false;
      await refresh();
    };

    const draw = () => {
      checkBtn.disabled = !!status.checking || !follows.length;
      note.textContent = status.checking ? `Checking ${status.checking.done} of ${status.checking.total}…`
        : `Checked every ${S.settings.followCheckHours} hours while the app is open (change it in Settings). Auto-save downloads new posts as they're found; it is off unless you tick it.`;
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
        x.onclick = async (e) => {
          e.stopPropagation();
          try { await e6.follows.remove(f.id); await refresh(); } catch (err) { toast(errText(err), 'err'); }
        };
        return h('div', { class: 'it', title: 'Show its posts. New ones are marked "new".', onclick: () => { Dialogs.close(); openFollow(f); } },
          h('span', { class: 'small kind' }, KIND[f.kind]),
          h('span', { class: 'label' }, f.label),
          f.newCount ? h('span', { class: 'newcount' }, `${f.newCount > 299 ? '300+' : f.newCount} new`) : null,
          h('span', { class: 'grow' }),
          h('span', { class: 'small' + (f.lastError ? ' err' : ''), title: f.lastError || '' }, f.lastError ? 'last check failed' : ago(f.lastChecked)),
          h('label', { class: 'small', title: 'Save new posts automatically into the matching save folder (your blacklist still applies)', onclick: (/** @type {Event} */ e) => e.stopPropagation() }, auto, ' Auto-save'),
          x);
      }));
    };
    redraw = draw;
    draw();
    Dialogs.show('Following', [note, listEl], [checkBtn, h('button', { class: 'accent', onclick: () => Dialogs.close() }, 'Close')], { wide: true, onClose: () => { redraw = null; } });
  }

  function setup() {
    $('#followBtn').onclick = toggleStar;
    $('#followingBtn').onclick = panel;
    $('#stFollow').onclick = panel;
    e6.follows.onStatus((s) => { status = s; paintStatus(); if (redraw) redraw(); });
    e6.follows.onChanged(() => { refresh(); });
    e6.follows.status().then((s) => { status = s; paintStatus(); }).catch(() => { /* shown on the next update */ });
    refresh();
  }

  return { setup, refreshStar, panel };
})();
