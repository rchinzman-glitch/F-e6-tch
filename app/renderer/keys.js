'use strict';
/* global e6, S, h, $, $$, toast, errText, applySettings, Dialogs, SHORTCUTS, CONTEXT_NAMES, COMBO_RE, keyLabel */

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

  /** Boxes that use the keys themselves (a slider's arrows too). @param {Element | null} el */
  const isTextField = (el) => !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el instanceof HTMLElement && el.isContentEditable) ||
    (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(/** @type {HTMLInputElement} */ (el).type)));

  /** Enter and Space press a focused button, link or tick box: leave them to it. @param {Element | null} el */
  const isControl = (el) => !!el && el !== document.body && !!el.closest('button, a[href], input, summary, [role="button"]');

  /** @param {KeyboardEvent} e */
  function onKey(e) {
    if (e.defaultPrevented || e.isComposing) return;
    if (document.body.classList.contains('locked')) return; // the lock screen handles its own keys
    const combo = comboOf(e);
    if (!combo) return;
    const inField = isTextField(document.activeElement);
    const dialogOpen = !$('#modal').classList.contains('hidden');
    const ctx = context();
    for (const def of SHORTCUTS) {
      if (!keysOf(def).includes(combo) || !appliesIn(def, ctx)) continue;
      if ((inField || dialogOpen) && !def.inField) continue;
      if ((combo === 'Enter' || combo === 'Space') && isControl(document.activeElement)) continue;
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
    const guide = SHORTCUTS.find((d) => d.id === 'guide');
    const f1 = guide && keysOf(guide).length ? ` ${keysText(keysOf(guide))} opens the user guide.` : '';
    Dialogs.show('Keyboard shortcuts', [h('div', { class: 'note' }, 'Change them under Settings → Shortcuts. They don\'t work while you\'re typing in a box.' + f1), ...parts], [h('button', { class: 'accent', onclick: () => Dialogs.close() }, 'Close')], { wide: true });
  }

  /** @param {string[]} keys */
  const keysText = (keys) => keys.map(keyLabel).join(' or ');

  /** Fills the key in each button tooltip marked data-key (the action) and data-tip (the text). */
  function refreshTooltips() {
    for (const el of $$('[data-key]')) {
      const def = SHORTCUTS.find((d) => d.id === el.dataset.key);
      if (!def) continue;
      const keys = keysOf(def);
      el.title = (el.dataset.tip || '') + (keys.length ? ` (${keysText(keys)})` : '');
    }
  }

  /**
   * The Shortcuts part of Settings: each action with its keys, Change (records the next
   * key press), Remove and Reset. Changes save straight away.
   * @returns {{ el: HTMLElement, dispose: () => void }}
   */
  function settingsSection() {
    const box = h('div', { class: 'keys-edit' });
    /** @type {string | null} */
    let recording = null;

    /** @param {Record<string, string[]>} own */
    async function store(own) {
      try { applySettings(await e6.settings.set({ shortcuts: own })); refreshTooltips(); }
      catch (e) { toast('Couldn\'t save the shortcut: ' + errText(e), 'err'); }
      draw();
    }

    function draw() {
      const own = S.settings.shortcuts;
      box.replaceChildren(...SHORTCUTS.map((d) => {
        const keys = keysOf(d);
        const changed = Array.isArray(own[d.id]);
        const rec = recording === d.id;
        const change = h('button', { title: keys.length ? `Press the new key next; it replaces ${keysText(keys)}. Esc cancels.` : 'Press the new key next. Esc cancels.' }, rec ? 'Press a key…' : 'Change');
        change.onclick = () => { recording = rec ? null : d.id; draw(); };
        const remove = h('button', { disabled: !keys.length, title: 'No key for this (frees the key for something else)' }, 'Remove');
        remove.onclick = () => store({ ...own, [d.id]: [] });
        const reset = h('button', { disabled: !changed, title: `Back to the default: ${keysText(d.keys) || 'none'}` }, 'Reset');
        reset.onclick = () => { const next = { ...own }; delete next[d.id]; store(next); };
        return h('div', { class: 'keys-row' + (rec ? ' rec' : ''), 'data-id': d.id },
          h('span', { class: 'keys-label' }, d.label, h('span', { class: 'small' }, ` (${d.contexts.map((c) => CONTEXT_NAMES[c]).join(', ')})`)),
          h('span', { class: 'keys-now' }, ...(keys.length ? keys.map((k) => h('kbd', {}, keyLabel(k))) : [h('span', { class: 'small' }, 'none')])),
          change, remove, reset);
      }));
    }

    const stopRecording = () => { if (recording) { recording = null; draw(); } };

    // While recording, the next key press is the new key (before anything else sees it).
    /** @param {KeyboardEvent} e */
    const capture = (e) => {
      if (!recording) return;
      // Tab moves on through Settings: stop recording rather than bind it.
      if (e.key === 'Tab') { stopRecording(); return; }
      const combo = comboOf(e);
      if (!combo) return;
      e.preventDefault(); e.stopPropagation();
      const id = recording;
      recording = null;
      if (combo === 'Escape') { draw(); return; }
      if (!COMBO_RE.test(combo)) { toast(`${combo} can't be used for a shortcut. Try a letter, digit, symbol, F-key or arrow.`, 'err', 7000); draw(); return; }
      const other = clash(id, combo);
      if (other) {
        const take = h('button', { class: 'toast-btn' }, 'Use it here instead');
        take.onclick = () => {
          take.disabled = true;
          const own = S.settings.shortcuts;
          const theirs = (Array.isArray(own[other.id]) ? own[other.id] : other.keys).filter((k) => k !== combo);
          store({ ...own, [other.id]: theirs, [id]: [combo] });
        };
        toast(h('span', {}, `${keyLabel(combo)} is already "${other.label}". `, take), 'err', 9000);
        draw();
        return;
      }
      store({ ...S.settings.shortcuts, [id]: [combo] });
    };
    /** A click anywhere but the row being recorded stops recording. @param {MouseEvent} e */
    const outside = (e) => {
      if (!recording) return;
      const row = e.target instanceof Element ? e.target.closest('.keys-row') : null;
      if (!row || /** @type {HTMLElement} */ (row).dataset.id !== recording) stopRecording();
    };
    document.addEventListener('keydown', capture, true);
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('blur', stopRecording);
    const dispose = () => {
      document.removeEventListener('keydown', capture, true);
      document.removeEventListener('mousedown', outside, true);
      window.removeEventListener('blur', stopRecording);
    };

    const resetAll = h('button', {}, 'Reset all shortcuts');
    resetAll.onclick = () => store({});
    draw();
    return { el: h('div', {}, box, h('div', { class: 'row' }, resetAll)), dispose };
  }

  function setup() {
    document.addEventListener('keydown', onKey);
    on('help', () => cheatSheet());
    refreshTooltips();
  }

  return { setup, on, addContext, comboOf, clash, keysOf, cheatSheet, settingsSection, refreshTooltips, context };
})();
