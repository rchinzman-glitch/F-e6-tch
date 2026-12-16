'use strict';
/* global e6, S, h, $, toast, errText, applySettings, Dialogs, SHORTCUTS, keyLabel */

// The keyboard: one registry (renderer/shortcuts.js lists every shortcut), the user's own
// keys from Settings, the ? cheat sheet and the key recorder in Settings.
//
// Shortcuts never fire while a text field has focus (only those marked inField do), or
// while a dialog is open: dialogs handle their own Esc and Enter.

const Keys = (() => {
  /** @type {Map<string, (e: KeyboardEvent) => boolean | void>} action id -> handler; false means "not handled" */
  const handlers = new Map();
  /** @type {Array<() => ShortcutContext | null>} checked first to last; the first non-null wins */
  const contextFns = [];

  const CONTEXT_NAMES = { global: 'Everywhere', grid: 'Post grid', viewer: 'Viewer', reader: 'Reader', slideshow: 'Slideshow' };

  /**
   * The keys for an action: the user's own, else the defaults.
   * @param {ShortcutDef} def
   * @returns {string[]}
   */
  function keysOf(def) {
    const own = S.settings?.shortcuts?.[def.id];
    return Array.isArray(own) ? own : def.keys;
  }

  /**
   * A key press as a combo string: Ctrl+Alt+Shift+Key. Shift is left out for symbols it
   * produced (? rather than Shift+/).
   * @param {KeyboardEvent} e
   * @returns {string | null}
   */
  function comboOf(e) {
    let k = e.key;
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead', 'Unidentified'].includes(k)) return null;
    if (k === ' ') k = 'Space';
    const letter = /^[a-z]$/i.test(k);
    if (k.length === 1) k = k.toUpperCase();
    const shift = e.shiftKey && (letter || k.length > 1);
    return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${shift ? 'Shift+' : ''}${k}`;
  }

  /** The context keys go to now: the first registered context function that answers. */
  function context() {
    for (const fn of contextFns) { const c = fn(); if (c) return c; }
    return 'grid';
  }

  /** @param {ShortcutDef} def @param {ShortcutContext} ctx */
  const appliesIn = (def, ctx) => def.contexts.includes(ctx) || def.contexts.includes('global');

  /** @param {Element | null} el */
  const isTextField = (el) => !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el instanceof HTMLElement && el.isContentEditable) ||
    (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes(/** @type {HTMLInputElement} */ (el).type)));

  /** @param {KeyboardEvent} e */
  function onKey(e) {
    if (e.defaultPrevented || e.isComposing) return;
    const combo = comboOf(e);
    if (!combo) return;
    const inField = isTextField(document.activeElement);
    const dialogOpen = !$('#modal').classList.contains('hidden');
    const ctx = context();
    for (const def of SHORTCUTS) {
      if (!keysOf(def).includes(combo) || !appliesIn(def, ctx)) continue;
      if ((inField || dialogOpen) && !def.inField) continue;
      const fn = handlers.get(def.id);
      if (!fn) continue;
      if (fn(e) === false) continue;
      e.preventDefault();
      return;
    }
  }

  /**
   * Gives an action its handler.
   * @param {string} id
   * @param {(e: KeyboardEvent) => boolean | void} fn  return false to let the key through
   */
  function on(id, fn) {
    if (!SHORTCUTS.some((d) => d.id === id)) throw new Error(`No shortcut ${id}`);
    handlers.set(id, fn);
  }

  /** @param {() => ShortcutContext | null} fn */
  function addContext(fn) { contextFns.push(fn); }

  /**
   * Another action that already uses this combo where `id` works, if any.
   * @param {string} id
   * @param {string} combo
   * @param {Record<string, string[]>} [own]  the keys being edited
   * @returns {ShortcutDef | null}
   */
  function clash(id, combo, own = S.settings.shortcuts) {
    const def = SHORTCUTS.find((d) => d.id === id);
    if (!def) return null;
    return SHORTCUTS.find((o) => o.id !== id && (Array.isArray(own[o.id]) ? own[o.id] : o.keys).includes(combo) &&
      (o.contexts.includes('global') || def.contexts.includes('global') || o.contexts.some((c) => def.contexts.includes(c)))) || null;
  }

  /** The ? cheat sheet. */
  function cheatSheet() {
    /** @type {Kid[]} */
    const parts = [];
    for (const ctx of /** @type {ShortcutContext[]} */ (Object.keys(CONTEXT_NAMES))) {
      const defs = SHORTCUTS.filter((d) => d.contexts.includes(ctx));
      if (!defs.length) continue;
      parts.push(h('h3', {}, CONTEXT_NAMES[ctx]), h('table', { class: 'keys' }, ...defs.map((d) => h('tr', {},
        h('td', {}, ...(keysOf(d).length ? keysOf(d).flatMap((k, i) => [i ? ' or ' : '', h('kbd', {}, keyLabel(k))]) : [h('span', { class: 'small' }, 'none')])),
        h('td', {}, d.label)))));
    }
    Dialogs.show('Keyboard shortcuts', [h('div', { class: 'note' }, 'Change them under Settings → Shortcuts. They don\'t work while you\'re typing in a box.'), ...parts], [h('button', { class: 'accent', onclick: () => Dialogs.close() }, 'Close')], { wide: true });
  }

  /**
   * The Shortcuts part of Settings: each action with its keys, Change (records the next
   * key press), and Reset. Changes save straight away.
   * @returns {HTMLElement}
   */
  function settingsSection() {
    const box = h('div', { class: 'keys-edit' });
    /** @type {string | null} */
    let recording = null;

    /** @param {Record<string, string[]>} own */
    async function store(own) {
      try { applySettings(await e6.settings.set({ shortcuts: own })); }
      catch (e) { toast('Could not save the shortcut: ' + errText(e), 'err'); }
      draw();
    }

    function draw() {
      const own = S.settings.shortcuts;
      box.replaceChildren(...SHORTCUTS.map((d) => {
        const keys = keysOf(d);
        const changed = Array.isArray(own[d.id]);
        const rec = recording === d.id;
        const change = h('button', { title: 'Press the new key or combination next. Esc cancels.' }, rec ? 'Press a key…' : 'Change');
        change.onclick = () => { recording = rec ? null : d.id; draw(); };
        const reset = h('button', { disabled: !changed, title: 'Back to the default keys' }, 'Reset');
        reset.onclick = () => { const next = { ...own }; delete next[d.id]; store(next); };
        return h('div', { class: 'keys-row' + (rec ? ' rec' : '') },
          h('span', { class: 'keys-label' }, d.label, h('span', { class: 'small' }, ` (${d.contexts.map((c) => CONTEXT_NAMES[c]).join(', ')})`)),
          h('span', { class: 'keys-now' }, ...(keys.length ? keys.map((k) => h('kbd', {}, keyLabel(k))) : [h('span', { class: 'small' }, 'none')])),
          change, reset);
      }));
    }

    // While recording, the next key press is the new key (before anything else sees it).
    /** @param {KeyboardEvent} e */
    const capture = (e) => {
      if (!recording || !box.isConnected) return;
      const combo = comboOf(e);
      if (!combo) return;
      e.preventDefault(); e.stopPropagation();
      const id = recording;
      recording = null;
      if (combo === 'Escape') { draw(); return; }
      const other = clash(id, combo);
      if (other) { toast(`${keyLabel(combo)} is already "${other.label}". Change or reset that one first.`, 'err', 7000); draw(); return; }
      store({ ...S.settings.shortcuts, [id]: [combo] });
    };
    document.addEventListener('keydown', capture, true);
    // Stop listening once Settings closes.
    new MutationObserver((_m, obs) => { if (!box.isConnected) { document.removeEventListener('keydown', capture, true); obs.disconnect(); } }).observe(document.body, { childList: true, subtree: true });

    const resetAll = h('button', {}, 'Reset all shortcuts');
    resetAll.onclick = () => store({});
    draw();
    return h('div', {}, box, h('div', { class: 'row' }, resetAll));
  }

  function setup() {
    document.addEventListener('keydown', onKey);
    on('help', () => cheatSheet());
  }

  return { setup, on, addContext, comboOf, clash, keysOf, cheatSheet, settingsSection, context };
})();
