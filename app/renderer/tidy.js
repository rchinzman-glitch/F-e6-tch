'use strict';
/* global e6, S, h, $, toast, errText, fmtBytes, Dialogs, setSource, repaint, reload */

// Library → Tidy up (duplicates, better versions, the Removed list) and Remove.
// Nothing is deleted without a confirm; files go to the system trash; archives are never
// touched.

const Tidy = (() => {
  /** @param {number} n @param {string} one @param {string} [many] */
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

  /** @param {RemoveResult} r @param {boolean} [marked]  Library's Remove: posts were marked removed */
  function resultText(r, marked = false) {
    const parts = [];
    if (marked) parts.push(`Marked ${plural(r.removed, 'post')} removed.`);
    parts.push(`Moved ${plural(r.files, 'file')} (${fmtBytes(r.bytes)}) to the trash${r.archived ? `; ${plural(r.archived, 'post')} inside archives ${r.archived === 1 ? 'was' : 'were'} kept` : ''}.`);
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
    const ids = posts.map((p) => p.id);
    /** @type {{ loose: number[], archiveOnly: number[], bytes: number }} */
    let c;
    try { c = await e6.library.copiesOf(ids); } catch (e) { toast('Couldn\'t remove: ' + errText(e), 'err', 8000); return false; }
    const one = posts.length === 1;
    const what = one ? `post #${posts[0].id}` : plural(posts.length, 'post');
    const allArchived = !c.loose.length && c.archiveOnly.length > 0;
    const lines = [allArchived ? `Mark ${what} as removed?` : `Remove ${what} from your library?`, ''];
    if (c.loose.length) lines.push(`Every loose copy (${fmtBytes(c.bytes)}) goes to the system trash.`);
    if (c.archiveOnly.length) lines.push(`${c.archiveOnly.length === posts.length ? (one ? 'It\'s' : 'They\'re all') : `${c.archiveOnly.length} of these are`} only inside compacted archives, so ${c.archiveOnly.length === 1 ? 'its file stays' : 'their files stay'} (archives are never changed).`);
    lines.push(`The app remembers ${one ? 'it' : 'them'}: Following's auto-save and Get-E6 won't fetch ${one ? 'it' : 'them'} again, and saving by hand asks first.`);
    if (!confirm(lines.join('\n'))) return false;
    try {
      const r = await e6.library.remove(ids);
      toast(resultText(r, true), r.failed.length ? 'err' : 'ok', 8000);
      const failed = new Set(r.failed.map((f) => f.id));
      const archived = new Set(c.archiveOnly);
      for (const p of posts) {
        S.selected.delete(p.id);
        if (failed.has(p.id)) continue;
        if (!archived.has(p.id)) S.saved.delete(p.id);
        S.removed.add(p.id);
      }
      if (S.source.type === 'library') reload(); else repaint();
      return true;
    } catch (e) { toast('Couldn\'t remove: ' + errText(e), 'err', 8000); return false; }
  }

  // ---------- the dialog ----------

  /** @typedef {'dups' | 'better' | 'removed' | 'check'} TidyTab */
  /** @param {TidyTab} [tab] */
  function open(tab = 'dups') {
    const body = h('div', { class: 'tidy' });
    /** @type {Record<string, HTMLButtonElement>} */
    const tabs = {};
    /** @param {TidyTab} t */
    const pick = (t) => {
      for (const [k, b] of Object.entries(tabs)) b.classList.toggle('on', k === t);
      body.replaceChildren(h('div', { class: 'note' }, 'Loading…'));
      (t === 'dups' ? dups : t === 'better' ? better : t === 'check' ? checkTab : removed)(body);
    };
    for (const [k, label, tip] of /** @type {Array<[TidyTab, string, string]>} */ ([
      ['dups', 'Duplicates', 'Posts saved more than once (offline)'],
      ['better', 'Better versions', 'Ask e621 about deleted posts and larger versions (uses the network)'],
      ['removed', 'Removed', 'Posts you removed, which nothing fetches again on its own'],
      ['check', 'Check and repair', 'Look for missing, damaged and unlisted files (offline); repairs use the network'],
    ])) tabs[k] = h('button', { title: tip, onclick: () => pick(k) }, label);
    Dialogs.show('Tidy up', [h('div', { class: 'tabs' }, ...Object.values(tabs)), body], [h('button', { class: 'accent', onclick: () => Dialogs.close() }, 'Close')], { wide: true });
    pick(tab);
  }

  /** The last Better versions result, kept while the app runs (e621's answers are cached a day anyway). @type {BetterReport | null} */
  let lastBetter = null;

  /** @param {DuplicateCopy} c */
  const where = (c) => `${c.category}/${c.target}`;

  /** @param {HTMLElement} body */
  async function dups(body) {
    /** @type {DuplicateReport} */
    let rep;
    try { rep = await e6.tidy.duplicates(); } catch (e) { body.replaceChildren(h('div', { class: 'note' }, 'Couldn\'t look for duplicates: ' + errText(e))); return; }
    if (!rep.groups.length) { body.replaceChildren(h('div', { class: 'note' }, 'No duplicates: every saved post is in one place.')); return; }

    /** @param {string[]} files @param {number} bytes @param {string} what @param {number} [groups] */
    const removeFiles = async (files, bytes, what, groups = 1) => {
      if (!files.length) { toast('Nothing to remove: the other copies are inside archives, which Tidy up never touches.', 'ok'); return; }
      if (!confirm(`Move ${plural(files.length, 'file')}${groups > 1 ? ` from ${groups} groups` : ''} (${fmtBytes(bytes)}) to the system trash?\n\n${what}`)) return;
      try { const r = await e6.tidy.removeCopies(files); toast(resultText(r), r.failed.length ? 'err' : 'ok', 8000); dups(body); }
      catch (e) { toast('Couldn\'t remove: ' + errText(e), 'err', 8000); }
    };

    const bulkFiles = rep.groups.flatMap((g) => g.copies.slice(1).filter((c) => !c.archived && c.file).map((c) => /** @type {string} */ (c.file)));
    const bulk = h('button', { class: 'accent', title: 'In each group, keep the copy in the first of Pool, Artist, Set, Favorites, Tag, and remove the other loose copies' }, `Keep the first in each (frees ${fmtBytes(rep.reclaimable)})`);
    const bulkGroups = rep.groups.filter((g) => g.copies.slice(1).some((c) => !c.archived && c.file)).length;
    bulk.onclick = () => removeFiles(bulkFiles, rep.reclaimable, 'In each group the copy in the first of Pool > Artist > Set > Favorites > Tag stays. Copies inside archives are never touched.', bulkGroups);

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
    /** @param {BetterReport} r */
    const showReport = (r) => {
      status.textContent = `Checked ${r.checked} of ${r.total} saved posts in ${plural(r.requests, 'request')} at ${new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. ${r.items.length ? plural(r.items.length, 'thing') + ' to look at.' : 'Nothing to change.'}${r.stopped ? ' ' + r.stopped : ''}`;
      out.replaceChildren(...r.items.map(itemRow));
      go.textContent = 'Check again';
    };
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
        lastBetter = r;
        showReport(r);
      } catch (e) { status.textContent = 'Couldn\'t check for better versions: ' + errText(e); }
      finally { go.disabled = false; stop.disabled = true; jobId = null; }
    };
    // Stop listening once the dialog content goes.
    const obs = new MutationObserver(() => { if (!body.isConnected) { offJobs(); obs.disconnect(); } });
    obs.observe($('#modal'), { childList: true, subtree: true });
    body.replaceChildren(status, h('div', { class: 'row' }, go, stop), out);
    if (lastBetter) showReport(lastBetter);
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
        try {
          const r = await e6.tidy.replace(it.id, b.id, /** @type {string} */ (it.file));
          const msg = `#${it.id} replaced by #${b.id}, saved in ${r.folder}.${r.others.length ? ` Other copies of #${it.id} were kept: ${r.others.join(', ')}.` : ''}`;
          row.replaceChildren(h('div', { class: 'note' }, msg));
          if (lastBetter) lastBetter.items = lastBetter.items.filter((x) => x !== it);
          toast(msg, 'ok', 8000);
        }
        catch (e) { toast('Couldn\'t replace: ' + errText(e), 'err', 8000); rep.disabled = false; rep.textContent = 'Replace'; }
      };
      const ign = h('button', { title: 'Don\'t suggest this again' }, 'Ignore');
      ign.onclick = async () => {
        await e6.tidy.ignore(it.id, b.id).catch(() => { /* still hidden for now */ });
        if (lastBetter) lastBetter.items = lastBetter.items.filter((x) => x !== it);
        row.remove();
      };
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
    let total;
    try { ({ items: list, total } = await e6.record.list()); } catch (e) { body.replaceChildren(h('div', { class: 'note' }, 'Couldn\'t read the list of removed posts: ' + errText(e))); return; }
    if (!list.length) { body.replaceChildren(h('div', { class: 'note' }, 'Nothing removed. Posts you remove from the library are listed here, and nothing fetches them again on its own.')); return; }
    body.replaceChildren(
      h('div', { class: 'note' }, `${plural(total, 'post')} removed. Following's auto-save and Get-E6 skip these; saving one by hand asks first. Allow saving again lets one be saved again (its old file stays in the system trash).${total > list.length ? ` Showing the newest ${list.length} of ${total}.` : ''}`),
      h('div', { class: 'tidy-list' }, ...list.map((r) => {
        const un = h('button', { class: 'mini', title: 'Clears the record so this post can be saved again. Its old file stays in the system trash; restore it from there if you want it back.' }, 'Allow saving again');
        un.onclick = async () => {
          try { await e6.record.unremove([r.id]); S.removed.delete(r.id); repaint(); row.remove(); }
          catch (e) { toast('Couldn\'t change the record: ' + errText(e), 'err', 8000); }
        };
        const row = h('div', { class: 'tidy-copy' },
          h('a', { href: '#', onclick: (/** @type {Event} */ e) => { e.preventDefault(); Dialogs.close(); setSource({ type: 'post', id: r.id }); } }, `#${r.id}`),
          h('span', { class: 'grow small' }, ` ${r.reason || 'removed'}${r.at ? ' · ' + new Date(r.at).toLocaleDateString() : ''}`), un);
        return row;
      })));
  }

  // ---------- Check and repair ----------

  /** @type {Record<CheckIssue['kind'], 'missing' | 'corrupt' | 'unlisted' | 'posts' | 'busy' | 'archives'>} */
  const GROUP_OF = {
    missing: 'missing', corrupt: 'corrupt', unlisted: 'unlisted', 'posts-missing': 'posts', 'posts-bad': 'posts', busy: 'busy',
    'archive-missing': 'archives', 'archive-bad': 'archives', 'archive-unlisted': 'archives', 'archive-unchecked': 'archives',
  };
  const GROUPS = /** @type {const} */ ([
    ['missing', 'Missing files', 'In the folder\'s post list, but not in the folder or its archives.'],
    ['corrupt', 'Damaged files', 'The file doesn\'t match e621\'s copy of the post: damaged, cut short, or another file.'],
    ['unlisted', 'Files with no post details', 'Media files this folder\'s post list (_posts.json) doesn\'t include, so the app has no tags or details for them.'],
    ['posts', 'Post list missing or unreadable', 'Without a readable post list (_posts.json) the folder\'s posts have no tags or details. Rebuild asks e621 for them (the old list is kept as _posts.json.bak).'],
    ['busy', 'Files in use', 'Another program has these open, so they couldn\'t be read. Close it and check again.'],
    ['archives', 'Archive problems', 'Report only: the app never changes archives. To fix one, restore it from your own copy; or move it out of the folder, check again, and use Download again on the posts it held. If 7-Zip isn\'t found, set it in Settings → Compact.'],
  ]);
  /** The last check, kept while the app runs. @type {CheckReport | null} */
  let lastCheck = null;
  /** @type {string | null} */
  let lastFolder = null;

  /** @param {CheckReport} r */
  function reportText(r) {
    const lines = [`F-e6-tch library check, ${new Date(r.at).toLocaleString()}`,
      `${plural(r.folders, 'folder')}, ${plural(r.posts, 'listed post')}, ${plural(r.files, 'file')} (${fmtBytes(r.bytes)} hashed), ${plural(r.archives, 'archive')}${r.deep ? ', archives tested' : ''}.`,
      r.issues.length ? `${plural(r.issues.length + r.more, 'problem')} found.` : 'No problems found.'];
    if (r.stopped) lines.push(r.stopped);
    for (const [g, title] of GROUPS) {
      const its = r.issues.filter((i) => GROUP_OF[i.kind] === g);
      if (!its.length) continue;
      lines.push('', `${title} (${its.length})`);
      for (const i of its) lines.push(`  ${i.folder}: ${i.message}`);
    }
    if (r.more) lines.push('', `…and ${r.more} more not listed.`);
    return lines.join('\n');
  }

  /** @param {RepairResult | null} r @param {string} what */
  function repairToast(r, what) {
    if (!r) { toast('Cancelled.', 'ok'); return; }
    const parts = [`${what}: ${r.fixed} done.`];
    if (r.deleted.length) parts.push(`${plural(r.deleted.length, 'post')} ${r.deleted.length === 1 ? 'is' : 'are'} deleted on e621.`);
    if (r.failed.length) parts.push(`${plural(r.failed.length, 'problem')} left: ${r.failed.slice(0, 3).map((f) => `#${f.id} ${f.message}`).join('; ')}${r.failed.length > 3 ? '; …' : ''}.`);
    if (r.stopped) parts.push(r.stopped);
    toast(parts.join(' ') + ' Checking again…', r.failed.length ? 'err' : 'ok', 12000);
  }

  /** @param {HTMLElement} body */
  async function checkTab(body) {
    /** @type {LibraryTarget[]} */
    let targets = [];
    try { targets = await e6.library.targets(); } catch { /* All folders still works */ }
    const sel = /** @type {HTMLSelectElement} */ (h('select', { 'aria-label': 'Folder to check' }, h('option', { value: '' }, 'All folders'),
      ...targets.sort((a, b) => `${a.category}/${a.name}`.localeCompare(`${b.category}/${b.name}`))
        .map((t) => h('option', { value: t.folder, selected: t.folder === lastFolder }, `${t.category}/${t.name}`))));
    const deep = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    const go = h('button', { class: 'accent' }, 'Check');
    const stop = h('button', { disabled: true, title: 'Stop after the current file' }, 'Stop');
    const status = h('div', { class: 'note' }, 'Works offline. Reads each folder\'s _posts.json, checks every file against its post\'s MD5 and looks inside the archives. Nothing is changed until you pick a repair.');
    const out = h('div', { class: 'tidy-list' });
    /** @type {number | null} */
    let jobId = null;
    /** Check jobs already there when Check was clicked. @type {Set<number>} */
    let before = new Set();
    const offJobs = e6.jobs.onChanged((list) => {
      // Ours is the first check job that wasn't there when Check was clicked.
      const j = list.find((x) => x.kind === 'check' && x.lane === 'local' && (x.state === 'running' || x.state === 'queued') && (jobId === -1 ? !before.has(x.id) : x.id === jobId));
      if (j && jobId === -1) jobId = j.id;
      if (j && j.id === jobId) status.textContent = j.state === 'queued' ? 'Waiting for other jobs…' : `Checking… ${j.done} of ${j.total || '?'} files and archives${j.bytes ? `, ${fmtBytes(j.bytes)} hashed` : ''}`;
    });
    stop.onclick = () => { if (jobId !== null && jobId > 0) e6.jobs.cancel(jobId); };
    const obs = new MutationObserver(() => { if (!body.isConnected) { offJobs(); obs.disconnect(); } });
    obs.observe($('#modal'), { childList: true, subtree: true });

    /** Runs a repair, then checks again. @param {HTMLButtonElement} btn @param {() => Promise<RepairResult | null>} fn @param {string} what */
    const repair = async (btn, fn, what) => {
      // One thing at a time: the other repairs and Check wait for this one.
      const others = /** @type {HTMLButtonElement[]} */ ([...out.querySelectorAll('button.repair'), go]).filter((b) => b !== btn && !b.disabled);
      for (const b of others) { b.disabled = true; b.title = 'A repair is running (see Jobs)'; }
      btn.disabled = true; btn.textContent = 'Working… (see Jobs)';
      try { repairToast(await fn(), what); } catch (e) { toast(`${what} failed: ${errText(e)}`, 'err', 10000); }
      for (const b of others) { b.disabled = false; b.title = ''; }
      run();
    };

    /** @param {CheckReport} r @param {boolean} fresh  false: the kept report from earlier, whose repairs wait for a new check */
    const show = (r, fresh) => {
      const n = r.issues.length + r.more;
      const at = new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      status.textContent = `Checked ${plural(r.folders, 'folder')}: ${plural(r.files, 'file')} (${fmtBytes(r.bytes)}), ${plural(r.archives, 'archive')}${r.deep ? ' (tested)' : ''}, at ${at}. ${n ? `${plural(n, 'problem')} found.` : 'Everything checks out.'}${r.stopped ? ' ' + r.stopped : ''}${!fresh && n ? ` (From ${at}: Check again for a fresh one before repairing.)` : ''}`;
      const copy = h('button', { title: 'Copies the report as text. It lists your folder and file names.', onclick: () => navigator.clipboard.writeText(reportText(r)).then(() => toast('Report copied.', 'ok'), (e) => toast('Couldn\'t copy: ' + errText(e), 'err')) }, 'Copy report');
      const save = h('button', { title: 'Saves the report as a text file. It lists your folder and file names.', onclick: () => e6.check.saveReport(reportText(r)).then((f) => {
        if (f) toast(h('span', {}, `Report saved as ${f.split(/[\\/]/).pop()}. `, h('button', { class: 'toast-btn', onclick: () => e6.cbz.show(f) }, 'Show in folder')), 'ok', 8000);
      }).catch((e) => toast(errText(e), 'err')) }, 'Save report…');
      out.replaceChildren(h('div', { class: 'row' }, copy, save));
      if (r.removedListed) out.append(h('div', { class: 'small' }, `${plural(r.removedListed, 'post')} you removed ${r.removedListed === 1 ? 'is' : 'are'} still in the post lists. That's expected: the details stay so the app remembers them.`));
      for (const [g, title, note] of GROUPS) {
        const its = r.issues.filter((i) => GROUP_OF[i.kind] === g);
        if (!its.length) continue;
        const acts = h('span', { class: 'acts' });
        if (g === 'missing' || g === 'corrupt') {
          const b = /** @type {HTMLButtonElement} */ (h('button', { class: 'accent repair', disabled: !fresh, title: g === 'corrupt' ? 'Downloads each again under the same name; the damaged file goes to the system trash only once the new one checks out' : 'Saves each again into its folder (checked against e621\'s copy)' }, `Download again (${its.length})`));
          b.onclick = () => repair(b, () => e6.check.redownload(its.map((i) => ({ folder: i.folderPath, id: /** @type {number} */ (i.id), ...(i.file ? { file: i.file } : {}) }))), 'Download again');
          acts.append(b);
        } else if (g === 'unlisted') {
          const b = /** @type {HTMLButtonElement} */ (h('button', { class: 'accent repair', disabled: !fresh, title: 'Asks e621 for each post and adds it to the folder\'s post list (backed up first). A file that isn\'t its post\'s is left out and reported' }, `Add their details (${its.length})`));
          b.onclick = () => repair(b, () => e6.check.addUnlisted(its.map((i) => ({ folder: i.folderPath, id: /** @type {number} */ (i.id), file: /** @type {string} */ (i.file) }))), 'Add their details');
          acts.append(b);
        }
        out.append(h('div', { class: 'tidy-group' },
          h('div', { class: 'tidy-h' }, `${title} (${its.length})`, acts),
          h('div', { class: 'small' }, note),
          ...its.slice(0, 300).map((i) => {
            const row = h('div', { class: 'tidy-copy' }, h('span', { class: 'grow' }, h('b', {}, i.folder), ` ${i.message}`));
            if (g === 'posts') {
              const b = /** @type {HTMLButtonElement} */ (h('button', { class: 'mini repair', disabled: !fresh, title: 'Asks e621 for the details of every post in the folder (the old list is kept as _posts.json.bak)' }, 'Rebuild post list'));
              b.onclick = () => repair(b, () => e6.check.rebuild(i.folderPath), 'Rebuild');
              row.append(b);
            }
            if (i.id) row.append(h('button', { class: 'mini', onclick: () => e6.shell.open(`https://e621.net/posts/${i.id}`) }, 'Open on e621'));
            return row;
          }),
          its.length > 300 ? h('div', { class: 'small' }, `…and ${its.length - 300} more (all are in the report).`) : null));
      }
    };

    const run = async () => {
      lastFolder = sel.value || null;
      go.disabled = true; stop.disabled = false;
      before = new Set((await e6.jobs.list().catch(() => [])).filter((x) => x.kind === 'check').map((x) => x.id));
      jobId = -1;
      status.textContent = 'Starting…';
      try {
        const r = await e6.check.run(sel.value || null, deep.checked);
        if (!r) { status.textContent = 'Cancelled.'; return; }
        lastCheck = r;
        if (body.isConnected) show(r, true);
      } catch (e) { status.textContent = 'Couldn\'t check the library: ' + errText(e); }
      finally { go.disabled = false; stop.disabled = true; jobId = null; go.textContent = 'Check again'; }
    };
    go.onclick = run;
    body.replaceChildren(
      h('div', { class: 'row' }, h('label', {}, 'Check'), sel, h('label', { class: 'small' }, deep, ' Also test every archive (slow: unpacks them all)'), go, stop),
      status, out);
    if (lastCheck) { show(lastCheck, false); go.textContent = 'Check again'; }
  }

  return { open, remove };
})();
