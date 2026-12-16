'use strict';
// The blacklist for auto-saves, which run without the window: the window's own
// renderer/blacklist.js, so the two can't disagree.

/** @type {{ parse: (text: unknown) => BlacklistRule[], matches: (rules: BlacklistRule[], post: Post) => boolean }} */
const shared = require('../renderer/blacklist.js');

module.exports = { parse: shared.parse, matches: shared.matches };
