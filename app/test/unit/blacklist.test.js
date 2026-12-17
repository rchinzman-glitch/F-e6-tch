'use strict';
// The blacklist rules (renderer/blacklist.js, shared with the main process for auto-saves).
const test = require('node:test');
const assert = require('node:assert/strict');
const Blacklist = require('../../renderer/blacklist.js');

const post = (o = {}) => ({ id: 100, rating: 's', score: 10, ext: 'png', tags: ['wolf', 'snow', 'solo'], ...o });
const hit = (text, p) => Blacklist.matches(Blacklist.parse(text), p);

test('parse: one rule per line; notes and blank lines skipped; lower case', () => {
  const r = Blacklist.parse('# a note\n\nWolf -Snow ~cat ~dog\r\n  gore  ');
  assert.deepEqual(r, [{ all: ['wolf'], none: ['snow'], any: ['cat', 'dog'] }, { all: ['gore'], none: [], any: [] }]);
  assert.deepEqual(Blacklist.parse(null), []);
  assert.deepEqual(Blacklist.parse('- ~'), [{ all: ['-', '~'], none: [], any: [] }], 'a lone - or ~ is a plain term');
});

test('a line hides a post only when every term matches', () => {
  assert.equal(hit('wolf snow', post()), true);
  assert.equal(hit('wolf cat', post()), false);
  assert.equal(hit('cat\nsolo', post()), true, 'any line is enough');
  assert.equal(hit('', post()), false);
});

test('-tag excludes, ~tag needs one of them', () => {
  assert.equal(hit('wolf -snow', post()), false);
  assert.equal(hit('wolf -cat', post()), true);
  assert.equal(hit('~cat ~snow', post()), true);
  assert.equal(hit('~cat ~dog', post()), false);
  assert.equal(hit('wolf ~cat ~dog', post()), false, '~ terms still need one match next to plain terms');
});

test('rating, score, id and type terms', () => {
  assert.equal(hit('rating:s', post()), true);
  assert.equal(hit('rating:safe', post()), true, 'the first letter counts');
  assert.equal(hit('rating:e', post()), false);
  assert.equal(hit('score:<0', post({ score: -3 })), true);
  assert.equal(hit('score:<0', post()), false);
  assert.equal(hit('score:>=10', post()), true);
  assert.equal(hit('score:<=9', post()), false);
  assert.equal(hit('score:10', post()), true);
  assert.equal(hit('score:abc', post()), false, 'a score that is not a number never matches');
  assert.equal(hit('id:100', post()), true);
  assert.equal(hit('id:>100', post()), false);
  assert.equal(hit('type:png', post()), true);
  assert.equal(hit('type:webm', post()), false);
  assert.equal(hit('wolf -rating:e', post()), true);
});

test('singleTags: only one plain tag per line', () => {
  const s = Blacklist.singleTags(Blacklist.parse('gore\nwolf snow\nrating:e\n-cat\n~a ~b\nscat'));
  assert.deepEqual([...s].sort(), ['gore', 'scat']);
});

test('the main process uses the same rules', () => {
  const main = require('../../main/blacklist.js');
  assert.equal(main.parse, Blacklist.parse);
  assert.equal(main.matches, Blacklist.matches);
});
