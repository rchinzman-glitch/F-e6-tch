'use strict';
/* global e6, S, h, $, toast, errText, fmtBytes, Dialogs, visiblePosts */

// Export as CBZ: the dialog (include videos or not), then the save dialog. The export runs as
// a job; its progress is under Jobs in the status bar, and Cancel there stops it and removes
// the half-written file.

const Cbz = (() => {
  /** @param {number} n @param {string} one @param {string} [many] */
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

  /**
   * @param {CbzSource} src
   * @param {string} what  for the dialog: "Pool: Name", "12 selected posts", ...
   */
  function open(src, what) {
    const vids = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    const go = h('button', { class: 'accent' }, src.kind === 'dir' ? 'Choose a folder…' : 'Export…');
    go.onclick = async () => {
      Dialogs.close();
      try {
        const r = await e6.cbz.export(src, { includeVideos: vids.checked });
        if (!r) return;
        if (r.stopped) { toast('Export stopped; the unfinished file was removed.', 'ok'); return; }
        const notes = [];
        if (r.skipped.video) notes.push(`${plural(r.skipped.video, 'video')} left out`);
        if (r.skipped.flash) notes.push(`${plural(r.skipped.flash, 'Flash post')} left out`);
        if (r.failed.length) notes.push(`${plural(r.failed.length, 'page')} couldn't be added (${r.failed.slice(0, 2).map((f) => `${f.id ? '#' + f.id + ' ' : ''}${f.message}`).join('; ')})`);
        const name = r.file.split(/[\\/]/).pop();
        toast(h('span', {}, `Exported ${plural(r.pages, 'page')} (${fmtBytes(r.bytes)}) to ${name}.${notes.length ? ' ' + notes.join('; ') + '.' : ''} `,
          h('button', { class: 'link', onclick: () => e6.cbz.show(r.file) }, 'Show in folder')), r.failed.length ? 'err' : 'ok', 12000);
      } catch (e) { toast('Export failed: ' + errText(e), 'err', 10000); }
    };
    Dialogs.show('Export as CBZ', [
      h('div', { class: 'note' }, `${what}. A CBZ is a comic archive any comic reader opens: the pages in reading order, unchanged, with the title, artists, characters, tags and rating in a ComicInfo.xml.`),
      src.kind === 'dir' ? h('div', { class: 'note' }, 'Pick a folder of pictures: they go in by file name (2 before 10). A _posts.json in it adds the details.') : null,
      h('label', { class: 'row' }, vids, ' Include videos (most comic readers can\'t play them). Flash is always left out.'),
      h('div', { class: 'small' }, 'Pages in a compacted folder are unpacked into the temp folder and checked first. Posts you haven\'t saved are downloaded. Progress shows under Jobs.'),
    ], [h('button', { onclick: () => Dialogs.close() }, 'Cancel'), go]);
  }

  /** The selection, in grid order. */
  function selection() {
    const posts = visiblePosts().filter((p) => S.selected.has(p.id));
    if (!posts.length) { toast('Select posts first.', 'err'); return; }
    const label = ($('#sourceLabel').textContent || '').trim();
    open({ kind: 'posts', ids: posts.map((p) => p.id), name: label && label.length < 80 ? label : `${posts.length} posts` }, plural(posts.length, 'selected post'));
  }

  function setup() {
    $('#cbzSel').addEventListener('click', selection);
  }

  return { open, setup, selection };
})();
