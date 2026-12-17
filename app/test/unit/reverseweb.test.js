'use strict';
// Reverse search from links: which e621 links are read directly, and which addresses may be fetched.
require('./electron-stub');
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseE621, isPublic } = require('../../main/reverseweb');

const MD5 = '0123456789abcdef0123456789abcdef';

test('parseE621: post pages, md5 searches and file links', () => {
  assert.deepEqual(parseE621('https://e621.net/posts/12345'), { postId: 12345 });
  assert.deepEqual(parseE621('https://www.e926.net/posts/7/?q=wolf'), { postId: 7 });
  assert.deepEqual(parseE621(`https://e621.net/posts?md5=${MD5.toUpperCase()}`), { md5: MD5 });
  assert.deepEqual(parseE621(`https://static1.e621.net/data/01/23/${MD5}.png`), { md5: MD5 });
  assert.deepEqual(parseE621(`https://static1.e621.net/data/sample/01/23/${MD5}.jpg`), { md5: MD5 });
});

test('parseE621: anything else is not an e621 link', () => {
  for (const u of ['https://e621.net/posts/0', 'https://e621.net/posts/abc', 'https://e621.net/pools/5', 'https://e621.net/posts?md5=xyz',
    `https://e621.net.evil.example/posts/5`, `https://evil.example/data/${MD5}.png`, 'ftp://e621.net/posts/5', 'javascript:alert(1)', 'not a url',
    `https://e621.net/posts/${'9'.repeat(20)}`]) {
    assert.equal(parseE621(u), null, u);
  }
});

test('isPublic: ordinary internet addresses', () => {
  for (const ip of ['8.8.8.8', '104.26.10.1', '2606:4700::6810:1', '::ffff:8.8.8.8']) assert.equal(isPublic(ip), true, ip);
});

test('isPublic: this computer, local networks and special ranges are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '198.18.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '2001:db8::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:0:10.0.0.1', '64:ff9b::192.168.0.1', '2002:c0a8:0101::1', 'localhost', '', 'example.com']) {
    assert.equal(isPublic(ip), false, ip);
  }
});
