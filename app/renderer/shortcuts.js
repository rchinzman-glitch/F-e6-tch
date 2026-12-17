'use strict';
// Every keyboard shortcut, with its default keys and where it works. renderer/keys.js
// runs them; the user guide's table is generated from this list (npm run docs:shortcuts).
//
// Contexts: global (everywhere), grid (the post grid), viewer, reader, slideshow. A key may
// be used once per context; global ones count in every context.

/** @type {ShortcutDef[]} */
const SHORTCUTS = [
  { id: 'help', label: 'Show keyboard shortcuts', keys: ['?'], contexts: ['global'] },
  { id: 'guide', label: 'Open the user guide (Help), at the open window\'s section', keys: ['F1'], contexts: ['global'], inField: true },
  { id: 'lock', label: 'Lock the app now (PIN lock)', keys: ['Ctrl+Shift+L'], contexts: ['global'], inField: true },
  { id: 'slideshow.start', label: 'Slideshow of the selected posts (2 or more), or of every post shown from the one in focus', keys: ['P'], contexts: ['grid', 'viewer'] },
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
  { id: 'search.undo', label: 'Undo the last change to the search', keys: ['Ctrl+Z'], contexts: ['grid'] },
  { id: 'search.redo', label: 'Redo', keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], contexts: ['grid'] },
  { id: 'grid.findTag', label: 'Go to "Add a tag"', keys: ['/'], contexts: ['grid'] },
  { id: 'grid.zoom', label: 'Zoom the post in focus (again to close)', keys: ['Z'], contexts: ['grid'] },

  { id: 'viewer.next', label: 'Next post', keys: ['ArrowRight', 'D'], contexts: ['viewer'] },
  { id: 'viewer.prev', label: 'Previous post', keys: ['ArrowLeft', 'A'], contexts: ['viewer'] },
  { id: 'viewer.select', label: 'Select or unselect this post', keys: ['Space'], contexts: ['viewer'] },
  { id: 'viewer.close', label: 'Close the viewer', keys: ['Escape'], contexts: ['viewer'] },
  { id: 'viewer.favorite', label: 'Favorite or unfavorite on e621 (signed in)', keys: ['F'], contexts: ['viewer'] },
  { id: 'viewer.voteUp', label: 'Vote up on e621 (again to take it back)', keys: ['+', '='], contexts: ['viewer'] },
  { id: 'viewer.voteDown', label: 'Vote down on e621 (again to take it back)', keys: ['-'], contexts: ['viewer'] },

  { id: 'slideshow.toggle', label: 'Pause or play', keys: ['Space'], contexts: ['slideshow'] },
  { id: 'slideshow.next', label: 'Next', keys: ['ArrowRight'], contexts: ['slideshow'] },
  { id: 'slideshow.prev', label: 'Previous', keys: ['ArrowLeft'], contexts: ['slideshow'] },
  { id: 'slideshow.save', label: 'Save this post', keys: ['S'], contexts: ['slideshow'] },
  { id: 'slideshow.favorite', label: 'Favorite on e621 (signed in)', keys: ['F'], contexts: ['slideshow'] },
  { id: 'slideshow.close', label: 'Close the slideshow', keys: ['Escape'], contexts: ['slideshow'] },

  { id: 'reader.right', label: 'Page to the right (the next page; right to left, the one before)', keys: ['ArrowRight'], contexts: ['reader'] },
  { id: 'reader.left', label: 'Page to the left (the page before; right to left, the next one)', keys: ['ArrowLeft'], contexts: ['reader'] },
  { id: 'reader.next', label: 'Down a screen, then the next page', keys: ['Space', 'PageDown'], contexts: ['reader'] },
  { id: 'reader.prev', label: 'Up a screen, then the page before', keys: ['Shift+Space', 'PageUp'], contexts: ['reader'] },
  { id: 'reader.first', label: 'First page', keys: ['Home'], contexts: ['reader'] },
  { id: 'reader.last', label: 'Last page', keys: ['End'], contexts: ['reader'] },
  { id: 'reader.fit', label: 'Fit page, fit width, or scroll', keys: ['M'], contexts: ['reader'] },
  { id: 'notes.toggle', label: 'Show or hide translation notes', keys: ['N'], contexts: ['viewer', 'reader'] },
  { id: 'reader.rtl', label: 'Reading direction', keys: ['R'], contexts: ['reader'] },
  { id: 'reader.close', label: 'Close the Reader (move the mouse to show its bar)', keys: ['Escape'], contexts: ['reader'] },
];

/** @type {Record<ShortcutContext, string>} */
const CONTEXT_NAMES = { global: 'Everywhere', grid: 'Post grid', viewer: 'Viewer', reader: 'Reader', slideshow: 'Slideshow' };

// A key combo as stored: Ctrl+, Alt+, Shift+ (in that order), then one key: a letter or
// digit, a symbol, F1-F24 or a named key. Keys outside this (other layouts' letters) can't be used.
const COMBO_RE = /^(Ctrl\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|[!-/:-@[-`{-~]|F([1-9]|1[0-9]|2[0-4])|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Enter|Escape|Space|Backspace|Delete|Insert)$/;

/** The names keys are shown with. */
const KEY_NAMES = { '-': '−', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', PageUp: 'Page Up', PageDown: 'Page Down' };

/** @param {string} combo e.g. Shift+ArrowLeft @returns {string} e.g. Shift+← */
function keyLabel(combo) {
  return combo.split('+').map((k) => (Object.hasOwn(KEY_NAMES, k) ? KEY_NAMES[/** @type {keyof typeof KEY_NAMES} */ (k)] : k)).join('+');
}

/* global module -- defined only when the docs script requires this file */
if (typeof module === 'object' && module) module.exports = { SHORTCUTS, CONTEXT_NAMES, COMBO_RE, keyLabel };
