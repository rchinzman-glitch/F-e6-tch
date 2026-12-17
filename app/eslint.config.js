'use strict';
// Lint rules: ESLint's recommended set plus prefer-const and eqeqeq.
// npm run lint checks everything; npm run typecheck runs the JSDoc type checks.
const js = require('@eslint/js');
const globals = require('globals');

const rules = {
  'prefer-const': 'error',
  eqeqeq: ['error', 'always'],
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
};

module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'tools/**', 'build/**', 'scripts/**'] },
  js.configs.recommended,
  {
    files: ['main/**/*.js', 'preload.js', 'eslint.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
    rules,
  },
  {
    // The window's scripts are plain <script> files sharing one global scope: names one
    // file defines are used by the others, so top-level "unused" names are expected.
    files: ['renderer/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, e6: 'readonly', Blacklist: 'writable', Dialogs: 'writable', Browse: 'writable', Follows: 'writable', Jobs: 'writable', Keys: 'writable', SHORTCUTS: 'writable', keyLabel: 'writable', CONTEXT_NAMES: 'writable', COMBO_RE: 'writable', Reader: 'writable', Tidy: 'writable', Searches: 'writable', TagCheck: 'writable', Viewed: 'writable', Actions: 'writable', Backup: 'writable', Slideshow: 'writable', PinLock: 'writable', Cbz: 'writable', Stats: 'writable', ArtistCard: 'writable', Notes: 'writable', Help: 'writable' },
    },
    rules: { ...rules, 'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none' }], 'no-redeclare': 'off' },
  },
  {
    // End-to-end tests: Node scripts whose page.evaluate() callbacks run in the window and
    // use its globals, so undefined names aren't checked here.
    files: ['test/**/*.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node, ...globals.browser } },
    rules: { ...rules, 'no-undef': 'off', 'no-unused-vars': 'off', 'no-empty': 'off', 'no-empty-pattern': 'off', eqeqeq: 'off', 'prefer-const': 'off' },
  },
];
