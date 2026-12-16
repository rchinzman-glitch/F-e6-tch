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

module.exports = { APP, ELECTRON, OUT };
