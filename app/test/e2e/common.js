'use strict';
// Shared by the end-to-end tests: the app folder, the Electron binary, and where tests
// write their profiles, libraries and screenshots (the OS temp folder unless
// F_E6_TCH_TEST_DIR says otherwise). Each test removes its own folder when it passes.
const path = require('path');
const os = require('os');
const fs = require('fs');

const APP = path.resolve(__dirname, '..', '..');
/** @type {string} */
const ELECTRON = require(path.join(APP, 'node_modules', 'electron'));
const OUT = process.env.F_E6_TCH_TEST_DIR || path.join(os.tmpdir(), 'f-e6-tch-tests');
fs.mkdirSync(OUT, { recursive: true });
// What's new would pop up over most tests (their profiles have no version yet); release07 checks it.
if (process.env.F_E6_TCH_NO_WHATS_NEW === undefined) process.env.F_E6_TCH_NO_WHATS_NEW = '1';

/**
 * Waits until the window's scripts have all run and the settings are in. #grid is in the
 * static page, so waiting for it alone can race the scripts on a slow machine.
 * @param {import('playwright-core').Page} win
 */
const ready = (win) => win.waitForFunction(() => typeof S !== 'undefined' && !!S.settings && typeof Searches !== 'undefined' && typeof Browse !== 'undefined', null, { timeout: 60000 });

module.exports = { APP, ELECTRON, OUT, ready };
