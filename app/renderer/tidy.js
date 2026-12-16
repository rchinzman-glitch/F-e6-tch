'use strict';
/* global e6, S, h, $, toast, errText, fmtBytes, Dialogs, setSource, repaint, refreshLibraryCount, reload */

// Library → Tidy up (duplicates, better versions, the Removed list) and Remove.
// Nothing is deleted without a confirm; files go to the system trash; archives are never
// touched.

const Tidy = (() => {
  /** @param {number} n @param {string} one @param {string} [many] */
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

  /** @param {RemoveResult} r */
  function resultText(r) {
    const parts = [`Moved ${plural(r.files, 'file')} (${fmtBytes(r.bytes)}) to the trash.`];
    if (r.archived) parts.push(`${plural(r.archived, 'post')} inside archives ${r.archived === 1 ? 'was' : 'were'} kept.`);
    if (r.failed.length) parts.push(`${plural(r.failed.length, 'file')} couldn't be moved: ${r.failed.slice(0, 3).map((f) => `#${f.id} (${f.message})`).join(', ')}.`);
    return parts.join(' ');
  }

  /**
   * Library's Remove, for one post or a selection: confirm, then trash and record.
   * @param {Post[]} posts
   * @returns {Promise<boolean>} whether anything was removed
   */
  async function remove(posts) {
    if (!posts.length) return false;
    const bytes = posts.reduce((a, p) => a + (p.size || 0), 0);
    const what = posts.length === 1 ? `post #${posts[0].id}` : plural(posts.length, 'post');
    if (!confirm(`Remove ${what} from your library?\n\nEvery saved copy (about ${fmtBytes(bytes)}) goes to the system trash, and the app remembers ${posts.length === 1 ? 'it' : 'them'}: Following's auto-save and Get-E6 won't fetch ${posts.length === 1 ? 'it' : 'them'} again, and saving by hand asks first. Copies inside compacted archives stay.`)) return false;
    try {
      const r = await e6.library.remove(posts.map((p) => p.id));
      toast(resultText(r), r.failed.length ? 'err' : 'ok', 8000);
      for (const p of posts) { S.selected.delete(p.id); S.saved.delete(p.id); if (r.removed) S.removed.add(p.id); }
      refreshLibraryCount();
      if (S.source.type === 'library') reload(); else repaint();
      return true;
    } catch (e) { toast('Remove failed: ' + errText(e), 'err', 8000); return false; }
  }

  // ---------- the dialog ----------

  /** @param {'dups' | 'better' | 'removed'} [tab] */
  function open(tab = 'dups') {
    const body = h('div', { class: 'tidy' });
    /** @type {Record<string, HTMLButtonElement>} */
    const tabs = {};
    /** @param {'dups' | 'better' | 'removed'} t */
    const pick = (t) => {
      for (const [k, b] of Object.entries(tabs)) b.classList.toggle('on', k === t);
      body.replaceChildren(h('div', { class: 'note' }, 'Loading…'));
      (t === 'dups' ? dups : t === 'better' ? better : removed)(body);
    };
    for (const [k, label, tip] of /** @type {Array<['dups' | 'better' | 'removed', string, string]>} */ ([
      ['dups', 'Duplicates', 'Posts saved more than once (offline)'],
      ['better', 'Better versions', 'Ask e621 about deleted posts and larger versions (uses the network)'],
      ['removed', 'Removed', 'Posts you removed, which nothing fetches again on its own'],
    ])) tabs[k] = h('button', { title: tip, onclick: () => pick(k) }, label);
    Dialogs.show('Tidy up', [h('div', { class: 'tabs' }, ...Object.values(tabs)), body], [h('button', { class: 'accent', onclick: () => Dialogs.close() }, 'Close')], { wide: true });
    pick(tab);
  }

  /** @param {DuplicateCopy} c */
  const where = (c) => `${c.category}/${c.target}`;

  /** @param {HTMLElement} body */
  async function dups(body) {
    /** @type {DuplicateReport} */
    let rep;
    try { rep = await e6.tidy.duplicates(); } catch (e) { body.replaceChildren(h('div', { class: 'note' }, 'Error: ' + errText(e))); return; }
    if (!rep.groups.length) { body.replaceChildren(h('div', { class: 'note' }, 'No duplicates: every saved post is in one place.')); return; }

    /** @param {string[]} files @param {number} bytes @param {string} what */
    const removeFiles = async (files, bytes, what) => {
      if (!files.length) { toast('Nothing to remove: the other copies are inside archives, which Tidy up never touches.', 'ok'); return; }
      if (!confirm(`Move ${plural(files.length, 'file')} (${fmtBytes(bytes)}) to the system trash?\n\n${what}`)) return;
      try { const r = await e6.tidy.removeCopies(files); toast(resultText(r), r.failed.length ? 'err' : 'ok', 8000); refreshLibraryCount(); dups(body); }
      catch (e) { toast('Remove failed: ' + errText(e), 'err', 8000); }
    };

    const bulkFiles = rep.groups.flatMap((g) => g.copies.slice(1).filter((c) => !c.archived && c.file).map((c) => /** @type {string} */ (c.file)));
    const bulk = h('button', { class: 'accent', title: 'In each group, keep the copy in the first of Pool, Artist, Set, Favorites, Tag, and remove the other loose copies' }, `Keep the first in each (frees ${fmtBytes(rep.reclaimable)})`);
    bulk.onclick = () => removeFiles(bulkFiles, rep.reclaimable, 'In each group the copy in the first of Pool > Artist > Set > Favorites > Tag stays. Copies inside archives are never touched.');

    const list = h('div', { class: 'tidy-list' }, ...rep.groups.slice(0, 500).map((g) => h('div', { class: 'tidy-group' },
      h('div', { class: 'tidy-h' }, g.ids.length > 1 ? `Same file under posts ${g.ids.map((id) => '#' + id).join(', ')}` : `Post #${g.ids[0]}`,
        h('span', { class: 'small' }, ` ${plural(g.copies.length, 'copy', 'copies')}${g.reclaimable ? `, ${fmtBytes(g.reclaimable)} to free` : ''}`)),
      ...g.copies.map((c, i) => {
        const others = g.copies.filter((o, j) => j !== i && !o.archived && o.file);
        const keep = h('button', { class: 'mini', title: 'Keep this copy and move the other loose copies to the trash' }, 'Keep this one');
        keep.onclick = () => removeFiles(others.map((o) => /** @type {string} */ (o.file)), others.reduce((a, o) => a + o.size, 0), `Keeps #${c.id} in ${where(c)}.`);
        return h('div', { class: 'tidy-copy' },
          h('img', { src: `e6media://post/${c.id}`, loading: 'lazy', alt: '' }),
          h('span', { class: 'grow' }, where(c), h('span', { class: 'small' }, ` #${c.id} · ${fmtBytes(c.size)}`)),
          c.archived ? h('span', { class: 'small', title: 'Inside a compacted archive; Tidy up never changes archives' }, 'in an archive (kept)') : keep);
      }))));
    body.replaceChildren(
      h('div', { class: 'note' }, `${plural(rep.groups.length, 'post')} saved more than once. ${fmtBytes(rep.reclaimable)} can be freed. Removed copies go to the system trash; copies inside archives are never touched.`),
      h('div', { class: 'row' }, bulk), list);
  }

  /** @param {HTMLElement} body */
  function better(body) {
    const go = h('button', { class: 'accent' }, 'Check');
    const stop = h('button', { disabled: true, title: 'Stop after the current batch' }, 'Stop');
    const status = h('div', { class: 'note' }, 'Asks e621 about every saved post, 100 at a time, at the lowest priority: about one request per 100 posts, plus one pass for parents and children. Answers are kept for a day.');
    const out = h('div', { class: 'tidy-list' });
    /** @type {number | null} */
    let jobId = null;
    const offJobs = e6.jobs.onChanged((list) => {
      const j = list.find((x) => x.kind === 'check' && (x.state === 'running' || x.state === 'queued'));
      if (j) { jobId = j.id; status.textContent = j.state === 'queued' ? 'Waiting for other jobs…' : `Checking… ${j.done} of ${j.total || '?'}`; }
    });
    stop.onclick = () => { if (jobId !== null) e6.jobs.cancel(jobId); };
    go.onclick = async () => {
      go.disabled = true; stop.disabled = false; out.replaceChildren();
      try {
        const r = await e6.tidy.better();
        if (!r) { status.textContent = 'Cancelled.'; return; }
        status.textContent = `Checked ${r.checked} of ${r.total} saved posts in ${plural(r.requests, 'request')}. ${r.items.length ? plural(r.items.length, 'thing') + ' to look at.' : 'Nothing to change.'}${r.stopped ? ' ' + r.stopped : ''}`;
        out.replaceChildren(...r.items.map(itemRow));
      } catch (e) { status.textContent = 'Error: ' + errText(e); }
      finally { go.disabled = false; stop.disabled = true; jobId = null; }
    };
    // Stop listening once the dialog content goes.
    const obs = new MutationObserver(() => { if (!body.isConnected) { offJobs(); obs.disconnect(); } });
    obs.observe($('#modal'), { childList: true, subtree: true });
    body.replaceChildren(status, h('div', { class: 'row' }, go, stop), out);
  }

  /** @param {BetterItem} it */
  function itemRow(it) {
    const row = h('div', { class: 'tidy-better' + (it.kind === 'deleted' ? ' del' : '') });
    const side = (/** @type {string | null} */ src, /** @type {string} */ cap) => h('figure', {}, src ? h('img', { src, loading: 'lazy', alt: '' }) : h('div', { class: 'ph' }), h('figcaption', {}, cap));
    const p = it.post, b = it.better;
    const dims = (/** @type {Post} */ x) => `${x.width || '?'}×${x.height || '?'}${x.size ? ' · ' + fmtBytes(x.size) : ''}`;
    const actions = h('div', { class: 'acts' });
    if (b) {
      const rep = h('button', { class: 'accent', disabled: it.archived, title: it.archived ? 'This post is inside a compacted archive, so it can\'t be replaced here' : `Save #${b.id} into ${it.folder} (MD5-checked), then move #${it.id} to the trash` }, 'Replace');
      rep.onclick = async () => {
        if (!confirm(`Save #${b.id} into ${it.folder}, then move #${it.id} to the system trash?`)) return;
        rep.disabled = true; rep.textContent = 'Replacing…';
        try { await e6.tidy.replace(it.id, b.id); row.replaceChildren(h('div', { class: 'note' }, `#${it.id} replaced by #${b.id}.`)); refreshLibraryCount(); }
        catch (e) { toast('Replace failed: ' + errText(e), 'err', 8000); rep.disabled = false; rep.textContent = 'Replace'; }
      };
      const ign = h('button', { title: 'Don\'t suggest this again' }, 'Ignore');
      ign.onclick = async () => { await e6.tidy.ignore(it.id, b.id).catch(() => { /* still hidden for now */ }); row.remove(); };
      actions.append(rep, h('button', { title: 'Keep both: save the other one too, by hand', onclick: () => { Dialogs.close(); setSource({ type: 'post', id: b.id }); } }, 'Keep both'), ign);
    }
    actions.append(h('button', { onclick: () => e6.shell.open(`https://e621.net/posts/${it.id}`) }, 'Open on e621'));
    row.append(
      h('div', { class: 'why' }, h('b', {}, `#${it.id}`), ` in ${it.folder}: ${it.reason}`),
      h('div', { class: 'pair' }, side(`e6media://post/${it.id}`, `Yours: ${dims(p)}`), b ? side(b.previewUrl ? b.previewUrl.replace(/^https:\/\/static1\.e621\.net\//, 'e6media://cdn/') : null, `#${b.id}: ${dims(b)}`) : null),
      actions);
    return row;
  }

  /** @param {HTMLElement} body */
  async function removed(body) {
    /** @type {RemovedEntry[]} */
    let list;
    try { list = await e6.record.list(); } catch (e) { body.replaceChildren(h('div', { class: 'note' }, 'Error: ' + errText(e))); return; }
    if (!list.length) { body.replaceChildren(h('div', { class: 'note' }, 'Nothing removed. Posts you remove from the library are listed here, and nothing fetches them again on its own.')); return; }
    body.replaceChildren(
      h('div', { class: 'note' }, `${plural(list.length, 'post')} removed. Following's auto-save and Get-E6 skip these; saving one by hand asks first. Un-remove lets them be saved again (the files themselves are in the system trash).`),
      h('div', { class: 'tidy-list' }, ...list.slice(0, 1000).map((r) => {
        const un = h('button', { class: 'mini' }, 'Un-remove');
        un.onclick = async () => { await e6.record.unremove([r.id]); S.removed.delete(r.id); repaint(); row.remove(); };
        const row = h('div', { class: 'tidy-copy' },
          h('a', { href: '#', onclick: (/** @type {Event} */ e) => { e.preventDefault(); Dialogs.close(); setSource({ type: 'post', id: r.id }); } }, `#${r.id}`),
          h('span', { class: 'grow small' }, ` ${r.reason || 'removed'}${r.at ? ' · ' + new Date(r.at).toLocaleDateString() : ''}`), un);
        return row;
      })));
  }

  return { open, remove };
})();
