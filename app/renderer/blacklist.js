'use strict';
// Blacklist in e621's syntax: one rule per line; a post is hidden when it matches
// every term on any line. Terms: tag, -tag, ~tag (any of), rating:s|q|e,
// score:<N / >N / <=N / >=N, id:N, type:jpg|png|gif|webm|mp4. Lines starting with # are notes.

const Blacklist = (() => {
  /**
   * @param {unknown} text
   * @returns {BlacklistRule[]}
   */
  function parse(text) {
    /** @type {BlacklistRule[]} */
    const rules = [];
    for (let line of String(text || '').split(/\r?\n/)) {
      line = line.trim().toLowerCase();
      if (!line || line.startsWith('#')) continue;
      /** @type {BlacklistRule} */
      const rule = { all: [], none: [], any: [] };
      for (const tok of line.split(/\s+/)) {
        if (tok.startsWith('-') && tok.length > 1) rule.none.push(tok.slice(1));
        else if (tok.startsWith('~') && tok.length > 1) rule.any.push(tok.slice(1));
        else rule.all.push(tok);
      }
      if (rule.all.length || rule.any.length || rule.none.length) rules.push(rule);
    }
    return rules;
  }

  /** @param {number} v @param {string} expr */
  function cmp(v, expr) {
    const m = String(expr).match(/^(<=|>=|<|>)?(-?\d+)$/);
    if (!m) return false;
    const n = Number(m[2]);
    switch (m[1]) { case '<': return v < n; case '>': return v > n; case '<=': return v <= n; case '>=': return v >= n; default: return v === n; }
  }

  /** @param {Post} post @param {Set<string>} tagSet @param {string} term */
  function has(post, tagSet, term) {
    const i = term.indexOf(':');
    if (i > 0) {
      const k = term.slice(0, i), v = term.slice(i + 1);
      if (k === 'rating') return post.rating === v[0];
      if (k === 'score') return cmp(post.score, v);
      if (k === 'id') return cmp(post.id, v);
      if (k === 'type') return post.ext === v;
      if (k === 'fav' || k === 'user' || k === 'pool') { /* fall through to tag match */ }
    }
    return tagSet.has(term);
  }

  // Each post's tags as a Set, built once. A WeakMap, so posts carry no extra fields and
  // entries go away with the posts.
  /** @type {WeakMap<Post, Set<string>>} */
  const tagSets = new WeakMap();
  /** @param {Post} post */
  function tagSetOf(post) {
    let s = tagSets.get(post);
    if (!s) { s = new Set(post.tags); tagSets.set(post, s); }
    return s;
  }

  /** @param {BlacklistRule[]} rules @param {Post} post */
  function matches(rules, post) {
    if (!rules.length) return false;
    const tagSet = tagSetOf(post);
    return rules.some((r) =>
      r.all.every((t) => has(post, tagSet, t)) &&
      !r.none.some((t) => has(post, tagSet, t)) &&
      (!r.any.length || r.any.some((t) => has(post, tagSet, t))));
  }

  // Single-tag lines, used to keep browse-mode drift away from blacklisted tags.
  /** @param {BlacklistRule[]} rules @returns {Set<string>} */
  function singleTags(rules) {
    return new Set(rules.filter((r) => r.all.length === 1 && !r.none.length && !r.any.length && !r.all[0].includes(':')).map((r) => r.all[0]));
  }

  return { parse, matches, singleTags, tagSetOf };
})();

// The main process uses the same rules for auto-saves (main/follows.js).
/* global module -- defined only when main/blacklist.js requires this file */
if (typeof module === 'object' && module) module.exports = Blacklist;
