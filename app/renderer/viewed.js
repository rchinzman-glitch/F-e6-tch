'use strict';
/* global e6, S, h, $, toast, errText, applySettings, renderGrid, updateCounts */

// Viewed posts: a post shown for a second or more in the viewer or the Reader counts as
// viewed. The grid can show them as usual, dim them (the default), or hide them. Hidden
// ones you view in this view stay until you leave it, so the grid doesn't jump.

const Viewed = (() => {
  const DWELL_MS = 1000;
  /** @type {Set<number>} */
  let ids = new Set();
  /** Viewed while this view is open: not hidden until it changes. @type {Set<number>} */
  let keep = new Set();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  let watching = 0;

  /** The chosen mode. Keeping no list: everything shows as usual. */
  const chosen = () => (S.settings.viewedKeep === false ? 'show' : S.settings.viewedMode || 'dim');
  /** As applied here: a pool's grid dims instead of hiding, so its pages stay in order. */
  const mode = () => (chosen() === 'hide' && S.source.type === 'pool' ? 'dim' : chosen());
  /** @param {number} id */
  const has = (id) => ids.has(id);
  /** Hidden from the grid now. @param {number} id */
  const hidden = (id) => mode() === 'hide' && ids.has(id) && !keep.has(id);
  /** Dimmed in the grid; in Hide, the ones that go when you leave this view. @param {number} id */
  const dimmed = (id) => ids.has(id) && (mode() === 'dim' || (mode() === 'hide' && keep.has(id)));

  /**
   * A post is on screen in the viewer or the Reader: viewed once it stays a second.
   * @param {number | null} id  null when nothing is shown
   */
  function watch(id) {
    clearTimeout(timer);
    watching = id || 0;
    if (!id || S.settings.viewedKeep === false) return;
    timer = setTimeout(() => {
      if (watching !== id) return;
      keep.add(id);
      if (ids.has(id)) { e6.viewed.mark([id]).catch(() => { /* kept next time */ }); return; }
      ids.add(id);
      e6.viewed.mark([id]).catch(() => { /* still dimmed this session */ });
      const c = S.cells.get(id);
      if (c) c.classList.toggle('viewed', dimmed(id));
      if (mode() === 'dim' && !S.settings.viewedHintShown) firstHint();
    }, DWELL_MS);
  }

  /** Once: what the faded thumbnails are, with a way to turn it off. */
  function firstHint() {
    S.settings.viewedHintShown = true;
    e6.settings.set({ viewedHintShown: true }).catch(() => { /* shown again next time */ });
    const off = h('button', { class: 'toast-btn' }, 'Turn off');
    off.onclick = () => { off.disabled = true; setMode('show'); };
    toast(h('span', {}, 'Posts you\'ve looked at are now faded in the grid. Change this with "Viewed" above the grid. ', off), '', 12000);
  }

  /** The view changed: posts viewed in the last one may hide now. */
  function newView() { keep = new Set(); }

  /** @param {'show' | 'dim' | 'hide'} m */
  async function setMode(m) {
    try { applySettings(await e6.settings.set({ viewedMode: m })); } catch (e) { toast(errText(e), 'err'); return; }
    keep = new Set();
    paintPicker();
    renderGrid(); updateCounts();
  }

  function paintPicker() {
    const sel = /** @type {HTMLSelectElement | null} */ ($('#viewedMode'));
    if (!sel) return;
    sel.value = chosen();
    sel.disabled = S.settings.viewedKeep === false;
    sel.title = sel.disabled ? 'Turned off in Settings → Viewed posts' : '';
  }

  /** How many loaded posts Hide keeps out of the grid. @param {Post[]} posts */
  const hiddenCount = (posts) => (mode() === 'hide' ? posts.filter((p) => hidden(p.id)).length : 0);

  /** Forgets them all, with Undo. @returns {Promise<void>} */
  async function clearAll() {
    /** @type {number} */
    let n;
    try { n = await e6.viewed.clear(); } catch (e) { toast(errText(e), 'err'); return; }
    ids = new Set(); keep = new Set();
    renderGrid(); updateCounts();
    const undo = h('button', { class: 'toast-btn' }, 'Undo');
    undo.onclick = async () => {
      undo.disabled = true;
      try { await e6.viewed.undoClear(); } catch (e) { toast(errText(e), 'err'); return; }
      await refresh();
      for (const f of onUndo) f();
      toast('Viewed posts are back.', 'ok');
    };
    toast(h('span', {}, `Forgot ${n} viewed post${n === 1 ? '' : 's'}. `, undo), 'ok', 10000);
  }
  /** Settings' count, while it's open. @type {Set<() => void>} */
  const onUndo = new Set();

  async function setup() {
    try { ids = new Set(await e6.viewed.list()); } catch { /* none */ }
    const sel = $('#viewedMode');
    sel.addEventListener('change', () => setMode(/** @type {'show' | 'dim' | 'hide'} */ (/** @type {HTMLSelectElement} */ (sel).value)));
    paintPicker();
    renderGrid(); updateCounts();
  }

  /** The settings part. @param {UiSettings} s */
  function settingsRows(s) {
    const days = /** @type {HTMLInputElement} */ (h('input', { type: 'number', value: s.viewedForgetDays, min: 0, max: 365, style: { width: '90px', flex: '0 0 auto' } }));
    const keepBox = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: s.viewedKeep !== false }));
    const count = h('span', { class: 'small' }, `${ids.size} remembered`);
    const recount = () => { count.textContent = `${ids.size} remembered`; };
    onUndo.clear(); onUndo.add(recount);
    const el = h('div', {},
      h('label', { class: 'row' }, keepBox, 'Keep a list of posts I\'ve viewed (for Dim and Hide)'),
      h('div', { class: 'row' }, h('label', {}, 'Forget viewed posts after (days)'), days, h('span', { class: 'small' }, '1 to 365; 0 = never')),
      h('div', { class: 'row' }, count, h('button', { onclick: async () => { await clearAll(); recount(); } }, 'Forget all viewed posts')),
      h('div', { class: 'note' }, 'A post counts as viewed after a second in the viewer or the Reader. Choose Show, Dim or Hide above the grid. With the list off, nothing new is added and the grid shows everything; Forget all clears what\'s kept.'));
    return { el, value: () => Number(days.value), keep: () => keepBox.checked };
  }

  /** After Settings: the "forget after" days may have dropped some. */
  async function refresh() {
    try { ids = new Set(await e6.viewed.list()); } catch { return; }
    paintPicker();
    renderGrid(); updateCounts();
  }

  return { mode, setup, refresh, watch, newView, has, hidden, dimmed, hiddenCount, settingsRows, setMode };
})();
