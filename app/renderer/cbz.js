'use strict';
/* global e6, S, h, $, toast, errText, fmtBytes, Dialogs, visiblePosts */

// Export as CBZ: the dialog (include videos or not), then the save dialog. The export runs as
// a job; its progress is under Jobs in the status bar, and Cancel there stops it and removes
// the half-written file.

const Cbz = (() => {
  /** @param {number} n @param {string} one @param {string} [many] */
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

  /** The file name it will suggest, as main does. @param {string} name */
  const fileName = (name) => `${String(name).replace(/^\d+ - /, '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'export'}.cbz`;

  /** @param {CbzPlan} p @param {boolean} vids */
  function planText(p, vids) {
    const n = p.pages - (vids ? 0 : p.videos);
    const parts = [];
    if (!p.download) parts.push(`${plural(n, 'page')}, all saved: no downloads needed.`);
    else if (!p.saved) parts.push(`${plural(n, 'page')}, none saved yet: all ${p.download} will be downloaded first${p.downloadBytes ? ` (about ${fmtBytes(p.downloadBytes)})` : ''}.`);
    else parts.push(`${plural(n, 'page')}: ${p.saved} saved, ${p.download} will be downloaded first${p.downloadBytes ? ` (about ${fmtBytes(p.downloadBytes)})` : ''}.`);
    if (p.packed) parts.push(`${plural(p.packed, 'page')} will be unpacked from compacted archives.`);
    if (p.videos && !vids) parts.push(`${plural(p.videos, 'video')} left out.`);
    if (p.flash) parts.push(`${plural(p.flash, 'Flash post')} left out.`);
    if (p.unavailable) parts.push(`${plural(p.unavailable, 'post')} can't be added (hidden from you on e621, or not a picture).`);
    return parts.join(' ');
  }

  /** The end toast. @param {CbzResult} r */
  function done(r) {
    if (r.stopped) { toast('Export stopped; the unfinished file was removed.', 'ok'); return; }
    const notes = [];
    if (r.skipped.video) notes.push(`${plural(r.skipped.video, 'video')} left out`);
    if (r.skipped.flash) notes.push(`${plural(r.skipped.flash, 'Flash post')} left out`);
    if (r.failed.length) notes.push(`${plural(r.failed.length, 'page')} couldn't be added`);
    const name = r.file.split(/[\\/]/).pop();
    const btns = [h('button', { class: 'toast-btn', onclick: () => e6.cbz.show(r.file) }, 'Show in folder')];
    if (r.failed.length) {
      const text = r.failed.map((f) => `${f.id ? '#' + f.id + ': ' : ''}${f.message}`).join('\n');
      btns.push(h('button', { class: 'toast-btn', title: 'Copies the list of pages that couldn\'t be added', onclick: () => navigator.clipboard.writeText(text).then(() => toast('Copied.', 'ok'), (e) => toast('Couldn\'t copy: ' + errText(e), 'err')) }, 'Copy details'));
    }
    toast(h('span', {}, `Exported ${plural(r.pages, 'page')} (${fmtBytes(r.bytes)}) to ${name}.${notes.length ? ' ' + notes.join('; ') + '.' : ''} `, ...btns), r.failed.length ? 'err' : 'ok', 12000);
  }

  /**
   * @param {CbzSource} src
   * @param {string} what  for the dialog: "Pool: Name", "12 selected posts", ...
   */
  function open(src, what) {
    const vids = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    const go = h('button', { class: 'accent' }, src.kind === 'dir' ? 'Choose a folder…' : 'Export…');
    const count = h('div', { class: 'note' }, src.kind === 'dir' ? '' : 'Counting pages…');
    const named = h('div', { class: 'small' }, src.kind === 'dir' ? '' : `Saved as: ${fileName(src.kind === 'folder' ? src.name : src.name || 'posts')} (you can change it next).`);
    /** @type {CbzPlan | null} */
    let plan = null;
    if (src.kind !== 'dir') {
      e6.cbz.plan(src).then((p) => {
        plan = p;
        if (!p) { count.textContent = ''; return; }
        count.textContent = planText(p, vids.checked);
        named.textContent = `Saved as: ${fileName(p.name)} (you can change it next).`;
      }, (e) => { count.textContent = 'Couldn\'t count the pages: ' + errText(e); });
    }
    vids.onchange = () => { if (plan) count.textContent = planText(plan, vids.checked); };
    go.onclick = async () => {
      Dialogs.close();
      // Once the save dialog closes, say it has started: the end toast can be minutes away.
      const before = new Set((await e6.jobs.list().catch(() => [])).filter((j) => j.kind === 'cbz').map((j) => j.id));
      const off = e6.jobs.onChanged((list) => {
        const j = list.find((x) => x.kind === 'cbz' && !before.has(x.id));
        if (!j) return;
        off();
        toast(`${j.label.replace(/^Export /, 'Exporting ')}… Progress is under Jobs.`, 'ok', 6000);
      });
      try {
        const r = await e6.cbz.export(src, { includeVideos: vids.checked });
        if (r) done(r);
      } catch (e) { toast('Couldn\'t export: ' + errText(e), 'err', 10000); } finally { off(); }
    };
    Dialogs.show('Export as CBZ', [
      h('div', { class: 'note' }, `${what}. A CBZ is a comic archive any comic reader opens: the pages in reading order, unchanged, with the title, artists, characters, tags and rating in a ComicInfo.xml.`),
      src.kind === 'dir' ? h('div', { class: 'note' }, 'Pick a folder of pictures: they go in by file name (2 before 10). If it\'s a folder this app saved, its post details (title, artists, tags) are added too.') : null,
      count,
      h('label', { class: 'row' }, vids, ' Include videos (most comic readers can\'t play them). Flash is always left out.'),
      named,
      h('div', { class: 'small' }, 'Pages in a compacted folder are unpacked into the temp folder and checked first. Progress shows under Jobs, where Cancel stops it.'),
    ], [h('button', { onclick: () => Dialogs.close() }, 'Cancel'), go]);
  }

  /** The selection, in grid order. */
  function selection() {
    const posts = visiblePosts().filter((p) => S.selected.has(p.id));
    if (!posts.length) { toast('Select posts first.', 'err'); return; }
    /** @type {CbzSource} */
    const src = { kind: 'posts', ids: posts.map((p) => p.id) };
    // All from one pool: that pool's name and link. Otherwise what's shown, without "Search:".
    const first = posts[0].pools || [];
    const pool = first.find((id) => posts.every((p) => (p.pools || []).includes(id)));
    if (S.source.type === 'pool') { src.poolId = S.source.id; src.name = S.source.name || `Pool ${S.source.id}`; }
    else if (pool) src.poolId = pool; // main looks up its name
    else {
      const label = ($('#sourceLabel').textContent || '').trim().replace(/^(Search|Set|From post)\s*:?\s*/i, '');
      src.name = label && label.length < 80 ? label : `${posts.length} posts`;
    }
    open(src, plural(posts.length, 'selected post'));
  }

  function setup() {
    $('#cbzSel').addEventListener('click', selection);
  }

  return { open, setup, selection };
})();
