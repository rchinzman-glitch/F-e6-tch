'use strict';

const Dialogs = (() => {
  /** @type {(() => void) | null} */
  let onClose = null;
  /** A dialog put aside while another opens over it (Help), brought back when that one closes. */
  /** @type {{ id: number, cls: string, nodes: Node[], onClose: (() => void) | null, busy: string | undefined, scroll: number } | null} */
  let under = null;
  /** Each dialog shown gets a number, so its own close function closes it, even when it's under Help. */
  let seq = 0;
  let current = 0;
  /** What had the focus before the first dialog opened, to give it back when the last one closes. */
  /** @type {HTMLElement | null} */
  let returnTo = null;
  const dlgEl = $('#dlg');
  dlgEl.setAttribute('role', 'dialog');
  dlgEl.setAttribute('aria-modal', 'true');
  dlgEl.setAttribute('aria-labelledby', 'dlgTitle');
  dlgEl.tabIndex = -1;

  /**
   * Opens the dialog.
   * @param {string} title
   * @param {Kid | Kid[]} body
   * @param {Kid[]} [buttons]
   * @param {{ wide?: boolean, cls?: string, over?: boolean, onClose?: () => void }} [opts]  cls: extra classes for the box;
   *   over: put an open dialog aside (as it is, edits and all) and bring it back when this one closes; onClose runs however it closes
   */
  function show(title, body, buttons = [], { wide = false, cls = '', over = false, onClose: whenClosed } = {}) {
    const dlg = $('#dlg');
    if ($('#modal').classList.contains('hidden')) returnTo = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    if (over && !under && !$('#modal').classList.contains('hidden')) {
      under = { id: current, cls: dlg.className, nodes: [...dlg.childNodes], onClose, busy: dlg.dataset.busy, scroll: dlg.scrollTop };
      delete dlg.dataset.busy;
      onClose = null;
    } else {
      // Closes everything open, including a dialog that was put aside.
      while (!$('#modal').classList.contains('hidden')) close();
    }
    onClose = whenClosed || null;
    dlg.className = 'dlg' + (wide ? ' wide' : '') + (cls ? ' ' + cls : '');
    dlg.replaceChildren(h('h2', { id: 'dlgTitle' }, title), ...[body].flat().map((k) => (k instanceof Node ? k : k === null || k === undefined || k === false ? '' : String(k))), h('div', { class: 'btns' }, ...buttons));
    $('#modal').classList.remove('hidden');
    const first = /** @type {HTMLElement | null} */ (dlg.querySelector('input:not([type=checkbox]):not([type=radio]), textarea'));
    // The focus goes into the dialog: its first text field, else the dialog itself.
    setTimeout(() => { if (!dlg.contains(document.activeElement)) (first || dlg).focus(); }, 30);
    const id = ++seq;
    current = id;
    return () => closeDialog(id);
  }
  /**
   * Closes the dialog on top (a dialog put aside under Help comes back). Code that closes
   * its own dialog later, when work finishes, should use the function show() returned:
   * that one closes the right dialog even while Help is over it.
   */
  function close() {
    const f = onClose; onClose = null;
    if (under) {
      const u = under; under = null;
      current = u.id;
      const dlg = $('#dlg');
      dlg.className = u.cls;
      dlg.replaceChildren(...u.nodes);
      if (u.busy !== undefined) dlg.dataset.busy = u.busy;
      dlg.scrollTop = u.scroll;
      onClose = u.onClose;
    } else {
      $('#modal').classList.add('hidden');
      $('#dlg').replaceChildren();
      const back = returnTo; returnTo = null;
      if (back && back.isConnected && !document.body.classList.contains('locked')) back.focus({ preventScroll: true });
    }
    if (f) f();
  }
  /** Closes dialog id: the one on top, or the one under Help (Help stays open). @param {number} id */
  function closeDialog(id) {
    if ($('#modal').classList.contains('hidden')) return;
    if (id === current) { close(); return; }
    if (under && under.id === id) {
      const f = under.onClose; under = null;
      if (f) f();
    }
  }
  // Tab and Shift+Tab stay inside the dialog while it's open.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || $('#modal').classList.contains('hidden') || document.body.classList.contains('locked')) return;
    const dlg = $('#dlg');
    const all = $$('button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])', dlg)
      .filter((x) => x instanceof HTMLElement && !x.hasAttribute('disabled') && x.getClientRects().length > 0);
    if (!all.length) { e.preventDefault(); dlg.focus(); return; }
    const firstEl = /** @type {HTMLElement} */ (all[0]), lastEl = /** @type {HTMLElement} */ (all[all.length - 1]);
    const inside = dlg.contains(document.activeElement);
    if (!inside) { e.preventDefault(); (e.shiftKey ? lastEl : firstEl).focus(); }
    else if (e.shiftKey && (document.activeElement === firstEl || document.activeElement === dlg)) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
  });
  $('#modal').addEventListener('mousedown', (e) => { if (e.target === $('#modal') && !$('#dlg').dataset.busy) close(); });
  // preventDefault: the same Esc mustn't also close the viewer underneath (renderer/keys.js).
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.body.classList.contains('locked') && !$('#modal').classList.contains('hidden') && !$('#dlg').dataset.busy) { e.preventDefault(); close(); } });

  const cancelBtn = (label = 'Cancel') => h('button', { onclick: close }, label);

  /**
   * A yes/no question. True only for the OK button.
   * @param {string} title @param {string} text @param {string} okLabel
   * @returns {Promise<boolean>}
   */
  function confirmBox(title, text, okLabel) {
    return new Promise((resolve) => {
      let answer = false;
      show(title, [h('div', { class: 'note' }, text)],
        [h('button', { onclick: close }, 'Cancel'), h('button', { class: 'accent', onclick: () => { answer = true; close(); } }, okLabel)],
        { onClose: () => resolve(answer) });
    });
  }
  /** @param {string} label @param {...Kid} el */
  const row = (label, ...el) => h('div', { class: 'row' }, labelFor(label, el), ...el);

  /**
   * Puts a list of the fieldsets' names beside them, each jumping to its section (like Help's contents).
   * @param {(HTMLElement | null | false | undefined)[]} parts
   */
  function withJumpList(parts) {
    const sets = /** @type {HTMLElement[]} */ (parts.filter((p) => p instanceof HTMLElement && p.tagName === 'FIELDSET'));
    const nav = h('nav', { class: 'jump', 'aria-label': 'Sections' }, ...sets.map((f) => {
      const name = (f.querySelector('legend')?.textContent || '').replace(/\s*\(.*\)$/, '');
      return h('a', { href: '#', onclick: (/** @type {Event} */ e) => {
        e.preventDefault();
        f.scrollIntoView({ block: 'start' });
        /** @type {HTMLElement | null} */ (f.querySelector('input, select, textarea, button'))?.focus({ preventScroll: true });
      } }, name);
    }));
    return h('div', { class: 'with-jump' }, nav, h('div', { class: 'jump-main' }, ...parts));
  }
  /** @param {HTMLElement} input @param {() => unknown} fn */
  const onEnter = (input, fn) => input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); fn(); } });
  /** @param {string} s */
  const toTag = (s) => s.trim().toLowerCase().replace(/\s+/g, '_');

  // ---------- lookups ----------
  function artist() {
    const inp = h('input', { placeholder: 'artist name, e.g. srvn', spellcheck: 'false' });
    const keep = h('input', { type: 'checkbox' });
    const go = () => {
      const a = toTag(inp.value); if (!a) return;
      close();
      const kept = keep.checked ? new Map(S.tagStates) : new Map();
      kept.set(a, 'on');
      S.tagStates = kept;
      setSource({ type: 'latest' }, { keepTags: true });
    };
    onEnter(inp, go);
    show('Artist', [row('Artist', inp), h('label', { class: 'small' }, keep, ' Keep the current tags as well'), h('div', { class: 'note' }, 'Replaces your current tags unless you tick the box.')], [cancelBtn(), h('button', { class: 'accent', onclick: go }, 'Show posts')]);
  }

  function tagSearch() {
    const cur = [...S.tagStates].map(([t, s]) => tokenOf(t, s)).join(' ');
    const inp = h('textarea', { placeholder: 'river_otter rating:s -comic order:score', spellcheck: 'false', style: { minHeight: '70px' } });
    inp.value = cur;
    const go = async () => {
      const toks = inp.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      close();
      S.tagStates = new Map(await TagCheck.resolveTyped(/** @type {Array<[string, TagState]>} */ (toks.map(parseToken).filter(Boolean))));
      setSource({ type: 'latest' }, { keepTags: true });
    };
    onEnter(inp, go);
    show('Tag search', [h('div', { class: 'note' }, 'Any e621 search works here, including metatags like order:score, score:>100, ~tag (either of). Each word becomes a tag in the sidebar. The rating ticks in the sidebar and your blacklist still apply.'), inp],
      [cancelBtn(), h('button', { class: 'accent', onclick: go }, 'Search')]);
  }

  function pool() {
    const inp = h('input', { placeholder: 'pool number, link, or part of the name' });
    const list = h('div', { class: 'list hidden' });
    const go = async () => {
      if (!inp.value.trim()) return;
      list.classList.remove('hidden'); list.replaceChildren(h('div', { class: 'it' }, 'Looking up…'));
      try {
        const found = await e6.pools.find(inp.value);
        if (found.length === 1) { close(); setSource({ type: 'pool', id: found[0].id, name: found[0].name }); return; }
        if (!found.length) { list.replaceChildren(h('div', { class: 'it' }, 'No pools match.')); return; }
        list.replaceChildren(...found.map((p) => h('div', { class: 'it', onclick: () => { close(); setSource({ type: 'pool', id: p.id, name: p.name }); } },
          h('b', {}, `#${p.id}`), p.name, h('span', { class: 'small' }, `${p.count} posts`),
          h('button', { class: 'mini', title: 'Read it full-window, a page at a time', onclick: (/** @type {Event} */ e) => { e.stopPropagation(); close(); Reader.open({ poolId: p.id, name: p.name }); } }, 'Read'))));
      } catch (e) { list.replaceChildren(h('div', { class: 'it' }, 'Couldn\'t look up pools: ' + errText(e))); }
    };
    onEnter(inp, go);
    show('Pool', [row('Pool', inp), h('div', { class: 'note' }, 'Pools open in reading order. Sidebar tags then filter within the pool.'), list], [cancelBtn(), h('button', { class: 'accent', onclick: go }, 'Open')]);
  }

  function set() {
    const inp = h('input', { placeholder: 'set number, link or short name' });
    const go = async () => {
      if (!inp.value.trim()) return;
      try {
        const s = await e6.sets.find(inp.value);
        if (!s) { toast('No set found with that name or number.', 'err'); return; }
        close();
        setSource({ type: 'set', shortname: s.shortname, name: s.name });
      } catch (e) { toast('Couldn\'t look up the set: ' + errText(e), 'err'); }
    };
    onEnter(inp, go);
    show('Post set', [row('Set', inp), h('div', { class: 'note' }, 'Use the set\'s number, its link, or its short name (shown on the set\'s page).')], [cancelBtn(), h('button', { class: 'accent', onclick: go }, 'Open')]);
  }

  function fav() {
    const inp = h('input', { placeholder: 'username' });
    inp.value = S.settings.username || '';
    const go = () => { const u = toTag(inp.value); if (!u) return; close(); setSource({ type: 'fav', user: u }); };
    onEnter(inp, go);
    show('Favorites', [row('User', inp), h('div', { class: 'note' }, 'Some users keep their favorites private. To see your own private favorites, add your API key in Settings.')], [cancelBtn(), h('button', { class: 'accent', onclick: go }, 'Show')]);
  }

  function post() {
    const inp = h('input', { placeholder: 'https://e621.net/posts/123456 or 123456' });
    const go = () => {
      const m = inp.value.match(/posts\/(\d+)/) || inp.value.trim().match(/^#?(\d+)$/);
      if (!m) { toast('That isn\'t a post link or number.', 'err'); return; }
      close();
      setSource({ type: 'post', id: Number(m[1]) }, { keepTags: false });
    };
    onEnter(inp, go);
    show('Start from a post', [row('Post', inp), h('div', { class: 'note' }, 'Opens the post. The grid shows it and the posts uploaded just before it. To wander out from it, use "Browse from here" in the viewer.')],
      [cancelBtn(), h('button', { class: 'accent', onclick: go }, 'Go')]);
  }

  /** @param {'folders' | 'stats'} [tab] */
  async function library(tab = 'folders') {
    const list = h('div', { class: 'list' }, h('div', { class: 'it' }, 'Reading folders…'));
    const statsBody = h('div', { class: 'stats hidden' });
    const intro = h('div', { class: 'note' }, 'Browse what you\'ve saved, no internet needed. Sidebar tags filter it. Click the F-e6-tch logo to go back to e621.');
    const tFolders = h('button', {}, 'Folders');
    const tStats = h('button', { title: 'What you\'ve saved, in numbers and charts (offline)' }, 'Stats');
    const pick = (/** @type {'folders' | 'stats'} */ t) => {
      tFolders.classList.toggle('on', t === 'folders'); tStats.classList.toggle('on', t === 'stats');
      list.classList.toggle('hidden', t !== 'folders'); intro.classList.toggle('hidden', t !== 'folders'); statsBody.classList.toggle('hidden', t !== 'stats');
      $('#dlg').classList.toggle('wide', t === 'stats');
      if (t === 'stats' && !statsBody.childElementCount) Stats.render(statsBody);
    };
    tFolders.onclick = () => pick('folders');
    tStats.onclick = () => pick('stats');
    show('Offline library', [h('div', { class: 'tabs' }, tFolders, tStats), intro, list, statsBody],
      [cancelBtn(), h('button', { title: 'Pick any folder of pictures and export it as a comic archive', onclick: () => Cbz.open({ kind: 'dir' }, 'A folder of your choice') }, 'Folder to CBZ…'),
        h('button', { title: 'Duplicates, better versions, posts you removed, and Check and repair', onclick: () => Tidy.open() }, 'Tidy up…'),
        h('button', { class: 'accent', onclick: () => { close(); setSource({ type: 'library' }); } }, 'Show everything')]);
    pick(tab);
    try {
      const targets = await e6.library.targets();
      list.replaceChildren(...(targets.length ? targets.map((t) => h('div', { class: 'it', onclick: () => { close(); setSource({ type: 'library', target: { category: t.category, name: t.name } }); } },
        h('span', { class: 'small', style: { minWidth: '70px' } }, t.category), t.name,
        t.category === 'Pool' ? h('button', { class: 'mini', title: 'Read it full-window, a page at a time (offline)', onclick: (/** @type {Event} */ e) => { e.stopPropagation(); close(); Reader.open({ target: { category: t.category, name: t.name } }); } }, 'Read') : null,
        t.category === 'Pool' ? h('button', { class: 'mini', title: 'Export as a comic archive (CBZ), in pool order', onclick: (/** @type {Event} */ e) => { e.stopPropagation(); Cbz.open({ kind: 'folder', category: t.category, name: t.name }, `Pool folder: ${t.name}`); } }, 'CBZ') : null)) : [h('div', { class: 'it' }, 'Nothing saved yet.')]));
    } catch (e) { list.replaceChildren(h('div', { class: 'it' }, 'Couldn\'t read your folders: ' + errText(e))); }
  }

  // ---------- save ----------
  /** @returns {{ mode: 'byArtist' | 'folder', category?: string, name?: string, poolId?: number }} */
  function defaultDest() {
    const s = S.source;
    const on = [...S.tagStates].filter(([, v]) => v === 'on').map(([k]) => k);
    const query = [...S.tagStates].map(([t, v]) => tokenOf(t, v)).join(' ');
    if (s.type === 'pool') return { mode: 'folder', category: 'Pool', name: `${s.id} - ${s.name || ''}`.trim(), poolId: s.id };
    if (s.type === 'set') return { mode: 'folder', category: 'Set', name: s.shortname };
    if (s.type === 'fav') return { mode: 'folder', category: 'Favorites', name: s.user };
    if (s.type === 'latest' && on.length === 1 && catOf(on[0]) === 'artist' && S.tagStates.size === 1) return { mode: 'folder', category: 'Artist', name: on[0] };
    if (s.type === 'latest' && query) return { mode: 'folder', category: 'Tag', name: query };
    return { mode: 'byArtist' };
  }

  /** @param {number[]} ids @param {{ onClose?: () => void }} [opts] onClose: runs when the dialog closes */
  function save(ids, { onClose: whenClosed } = {}) {
    if (!ids.length) return;
    const d = defaultDest();
    const byArtist = h('input', { type: 'radio', name: 'dm', checked: d.mode === 'byArtist' });
    const oneFolder = h('input', { type: 'radio', name: 'dm', checked: d.mode === 'folder' });
    const cat = h('select', {}, ...Object.keys(S.settings.saveRoots).map((c) => h('option', { value: c, selected: c === (d.category || 'Tag') }, c)));
    const name = h('input', { value: d.name || '' });
    const where = h('div', { class: 'note' });
    const upd = () => {
      const root = byArtist.checked ? S.settings.saveRoots.Artist : S.settings.saveRoots[cat.value];
      // Show the separator the configured folder uses, so Linux paths read right.
      const sep = root.includes('\\') ? '\\' : '/';
      where.textContent = byArtist.checked ? `Each post goes to ${root}${sep}<artist>${sep}` : `${root}${sep}${name.value || '…'}${sep}`;
    };
    for (const el of [byArtist, oneFolder, cat]) el.addEventListener('change', upd);
    name.addEventListener('input', () => { oneFolder.checked = true; upd(); });
    upd();
    const bar = h('div', { class: 'progress hidden' }, h('div'));
    const log = h('div', { class: 'log hidden' });
    // Posts removed from the library before: asked once for the whole batch.
    const againBox = h('input', { type: 'checkbox' });
    const again = h('label', { class: 'row hidden' }, againBox, '');
    e6.record.removedOf(ids).then((gone) => {
      if (!gone.length) return;
      again.lastChild && (again.lastChild.textContent = ` ${gone.length === ids.length && gone.length === 1 ? 'You removed this post before. Save it anyway' : `${gone.length} of these were removed before. Save them anyway`} (otherwise ${gone.length === 1 ? 'it\'s' : 'they\'re'} skipped)`);
      again.classList.remove('hidden');
    }).catch(() => { /* they're skipped, as by default */ });
    const goBtn = h('button', { class: 'accent' }, `Save ${ids.length} post${ids.length > 1 ? 's' : ''}`);
    const closeBtn = cancelBtn();
    goBtn.onclick = async () => {
      /** @type {SaveDest} */
      const dest = byArtist.checked ? { mode: 'byArtist' } : { mode: 'folder', category: cat.value, name: name.value.trim(), poolId: cat.value === 'Pool' && d.poolId ? d.poolId : undefined };
      if (dest.mode === 'folder' && !dest.name) { toast('Give the folder a name.', 'err'); return; }
      goBtn.disabled = true; closeBtn.textContent = 'Run in background';
      closeBtn.title = 'Close this; the save carries on under Jobs in the status bar';
      bar.classList.remove('hidden'); log.classList.remove('hidden');
      // Other saves may be running too: follow only this one.
      const ref = `s${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
      const ahead = (await e6.jobs.list().catch(() => [])).some((j) => j.lane === 'net' && (j.state === 'running' || j.state === 'queued'));
      log.append(ahead ? 'Queued under Jobs; starts when the saves ahead of it finish.\n' : 'Saving… (you can close this; it carries on under Jobs).\n');
      const off = e6.library.onProgress((evt) => {
        if (evt.ref !== ref) return;
        const fill = /** @type {HTMLElement | null} */ (bar.firstElementChild);
        if (evt.total && fill) fill.style.width = `${(100 * (evt.done || 0) / evt.total).toFixed(1)}%`;
        if (evt.state !== 'saved' && evt.state !== 'already') log.append(`#${evt.id}: ${evt.state}${evt.message ? ' (' + evt.message + ')' : ''}\n`);
        if (evt.state === 'saved' || evt.state === 'already') { S.saved.add(evt.id); }
      });
      try {
        const r = await e6.library.save(ids, dest, ref, { allowRemoved: againBox.checked });
        if (!r) { log.append('Cancelled before it started.\n'); return; }
        const parts = [`${r.saved} saved`];
        if (r.already) parts.push(`${r.already} ${r.already === 1 ? 'was' : 'were'} already there`);
        if (r.skipped) parts.push(`${r.skipped} skipped (you removed ${r.skipped === 1 ? 'it' : 'them'} before)`);
        if (r.noUrl) parts.push(`${r.noUrl} ${r.noUrl === 1 ? 'has' : 'have'} no file on e621 (sign in to see posts hidden from guests)`);
        if (r.failed) parts.push(`${r.failed} couldn't be saved`);
        log.append(`Done: ${parts.join(', ')}.\n`);
        for (const f of r.folders) log.append(h('a', { href: '#', onclick: (/** @type {Event} */ e) => { e.preventDefault(); e6.shell.openPath(f).catch((er) => toast(errText(er), 'err')); } }, f), '\n');
        toast(`Saved ${r.saved} post${r.saved === 1 ? '' : 's'}${r.already ? ` (${r.already} already there)` : ''}${r.failed ? `, ${r.failed} failed` : ''}.`, r.failed ? 'err' : 'ok');
        S.selected.clear();
        refreshLibraryCount();
      } catch (e) {
        log.append('Couldn\'t save: ' + errText(e) + '\n');
        toast('Couldn\'t save: ' + errText(e), 'err', 8000);
      } finally {
        off(); closeBtn.textContent = 'Close'; closeBtn.title = ''; repaint();
      }
    };
    show(`Save ${ids.length} post${ids.length > 1 ? 's' : ''} offline`, [
      h('label', { class: 'row' }, oneFolder, ' Into one folder'),
      row('Category', cat), row('Folder name', name),
      h('label', { class: 'row' }, byArtist, ' Sort into artist folders (first artist on each post; none → _unknown_artist)'),
      where, again,
      h('div', { class: 'note' }, 'Files are named <post id>.<ext> (pool pages 001_<post id>.<ext>) and checked against e621\'s MD5. Tags and post details go into a _posts.json file in the same folder.'),
      bar, log,
    ], [closeBtn, goBtn], { onClose: whenClosed });
  }

  // ---------- reverse search ----------
  function reverse() {
    const drop = h('div', { class: 'drop' }, 'Drop a picture or video here, or ', h('button', { onclick: () => pick() }, 'choose a file'));
    const url = h('input', { placeholder: 'or paste a link (a picture, a video or an e621 post)', style: { flex: 1 } });
    const status = h('div', { class: 'note' });
    const results = h('div', { class: 'rev-results' });
    const preview = h('div', { style: { textAlign: 'center', marginTop: '8px' } });

    async function pick() {
      try { const f = await e6.reverse.pick(); if (f) run(f); } catch (e) { status.textContent = 'Couldn\'t open that file: ' + errText(e); }
    }
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', async (e) => {
      e.preventDefault(); drop.classList.remove('over');
      const dt = e.dataTransfer;
      const f = dt?.files[0];
      // A picture dragged from a browser may come as a file (with no path on disk), only as
      // its address, or both: a file is used when there is one, else the address.
      const link = (dt?.getData('text/uri-list') || '').split(/\r?\n/).find((l) => l && !l.startsWith('#')) || dt?.getData('text/plain')?.trim() || '';
      if (f) {
        try { run(await e6.reverse.fromDrop(f)); return; } catch (err) {
          if (!/^https?:\/\//i.test(link)) { status.textContent = 'Couldn\'t open that file: ' + errText(err); return; }
        }
      }
      if (!/^https?:\/\//i.test(link)) return;
      // e621's own links are looked up at once; any other address waits for Search, so a
      // page can't make the app fetch something just by being dragged.
      url.value = link;
      if (/^https?:\/\/(?:[\w-]+\.)*(?:e621|e926)\.net\//i.test(link)) searchUrl();
      else { results.replaceChildren(); preview.replaceChildren(); status.textContent = 'Press Search to download that picture and look it up.'; url.focus(); }
    });
    const searchUrl = async () => {
      const u = url.value.trim();
      if (!u) return;
      results.replaceChildren(); preview.replaceChildren();
      status.textContent = 'Looking up that link…';
      try {
        const r = await e6.reverse.url(u);
        if (r.post) { status.textContent = `Exact match: post #${r.post.id}${r.local ? ' (already in your library)' : ''}.`; showExact(r.post); return; }
        if (r.pick) run(r.pick);
      } catch (e) { status.textContent = 'Couldn\'t look up that link: ' + errText(e); }
    };
    onEnter(url, searchUrl);

    const MATCH = { exact: 'exact', probable: 'probable', unlikely: 'unlikely' };
    /**
     * IQDB's and Fluffle's answers together: e621 posts first (each labelled with what found
     * it), then pictures on other sites.
     * @param {IqdbHit[] | null} iqdb @param {FluffleHit[] | null} fl
     * @param {string | null} iqdbErr @param {string | null} flErr
     */
    function showMerged(iqdb, fl, iqdbErr, flErr) {
      /** @type {Map<number, { post: Post, labels: string[], rank: number }>} */
      const onE621 = new Map();
      const RANK = { exact: 1, probable: 2, unlikely: 3 };
      for (const x of iqdb || []) onE621.set(x.post.id, { post: x.post, labels: [`IQDB ${Math.round(x.score)}%`], rank: 0 });
      /** @type {FluffleHit[]} */
      const elsewhere = [];
      for (const x of fl || []) {
        if (x.post) {
          const had = onE621.get(x.post.id);
          if (had) { had.labels.push(`Fluffle ${MATCH[x.match]}`); had.rank = Math.min(had.rank, RANK[x.match]); }
          else onE621.set(x.post.id, { post: x.post, labels: [`Fluffle ${MATCH[x.match]}`], rank: RANK[x.match] });
        } else elsewhere.push(x);
      }
      // Best first; matches Fluffle calls unlikely (and nothing else found) wait behind a button.
      const e621All = [...onE621.values()].sort((a, b) => a.rank - b.rank);
      const e621Good = e621All.filter((x) => x.rank < 3), e621Unlikely = e621All.filter((x) => x.rank === 3);
      const extGood = elsewhere.filter((x) => x.match !== 'unlikely'), extUnlikely = elsewhere.filter((x) => x.match === 'unlikely');
      const posts = e621All.map((x) => x.post);
      /** @param {{ post: Post, labels: string[] }} x */
      const postCard = (x) => h('div', { class: 'result', onclick: () => { close(); openFound(x.post, posts); } },
        h('img', { src: thumbOf(x.post) || '', alt: '' }), h('div', {}, h('span', {}, `#${x.post.id}`), h('b', {}, x.labels.join(' · '))));
      /** @param {FluffleHit} x */
      const extCard = (x) => {
        const host = new URL(x.url).hostname.replace(/^www\./, '');
        return h('div', { class: 'result ext', title: `${x.url}${x.distance !== null ? `\nDistance ${x.distance.toFixed(3)}: lower is closer (only comparable within this search)` : ''}` },
          x.thumb ? h('img', { src: x.thumb, alt: '' }) : h('div', { class: 'nothumb' }, x.platform),
          h('div', {}, h('span', {}, x.platform), h('b', {}, MATCH[x.match])),
          x.authors.length ? h('div', { class: 'small' }, 'by ' + x.authors.join(', ')) : null,
          h('div', { class: 'acts' },
            h('button', { class: 'mini', title: x.url, onclick: () => e6.shell.open(x.url).catch((e) => toast(errText(e), 'err')) }, `Open (${host})`),
            x.authors.length ? h('button', { class: 'mini', title: `Look for ${x.authors[0]} as an e621 artist tag. Names on other sites don't always match; suggestions appear if it isn't found. Replaces your current search.`, onclick: () => artistSearch(x.authors[0]) }, 'Search e621 for this artist') : null));
      };
      const parts = [];
      if (e621Good.length) parts.push(h('div', { class: 'cat-h' }, `On e621 (${e621Good.length})`), h('div', { class: 'results' }, ...e621Good.map(postCard)));
      if (extGood.length) parts.push(h('div', { class: 'cat-h' }, `On other sites, from Fluffle (${extGood.length})`), h('div', { class: 'results' }, ...extGood.map(extCard)));
      const nUnlikely = e621Unlikely.length + extUnlikely.length;
      if (nUnlikely) {
        const box = h('div', { class: 'hidden' },
          e621Unlikely.length ? h('div', { class: 'cat-h' }, `Unlikely, on e621 (${e621Unlikely.length})`) : null,
          e621Unlikely.length ? h('div', { class: 'results' }, ...e621Unlikely.map(postCard)) : null,
          extUnlikely.length ? h('div', { class: 'cat-h' }, `Unlikely, on other sites (${extUnlikely.length})`) : null,
          extUnlikely.length ? h('div', { class: 'results' }, ...extUnlikely.map(extCard)) : null);
        const label = `Show ${nUnlikely} unlikely match${nUnlikely === 1 ? '' : 'es'}`;
        const btn = h('button', { class: 'mini unlikely-toggle', onclick: () => { const open = box.classList.toggle('hidden'); btn.textContent = open ? label : `Hide unlikely matches`; } }, label);
        parts.push(h('div', { class: 'row' }, btn), box);
      }
      results.replaceChildren(...parts);
      const notes = [];
      if (iqdbErr) notes.push('e621\'s similar-image search didn\'t work: ' + iqdbErr);
      // Fluffle's own messages already name it ("Fluffle is busy right now…").
      if (flErr) notes.push(/Fluffle/.test(flErr) ? flErr : 'Fluffle didn\'t work: ' + flErr);
      const n = e621Good.length + extGood.length;
      status.textContent = n ? `${n} possible match${n > 1 ? 'es' : ''}. Click an e621 post to open it.` : (iqdbErr && (flErr || !fl) ? '' : nUnlikely ? 'No good matches; only unlikely ones.' : 'No matches found.');
      if (notes.length) status.append(h('div', { class: 'err' }, notes.join(' ')));
    }

    /** An author name from another site, tried as an e621 artist tag. @param {string} name */
    function artistSearch(name) {
      const tag = name.trim().toLowerCase().replace(/\s+/g, '_');
      if (!tag) return;
      close();
      S.tagStates = new Map([[tag, 'on']]);
      setSource({ type: 'latest' }, { keepTags: true });
    }

    /** @param {PickedFile} file */
    async function run({ token, name }) {
      results.replaceChildren(); preview.replaceChildren();
      const isVid = /\.(webm|mp4|mov|mkv)$/i.test(name);
      status.textContent = 'Checking for an exact copy (MD5)…';
      try {
        const r = await e6.reverse.md5(token);
        if (r.post) { status.textContent = `Exact match: post #${r.post.id}${r.local ? ' (already in your library)' : ''}.`; showExact(r.post); return; }
      } catch (e) { status.textContent = 'Couldn\'t check for an exact copy: ' + errText(e); }
      const useFluffle = !!S.settings.fluffleEnabled;
      const where = useFluffle ? 'e621 and Fluffle' : 'e621';
      status.textContent = isVid ? `No exact copy. Taking a frame to search ${where} for similar images…` : `No exact copy. Searching ${where} for similar images…`;
      /** @type {Uint8Array} */
      let jpg;
      try {
        jpg = await toJpeg(`e6media://pick/${token}`, isVid);
        const objUrl = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (jpg)], { type: 'image/jpeg' }));
        // Revoked once shown: the picture stays on screen, the blob doesn't stay in memory.
        preview.append(h('img', { src: objUrl, alt: 'The picture you chose', onload: () => URL.revokeObjectURL(objUrl), onerror: () => URL.revokeObjectURL(objUrl), style: { maxHeight: '120px', borderRadius: '6px' } }));
      } catch (e) { status.textContent = 'The similar-image search didn\'t work: ' + errText(e); return; }
      // Both at once; neither waits for the other.
      const [iq, fl] = await Promise.allSettled([
        e6.reverse.iqdb({ bytes: jpg }),
        useFluffle ? encodePicture(`e6media://pick/${token}`, isVid, 'png').then((png) => e6.reverse.fluffle({ bytes: png })) : Promise.resolve(null),
      ]);
      showMerged(iq.status === 'fulfilled' ? iq.value : null, fl.status === 'fulfilled' ? fl.value : null,
        iq.status === 'rejected' ? errText(iq.reason) : null, fl.status === 'rejected' ? errText(fl.reason) : null);
    }

    /** @param {Post} p */
    function showExact(p) {
      results.replaceChildren(h('div', { class: 'results' }, h('div', { class: 'result', onclick: () => { close(); openFound(p, [p]); } },
        h('img', { src: thumbOf(p) || '', alt: '' }), h('div', {}, h('span', {}, `#${p.id}`), h('b', {}, 'exact')))));
      status.append(' ', h('button', { onclick: () => e6.shell.open(`https://e621.net/posts/${p.id}`) }, 'Open on e621'));
    }

    show('Reverse search', [h('div', { class: 'note' }, 'First looks for an exact copy of the file. If there isn\'t one, the picture (or one frame of a video) goes to e621\'s similar-image search (IQDB)' + (S.settings.fluffleEnabled ? ', and a small copy to Fluffle, which also searches other art sites.' : '. Fluffle can search other art sites too: turn it on in Settings.')),
      drop, h('div', { class: 'row' }, url, h('button', { onclick: searchUrl }, 'Search')), status, preview, results], [cancelBtn('Close')], { wide: true });
  }

  /** @param {Post} post @param {Post[]} list */
  function openFound(post, list) {
    // Show the found post in context: the grid starts at it, and the viewer opens on it.
    setSource({ type: 'post', id: post.id });
    setTimeout(() => openViewer(post.id, list), 50);
  }

  // Decode any picture or a video frame in the page, re-encode as JPEG (max 1024 px) for IQDB.
  /**
   * @param {string} url
   * @param {boolean} isVid
   * @returns {Promise<Uint8Array>}
   */
  async function toJpeg(url, isVid) {
    return encodePicture(url, isVid, 'jpeg');
  }

  /**
   * The picture (or a video frame) re-encoded: JPEG with the longest side at most 1024 px
   * for IQDB, or PNG with the shortest side at most 256 px (transparency kept) for Fluffle.
   * @param {string} url @param {boolean} isVid @param {'jpeg' | 'png'} kind
   * @returns {Promise<Uint8Array>}
   */
  async function encodePicture(url, isVid, kind) {
    /** @type {CanvasImageSource} */
    let src;
    /** @type {number} */
    let w;
    /** @type {number} */
    let hgt;
    if (isVid) {
      const v = document.createElement('video');
      v.muted = true; v.crossOrigin = 'anonymous'; v.src = url;
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('can\'t read this video')); });
      v.currentTime = Math.min(1, (v.duration || 2) / 3);
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('couldn\'t read this video (it took too long to find a frame)')), 15000);
        v.onseeked = () => { clearTimeout(t); res(undefined); };
      });
      src = v; w = v.videoWidth; hgt = v.videoHeight;
    } else {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = url;
      await img.decode().catch(() => { throw new Error('can\'t read this picture'); });
      src = img; w = img.naturalWidth; hgt = img.naturalHeight;
    }
    const k = kind === 'png' ? Math.min(1, 256 / Math.min(w, hgt)) : Math.min(1, 1024 / Math.max(w, hgt));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(hgt * k);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('couldn\'t convert this picture');
    ctx.drawImage(src, 0, 0, c.width, c.height);
    /** @type {Blob | null} */
    const blob = await new Promise((res) => (kind === 'png' ? c.toBlob(res, 'image/png') : c.toBlob(res, 'image/jpeg', 0.9)));
    if (!blob) throw new Error('couldn\'t convert this picture');
    return new Uint8Array(await blob.arrayBuffer());
  }

  // ---------- browse mode ----------
  /** @param {Post | null} fromPost */
  async function browse(fromPost) {
    const cfg = S.settings.browse;
    const every = h('input', { type: 'number', min: 1, max: 500, value: cfg.every, style: { width: '90px' } });
    const drift = h('input', { type: 'range', min: 0, max: 100, value: cfg.drift, style: { flex: 1 } });
    const driftV = h('span', { style: { width: '40px' } }, `${cfg.drift}%`);
    drift.oninput = () => { driftV.textContent = drift.value + '%'; };
    const order = h('select', {}, ...[['random', 'Random'], ['new', 'Newest'], ['score', 'Top score']].map(([v, l]) => h('option', { value: v, selected: v === cfg.order }, l)));
    const maxTags = h('input', { type: 'number', min: 2, max: 30, value: cfg.maxTags, style: { width: '90px' } });
    /** @type {Kid[]} */
    const body = [];
    /** @type {HTMLDivElement | null} */
    let pickBox = null;
    /** @type {HTMLInputElement | null} */
    let textInp = null;
    if (fromPost) {
      const box = h('div', { class: 'tagpick' }, 'Loading tags…');
      pickBox = box;
      body.push(h('div', { class: 'note' }, `Starter tags from post #${fromPost.id}. Ticked tags are the starting tag mix.`), pickBox);
      e6.tags.info(fromPost.tags, 0).catch(() => /** @type {Record<string, TagInfo>} */ ({})).then((info) => {
        for (const [n, i] of Object.entries(info)) S.cats.set(n, i.category);
        const catOrder = ['species', 'character', 'copyright', 'artist', 'general'];
        const cat = (/** @type {string} */ t) => catOf(t, fromPost) || 'general';
        const count = (/** @type {string} */ t) => info[t]?.count ?? 0;
        const tags = fromPost.tags.filter((t) => catOrder.includes(cat(t)))
          .sort((a, b) => catOrder.indexOf(cat(a)) - catOrder.indexOf(cat(b)) || count(a) - count(b));
        // Pre-tick the specific tags: characters, the narrower species, a couple of mid-size general tags.
        const pre = new Set(tags.filter((t) => cat(t) === 'character').slice(0, 2));
        for (const t of tags.filter((t) => cat(t) === 'species' && count(t) < 400000).slice(0, 2)) pre.add(t);
        for (const t of tags.filter((t) => cat(t) === 'general' && count(t) > 500 && count(t) < 150000).slice(0, 2)) pre.add(t);
        if (!pre.size) for (const t of tags.slice(0, 2)) pre.add(t);
        box.replaceChildren(...tags.map((t) => h('label', { class: `cat-${cat(t)}`, title: `${fmtNum(count(t))} posts` }, h('input', { type: 'checkbox', value: t, checked: pre.has(t) }), ' ', prettyTag(t))));
      });
    } else {
      const inp = h('input', { placeholder: 'otter river swimming', spellcheck: 'false' });
      inp.value = [...S.tagStates].filter(([, v]) => v === 'on').map(([k]) => k).join(' ');
      textInp = inp;
      body.push(row('Starter tags', inp));
    }
    body.push(
      row('Add a tag every', every, h('span', {}, 'posts')),
      row('Drift', h('div', { class: 'slider-wrap' }, drift, h('div', { class: 'slider-ends' }, h('span', {}, 'Close'), h('span', {}, 'Loose'))), driftV),
      h('div', { class: 'note' }, 'Drift sets how far each new tag strays. Low: tags that very often appear with yours. High: loosely related tags; above 65% it hops through a second tag. Above 50%, even your starter tags can drop out.'),
      row('Order', order),
      row('Keep at most', maxTags, h('span', {}, 'tags in the mix (oldest drop out)')),
      h('div', { class: 'note' }, 'Shows posts with any of these tags, not all of them. Tags you switched on in the sidebar are set aside; exclusions, ratings and your blacklist still apply.'),
    );
    const go = () => {
      const starters = pickBox ? $$('input:checked', pickBox).map((c) => /** @type {HTMLInputElement} */ (c).value) : (textInp?.value || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (!starters.length) { toast('Pick at least one starter tag.', 'err'); return; }
      /** @type {BrowseConfig} */
      const c = { every: Math.max(1, Number(every.value) || 20), drift: Number(drift.value), order: /** @type {BrowseConfig['order']} */ (order.value), maxTags: Math.max(2, Number(maxTags.value) || 8) };
      e6.settings.set({ browse: c }).then(applySettings).catch(() => { /* used for this run even if not saved */ });
      close();
      closeViewer();
      Browse.start(starters, c);
    };
    if (textInp) onEnter(textInp, go);
    show('Browse mode', body, [cancelBtn(), h('button', { class: 'accent', onclick: go }, 'Start browsing')]);
  }

  // ---------- compact ----------
  async function compact() {
    const list = h('div', { class: 'list' }, h('div', { class: 'it' }, 'Reading folders…'));
    const log = h('div', { class: 'log hidden' });
    const goBtn = h('button', { class: 'danger', disabled: true }, 'Compact selected');
    const closeBtn = cancelBtn();
    /** @type {CompactTools} */
    const tools = await e6.compact.tools().catch(() => ({ sevenZip: null, defaultFormat: /** @type {ArchiveFormat} */ ('zip'), jxl: null }));
    const fmt = h('select', {},
      h('option', { value: '7z', disabled: !tools.sevenZip, selected: tools.defaultFormat === '7z' }, '7z: 7-Zip, maximum compression (smallest)'),
      h('option', { value: 'zip', selected: tools.defaultFormat === 'zip' }, 'zip: fast, opens anywhere'));
    const jxlBox = h('input', { type: 'checkbox', checked: !!tools.jxl, disabled: !tools.jxl });
    // Shown in the app itself, so it works offline and matches this install's tool folder.
    const sep = (tools.jxl || '').includes('\\') ? '\\' : '/';
    const djxl = tools.jxl ? `"${tools.jxl}${sep}djxl${sep === '\\' ? '.exe' : ''}"` : 'djxl';
    const help = h('div', { class: 'hidden', style: { marginTop: '6px' } },
      h('div', {}, '1. Open the archive (archive-001.7z or .zip) with 7-Zip (Windows) or your file manager\'s Extract option (Linux), and extract it.'),
      h('div', {}, '2. For each .jpg.jxl file, rebuild the original JPEG, byte for byte:'),
      h('code', { style: { display: 'block', userSelect: 'text', margin: '4px 0' } }, `${djxl} 123456.jpg.jxl 123456.jpg`),
      h('div', {}, 'Replace 123456 with each file\'s name. _archive.json lists every file with its MD5, so you can check what you rebuilt.'));
    show('Compact saved media', [
      h('div', { class: 'warn' }, 'After compacting, your saved files live inside archives. This app still shows them in Library, but other programs (Explorer, Photos, image viewers) can\'t open them until you extract them. A one-click Decompress is coming. ',
        h('button', { onclick: () => help.classList.toggle('hidden') }, 'How to get files back'), help),
      h('div', { class: 'note' }, 'Packs each folder\'s media into archive-001.7z (or .zip), with an _archive.json listing every file, its tags and post info. Each file is checked inside the archive before the loose copy is deleted.'),
      row('Format', fmt),
      h('label', { class: 'row' }, jxlBox, tools.jxl ? ' Store JPEGs as lossless JPEG XL (about 15% smaller; each is rebuilt and checked byte for byte first, and only this app or djxl can turn it back into a JPEG)' : ' JPEG XL tools (cjxl/djxl) weren\'t found, so JPEGs are stored as they are'),
      h('div', { class: 'note' }, tools.sevenZip ? `Using ${tools.sevenZip}. Expect about 15% off JPEGs with JPEG XL, about 2–3% off PNGs, and nothing off videos or GIFs, which are already compressed.` : '7-Zip was not found, so archives are zip. Install 7-Zip or set its path in Settings for smaller archives.'),
      list, log], [closeBtn, goBtn], { wide: true });
    /** @type {CompactPlanItem[]} */
    let plan;
    try { plan = await e6.compact.plan(); } catch (e) { list.replaceChildren(h('div', { class: 'it' }, 'Couldn\'t read your folders: ' + errText(e))); return; }
    const withFiles = plan.filter((t) => t.files > 0);
    if (!withFiles.length) { list.replaceChildren(h('div', { class: 'it' }, 'No loose media to compact.')); return; }
    /** @type {HTMLInputElement[]} */
    const boxes = [];
    list.replaceChildren(...withFiles.map((t) => {
      const cb = h('input', { type: 'checkbox', checked: true, value: t.folder });
      boxes.push(cb);
      return h('label', { class: 'it' }, cb, h('span', { class: 'small', style: { minWidth: '70px' } }, t.category), h('span', { style: { flex: 1 } }, t.name),
        h('span', { class: 'small' }, `${t.files} files · ${fmtBytes(t.bytes)}${t.archived ? ` · ${t.archived} already archived` : ''}`));
    }));
    goBtn.disabled = false;
    goBtn.onclick = async () => {
      const folders = boxes.filter((b) => b.checked).map((b) => b.value);
      if (!folders.length) return;
      if (!confirm(`Compact ${folders.length} folder${folders.length === 1 ? '' : 's'}? The loose files are deleted once the archive checks out. Other apps won't be able to open them until you extract the archive.`)) return;
      goBtn.disabled = true; closeBtn.textContent = 'Run in background';
      closeBtn.title = 'Close this; Compact carries on under Jobs in the status bar';
      log.classList.remove('hidden');
      const off = e6.compact.onProgress((evt) => { log.append(`${evt.folder}: ${evt.message}\n`); log.scrollTop = log.scrollHeight; });
      try {
        const res = await e6.compact.run(folders, { format: /** @type {ArchiveFormat} */ (fmt.value), useJxl: jxlBox.checked });
        if (!res) { log.append('Cancelled before it started.\n'); return; }
        const ok = res.filter((r) => !r.error).reduce((a, r) => a + (r.packed || 0), 0);
        const savedBytes = res.reduce((a, r) => a + (r.saved || 0), 0);
        const bad = res.filter((r) => r.error);
        log.append(`\nDone: ${ok} files packed, ${fmtBytes(Math.max(0, savedBytes))} saved${bad.length ? `; ${bad.length} folder${bad.length === 1 ? '' : 's'} couldn't be packed` : ''}.\n`);
        toast(`Compacted ${ok} files.`, bad.length ? 'err' : 'ok');
        refreshLibraryCount();
      } catch (e) { log.append('Couldn\'t compact: ' + errText(e) + '\n'); }
      finally { off(); closeBtn.textContent = 'Close'; closeBtn.title = ''; }
    };
  }

  // ---------- settings ----------
  async function settings() {
    const s = S.settings;
    const user = h('input', { value: s.username, spellcheck: 'false' });
    // The saved key never comes to the window; a blank field keeps it.
    const key = h('input', { type: 'password', value: '', placeholder: s.hasApiKey ? 'saved; type a new key to replace it' : '', autocomplete: 'off' });
    const removeKey = h('input', { type: 'checkbox' });
    /** @type {Record<string, HTMLInputElement>} */
    const roots = {};
    const rootRows = Object.entries(s.saveRoots).map(([c, p]) => {
      const inp = h('input', { value: p, spellcheck: 'false' });
      roots[c] = inp;
      return row(c, inp, h('button', { onclick: async () => { const f = await e6.shell.pickFolder(inp.value); if (f) inp.value = f; } }, 'Browse…'), h('button', { onclick: () => e6.shell.openPath(inp.value).catch((e) => toast(errText(e), 'err')) }, 'Open'));
    });
    const bl = h('textarea', { placeholder: 'One rule per line, e621 syntax. Examples:\ngore\nscat\nrating:e young\n-rating:s some_tag', spellcheck: 'false' });
    bl.value = s.blacklist;
    /** @param {number} v @param {number} min @param {number} max */
    const num = (v, min, max) => h('input', { type: 'number', value: v, min, max, style: { width: '110px', flex: '0 0 auto' } });
    /**
     * A list of friendly choices; a value set some other way (an older version, a backup) is kept as an extra choice.
     * @param {number[]} vals @param {number} cur @param {(v: number) => string} text
     */
    const units = (vals, cur, text) => {
      const all = vals.includes(cur) ? vals : [...vals, cur].sort((a, b) => a - b);
      return h('select', {}, ...all.map((v) => h('option', { value: String(v), selected: v === cur }, text(v))));
    };
    /** @param {number} ms */
    const secs = (ms) => ms === 0 ? 'no pause' : `${ms / 1000} s`;
    /** @param {number} mb */
    const size = (mb) => mb >= 1024 ? `${Math.round(mb / 102.4) / 10} GB` : `${mb} MB`;
    const interval = units([500, 1000, 2000, 3000, 5000], s.requestIntervalMs, secs);
    const dl = units([0, 250, 500, 1000, 2000], s.downloadDelayMs, secs);
    const conc = num(s.mediaConcurrency, 1, 6);
    const hours = units([1, 2, 4, 8, 12, 24], s.cacheHours, (v) => v === 1 ? '1 hour' : `${v} hours`);
    const maxMb = units([256, 512, 1024, 2048, 4096, 8192, 16384], s.cacheMaxMB, size);
    const perPage = num(s.postsPerPage, 20, 320);
    const followHours = num(s.followCheckHours, 1, 168);
    const elsewhere = h('select', {}, h('option', { value: 'copy', selected: s.savedElsewhere !== 'skip' }, 'copy it here too'), h('option', { value: 'skip', selected: s.savedElsewhere === 'skip' }, 'skip it'));
    const sz = h('input', { value: s.sevenZipPath || '', placeholder: 'blank = find 7-Zip automatically', spellcheck: 'false' });
    const autoplay = h('input', { type: 'checkbox', checked: s.autoplayVideo });
    const zoomSel = h('select', {}, ...[[0, 'off'], [400, 'after 0.4 s'], [800, 'after 0.8 s']].map(([v, t]) => h('option', { value: String(v), selected: s.zoomDelay === v }, String(t))));
    const mute = h('input', { type: 'checkbox', checked: s.muteVideo });
    /** @param {[string | number, string][]} opts @param {string | number} cur */
    const pick = (opts, cur) => h('select', {}, ...opts.map(([v, t]) => h('option', { value: String(v), selected: v === cur }, t)));
    const themeSel = pick([['dark', 'Dark'], ['light', 'Light'], ['system', 'Same as my system']], s.theme);
    const fontSel = pick([['cascadia', 'Cascadia Code'], ['atkinson', 'Atkinson Hyperlegible (easier to tell letters apart)'], ['dyslexic', 'OpenDyslexic (dyslexia-friendly)']], s.font);
    const scaleSel = pick([[90, '90%'], [100, '100%'], [110, '110%'], [125, '125%'], [150, '150%']], s.textScale);
    // Theme and font preview as they're picked; closing without saving puts them back.
    const look = { saved: false, systemDark: true };
    e6.settings.appearance().then((a) => { look.systemDark = a.systemDark; }).catch(() => { /* preview guesses dark */ });
    // A later pick isn't saved yet, even after a save that kept Settings open (Back up, Restore).
    const preview = () => { look.saved = false; applyAppearance({ theme: /** @type {UiSettings['theme']} */ (themeSel.value), font: /** @type {UiSettings['font']} */ (fontSel.value), textScale: s.textScale, systemDark: look.systemDark,
      dark: themeSel.value === 'dark' || (themeSel.value === 'system' && look.systemDark) }); };
    themeSel.onchange = preview;
    fontSel.onchange = preview;
    const keepTyped = h('input', { type: 'checkbox', checked: !!s.keepTypedTags });
    const viewedPart = Viewed.settingsRows(s);
    /** Back up, Restore and Undo save these settings first, and come back here after. */
    const backupHooks = { saveFirst: async () => true };
    const backupPart = Backup.settingsPart(s, () => backupHooks.saveFirst());
    const lockPart = PinLock.settingsPart(s, () => backupHooks.saveFirst());
    const flOn = h('input', { type: 'checkbox', checked: !!s.fluffleEnabled });
    const flNsfw = h('input', { type: 'checkbox', checked: s.fluffleNsfw !== false });
    const rs = { s: h('input', { type: 'checkbox', checked: s.defaultRatings.s }), q: h('input', { type: 'checkbox', checked: s.defaultRatings.q }), e: h('input', { type: 'checkbox', checked: s.defaultRatings.e }) };
    const cacheInfo = h('span', { class: 'small' }, '…');
    /** @type {Partial<AppInfo>} */
    const info = await e6.app.info().catch(() => ({}));
    e6.cache.stats().then((c) => { cacheInfo.textContent = `${c.files} files, ${fmtBytes(c.bytes)}`; }).catch(() => { /* the size just stays blank */ });

    const saveBtn = h('button', { class: 'accent' }, 'Save settings');
    /** Saves what's in the dialog; true when it worked. @param {boolean} [stay] keep the dialog open */
    const saveSettings = async (stay = false) => {
      const patch = {
        username: user.value.trim(),
        ...(key.value.trim() ? { apiKey: key.value.trim() } : {}),
        ...(removeKey.checked ? { removeApiKey: true } : {}),
        saveRoots: Object.fromEntries(Object.entries(roots).map(([c, i]) => [c, i.value.trim()])),
        blacklist: bl.value,
        requestIntervalMs: Number(interval.value), downloadDelayMs: Number(dl.value), mediaConcurrency: Number(conc.value),
        cacheHours: Number(hours.value), cacheMaxMB: Number(maxMb.value), postsPerPage: Number(perPage.value), // the main process clamps it
        theme: /** @type {UiSettings['theme']} */ (themeSel.value), font: /** @type {UiSettings['font']} */ (fontSel.value), textScale: Number(scaleSel.value),
        zoomDelay: Number(zoomSel.value), autoplayVideo: autoplay.checked, muteVideo: mute.checked, keepTypedTags: keepTyped.checked, viewedForgetDays: viewedPart.value(), viewedKeep: viewedPart.keep(), ...backupPart.value(), ...lockPart.value(), fluffleEnabled: flOn.checked, fluffleNsfw: flNsfw.checked, sevenZipPath: sz.value.trim(),
        defaultRatings: { s: rs.s.checked, q: rs.q.checked, e: rs.e.checked },
        followCheckHours: Number(followHours.value),
        savedElsewhere: /** @type {'copy' | 'skip'} */ (elsewhere.value === 'skip' ? 'skip' : 'copy'),
      };
      try {
        const before = S.settings;
        applySettings(await e6.settings.set(patch));
        look.saved = true;
        if (before.viewedForgetDays !== S.settings.viewedForgetDays || before.viewedKeep !== S.settings.viewedKeep) Viewed.refresh();
        if (!stay) { close(); toast('Settings saved.', 'ok'); }
        if (before.username !== S.settings.username || before.hasApiKey !== S.settings.hasApiKey || patch.apiKey || before.postsPerPage !== S.settings.postsPerPage) reload();
        else { renderGrid(); renderSidebar(); updateCounts(); }
        refreshLibraryCount();
        return true;
      } catch (e) { toast('Couldn\'t save the settings: ' + errText(e), 'err'); return false; }
    };
    saveBtn.onclick = () => { saveSettings(); };
    backupHooks.saveFirst = () => saveSettings(true);
    const keysPart = Keys.settingsSection();
    show('Settings', withJumpList([
      h('fieldset', {}, h('legend', {}, 'Appearance'),
        row('Theme', themeSel), row('Font', fontSel), row('Size', scaleSel, h('span', { class: 'small' }, 'applies when you save; bigger sizes may show some buttons as icons only')),
        h('div', { class: 'note' }, 'Theme and font change as you choose them; Cancel puts them back.')),
      h('fieldset', {}, h('legend', {}, 'e621 account (optional)'),
        row('Username', user), row('API key', key),
        s.hasApiKey ? h('label', { class: 'row small' }, removeKey, ' Remove the saved key') : null,
        h('div', { class: 'note' }, 'Needed for posts hidden from guests and private favorites. Get a key under Account → Manage API Access on e621. ' + (info.keyStorage === 'none' ? 'No keyring was found, so the key is kept in your settings file, readable only by your user account.' : 'Stored encrypted for your account' + (info.keyStorage && info.keyStorage !== 'Windows DPAPI' ? ', in your desktop\'s keyring.' : ' by Windows.')) + ' (Advanced: the E621_USERNAME and E621_API_KEY environment variables also work.)')),
      h('fieldset', {}, h('legend', {}, 'Offline save folders'), ...rootRows),
      h('fieldset', {}, h('legend', {}, 'Blacklist (starts empty)'), bl,
        h('div', { class: 'note' }, 'Hides posts on your side, everywhere in the app (Library and Browse mode too). A post is hidden when it has every term on any one line. Supports -tag, ~tag, rating:, score:<N, type:webm. Unlike excluding a tag, it never changes the search sent to e621.')),
      h('fieldset', {}, h('legend', {}, 'Default ratings'), h('div', { class: 'row' }, h('label', {}, rs.s, ' Safe'), h('label', {}, rs.q, ' Questionable'), h('label', {}, rs.e, ' Explicit'))),
      h('fieldset', {}, h('legend', {}, 'Network and cache'),
        row('Wait between requests', interval, h('span', { class: 'small' }, 'e621 asks for about one request a second')),
        row('Pause between files', dl, h('span', { class: 'small' }, 'when saving')),
        row('Images loading at once', conc, h('span', { class: 'small' }, 'from e621\'s file server')),
        row('Keep cached pages for', hours),
        row('Cache size limit', maxMb),
        row('Posts per page', perPage),
        row('Cache', cacheInfo, h('button', { onclick: async () => { await e6.cache.clear(); cacheInfo.textContent = 'cleared'; } }, 'Clear cache')),
        h('div', { class: 'note' }, `User-Agent: ${info.userAgent || ''}`)),
      h('fieldset', {}, h('legend', {}, 'Following'),
        row('Check every', followHours, h('span', { class: 'small' }, 'hours (1 to 168); also 30 seconds after the app starts'))),
      h('fieldset', {}, h('legend', {}, 'Saving'), row('A post already saved in another folder', elsewhere)),
      h('fieldset', {}, h('legend', {}, 'Typing tags'),
        h('label', { class: 'row' }, keepTyped, ' Keep the name I type when it\'s an alias (e.g. keep wolfy instead of switching to wolf)'),
        h('div', { class: 'note' }, 'e621 searches an alias as its tag either way. Tags with no posts get a red underline and suggestions; tags e621 marks as invalid get an orange one.')),
      h('fieldset', {}, h('legend', {}, 'Thumbnails'), row('Zoom when the mouse rests on one', zoomSel, h('span', { class: 'small' }, 'or press Z on the post in focus'))),
      h('fieldset', {}, h('legend', {}, 'Viewed posts'), viewedPart.el),
      h('fieldset', {}, h('legend', {}, 'Reverse search'),
        h('label', { class: 'row' }, flOn, ' Also search Fluffle (fluffle.xyz), which covers Fur Affinity, Twitter, Bluesky, DeviantArt and more'),
        h('label', { class: 'row' }, flNsfw, ' Include results not marked safe for work (Twitter and Bluesky results are always marked so)'),
        h('div', { class: 'note' }, 'Off by default. When on, and e621 has no exact copy, a small copy of your picture (256 px on its shortest side) is sent to Fluffle, a separate service not run by e621. Nothing else is sent: no e621 account details. Only when you search, at most once every 5 seconds.')),
      h('fieldset', {}, h('legend', {}, 'Saved searches'),
        h('div', { class: 'row' }, h('button', { onclick: () => Searches.exportPresets(), title: 'Save every saved search to a JSON file' }, 'Export…'),
          h('button', { onclick: () => Searches.importPresets(), title: 'Add saved searches from a JSON file (same names get a number)' }, 'Import…'),
          h('span', { class: 'small' }, `${(S.settings.presets || []).length} saved`))),
      h('fieldset', {}, h('legend', {}, 'Backup'), backupPart.el),
      h('fieldset', {}, h('legend', {}, 'PIN lock'), lockPart.el),
      h('fieldset', {}, h('legend', {}, 'Compact'), row('7-Zip program', sz)),
      h('fieldset', {}, h('legend', {}, 'Shortcuts (saved as you change them)'),
        h('div', { class: 'note' }, 'Changes save straight away; Cancel below doesn\'t undo them. A key can only do one thing in each place. Press ? anywhere for the list.'),
        keysPart.el),
      h('fieldset', {}, h('legend', {}, 'Video'), h('div', { class: 'row' }, h('label', {}, autoplay, ' Autoplay'), h('label', {}, mute, ' Start muted'))),
    ]), [cancelBtn(), saveBtn], { wide: true, cls: 'settings', onClose: () => { keysPart.dispose(); if (!look.saved) e6.settings.appearance().then(applyAppearance).catch(() => { /* stays as previewed */ }); } });
  }

  // First start without an API key: walk through getting one.
  function welcome() {
    const user = h('input', { placeholder: 'your e621 username', spellcheck: 'false' });
    const key = h('input', { type: 'password', placeholder: 'paste the API key' });
    const go = async () => {
      if (!user.value.trim() || !key.value.trim()) { toast('Enter both your username and the key, or choose Skip for now.', 'err'); return; }
      try { applySettings(await e6.settings.set({ username: user.value.trim(), apiKey: key.value.trim() })); close(); toast('Signed in. Reloading…', 'ok'); reload(); }
      catch (e) { toast('Couldn\'t save: ' + errText(e), 'err'); }
    };
    onEnter(key, go);
    const again = !!S.settings.keyReentry;
    const skip = () => {
      close();
      // Remembered, so "Sign in again" doesn't come back on every start.
      if (again) e6.settings.set({ keyReentrySkipped: true }).then(applySettings).catch(() => { /* asked again next start */ });
    };
    if (again) user.value = S.settings.username || '';
    const where = h('div', { class: 'note' });
    show(again ? 'Sign in again' : 'Welcome to F-e6-tch', [
      again
        ? h('div', { class: 'note' }, 'Your saved API key couldn\'t be read after the update (the app was renamed F-e6-tch, and your system keyring stores keys by app name). Paste it again to stay signed in, or skip to browse as a guest. If you skip, you won\'t be asked again; add the key any time in Settings.')
        : h('div', { class: 'note' }, 'Optional: connect your e621 account. An API key lets the app show posts hidden from guests and your private favorites. You can do this later in Settings.'),
      h('ol', {},
        h('li', {}, 'Open your e621 account page and sign in: ', h('button', { onclick: () => e6.shell.open('https://e621.net/users/home') }, 'Open e621')),
        h('li', {}, 'Choose "Manage API Access" (in the sidebar, or under Settings).'),
        h('li', {}, 'Click "Create" if you have no key yet, then copy the key.'),
        h('li', {}, 'Enter your username and paste the key here.')),
      row('Username', user), row('API key', key),
      where,
    ], [h('button', { onclick: skip }, 'Skip for now'), h('button', { class: 'accent', onclick: go }, 'Save and connect')]);
    // Says where the key will go: encrypted by the system, or (Linux without a keyring) in the settings file.
    e6.app.info().then((info) => {
      where.textContent = info.keyStorage === 'none'
        ? 'No keyring was found, so the key is kept in your settings file, readable only by your user account.'
        : 'The key is stored encrypted for your account.';
    }).catch(() => { /* the note stays empty */ });
  }

  const table = { artist, tag: tagSearch, pool, set, fav, post, reverse, browse: () => browse(null), library, compact, settings };
  return {
    /** @param {string | undefined} k */
    open: (k) => { if (k && Object.hasOwn(table, k)) table[/** @type {keyof typeof table} */ (k)](); },
    save, browse, close, welcome, show, confirm: confirmBox, library,
  };
})();
