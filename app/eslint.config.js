'use strict';
// Lint rules: ESLint's recommended set plus prefer-const and eqeqeq, and Microsoft's SDL
// rules (common, node, electron): see docs/review/security.md.
// The SDL plugin is pinned to 1.1.0 and, through "overrides" in package.json, allowed onto
// ESLint 10 although it lists ESLint ^9 as its peer. test/unit/lint-canary.test.js checks its
// rules still fire. Drop the override (and loosen the pin) once a release lists ESLint 10.
// npm run lint checks everything; npm run typecheck runs the JSDoc type checks.
const js = require('@eslint/js');
const globals = require('globals');
const sdl = require('@microsoft/eslint-plugin-sdl');

const rules = {
  'prefer-const': 'error',
  eqeqeq: ['error', 'always'],
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
};

module.exports = [
  // test/lint-canary holds code the rules must refuse: linted only by test/unit/lint-canary.test.js.
  { ignores: ['node_modules/**', 'dist/**', 'tools/**', 'build/**', 'scripts/**', 'test/lint-canary/**'] },
  js.configs.recommended,
  ...sdl.configs.common,
  ...sdl.configs.node,
  ...sdl.configs.electron,
  {
    files: ['main/**/*.js', 'preload.js', 'eslint.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
    rules,
  },
  {
    // The tests use http:// links on purpose: to check they're refused.
    files: ['test/**/*.js'],
    ignores: ['test/lint-canary/**'],
    rules: { '@microsoft/sdl/no-insecure-url': 'off' },
  },
  {
    // The window's scripts are plain <script> files sharing one global scope: names one
    // file defines are used by the others, so top-level "unused" names are expected.
    files: ['renderer/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        ...globals.browser,
        // Every name one window script defines and the others use (they share one scope).
        e6: 'readonly', '$': 'writable', '$$': 'writable', Actions: 'writable', applyAppearance: 'writable',
        applySettings: 'writable', ArtistCard: 'writable', Backup: 'writable', Blacklist: 'writable',
        Browse: 'writable', catOf: 'writable', Cbz: 'writable', closeViewer: 'writable',
        COMBO_RE: 'writable', CONTEXT_NAMES: 'writable', currentPost: 'writable', Dialogs: 'writable',
        errText: 'writable', fmtBytes: 'writable', fmtNum: 'writable', Follows: 'writable',
        fullOf: 'writable', h: 'writable', Help: 'writable', isClientSource: 'writable',
        isHidden: 'writable', isVideo: 'writable', Jobs: 'writable', keyLabel: 'writable', Keys: 'writable', labelFor: 'writable',
        loadMore: 'writable', media: 'writable', Notes: 'writable', openViewer: 'writable',
        parseToken: 'writable', PinLock: 'writable', prettyTag: 'writable', queryString: 'writable',
        Reader: 'writable', refreshLibraryCount: 'writable', reload: 'writable', renderGrid: 'writable',
        renderSidebar: 'writable', renderViewer: 'writable', repaint: 'writable', resolveCats: 'writable',
        S: 'writable', sameSearchKey: 'writable', sampleOf: 'writable', Searches: 'writable',
        setSource: 'writable', SHORTCUTS: 'writable', Slideshow: 'writable', stateTokens: 'writable',
        Stats: 'writable', TagCheck: 'writable', thumbOf: 'writable', Tidy: 'writable', toast: 'writable',
        tokenOf: 'writable', updateCounts: 'writable', Viewed: 'writable', WhatsNew: 'writable', visiblePosts: 'writable',
      },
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
