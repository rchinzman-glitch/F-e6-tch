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

  /** Cancel in a dialog opened from Settings goes back to Settings. */
  let fromSettings = false;
  const cancel = () => { Dialogs.close(); if (fromSettings) { fromSettings = false; Dialogs.open('settings'); } };

  function save() {
    const key = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    const vw = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: S.settings.backupViewed }));
    const warn = h('div', { class: 'note warn-red hidden' }, 'The key is stored in the file as plain text. Anyone with this file can use your e621 account (favorite, vote, comment as you). Keep it somewhere private, and don\'t share it.');
    key.addEventListener('change', () => warn.classList.toggle('hidden', !key.checked));
    const go = h('button', { class: 'accent' }, 'Save backup…');
    go.onclick = async () => {
      go.disabled = true;
      try {
        const f = await e6.backup.save({ includeKey: key.checked, includeViewed: vw.checked });
        if (!f) { go.disabled = false; return; }
        Dialogs.close();
        const show = h('button', { class: 'toast-btn' }, 'Show in folder');
        show.onclick = () => e6.shell.openPath(f.replace(/[\\/][^\\/]*$/, '')).catch((e) => toast(errText(e), 'err'));
        toast(h('span', {}, `Backup saved: ${f.split(/[\\/]/).pop()} `, show), 'ok', 9000);
      } catch (e) { go.disabled = false; toast(`Couldn't save the backup: ${errText(e)}`, 'err', 8000); }
    };
    Dialogs.show('Back up', [
      h('div', { class: 'note' }, 'Saves your settings, follows, saved searches, search history, where you are in each pool, and the list of posts you removed. Your saved posts aren\'t in it: they\'re in your folders.'),
      h('label', { class: 'row' }, vw, ' Include the posts I\'ve viewed (up to 100,000, so the file can get a few MB larger)'),
      h('label', { class: 'row' }, key, ' Include my API key'),
      warn,
    ], [h('button', { onclick: cancel }, 'Cancel'), go]);
  }

  async function restore() {
    /** @type {BackupSummary | null} */
    let sum;
    try { sum = await e6.backup.open(); } catch (e) { toast(errText(e), 'err', 9000); return; }
    if (!sum) { if (fromSettings) { fromSettings = false; Dialogs.open('settings'); } return; }
    const c = sum.counts;
    const when = sum.createdAt ? new Date(sum.createdAt).toLocaleString() : 'unknown date';
    const merge = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name: 'rmode', checked: true }));
    const repl = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name: 'rmode' }));
    const replNote = h('div', { class: 'note warn-red hidden' }, 'Your settings, follows, saved searches and lists become exactly the backup\'s: anything not in the backup is removed. You can undo this until you close the app.');
    // Save folders: this computer's are kept unless you choose otherwise.
    /** @type {Map<string, string>} */
    const folderChoice = new Map();
    const folderRows = sum.folders.map((f) => {
      const name = `fold-${f.category}`;
      const keep = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name, checked: true }));
      const theirs = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name, disabled: f.state !== 'ok' }));
      const mine = /** @type {HTMLInputElement} */ (h('input', { type: 'radio', name }));
      const mineLabel = h('span', {});
      const mineRow = h('label', { class: 'row hidden' }, mine, mineLabel);
      const pick = h('button', { class: 'mini' }, 'Choose another…');
      pick.onclick = async () => {
        const got = await e6.shell.pickFolder(f.current || '');
        if (!got) return;
        mineRow.classList.remove('hidden'); mine.checked = true; mineLabel.textContent = ` Use ${got}`;
        folderChoice.set(f.category, got);
      };
      keep.onchange = () => folderChoice.delete(f.category);
      theirs.onchange = () => folderChoice.set(f.category, 'backup');
      mine.onchange = () => { const t = mineLabel.textContent.replace(/^\s*Use /, ''); if (t) folderChoice.set(f.category, t); };
      const why = f.state === 'network' ? 'a network folder (not checked)' : f.state === 'missing' ? 'which isn\'t on this computer' : 'which is on this computer too';
      return h('div', { class: 'fold-row' },
        h('div', {}, h('b', {}, `${f.category}: `), 'the backup uses ', h('code', {}, f.path), `, ${why}.`),
        h('label', { class: 'row' }, keep, ` Keep using ${f.current || 'the default folder'}`),
        f.state === 'ok' ? h('label', { class: 'row' }, theirs, ` Use ${f.path}`) : null,
        mineRow, h('div', { class: 'row' }, pick));
    });
    const keepAcct = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    const line = (/** @type {string} */ what, /** @type {number | null} */ n) => (n === null ? null : h('li', {}, `${what}: ${fmtNum(n)}`));
    const go = h('button', { class: 'accent' }, 'Restore');
    const paintMode = () => {
      replNote.classList.toggle('hidden', !repl.checked);
      go.textContent = repl.checked ? 'Replace everything' : 'Restore';
      go.classList.toggle('danger', repl.checked);
      go.classList.toggle('accent', !repl.checked);
    };
    merge.onchange = paintMode; repl.onchange = paintMode;
    go.onclick = async () => {
      go.disabled = true;
      try {
        await e6.backup.restore(sum.token, { mode: repl.checked ? 'replace' : 'merge', folders: Object.fromEntries(folderChoice), keepAccount: keepAcct.checked });
      } catch (e) { go.disabled = false; toast(`Couldn't restore: ${errText(e)}`, 'err', 9000); return; }
      Dialogs.close();
      await refreshAll();
      const undo = h('button', { class: 'toast-btn' }, 'Undo');
      undo.onclick = async () => { undo.disabled = true; await undoLast(); };
      toast(h('span', {}, 'Backup restored. You can undo this until you close the app. ', undo), 'ok', 15000);
    };
    Dialogs.show('Restore a backup', [
      h('div', { class: 'note' }, `${sum.file}, made ${when}${sum.version ? ` by version ${sum.version}` : ''}. It has:`),
      h('ul', { class: 'small' },
        line('settings', c.settings), line('follows', c.follows), line('saved searches', c.presets), line('searches in history', c.history),
        line('pools with a reading place', c.readerProgress), line('viewed posts', c.viewed), line('removed posts', c.removed),
        sum.includesKey ? h('li', {}, `the account ${sum.account || '(no username)'} and its API key`) : h('li', {}, 'no API key: yours stays as it is')),
      sum.autoSaveFollows ? h('div', { class: 'note' }, `${sum.autoSaveFollows} of its follows save new posts on their own (into your save folders).`) : null,
      sum.otherAccount ? h('div', { class: 'note warn' }, `This switches the e621 account from ${sum.otherAccount.from || 'none'} to ${sum.otherAccount.to || 'none'}. `,
        h('label', {}, keepAcct, ' Keep the account I\'m signed in with')) : null,
      h('label', { class: 'row' }, merge, ' Merge: add the backup\'s follows, searches and lists to yours. Settings you\'ve changed from the defaults stay; the backup fills in the rest.'),
      h('label', { class: 'row' }, repl, ' Replace: make everything the way it is in the backup'),
      replNote,
      sum.folders.length ? h('fieldset', {}, h('legend', {}, 'Save folders'), ...folderRows) : null,
      h('div', { class: 'note' }, 'Before restoring, the app backs up what\'s here now, so you can undo it until you close the app.'),
    ], [h('button', { onclick: cancel }, 'Cancel'), go], { wide: true });
  }

  async function undoLast() {
    try { await e6.backup.undo(); } catch (e) { toast(errText(e), 'err', 8000); return; }
    await refreshAll();
    toast('The restore was undone.', 'ok');
  }

  /** The Settings part.
   * @param {UiSettings} s @param {() => Promise<boolean>} saveFirst  saves the Settings dialog's edits */
  function settingsPart(s, saveFirst) {
    /** Saves Settings, then opens fn's dialog; its Cancel comes back to Settings. @param {() => unknown} fn */
    const fromHere = (fn) => async () => { if (!await saveFirst()) return; fromSettings = true; fn(); };
    const weekly = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: s.autoBackup }));
    const undoBtn = /** @type {HTMLButtonElement} */ (h('button', { disabled: true, title: 'Puts back what you had before the last restore. Only until you close the app.' }, 'Undo last restore'));
    undoBtn.onclick = async () => {
      if (!await saveFirst()) return;
      if (!await Dialogs.confirm('Undo the last restore?', 'Your other changes in Settings were saved first.', 'Undo restore')) { Dialogs.open('settings'); return; }
      undoLast();
    };
    const last = h('span', { class: 'small' });
    e6.backup.status().then((st) => {
      undoBtn.disabled = !st.canUndo;
      const d = st.lastAuto.match(/^auto-(\d{4})-(\d\d)-(\d\d)/);
      last.textContent = d ? `Last weekly backup: ${new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3])).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : s.autoBackup ? 'No weekly backup yet' : '';
    }).catch(() => { /* buttons stay as they are */ });
    const el = h('div', {},
      h('div', { class: 'note' }, 'Back up, Restore and Undo save your other changes here first, and happen right away.'),
      h('div', { class: 'row' },
        h('button', { onclick: fromHere(save) }, 'Back up…'),
        h('button', { onclick: fromHere(restore) }, 'Restore…'),
        undoBtn,
        h('button', { onclick: () => e6.backup.openFolder().catch((e) => toast(errText(e), 'err')) }, 'Open backups folder')),
      h('label', { class: 'row' }, weekly, ' Back up automatically every week (keeps the last 5, never includes your API key)'),
      h('div', { class: 'row' }, last));
    return { el, value: () => ({ autoBackup: weekly.checked }) };
  }

  return { save, restore, undoLast, settingsPart };
})();
