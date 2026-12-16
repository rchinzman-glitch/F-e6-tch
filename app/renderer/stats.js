'use strict';
/* global e6, S, h, toast, errText, fmtBytes, Dialogs, setSource */

// Library → Stats: totals, the biggest folders, what Compact saved and might still save, and
// charts of the most saved artists, species, characters, copyrights and tags, ratings, file
// types and saves per month. Worked out offline; a click on a bar shows those posts.

const Stats = (() => {
  const SVG = 'http://www.w3.org/2000/svg';
  /** @param {string} tag @param {Record<string, string | number>} [attrs] @param {Array<Node | string>} kids */
  const s = (tag, attrs = {}, ...kids) => {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    for (const k of kids) el.append(k);
    return el;
  };
  const RATING = /** @type {Record<string, string>} */ ({ s: 'Safe', q: 'Questionable', e: 'Explicit' });
  const num = (/** @type {number} */ n) => n.toLocaleString();

  /** Shows Library with one tag on. @param {string} tag */
  function showTag(tag) {
    Dialogs.close();
    // Excluded tags stay: they hide posts on purpose.
    const had = [...S.tagStates].some(([t, v]) => t !== tag && v !== 'ex');
    S.tagStates = new Map([...S.tagStates].filter(([t, v]) => v === 'ex' && t !== tag));
    S.tagStates.set(tag, 'on');
    setSource({ type: 'library' }, { keepTags: true });
    toast(`Showing saved posts tagged ${tag.replace(/_/g, ' ')}.${had ? ' Your other tag filters were cleared (excluded tags still apply).' : ''} Blacklisted posts and unticked ratings stay hidden, so there may be fewer than the bar says.`, 'ok', 7000);
  }
  /** @param {'s' | 'q' | 'e'} r */
  function showRating(r) {
    Dialogs.close();
    S.ratings = { s: r === 's', q: r === 'q', e: r === 'e' };
    setSource({ type: 'library' });
    toast(`Showing ${RATING[r].toLowerCase()} posts only. Tick the other ratings in the sidebar to see the rest.`, 'ok', 6000);
  }

  /**
   * A horizontal bar chart.
   * @param {string} title
   * @param {Array<{ label: string, count: number, onclick?: () => void, tip?: string }>} rows
   */
  function bars(title, rows) {
    if (!rows.length) return h('div', { class: 'st-card' }, h('h3', {}, title), h('div', { class: 'small' }, 'Nothing yet.'));
    const max = Math.max(...rows.map((r) => r.count), 1);
    const row = 22, labelW = 150, barW = 200, w = labelW + barW + 50;
    const svg = s('svg', { viewBox: `0 0 ${w} ${rows.length * row + 4}`, width: '100%', preserveAspectRatio: 'xMinYMin meet', role: 'img', 'aria-label': title, class: 'st-chart' });
    rows.forEach((r, i) => {
      const y = i * row + 2;
      const len = Math.max(2, Math.round((r.count / max) * barW));
      const label = r.label.length > 21 ? r.label.slice(0, 20) + '…' : r.label;
      const g = s('g', { class: r.onclick ? 'st-bar click' : 'st-bar', tabindex: r.onclick ? 0 : -1 },
        s('title', {}, r.tip || `${r.label}: ${num(r.count)}`),
        s('text', { x: labelW - 8, y: y + 15, 'text-anchor': 'end', class: 'st-label' }, label),
        s('rect', { x: labelW, y: y + 3, width: len, height: row - 8, rx: 3, class: 'st-fill' }),
        s('text', { x: labelW + len + 6, y: y + 15, class: 'st-num' }, num(r.count)));
      if (r.onclick) {
        const go = /** @type {() => void} */ (r.onclick);
        g.addEventListener('click', go);
        g.addEventListener('keydown', (e) => { if (/** @type {KeyboardEvent} */ (e).key === 'Enter') go(); });
      }
      svg.append(g);
    });
    return h('div', { class: 'st-card' }, h('h3', {}, title), svg);
  }

  /** @param {{ category: string, name: string }} f */
  function openFolder(f) { Dialogs.close(); setSource({ type: 'library', target: { category: f.category, name: f.name } }); }

  /** @param {string} label @param {string} value @param {string} [note] */
  const tile = (label, value, note) => h('div', { class: 'st-tile' }, h('div', { class: 'small' }, label), h('div', { class: 'st-big' }, value), note ? h('div', { class: 'small' }, note) : null);

  /** @param {HTMLElement} body */
  async function render(body) {
    // Refresh: worked out again only if the library changed since.
    body.replaceChildren(h('div', { class: 'note' }, 'Counting what you saved… (progress and Cancel under Jobs)'));
    let got;
    try { got = await e6.library.stats(); } catch (e) { body.replaceChildren(h('div', { class: 'note' }, 'Couldn\'t count your library: ' + errText(e))); return; }
    if (!got) { body.replaceChildren(h('div', { class: 'note row' }, h('span', { class: 'grow' }, 'Stopped.'), h('button', { class: 'mini', onclick: () => render(body) }, 'Count again'))); return; }
    const st = got;
    if (!body.isConnected) return;
    const t = st.totals;
    if (!t.files) { body.replaceChildren(h('div', { class: 'note' }, 'Nothing saved yet, so no stats.')); return; }
    const cats = Object.entries(st.byCategory).sort((a, b) => b[1].bytes - a[1].bytes);
    const tagBars = (/** @type {keyof LibraryStats['tags']} */ c, /** @type {string} */ title) =>
      bars(title, st.tags[c].map((x) => ({ label: x.name.replace(/_/g, ' '), count: x.count, onclick: () => showTag(x.name), tip: `${x.name}: ${num(x.count)} posts. Click to show them (blacklisted posts stay hidden).` })));
    const black = st.blacklisted ? ` It includes ${st.blacklisted === 1 ? '1 blacklisted post' : `${num(st.blacklisted)} blacklisted posts`}.` : '';
    body.replaceChildren(
      h('div', { class: 'note row' }, h('span', { class: 'grow' }, `Worked out from your folders, offline, at ${new Date(st.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.${black} Click an artist, tag or rating bar, or a folder, to show those posts.`),
        h('button', { class: 'mini', title: 'Count again if the library changed since', onclick: () => render(body) }, 'Refresh')),
      h('div', { class: 'st-tiles' },
        tile('Saved posts', num(t.posts), `${num(t.files)} files in ${num(t.folders)} folders`),
        tile('On disk', fmtBytes(t.bytes), t.archived ? `${num(t.archived)} files inside archives` : 'nothing compacted'),
        tile('Compact saved', fmtBytes(st.compact.saved), st.compact.original ? `${fmtBytes(st.compact.original)} packed into ${fmtBytes(st.compact.now)}` : 'nothing compacted yet'),
        st.estimate.looseJpeg
          ? tile('Compact might still save', `about ${fmtBytes(st.estimate.saving)}`, `an estimate: 15% of the ${fmtBytes(st.estimate.looseJpeg)} of JPEGs not yet compacted`)
          : tile('Compact might still save', 'Nothing', 'no JPEGs left to compact'),
        ...cats.map(([c, v]) => tile(c, `${num(v.posts)} posts`, `${fmtBytes(v.bytes)} · ${v.folders === 1 ? '1 folder' : `${num(v.folders)} folders`}`))),
      h('div', { class: 'st-grid' },
        h('div', { class: 'st-card' }, h('h3', {}, 'Biggest folders'),
          h('table', { class: 'st-table' }, ...st.folders.map((f) => h('tr', { class: 'click', tabindex: 0, title: 'Show this folder', onclick: () => openFolder(f), onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') openFolder(f); } },
            h('td', {}, `${f.category}/${f.name}`, f.compacted ? h('span', { class: 'st-tag', title: 'Has compacted archives' }, 'compacted') : ''),
            h('td', { class: 'small' }, `${num(f.posts)} posts`), h('td', {}, fmtBytes(f.bytes)))))),
        bars('Ratings', /** @type {Array<'s' | 'q' | 'e'>} */ (['s', 'q', 'e']).map((r) => ({ label: RATING[r], count: st.ratings[r], onclick: () => showRating(r), tip: `${RATING[r]}: ${num(st.ratings[r])} posts. Click to show only those.` }))),
        bars('File types', st.types.map((x) => ({ label: x.name, count: x.count }))),
        bars(st.monthsCut ? 'Saved per month (last 3 years)' : 'Saved per month', st.months.map((m) => ({ label: new Date(`${m.month}-01T12:00:00`).toLocaleDateString([], { year: 'numeric', month: 'short' }), count: m.count, tip: `${m.month}: ${num(m.count)} files (by file date; compacted ones by when they were compacted)` }))),
        tagBars('artist', 'Top artists'),
        tagBars('species', 'Top species'),
        tagBars('character', 'Top characters'),
        tagBars('copyright', 'Top copyrights'),
        tagBars('general', 'Top general tags')),
      st.uncategorizedTags ? h('div', { class: 'small' }, `${num(st.uncategorizedTags)} tags whose kind the app hasn't looked up yet are left out of the tag charts; they're filled in as you browse.`) : '');
  }

  return { render };
})();
