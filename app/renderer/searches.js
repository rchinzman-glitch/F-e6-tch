'use strict';
/* global e6, S, h, $, toast, errText, setSource, reload, renderSidebar, renderGrid, updateCounts, isClientSource, prettyTag, stateTokens, applySettings, Dialogs, Follows, Keys, TagCheck */

// Saved searches (presets), search history and undo/redo of the search.
//
// A search state is { lookup, on, exclude, any, ratings, order, groupBy }: where it starts
// (a pool, set, favorites, library folder or post, or nothing for a plain search) and the
// sidebar's tags, ratings and grouping. main/settings.js checks every state it stores.

const Searches = (() => {
  let maxPresets = 200; // from main (app:info) at setup
  const UNDO_MAX = 100;
  const HISTORY_DELAY_MS = 1500;
  const isOrder = (/** @type {string} */ t) => /^order:/i.test(t);

  /** @type {SearchState[]} */
  const undo = [];
  /** @type {SearchState[]} */
  let redo = [];
  let applying = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let historyTimer;
  /** The state last seen, to notice changes (and its key). @type {SearchState | null} */
  let lastState = null;
  let last = '';
  /** A search waiting to go into history (tag clicks in a row count as one). @type {SearchState | null} */
  let pending = null;
  /** History as kept here, so two saves close together can't lose one. @type {SearchHistoryEntry[] | null} */
  let history = null;

  // ---------- states ----------

  /** The search on screen now. @returns {SearchState} */
  function current() {
    const s = S.source;
    /** @type {SearchLookup | null} */
    let lookup = null;
    if (s.type === 'pool') lookup = { kind: 'pool', value: String(s.id), ...(s.name ? { name: s.name } : {}) };
    else if (s.type === 'set') lookup = { kind: 'set', value: s.shortname, ...(s.name ? { name: s.name } : {}) };
    else if (s.type === 'fav') lookup = { kind: 'fav', value: s.user };
    else if (s.type === 'post') lookup = { kind: 'post', value: String(s.id) };
    else if (s.type === 'library') lookup = { kind: 'library', value: s.target ? `${s.target.category}/${s.target.name}` : '*' };
    const on = [], exclude = [], any = [];
    let order = null;
    for (const [t, st] of S.tagStates) {
      if (st === 'on' && isOrder(t) && !order) order = t;
      else if (st === 'on') on.push(t);
      else if (st === 'ex') exclude.push(t);
      else any.push(t);
    }
    return {
      lookup, on, exclude, any,
      ratings: /** @type {Rating[]} */ (['s', 'q', 'e']).filter((r) => S.ratings[r]),
      order, groupBy: S.groupBy,
    };
  }

  /** @param {SearchState} st */
  const keyOf = (st) => JSON.stringify(st);
  /** Where a search starts, without its tags, ratings or grouping. @param {SearchState} st */
  const sourceKey = (st) => JSON.stringify(st.lookup);
  // eslint-disable-next-line no-control-regex -- control characters are what it removes (as main does)
  const cleanName = (/** @type {string} */ n) => n.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, '').replace(/\s+/g, ' ').trim();

  /** @param {SearchLookup | null} l @returns {Source} */
  function sourceOf(l) {
    if (!l) return { type: 'latest' };
    if (l.kind === 'pool') return { type: 'pool', id: Number(l.value), ...(l.name ? { name: l.name } : {}) };
    if (l.kind === 'set') return { type: 'set', shortname: l.value, ...(l.name ? { name: l.name } : {}) };
    if (l.kind === 'fav') return { type: 'fav', user: l.value };
    if (l.kind === 'post') return { type: 'post', id: Number(l.value) };
    if (l.value === '*') return { type: 'library', target: null };
    const i = l.value.indexOf('/');
    return { type: 'library', target: { category: l.value.slice(0, i), name: l.value.slice(i + 1) } };
  }

  /** A short description, for lists. @param {SearchState} st @returns {string} */
  function describe(st) {
    const l = st.lookup;
    const parts = [];
    if (l) parts.push(l.kind === 'pool' ? `Pool #${l.value}${l.name ? ' ' + l.name : ''}` : l.kind === 'set' ? `Set ${l.name || l.value}`
      : l.kind === 'fav' ? `Favorites of ${l.value}` : l.kind === 'post' ? `Post #${l.value}` : l.value === '*' ? 'Library' : `Library ${l.value}`);
    const tags = [...st.on.map(prettyTag), ...st.any.map((t) => '~' + prettyTag(t)), ...st.exclude.map((t) => '−' + prettyTag(t))];
    if (tags.length) parts.push(tags.join(', '));
    if (st.ratings.length < 3) parts.push(st.ratings.map((r) => r.toUpperCase()).join('/'));
    if (st.order) parts.push(st.order);
    if (st.groupBy) parts.push(`grouped by ${st.groupBy}`);
    return parts.join(' · ') || 'Latest posts';
  }

  /** The query as sent to e621 (for comparing presets across restarts). @param {SearchState} st */
  function queryOf(st) {
    return stateTokens(statesOf(st), { s: st.ratings.includes('s'), q: st.ratings.includes('q'), e: st.ratings.includes('e') }).join(' ');
  }

  /** A state's tags, in the order the sidebar would have them. @param {SearchState} st */
  function statesOf(st) {
    /** @type {Map<string, TagState>} */
    const tags = new Map();
    for (const t of st.on) tags.set(t, 'on');
    if (st.order) tags.set(st.order, 'on');
    for (const t of st.any) tags.set(t, 'any');
    for (const t of st.exclude) tags.set(t, 'ex');
    return tags;
  }

  /**
   * Shows a state: the source, tags, ratings and grouping.
   * @param {SearchState} st
   * @param {{ fromUndo?: boolean }} [opts]
   */
  function apply(st, { fromUndo = false } = {}) {
    applying = true;
    try {
      const before = current();
      if (!fromUndo) pushUndo(before);
      S.tagStates = statesOf(st);
      S.ratings = { s: st.ratings.includes('s'), q: st.ratings.includes('q'), e: st.ratings.includes('e') };
      S.groupBy = st.groupBy;
      for (const b of document.querySelectorAll('#groupBtns button')) b.classList.toggle('on', /** @type {HTMLElement} */ (b).dataset.g === S.groupBy);
      const sameSource = sourceKey(before) === sourceKey(st);
      if (sameSource && isClientSource()) { renderSidebar(); renderGrid(); updateCounts(); }
      else if (sameSource) reload();
      else setSource(sourceOf(st.lookup), { keepTags: true });
    } finally { applying = false; }
    lastState = current();
    last = keyOf(lastState);
    // Picked on purpose (a preset or history): kept straight away.
    if (!fromUndo) { scheduleHistory(lastState); if (pending) { clearTimeout(historyTimer); remember(pending); pending = null; } }
  }

  // ---------- undo / redo ----------

  /** @param {SearchState} st */
  function pushUndo(st) {
    if (undo.length && keyOf(undo[undo.length - 1]) === keyOf(st)) return;
    undo.push(st);
    if (undo.length > UNDO_MAX) undo.shift();
    redo = [];
  }

  /** Called whenever the sidebar redraws: records a change of search for undo and history. */
  function noticed() {
    if (applying) return;
    const st = current();
    const k = keyOf(st);
    if (k === last) return;
    if (lastState) pushUndo(lastState);
    last = k; lastState = st;
    scheduleHistory(st);
  }

  function stepBack() {
    const st = undo.pop();
    if (!st) { toast('Nothing to undo.'); return; }
    redo.push(current());
    apply(st, { fromUndo: true });
    lastState = current();
    toast(`Back to: ${describe(st)}`, '', 2500);
  }
  function stepForward() {
    const st = redo.pop();
    if (!st) { toast('Nothing to redo.'); return; }
    undo.push(current());
    apply(st, { fromUndo: true });
    lastState = current();
    toast(`Forward to: ${describe(st)}`, '', 2500);
  }

  // ---------- history ----------

  /** @param {SearchState} st */
  function scheduleHistory(st) {
    clearTimeout(historyTimer);
    // Tag clicks in a row count as one search, but a search somewhere else (another pool,
    // set...) keeps the one before however briefly it was up.
    if (pending && sourceKey(pending) !== sourceKey(st)) remember(pending);
    pending = null;
    if (!worthKeeping(st)) return;
    pending = st;
    historyTimer = setTimeout(() => { if (pending) remember(pending); pending = null; }, HISTORY_DELAY_MS);
  }
  /** A plain "latest posts" isn't worth keeping. @param {SearchState} st */
  const worthKeeping = (st) => !!(st.lookup || st.on.length || st.any.length || st.exclude.length || st.order);

  const historyList = () => history || S.settings.searchHistory || [];
  /** @param {SearchState} st */
  function remember(st) {
    const k = keyOf(st);
    history = [{ state: st, at: Date.now() }, ...historyList().filter((x) => keyOf(x.state) !== k)].slice(0, 50);
    // Held back in main and written within a few seconds, not on every search.
    e6.search.setHistory(history).then((kept) => { S.settings.searchHistory = kept; }).catch(() => { /* kept next time */ });
  }

  /** @param {number} t */
  function ago(t) {
    const m = Math.round((Date.now() - t) / 60e3);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const hr = Math.round(m / 60);
    if (hr < 24) return `${hr} h ago`;
    return new Date(t).toLocaleDateString();
  }

  /** @type {HTMLElement | null} */
  let pop = null;
  function closePop() { pop?.remove(); pop = null; document.removeEventListener('mousedown', outside, true); }
  /** @param {MouseEvent} e */
  function outside(e) { if (pop && !pop.contains(/** @type {Node} */ (e.target)) && e.target !== $('#historyBtn')) closePop(); }

  function clearHistory() {
    closePop();
    const before = historyList();
    clearTimeout(historyTimer); pending = null;
    history = [];
    e6.search.setHistory([]).catch(() => { /* cleared here anyway */ });
    const undoBtn = h('button', { class: 'mini', onclick: () => { history = before; e6.search.setHistory(before).catch(() => { /* kept here */ }); toast('History back.', 'ok'); } }, 'Undo');
    toast(h('span', {}, 'History cleared. ', undoBtn), '', 8000);
  }

  function showHistory() {
    if (pop) { closePop(); return; }
    const list = historyList();
    const btn = $('#historyBtn');
    pop = h('div', { class: 'popover history', role: 'menu' },
      list.length ? list.map((x) => h('button', { class: 'hist', role: 'menuitem', title: queryOf(x.state) || 'no tags', onclick: () => { closePop(); apply(x.state); } },
        h('span', { class: 'grow' }, describe(x.state)), h('span', { class: 'small' }, ago(x.at))))
        : h('div', { class: 'note' }, 'No searches yet. The last 50 show up here.'),
      list.length ? h('button', { class: 'mini clear', onclick: () => clearHistory() }, 'Clear history') : null);
    const r = btn.getBoundingClientRect();
    Object.assign(pop.style, { left: `${Math.max(8, r.left)}px`, top: `${r.bottom + 4}px` });
    document.body.append(pop);
    document.addEventListener('mousedown', outside, true);
    /** @type {HTMLElement | null} */ (pop.querySelector('button'))?.focus();
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); btn.focus(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...(pop?.querySelectorAll('button') || [])];
        const i = items.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }
    });
  }

  // ---------- presets ----------

  const presets = () => S.settings.presets || [];

  /** @param {SearchPreset[]} list */
  async function savePresets(list) {
    applySettings(await e6.settings.set({ presets: list }));
    renderPresets();
  }

  /**
   * Asks for a name: 1 to 60 characters, not used by another preset.
   * @param {string} title @param {string} initial @param {string} [own]  the preset being renamed
   * @returns {Promise<string | null>}
   */
  function askName(title, initial, own) {
    return new Promise((resolve) => {
      const input = /** @type {HTMLInputElement} */ (h('input', { value: initial, maxlength: '60', spellcheck: 'false' }));
      const err = h('div', { class: 'small err' }, '');
      let done = false;
      const ok = () => {
        const name = cleanName(input.value);
        if (!name) { err.textContent = 'Give it a name.'; return; }
        if (name.length > 60) { err.textContent = 'At most 60 characters.'; return; }
        if (presets().some((p) => p.name.toLowerCase() === name.toLowerCase() && p.name !== own)) { err.textContent = 'There\'s already a saved search with that name.'; return; }
        done = true; Dialogs.close(); resolve(name);
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
      Dialogs.show(title, [h('div', { class: 'row' }, h('label', {}, 'Name'), input), err],
        [h('button', { onclick: () => Dialogs.close() }, 'Cancel'), h('button', { class: 'accent', onclick: ok }, 'Save')],
        { onClose: () => { if (!done) resolve(null); } });
      setTimeout(() => input.select(), 40);
    });
  }

  /** Up to 60 characters, cut at a break (· , or space), never mid-tag. @param {string} d */
  function shortName(d) {
    if (d.length <= 60) return d;
    const cut = d.slice(0, 59);
    const at = Math.max(cut.lastIndexOf(' · '), cut.lastIndexOf(', '), cut.lastIndexOf(' '));
    return (at > 20 ? cut.slice(0, at) : cut).replace(/[\s·,]+$/, '') + '…';
  }

  async function saveCurrent() {
    if (presets().length >= maxPresets) { toast(`You have ${maxPresets} saved searches, the most there can be. Delete one first.`, 'err'); return; }
    const st = current();
    if (!await TagCheck.confirmEmpty([...st.on, ...st.any, ...st.exclude], 'Save')) return;
    const name = await askName('Save search', shortName(describe(st)));
    if (!name) return;
    try { await savePresets([...presets(), { name, state: st }]); toast(`Saved "${name}".`, 'ok'); }
    catch (e) { toast('Couldn\'t save: ' + errText(e), 'err'); }
  }

  /** @param {SearchPreset} p */
  async function rename(p) {
    const name = await askName('Rename saved search', p.name, p.name);
    if (!name || name === p.name) return;
    await savePresets(presets().map((x) => (x.name === p.name ? { ...x, name } : x))).catch((e) => toast(errText(e), 'err'));
  }

  /** @param {SearchPreset} p */
  async function del(p) {
    const before = presets();
    try { await savePresets(before.filter((x) => x.name !== p.name)); }
    catch (e) { toast('Couldn\'t delete: ' + errText(e), 'err'); return; }
    const undoBtn = h('button', { class: 'mini', onclick: () => { savePresets(before).catch(() => { /* gone */ }); } }, 'Undo');
    toast(h('span', {}, `Deleted "${p.name}". `, undoBtn), '', 6000);
  }

  /** @param {SearchPreset} p */
  async function follow(p) {
    apply(p.state);
    await Follows.followCurrent();
    renderPresets();
  }

  /**
   * Whether a saved search is followed: the follow it would make, as Following names it.
   * @param {SearchState} st
   */
  function followed(st) {
    const l = st.lookup;
    if (l) return (l.kind === 'pool' || l.kind === 'set' || l.kind === 'fav') && Follows.isFollowing(l.kind, l.value);
    const q = queryOf({ ...st, order: null });
    return !!q && Follows.isFollowing('tag', q);
  }

  /** Moves a saved search up (-1) or down (+1). @param {number} i @param {number} by */
  function move(i, by) {
    const list = [...presets()];
    const j = i + by;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    savePresets(list).then(() => /** @type {HTMLElement | null} */ (document.querySelectorAll('#presetSection .preset .nm')[j])?.focus()).catch((e) => toast(errText(e), 'err'));
  }

  let open = localStorage.getItem('presetsOpen') !== '0';
  /** @type {number | null} */
  let dragFrom = null;

  function renderPresets() {
    const box = $('#presetSection');
    const list = presets();
    box.replaceChildren();
    if (!list.length) return;
    const head = h('div', { class: 'cat-h' },
      h('button', { class: 'linkish', 'aria-expanded': String(open), title: open ? 'Hide' : 'Show', onclick: () => { open = !open; localStorage.setItem('presetsOpen', open ? '1' : '0'); renderPresets(); } }, `${open ? '▾' : '▸'} Saved searches`),
      h('span', {}, String(list.length)));
    box.append(head);
    if (!open) return;
    const cur = keyOf(current());
    box.append(h('div', { class: 'presets' }, ...list.map((p, i) => {
      const row = h('div', {
        class: 'preset' + (keyOf(p.state) === cur ? ' on' : ''), draggable: 'true', title: `${describe(p.state)}\nClick to search. Drag to reorder.`,
        ondragstart: (/** @type {DragEvent} */ e) => { dragFrom = i; e.dataTransfer?.setData('text/plain', String(i)); row.classList.add('dragging'); },
        ondragend: () => { dragFrom = null; row.classList.remove('dragging'); },
        ondragover: (/** @type {DragEvent} */ e) => { if (dragFrom !== null) { e.preventDefault(); row.classList.add('drop'); } },
        ondragleave: () => row.classList.remove('drop'),
        ondrop: (/** @type {DragEvent} */ e) => {
          e.preventDefault(); row.classList.remove('drop');
          if (dragFrom === null || dragFrom === i) return;
          const next = [...list];
          const [moved] = next.splice(dragFrom, 1);
          next.splice(i, 0, moved);
          savePresets(next).catch((err) => toast(errText(err), 'err'));
        },
      },
      h('button', {
        class: 'nm', title: `${describe(p.state)}\nAlt+↑ / Alt+↓ move it`, onclick: () => apply(p.state),
        onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); e.stopPropagation(); move(i, e.key === 'ArrowUp' ? -1 : 1); } },
      }, p.name),
      h('span', { class: 'acts' },
        followed(p.state) ? h('span', { class: 'fol', title: 'Following' }, '★')
          : h('button', { title: 'Open and follow this search', 'aria-label': `Open and follow ${p.name}`, onclick: () => follow(p) }, '☆'),
        h('button', { title: 'Move up (Alt+↑)', 'aria-label': `Move ${p.name} up`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
        h('button', { title: 'Move down (Alt+↓)', 'aria-label': `Move ${p.name} down`, disabled: i === list.length - 1, onclick: () => move(i, 1) }, '↓'),
        h('button', { title: 'Rename', 'aria-label': `Rename ${p.name}`, onclick: () => rename(p) }, '✎'),
        h('button', { title: 'Delete', 'aria-label': `Delete ${p.name}`, onclick: () => del(p) }, '×')));
      return row;
    })));
  }

  // ---------- export / import (Settings) ----------

  async function exportPresets() {
    if (!presets().length) { toast('No saved searches to export.'); return; }
    const d = new Date();
    const name = `F-e6-tch-searches-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    try {
      const file = await e6.file.saveJson(name, { app: 'F-e6-tch', kind: 'searches', format: 1, presets: presets() });
      if (file) {
        const folder = file.replace(/[\\/][^\\/]*$/, '');
        const show = h('button', { class: 'mini', onclick: () => e6.shell.openPath(folder).catch((e) => toast(errText(e), 'err')) }, 'Show in folder');
        toast(h('span', {}, `Exported ${presets().length} saved searches to ${file.slice(folder.length + 1)}. `, show), 'ok', 8000);
      }
    } catch (e) { toast('Couldn\'t export: ' + errText(e), 'err'); }
  }

  async function importPresets() {
    /** @type {unknown} */
    let data;
    try { data = await e6.file.openJson(); } catch (e) { toast('Couldn\'t import: ' + errText(e), 'err', 8000); return; }
    if (data === null) return;
    const o = /** @type {Record<string, unknown>} */ (data && typeof data === 'object' ? data : {});
    const incoming = Array.isArray(o.presets) ? o.presets : Array.isArray(data) ? data : null;
    if (!incoming) { toast('That file has no saved searches in it.', 'err', 8000); return; }
    const have = presets();
    const names = new Set(have.map((p) => p.name.toLowerCase()));
    /** @type {unknown[]} */
    const added = [];
    for (const x of incoming) {
      const p = /** @type {Record<string, unknown>} */ (x && typeof x === 'object' ? x : {});
      if (typeof p.name !== 'string') continue;
      let name = cleanName(p.name).slice(0, 60);
      // Same name: imported as "name (2)".
      for (let n = 2; names.has(name.toLowerCase()) && n < 100; n++) name = `${cleanName(p.name).slice(0, 54)} (${n})`;
      names.add(name.toLowerCase());
      added.push({ ...p, name });
    }
    const room = maxPresets - have.length;
    try {
      // Checked again in main (clean): anything that doesn't fit is dropped there.
      await savePresets(/** @type {SearchPreset[]} */ ([...have, ...added.slice(0, Math.max(0, room))]));
      const got = presets().length - have.length;
      const skipped = incoming.length - got;
      toast(`Imported ${got} saved search${got === 1 ? '' : 'es'}.${skipped ? ` ${skipped} skipped (not valid, or over the limit of ${maxPresets}).` : ''}`, got ? 'ok' : 'err', 8000);
    } catch (e) { toast('Couldn\'t import: ' + errText(e), 'err', 8000); }
  }

  function setup() {
    e6.app.info().then((i) => { if (i.maxPresets > 0) maxPresets = i.maxPresets; }).catch(() => { /* the default */ });
    $('#historyBtn').addEventListener('click', showHistory);
    Keys.on('search.undo', () => stepBack());
    Keys.on('search.redo', () => stepForward());
    last = keyOf(current()); lastState = current();
    renderPresets();
  }

  return { setup, current, apply, describe, queryOf, noticed, saveCurrent, renderPresets, exportPresets, importPresets, closePop };
})();
