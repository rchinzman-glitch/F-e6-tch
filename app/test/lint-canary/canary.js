'use strict';
// Lint canary: code the security rules must refuse. Kept out of `npm run lint` (see
// eslint.config.js); test/unit/lint-canary.test.js lints it and expects each rule below to fire,
// so a plugin that quietly stops working on this ESLint version is noticed.
/* global BrowserWindow, document, fetch */
eval('1 + 1');
document.body.innerHTML = '<b>x</b>';
new BrowserWindow({ webPreferences: { nodeIntegration: true } });
fetch('http://example.com/');
