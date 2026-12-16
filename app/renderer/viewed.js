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

  const mode = () => S.settings.viewedMode || 'dim';
  /** @param {number} id */
  const has = (id) => ids.has(id);
  /** Hidden from the grid now. @param {number} id */
  const hidden = (id) => mode() === 'hide' && ids.has(id) && !keep.has(id);
  /** Dimmed in the grid. @param {number} id */
  const dimmed = (id) => mode() === 'dim' && ids.has(id);

  /**
   * A post is on screen in the viewer or the Reader: viewed once it stays a second.
   * @param {number | null} id  null when nothing is shown
   */
  function watch(id) {
    clearTimeout(timer);
    watching = id || 0;
    if (!id) return;
    timer = setTimeout(() => {
      if (watching !== id) return;
      keep.add(id);
      if (ids.has(id)) { e6.viewed.mark([id]).catch(() => { /* kept next time */ }); return; }
      ids.add(id);
      e6.viewed.mark([id]).catch(() => { /* still dimmed this session */ });
      const c = S.cells.get(id);
      if (c) c.classList.toggle('viewed', dimmed(id));
    }, DWELL_MS);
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
    if (sel) sel.value = mode();
  }

  /** How many loaded posts Hide keeps out of the grid. @param {Post[]} posts */
  const hiddenCount = (posts) => (mode() === 'hide' ? posts.filter((p) => hidden(p.id)).length : 0);

  async function clearAll() {
    const n = await e6.viewed.clear();
    ids = new Set(); keep = new Set();
    renderGrid(); updateCounts();
    toast(`Forgot ${n} viewed post${n === 1 ? '' : 's'}.`, 'ok');
  }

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
    const count = h('span', { class: 'small' }, `${ids.size} remembered`);
    const el = h('div', {},
      h('div', { class: 'row' }, h('label', {}, 'Forget viewed posts after (days)'), days, h('span', { class: 'small' }, '1 to 365; 0 = never')),
      h('div', { class: 'row' }, count, h('button', { onclick: async () => { await clearAll(); count.textContent = '0 remembered'; } }, 'Forget all viewed posts')),
      h('div', { class: 'note' }, 'A post counts as viewed after a second in the viewer or the Reader. Choose Show, Dim or Hide above the grid.'));
    return { el, value: () => Number(days.value) };
  }

  /** After Settings: the "forget after" days may have dropped some. */
  async function refresh() {
    try { ids = new Set(await e6.viewed.list()); } catch { return; }
    renderGrid(); updateCounts();
  }

  return { setup, refresh, watch, newView, has, hidden, dimmed, hiddenCount, settingsRows, setMode };
})();
