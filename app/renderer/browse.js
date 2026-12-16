'use strict';
/* global e6, S, h, $, setSource, toast, prettyTag, Blacklist, loadMore, applySettings, errText */

// Browse mode: start from starter tags, show posts matching any tag in the tag mix
// (~a ~b ~c), and every N posts add one related tag. Drift sets how far down the
// related-tag list the new tag comes from (0 = closest, 100 = loosest), and above
// 65% the pick hops through a second tag's related list.

const Browse = (() => {
  const OK_CATS = new Set(['general', 'species', 'character', 'copyright']);
  const NO_MORE = 'No further related tags to add. Try more drift, or remove a broad tag.';
  const STOP = new Set(['simple_background', 'white_background', 'text', 'english_text', 'dialogue', 'signature', 'watermark', 'url', 'monochrome', 'sketch', 'digital_drawing_(artwork)', 'traditional_media_(artwork)', 'colored', 'border', 'greyscale', 'speech_bubble']);
  /**
   * @typedef {object} BrowseState
   * @property {boolean} active
   * @property {string[]} starters   the tags it started from (dropped last)
   * @property {string[]} pool       the tags searched now (any of them)
   * @property {Set<string>} used    every tag ever added, so none comes back
   * @property {string[]} log
   * @property {BrowseConfig} cfg
   * @property {number} since        posts shown since the last added tag
   * @property {number | null} cursor  oldest post id seen, for order "new"
   * @property {number} pageNo       page number, for order "score"
   * @property {boolean} drifting
   */
  /** @type {BrowseState} */
  const B = { active: false, starters: [], pool: [], used: new Set(), log: [], cfg: { every: 20, drift: 35, order: 'random', maxTags: 8 }, since: 0, cursor: null, pageNo: 1, drifting: false };

  /** @param {string[]} starters @param {BrowseConfig} cfg */
  function start(starters, cfg) {
    Object.assign(B, { active: true, starters: [...starters], pool: [...starters], used: new Set(starters), log: [], cfg: { ...cfg }, since: 0, cursor: null, pageNo: 1, drifting: false });
    // "On" and "any of" tags would narrow the mix (Browse builds its own "any of"); keep only exclusions.
    const aside = [...S.tagStates].filter(([, st]) => st !== 'ex');
    for (const [t] of aside) S.tagStates.delete(t);
    if (aside.some(([, st]) => st === 'any')) toast('Browse mode set your "any of" tags aside: it mixes tags its own way. They come back with Undo (Ctrl+Z).', '', 7000);
    B.log.push(`Start: ${starters.map(prettyTag).join(', ')}`);
    $('#driftPanel').classList.remove('hidden');
    setSource({ type: 'browse' }, { keepTags: true });
    render();
  }

  function stop() {
    B.active = false;
    $('#driftPanel').classList.add('hidden');
  }

  /** @returns {string[]} */
  function queryTokens() {
    const t = B.pool.length === 1 ? [B.pool[0]] : B.pool.map((x) => '~' + x);
    if (B.cfg.order === 'random') t.push('order:random');
    if (B.cfg.order === 'score') t.push('order:score');
    return t;
  }

  /** @returns {string | number | undefined} */
  function pageParam() {
    if (B.cfg.order === 'new') return B.cursor ? 'b' + B.cursor : undefined;
    if (B.cfg.order === 'score') return B.pageNo;
    return undefined;
  }

  /** @param {Post[]} batch */
  function onBatch(batch) {
    if (B.cfg.order === 'new' && batch.length) B.cursor = batch.reduce((m, p) => Math.min(m, p.id), Infinity);
    if (B.cfg.order === 'score') B.pageNo++;
  }

  /** @param {number} n */
  function onPostsShown(n) {
    if (!B.active) return;
    B.since += n;
    if (B.since >= B.cfg.every && !B.drifting) {
      B.since = 0;
      drift();
    }
    render();
  }

  // The pool ran out of posts in this order: widen it now.
  async function exhausted() { if (!(await drift(true))) S.done = true; }
  async function stuck() { S.emptyPages = 0; if (!(await drift(true))) S.done = true; }

  /** @param {number} n @param {number} d */
  function pickIndex(n, d) {
    const base = Math.round((d / 100) * (n - 1));
    const j = Math.max(1, Math.round(n * 0.1));
    return Math.max(0, Math.min(n - 1, base + Math.round((Math.random() * 2 - 1) * j)));
  }

  /**
   * Related tags of tag worth adding, most specific first.
   * @param {string} tag
   * @returns {Promise<string[]>}
   */
  async function candidatesFrom(tag) {
    const info = await e6.tags.info([tag], 0);
    const rel = (info[tag]?.related || []).map((r) => r.name);
    const blocked = Blacklist.singleTags(S.blRules);
    const cands = rel.filter((t) => t !== tag && !B.pool.includes(t) && !B.used.has(t) && !S.tagStates.has(t) && !blocked.has(t));
    if (!cands.length) return [];
    const ci = await e6.tags.info(cands, 0);
    for (const [n, i] of Object.entries(ci)) S.cats.set(n, i.category);
    // Rank by how specific the pairing is (co-occurrence over popularity), so very
    // common tags like male / solo / anthro don't crowd out the interesting ones.
    const weight = new Map((info[tag]?.related || []).map((r) => [r.name, r.weight]));
    return cands
      .filter((t) => OK_CATS.has(ci[t]?.category) && (ci[t]?.count || 0) >= 30 && (ci[t]?.count || 0) <= 1500000 && !STOP.has(t))
      .map((t) => ({ t, score: (weight.get(t) || 1) / Math.sqrt(ci[t].count) }))
      .sort((a, b) => b.score - a.score)
      .map((x) => x.t);
  }

  /** @param {boolean} [force] @returns {Promise<boolean>} true when a tag was added */
  async function drift(force = false) {
    if (!B.active || B.drifting) return false;
    B.drifting = true;
    render();
    try {
      const d = B.cfg.drift;
      // Higher drift leans on the newest tags, so the walk keeps moving outward.
      const order = [...B.pool].reverse();
      const sources = Math.random() * 100 < d ? order : [...B.pool].sort(() => Math.random() - 0.5);
      for (const src of sources) {
        const cands = await candidatesFrom(src);
        if (!cands.length) continue;
        let pick = cands[pickIndex(cands.length, d)];
        let via = null;
        if (d > 65) {
          const second = await candidatesFrom(pick).catch(() => /** @type {string[]} */ ([]));
          if (second.length) { via = pick; pick = second[pickIndex(second.length, d)]; }
        }
        B.pool.push(pick);
        B.used.add(pick);
        let dropped = null;
        if (B.pool.length > B.cfg.maxTags) {
          let i = B.pool.findIndex((t) => !B.starters.includes(t));
          if (i < 0 || i === B.pool.length - 1 || d >= 50) i = 0;
          dropped = B.pool.splice(i, 1)[0];
        }
        B.log.push(`+ ${prettyTag(pick)}  (from ${prettyTag(src)}${via ? ' via ' + prettyTag(via) : ''})${dropped ? `  − ${prettyTag(dropped)}` : ''}`);
        B.cursor = null; B.pageNo = 1;
        $('#queryText').textContent = queryTokens().join(' ');
        if (force) toast(`Browse widened: + ${prettyTag(pick)}`);
        return true;
      }
      if (B.log[B.log.length - 1] !== NO_MORE) B.log.push(NO_MORE);
      return false;
    } catch (e) {
      B.log.push('Couldn\'t add a tag: ' + errText(e));
      return false;
    } finally {
      B.drifting = false;
      render();
    }
  }

  function render() {
    const box = $('#driftPanel');
    if (!B.active) { box.classList.add('hidden'); return; }
    const left = Math.max(0, B.cfg.every - B.since);
    const slider = h('input', { type: 'range', min: 0, max: 100, value: B.cfg.drift, style: { flex: 1 } });
    const sv = h('span', {}, `${B.cfg.drift}%`);
    slider.oninput = () => { B.cfg.drift = Number(slider.value); sv.textContent = slider.value + '%'; };
    slider.onchange = () => e6.settings.set({ browse: { drift: B.cfg.drift } }).then(applySettings).catch(() => { /* kept for this session even if not saved */ });
    const log = h('div', { class: 'log' }, ...B.log.slice(-30).map((l) => h('div', {}, l)));
    box.replaceChildren(
      h('h4', {}, 'Browse mode'),
      h('div', {}, ...B.pool.map((t) => h('span', { class: 'chip' + (B.starters.includes(t) ? ' starter' : '') }, prettyTag(t),
        B.pool.length > 1 ? h('b', { title: 'Remove this tag from the mix', onclick: () => { B.pool = B.pool.filter((x) => x !== t); B.log.push(`− ${prettyTag(t)} (removed)`); B.cursor = null; B.pageNo = 1; $('#queryText').textContent = queryTokens().join(' '); render(); } }, '×') : null))),
      h('div', { class: 'small' }, B.drifting ? 'Adding a tag…' : `Next tag in ${left} post${left === 1 ? '' : 's'} · every ${B.cfg.every}`),
      h('div', { class: 'row' }, h('span', { class: 'small' }, 'Drift'), h('div', { class: 'slider-wrap' }, slider, h('div', { class: 'slider-ends' }, h('span', {}, 'Close'), h('span', {}, 'Loose'))), sv),
      h('div', { class: 'row' },
        h('button', { title: 'Add a related tag right away', onclick: () => { drift(true).then(() => loadMore()).catch((e) => toast(`Couldn't add a tag: ${errText(e)}`, 'err')); } }, 'Drift now'),
        h('button', { title: 'Stop browsing and go back to the latest posts', onclick: () => setSource({ type: 'latest' }) }, 'Stop')),
      log);
    log.scrollTop = log.scrollHeight;
  }

  /** @param {number} max */
  const pageSize = (max) => Math.min(max, Math.max(5, B.cfg.every || 20));

  return { start, stop, pageSize, queryTokens, pageParam, onBatch, onPostsShown, exhausted, stuck, wantsPaging: () => B.cfg.order !== 'random' };
})();
