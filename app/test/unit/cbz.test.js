'use strict';
// CBZ export: the suggested file name and ComicInfo.xml.
require('./electron-stub');
const test = require('node:test');
const assert = require('node:assert/strict');
const cbz = require('../../main/cbz');

test('suggestName: a pool folder loses its number; unsafe characters go', () => {
  assert.equal(cbz.suggestName({ kind: 'folder', category: 'Pool', name: '1234 - My Comic' }), 'My Comic.cbz');
  assert.equal(cbz.suggestName({ kind: 'folder', category: 'Tag', name: 'wolf' }), 'wolf.cbz');
  assert.equal(cbz.suggestName({ kind: 'dir', dir: '/home/you/Comics/Part 2' }), 'Part 2.cbz');
  assert.equal(cbz.suggestName({ kind: 'posts', ids: [1], name: 'a/b:c*d?"e<f>g|h' }), 'a_b_c_d__e_f_g_h.cbz');
  assert.equal(cbz.suggestName({ kind: 'posts', ids: [1], name: 'trailing dots...  ' }), 'trailing dots.cbz');
  assert.equal(cbz.suggestName({ kind: 'posts', ids: [1] }), 'posts.cbz');
  assert.equal(cbz.suggestName({ kind: 'posts', ids: [1], name: '...' }), 'export.cbz');
  assert.equal(cbz.suggestName({ kind: 'posts', ids: [1], name: 'x'.repeat(300) }).length, 120 + 4, 'kept to 120 characters');
});

/** @returns {any} loose: only the fields comicInfo reads */
const post = (id, rating, cats, w = 800, h = 1200) => ({ id, rating, tags: Object.values(cats).flat(), tagsByCat: cats, width: w, height: h });

test('comicInfo: fields in the schema order, escaped, the strictest rating', async () => {
  /** @type {any[]} */
  const pages = [
    { post: post(11, 's', { artist: ['ann', 'conditional_dnp'], character: ['rex'], species: ['wolf'], general: ['snow'] }), bytes: 1000 },
    { post: post(12, 'q', { artist: ['bo & co'], general: ['<night>'] }), bytes: 2000.7 },
  ];
  const xml = await cbz.comicInfo({ name: 'Rex & "Friends"', poolId: 77, pages, summary: 'A [b]short[/b] story', rtl: true });
  const order = [...xml.matchAll(/^ {2}<(\w+)>/gm)].map((m) => m[1]);
  assert.deepEqual(order, ['Title', 'Series', 'Number', 'Summary', 'Writer', 'Penciller', 'Tags', 'Web', 'PageCount', 'Characters', 'Manga', 'AgeRating', 'Pages']);
  assert.match(xml, /<Title>Rex &#38; &#34;Friends&#34;<\/Title>/);
  assert.match(xml, /<Writer>ann, bo &#38; co<\/Writer>/, 'conditional_dnp is not an artist');
  assert.match(xml, /<Tags>wolf, snow, &#60;night&#62;<\/Tags>/);
  assert.match(xml, /<Web>https:\/\/e621\.net\/pools\/77<\/Web>/);
  assert.match(xml, /<PageCount>2<\/PageCount>/);
  assert.match(xml, /<Manga>YesAndRightToLeft<\/Manga>/);
  assert.match(xml, /<AgeRating>Mature 17\+<\/AgeRating>/);
  assert.match(xml, /<Summary>A short story<\/Summary>/, 'DText markup is taken out of the summary');
  assert.match(xml, /<Page Image="0" Type="FrontCover" ImageSize="1000" ImageWidth="800" ImageHeight="1200" \/>/);
  assert.match(xml, /<Page Image="1" ImageSize="2000" /);
});

test('comicInfo: without a pool links the first post; left to right has no Manga', async () => {
  /** @type {any[]} */
  const one = [{ post: post(5, 'e', { artist: ['a'] }), bytes: 1 }];
  const xml = await cbz.comicInfo({ name: 'x', poolId: null, pages: one, summary: '' });
  assert.match(xml, /<Web>https:\/\/e621\.net\/posts\/5<\/Web>/);
  assert.doesNotMatch(xml, /<Manga>|<Summary>/);
  assert.match(xml, /<AgeRating>Adults Only 18\+<\/AgeRating>/);
});
