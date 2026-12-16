'use strict';
/* global e6, S, h, toast, errText, applySettings, Dialogs, Follows, Searches, Viewed, renderSidebar, fmtNum */

// Settings → Backup: save a backup, restore one (Merge or Replace, with a summary first and
// a fix for folders that aren't on this computer), undo the last restore, weekly backups.

const Backup = (() => {
  /** Everything a restore can change, shown again. */
  async function refreshAll() {
    applySettings(await e6.settings.get());
    await Promise.allSettled([Follows.refresh(), Viewed.refresh()]);
    Searches.renderPresets();
    renderSidebar();
  }

  function save() {
    const key = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    const vw = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: S.settings.backupViewed }));
    const warn = h('div', { class: 'note warn-red hidden' }, 'Anyone with this file can use your e621 account (favorite, vote, comment as you). Keep it somewhere private, and don\'t share it.');
    key.addEventListener('change', () => warn.classList.toggle('hidden', !key.checked));
    const go = h('button', { class: 'accent' }, 'Save backup…');
    go.onclick = async () => {
      go.disabled = true;
      try {
        const f = await e6.backup.save({ includeKey: key.checked, includeViewed: vw.checked });
        if (!f) { go.disabled = false; return; }
        Dialogs.close();
        toast(`Backup saved: ${f}`, 'ok', 7000);
      } catch (e) { go.disabled = false; toast(`Couldn't save the backup: ${errText(e)}`, 'err', 8000); }
    };
    Dialogs.show('Back up', [
      h('div', { class: 'note' }, 'Saves your settings, follows, saved searches, search history, where you are in each pool, and the list of posts you removed. Your saved posts aren\'t in it: they\'re in your folders.'),
      h('label', { class: 'row' }, vw, ' Include the posts I\'ve viewed'),
      h('label', { class: 'row' }, key, ' Include my API key'),
      warn,
    ], [h('button', { onclick: () => Dialogs.close() }, 'Cancel'), go]);
  }

  async function restore() {
    /** @type {BackupSummary | null} */
    let sum;
    try { sum = await e6.backup.open(); } catch (e) { toast(errText(e), 'err', 9000); return; }
    if (!sum) return;
    const c = sum.counts;
    const when = sum.createdAt ? new Date(sum.createdAt).toLocaleString() : 'unknown date';
    const merge = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name: 'rmode', checked: true }));
    const repl = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name: 'rmode' }));
    /** @type {Map<string, { keep: HTMLInputElement, chosen: string }>} */
    const fixes = new Map();
    const folderRows = sum.missing.map((m) => {
      const keep = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: true }));
      const fix = { keep, chosen: '' };
      fixes.set(m.category, fix);
      const shown = h('span', { class: 'small' }, `keep ${m.current || 'the default'}`);
      const pick = h('button', { class: 'mini' }, 'Choose…');
      pick.onclick = async () => {
        const f = await e6.shell.pickFolder(m.current || '');
        if (!f) return;
        fix.chosen = f; keep.checked = false; shown.textContent = `use ${f}`;
      };
      keep.addEventListener('change', () => { if (keep.checked) { fix.chosen = ''; shown.textContent = `keep ${m.current || 'the default'}`; } else if (!fix.chosen) shown.textContent = `use ${m.path} (not found here)`; });
      return h('div', { class: 'row' }, h('label', {}, keep, ` ${m.category}: `), h('code', {}, m.path), ' ', shown, ' ', pick);
    });
    const line = (/** @type {string} */ what, /** @type {number | null} */ n) => (n === null ? null : h('li', {}, `${what}: ${fmtNum(n)}`));
    const go = h('button', { class: 'accent' }, 'Restore');
    go.onclick = async () => {
      go.disabled = true;
      /** @type {string[]} */
      const keepFolders = [];
      /** @type {Record<string, string>} */
      const folders = {};
      for (const [cat, f] of fixes) { if (f.chosen) folders[cat] = f.chosen; else if (f.keep.checked) keepFolders.push(cat); }
      try {
        await e6.backup.restore(sum.token, { mode: repl.checked ? 'replace' : 'merge', keepFolders, folders });
      } catch (e) { go.disabled = false; toast(`Couldn't restore: ${errText(e)}`, 'err', 9000); return; }
      Dialogs.close();
      await refreshAll();
      const undo = h('button', { class: 'toast-btn' }, 'Undo');
      undo.onclick = async () => { undo.disabled = true; await undoLast(); };
      toast(h('span', {}, 'Backup restored. What was here before was backed up first. ', undo), 'ok', 15000);
    };
    Dialogs.show('Restore a backup', [
      h('div', { class: 'note' }, `${sum.file}, made ${when}${sum.version ? ` by version ${sum.version}` : ''}. It has:`),
      h('ul', { class: 'small' },
        line('settings', c.settings), line('follows', c.follows), line('saved searches', c.presets), line('searches in history', c.history),
        line('pools with a reading place', c.readerProgress), line('viewed posts', c.viewed), line('removed posts', c.removed),
        sum.includesKey ? h('li', {}, 'your username and API key') : h('li', {}, 'no API key: yours stays as it is')),
      h('label', { class: 'row' }, merge, ' Merge: settings from the backup, and its follows, searches and lists added to yours'),
      h('label', { class: 'row' }, repl, ' Replace: make everything the way it is in the backup'),
      sum.missing.length ? h('fieldset', {}, h('legend', {}, 'Folders not on this computer'), ...folderRows) : null,
      h('div', { class: 'note' }, 'Before restoring, the app backs up what\'s here now, so you can undo it.'),
    ], [h('button', { onclick: () => Dialogs.close() }, 'Cancel'), go], { wide: true });
  }

  async function undoLast() {
    try { await e6.backup.undo(); } catch (e) { toast(errText(e), 'err', 8000); return; }
    await refreshAll();
    toast('The restore was undone.', 'ok');
  }

  /** The Settings part. @param {UiSettings} s */
  function settingsPart(s) {
    const weekly = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: s.autoBackup }));
    const undoBtn = /** @type {HTMLButtonElement} */ (h('button', { disabled: true, onclick: () => { Dialogs.close(); undoLast(); } }, 'Undo last restore'));
    const last = h('span', { class: 'small' });
    e6.backup.status().then((st) => { undoBtn.disabled = !st.canUndo; last.textContent = st.lastAuto ? `last: ${st.lastAuto.replace(/^auto-|\.json$/g, '').slice(0, 10)}` : ''; }).catch(() => { /* buttons stay as they are */ });
    const el = h('div', {},
      h('div', { class: 'row' },
        h('button', { onclick: save }, 'Back up…'),
        h('button', { onclick: restore }, 'Restore…'),
        undoBtn,
        h('button', { onclick: () => e6.backup.openFolder().catch((e) => toast(errText(e), 'err')) }, 'Open backups folder')),
      h('label', { class: 'row' }, weekly, ' Back up once a week on its own (keeps the last 5, never with the API key) ', last));
    return { el, value: () => ({ autoBackup: weekly.checked }) };
  }

  return { save, restore, undoLast, settingsPart };
})();
