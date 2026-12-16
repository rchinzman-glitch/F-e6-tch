'use strict';
// The blacklist for auto-saves, which run without the window. Same rules as
// renderer/blacklist.js (e621's syntax): a post is skipped when it matches every term on
// any line. Keep the two in step.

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
  }
  return tagSet.has(term);
}

/** @param {BlacklistRule[]} rules @param {Post} post */
function matches(rules, post) {
  if (!rules.length) return false;
  const tagSet = new Set(post.tags);
  return rules.some((r) =>
    r.all.every((t) => has(post, tagSet, t)) &&
    !r.none.some((t) => has(post, tagSet, t)) &&
    (!r.any.length || r.any.some((t) => has(post, tagSet, t))));
}

module.exports = { parse, matches };
