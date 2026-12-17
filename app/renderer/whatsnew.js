'use strict';
// What's new: shown once on the first start after an update (never on a new install), with
// what changed and, for older parts of the app, a Show me that opens the guide there. Help
// opens over it, so closing the guide comes back here.

const WhatsNew = (() => {
  /** @typedef {{ text: string, guide?: string }} Item  guide: a section of the user guide */
  /** @type {Item[]} This version's changes. */
  const NOW = [
    { text: 'Settings has a list of its sections on the left: click one to jump there.', guide: 'settings-and-blacklist' },
    { text: 'Waits, cache time and cache size are picked from plain choices (1 s, 4 hours, 2 GB).', guide: 'settings-and-blacklist' },
    { text: 'The guide starts with "Your first five minutes", and Help has its own icon.', guide: 'your-first-five-minutes' },
    { text: 'Starting the app a second time brings its window forward instead of opening another.' },
    { text: 'The slideshow carries on after you save a post from it with S.', guide: 'slideshow' },
    { text: 'Pictures and videos are only downloaded from e621\'s own file server.' },
    { text: 'Linux: Compact uses only the current 7-Zip. If it says 7-Zip wasn\'t found, install the 7zip package (sudo apt install 7zip).', guide: 'compact' },
  ];
  /** @type {Item[]} Added since 0.2, for anyone coming from an older version. */
  const EARLIER = [
    { text: 'Slideshow of the selected posts or the whole grid (P)', guide: 'slideshow' },
    { text: 'Translation notes over the picture (N)', guide: 'translation-notes' },
    { text: 'Artist info: an artist\'s links and other names', guide: 'artist-info' },
    { text: 'Reverse search by file or by link', guide: 'reverse-search' },
    { text: 'Library stats', guide: 'library-stats' },
    { text: 'Check and repair saved folders', guide: 'check-and-repair' },
    { text: 'Export a pool as a comic archive (CBZ)', guide: 'export-as-cbz' },
    { text: 'Backup and restore of your settings and follows', guide: 'backup-and-restore' },
    { text: 'PIN lock', guide: 'pin-lock' },
    { text: 'Help, the user guide, offline (F1)', guide: 'your-first-five-minutes' },
  ];

  /** -1, 0 or 1, comparing dotted version numbers. @param {string} a @param {string} b */
  function compare(a, b) {
    const x = a.split('.').map(Number), y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1;
    return 0;
  }

  /** @param {Item} it */
  function row(it) {
    const at = it.guide;
    return h('li', {}, it.text, at ? ' ' : null, at ? h('button', { class: 'mini', onclick: () => Help.open(at) }, 'Show me') : null);
  }

  /** @param {string} version */
  function show(version) {
    const off = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox' }));
    Dialogs.show(`What's new in F-e6-tch ${version}`, [
      h('ul', { class: 'whatsnew' }, ...NOW.map(row)),
      h('details', {}, h('summary', {}, 'Also added since version 0.2'), h('ul', { class: 'whatsnew' }, ...EARLIER.map(row))),
      h('label', { class: 'row small' }, off, ' Don\'t show this after updates'),
    ], [h('button', { class: 'accent', onclick: () => Dialogs.close() }, 'Got it')], {
      onClose: () => {
        e6.settings.set({ lastVersion: version, ...(off.checked ? { whatsNewOff: true } : {}) }).then(applySettings).catch(() => { /* shown again next start */ });
      },
    });
  }

  /** Remembers this version without showing anything. @param {string} version */
  function remember(version) {
    e6.settings.set({ lastVersion: version }).then(applySettings).catch(() => { /* asked again next start */ });
  }

  /**
   * At start: a new install just remembers the version; after an update the window shows once.
   * Not while the "Sign in again" dialog is up (it shows at the next start instead).
   */
  async function check() {
    const info = await e6.app.info().catch(() => null);
    if (!info || info.noWhatsNew) return;
    const last = S.settings.lastVersion || '';
    if (S.settings.firstRun) { remember(info.version); return; }
    if (last && compare(last, info.version) >= 0) return;
    if (S.settings.whatsNewOff) { remember(info.version); return; }
    if (S.settings.keyReentry && !S.settings.hasApiKey) return;
    show(info.version);
  }

  /** From Help: this version's list, any time. */
  async function open() {
    const info = await e6.app.info().catch(() => null);
    if (info) show(info.version);
  }

  return { check, show, open };
})();
