'use strict';
// Every keyboard shortcut, with its default keys and where it works. renderer/keys.js
// runs them; the user guide's table is generated from this list (npm run docs:shortcuts).
//
// Contexts: global (everywhere), grid (the post grid), viewer, reader, slideshow. A key may
// be used once per context; global ones count in every context.

/** @type {ShortcutDef[]} */
const SHORTCUTS = [
  { id: 'help', label: 'Show keyboard shortcuts', keys: ['?'], contexts: ['global'] },
  { id: 'save', label: 'Save (the selection, or the post in focus)', keys: ['S'], contexts: ['grid', 'viewer'] },

  { id: 'grid.left', label: 'Move left', keys: ['ArrowLeft'], contexts: ['grid'] },
  { id: 'grid.right', label: 'Move right', keys: ['ArrowRight'], contexts: ['grid'] },
  { id: 'grid.up', label: 'Move up', keys: ['ArrowUp'], contexts: ['grid'] },
  { id: 'grid.down', label: 'Move down', keys: ['ArrowDown'], contexts: ['grid'] },
  { id: 'grid.extendLeft', label: 'Extend the selection left', keys: ['Shift+ArrowLeft'], contexts: ['grid'] },
  { id: 'grid.extendRight', label: 'Extend the selection right', keys: ['Shift+ArrowRight'], contexts: ['grid'] },
  { id: 'grid.extendUp', label: 'Extend the selection up', keys: ['Shift+ArrowUp'], contexts: ['grid'] },
  { id: 'grid.extendDown', label: 'Extend the selection down', keys: ['Shift+ArrowDown'], contexts: ['grid'] },
  { id: 'grid.first', label: 'First post', keys: ['Home'], contexts: ['grid'] },
  { id: 'grid.last', label: 'Last post loaded', keys: ['End'], contexts: ['grid'] },
  { id: 'grid.pageUp', label: 'Up a screen', keys: ['PageUp'], contexts: ['grid'] },
  { id: 'grid.pageDown', label: 'Down a screen', keys: ['PageDown'], contexts: ['grid'] },
  { id: 'grid.open', label: 'Open the post in focus', keys: ['Enter'], contexts: ['grid'] },
  { id: 'grid.toggle', label: 'Select or unselect the post in focus', keys: ['Space'], contexts: ['grid'] },
  { id: 'grid.clear', label: 'Clear the selection', keys: ['Escape'], contexts: ['grid'] },
  { id: 'grid.findTag', label: 'Go to "Add a tag"', keys: ['/'], contexts: ['grid'] },

  { id: 'viewer.next', label: 'Next post', keys: ['ArrowRight', 'D'], contexts: ['viewer'] },
  { id: 'viewer.prev', label: 'Previous post', keys: ['ArrowLeft', 'A'], contexts: ['viewer'] },
  { id: 'viewer.select', label: 'Select or unselect this post', keys: ['Space'], contexts: ['viewer'] },
  { id: 'viewer.close', label: 'Close the viewer', keys: ['Escape'], contexts: ['viewer'] },
];

/** The names keys are shown with. */
const KEY_NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', PageUp: 'Page Up', PageDown: 'Page Down' };

/** @param {string} combo e.g. Shift+ArrowLeft @returns {string} e.g. Shift+← */
function keyLabel(combo) {
  return combo.split('+').map((k) => (Object.hasOwn(KEY_NAMES, k) ? KEY_NAMES[/** @type {keyof typeof KEY_NAMES} */ (k)] : k)).join('+');
}

/* global module -- defined only when the docs script requires this file */
if (typeof module === 'object' && module) module.exports = { SHORTCUTS, keyLabel };
