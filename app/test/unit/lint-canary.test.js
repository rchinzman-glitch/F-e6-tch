'use strict';
// The SDL lint plugin runs on an ESLint major it doesn't list (npm overrides), so check it still
// reports what it should: the canary file must fail on these four rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { ESLint } = require('eslint');

const APP = path.join(__dirname, '..', '..');

test('the security lint rules still fire (canary)', async () => {
  const eslint = new ESLint({ cwd: APP, ignore: false });
  const [res] = await eslint.lintFiles([path.join(APP, 'test', 'lint-canary', 'canary.js')]);
  const rules = new Set(res.messages.map((m) => m.ruleId));
  for (const id of ['no-eval', '@microsoft/sdl/no-inner-html', '@microsoft/sdl/no-electron-node-integration', '@microsoft/sdl/no-insecure-url']) {
    assert.ok(rules.has(id), `${id} didn't fire (got ${[...rules].join(', ') || 'nothing'})`);
  }
});
