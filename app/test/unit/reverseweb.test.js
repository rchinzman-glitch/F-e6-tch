'use strict';
// Reverse search from links: which e621 links are read directly, and which addresses may be fetched.
require('./electron-stub');
const test = require('node:test');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const dns = require('dns');
const { parseE621, isPublic, publicLookup } = require('../../main/reverseweb');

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
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:0:10.0.0.1', '::ffff:0:a00:1', '64:ff9b::c0a8:1', '64:ff9b::192.168.0.1', '2002:c0a8:0101::1', 'localhost', '', 'example.com']) {
    assert.equal(isPublic(ip), false, ip);
  }
});

test('isPublic: NAT64 and mapped addresses in hex follow the address inside', () => {
  assert.equal(isPublic('64:ff9b::808:808'), true, '8.8.8.8 through NAT64');
  assert.equal(isPublic('::ffff:0:808:808'), true);
});

describe('publicLookup: the connection only gets public addresses', () => {
  const real = dns.lookup;
  /** @type {Record<string, Array<{ address: string, family: number }>>} */
  const names = {
    'inside.example': [{ address: '10.0.0.1', family: 4 }],
    'mixed.example': [{ address: '93.184.216.34', family: 4 }, { address: '192.168.1.5', family: 4 }],
    'public.example': [{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1::1', family: 6 }],
    'empty.example': [],
  };
  /** @type {unknown[]} what publicLookup asked dns for (asserted in the tests, not in the stub, so a failure can't hang) */
  const asked = [];
  before(() => { /** @type {any} */ (dns).lookup = (host, opts, cb) => { asked.push(opts.all); const l = names[host]; if (!l) return cb(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })); cb(null, l); }; });
  after(() => { dns.lookup = real; });
  const ask = (host, opts) => new Promise((resolve) => publicLookup(host, opts, (err, a, f) => resolve({ err, a, f })));

  it('refuses a name that points into a local network', async () => {
    const r = await ask('inside.example', {});
    assert.equal(r.err && r.err.code, 'E_PRIVATE');
  });
  it('refuses a name with public and private addresses mixed', async () => {
    assert.equal((await ask('mixed.example', {})).err?.code, 'E_PRIVATE');
    assert.equal((await ask('mixed.example', { all: true })).err?.code, 'E_PRIVATE');
  });
  it('refuses a name with no addresses', async () => {
    assert.equal((await ask('empty.example', {})).err?.code, 'E_PRIVATE');
  });
  it('passes a public name: the first address, or every one with all: true', async () => {
    const one = await ask('public.example', {});
    assert.equal(one.err, null);
    assert.equal(one.a, '93.184.216.34');
    assert.equal(one.f, 4);
    const all = await ask('public.example', { all: true });
    assert.equal(all.err, null);
    assert.deepEqual(all.a, names['public.example']);
  });
  it('passes on a lookup error as it is', async () => {
    assert.equal((await ask('nowhere.example', {})).err?.code, 'ENOTFOUND');
  });
  it('always asks dns for every address', () => {
    assert.ok(asked.length >= 7);
    assert.ok(asked.every((a) => a === true), JSON.stringify(asked));
  });
});
