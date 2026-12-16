'use strict';
/* global e6, S, h, $, toast, errText, catOf, prettyTag, setSource, closeViewer, Follows */

// Artist info: other names, group, links and post count from the artist's e621 page.
// Above the grid for an artist search and for Library's artist folders, and as a popover
// from the ⓘ next to an artist tag in the viewer. Pages are asked for at the lowest
// priority and kept (also for offline use). Every text goes in as text, never as HTML;
// links open in your browser, http(s) only.

const ArtistCard = (() => {
  /** Tags that mark an artist's wish about reposting. */
  const DNP = ['avoid_posting', 'conditional_dnp'];
  /** Panels the user closed, this session. @type {Set<string>} */
  const dismissed = new Set();
  /** The name the panel shows now (so a slow answer for another one is dropped). */
  let shown = '';

  /** @param {string} url */
  const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

  /** Posts on hand with a DNP tag. @param {string} name @param {Post[]} posts */
  function dnpOf(name, posts) {
    const mine = posts.filter((p) => p.tags.includes(name));
    const found = DNP.filter((d) => mine.some((p) => p.tags.includes(d)));
    return found;
  }

  /**
   * @param {ArtistInfo} info
   * @param {{ posts: Post[], compact?: boolean, onSearch?: () => void }} ctx
   */
  function card(info, ctx) {
    const name = info.name;
    const page = info.page;
    const box = h('div', { class: 'artist-card' });
    const head = h('div', { class: 'ac-head' }, h('b', {}, prettyTag(name)));
    if (info.count !== null) head.append(h('span', { class: 'small' }, ` · ${info.count.toLocaleString()} posts on e621`));
    if (page?.locked) head.append(h('span', { class: 'ac-chip', title: 'Only staff can change this artist page' }, 'locked'));
    if (info.offline && info.known) head.append(h('span', { class: 'ac-chip', title: `e621 couldn't be reached: this is the copy kept on ${new Date(info.at).toLocaleDateString()}` }, 'saved copy'));
    box.append(head);
    const dnp = dnpOf(name, ctx.posts);
    if (dnp.length) {
      box.append(h('div', { class: 'ac-dnp' },
        dnp.includes('avoid_posting') ? 'This artist asked not to have their work posted on e621 (Do Not Post). ' : 'This artist has conditions on posting their work (conditional DNP). ',
        h('button', { class: 'link', onclick: () => e6.shell.open('https://e621.net/wiki_pages/avoid_posting') }, 'Avoid Posting list')));
    }
    if (!page) {
      box.append(h('div', { class: 'small' }, info.known ? 'No artist page on e621.' : 'No artist page kept for offline use.'));
    } else {
      if (page.otherNames.length) box.append(h('div', { class: 'small' }, 'Also known as: ', page.otherNames.map(prettyTag).join(', ')));
      if (page.groupName) box.append(h('div', { class: 'small' }, `Group: ${page.groupName}`));
      if (page.linkedUserId) box.append(h('div', { class: 'small' }, h('button', { class: 'link', title: 'This artist\'s own e621 account', onclick: () => e6.shell.open(`https://e621.net/users/${page.linkedUserId}`) }, 'Their e621 account')));
      const urls = [...page.urls].sort((a, b) => Number(b.active) - Number(a.active));
      if (urls.length) {
        const links = h('div', { class: 'ac-links' });
        // Two links on one site: the first part of the path tells them apart.
        const hosts = new Map();
        for (const u of urls) hosts.set(host(u.url), (hosts.get(host(u.url)) || 0) + 1);
        const label = (/** @type {string} */ url) => {
          const hn = host(url);
          if ((hosts.get(hn) || 0) < 2) return hn;
          try { const seg = new URL(url).pathname.split('/').filter(Boolean)[0]; return seg ? `${hn}/${decodeURIComponent(seg).slice(0, 24)}` : hn; } catch { return hn; }
        };
        const cap = ctx.compact ? 12 : 30;
        for (const u of urls.slice(0, cap)) {
          links.append(h('button', { class: `ac-link${u.active ? '' : ' gone'}`, title: u.active ? u.url : `${u.url} (no longer active)`, onclick: () => e6.shell.open(u.url) }, label(u.url)));
        }
        if (urls.length > cap) links.append(h('button', { class: 'ac-link', title: 'All links are on the artist page', onclick: () => e6.shell.open(`https://e621.net/artists/show_or_new?name=${encodeURIComponent(name)}`) }, `+${urls.length - cap} more on e621`));
        box.append(links);
      }
    }
    const acts = h('div', { class: 'ac-acts' });
    const following = Follows.isFollowing('artist', name);
    acts.append(h('button', { class: 'mini', disabled: following, title: following ? 'Already following' : 'Show this artist\'s new posts under Following', onclick: async (/** @type {Event} */ e) => {
      const b = /** @type {HTMLButtonElement} */ (e.currentTarget);
      b.disabled = true;
      try { const f = await e6.follows.add({ kind: 'artist', query: name, label: prettyTag(name), lastSeenId: 0 }); await Follows.refresh(); b.textContent = 'Following'; toast(`Following ${f.label}. New posts show under Following.`, 'ok'); } catch (err) { b.disabled = false; toast(errText(err), 'err'); }
    } }, following ? 'Following' : 'Follow'));
    if (ctx.onSearch) acts.append(h('button', { class: 'mini', title: 'Search e621 for this artist\'s posts', onclick: ctx.onSearch }, 'Search'));
    acts.append(h('button', { class: 'mini', title: 'Open the artist page in your browser', onclick: () => e6.shell.open(`https://e621.net/artists/show_or_new?name=${encodeURIComponent(name)}`) }, 'Open on e621'));
    box.append(acts);
    return box;
  }

  /** The artist the grid shows now, if any. @returns {{ name: string, offline: boolean } | null} */
  function current() {
    const s = S.source;
    if (s.type === 'library' && s.target && s.target.category === 'Artist') {
      // The folder is named after the artist, made safe for a file name: an artist tag of the
      // posts in it that matches wins, then the folder's most common artist tag.
      const folder = s.target.name.toLowerCase().replace(/\s+/g, '_');
      /** @type {Map<string, number>} */
      const n = new Map();
      for (const p of S.posts) for (const t of p.tags) if (catOf(t, p) === 'artist') n.set(t, (n.get(t) || 0) + 1);
      if (n.has(folder) || !n.size) return { name: folder, offline: false };
      const safe = (/** @type {string} */ t) => t.replace(/[\\/:*?"<>|]/g, '_');
      const match = [...n.keys()].find((t) => safe(t) === folder);
      return { name: match || [...n].sort((a, b) => b[1] - a[1])[0][0], offline: false };
    }
    if (s.type !== 'latest' || S.tagStates.size !== 1) return null;
    const [[t, st]] = [...S.tagStates];
    return st === 'on' && catOf(t) === 'artist' ? { name: t, offline: false } : null;
  }

  /** Shows or hides the panel above the grid. Called on every reload and when posts arrive. */
  async function update() {
    const el = $('#artistPanel');
    const cur = current();
    if (!cur) { shown = ''; el.classList.add('hidden'); el.replaceChildren(); return; }
    if (dismissed.has(cur.name)) {
      shown = '';
      el.replaceChildren(h('div', { class: 'small ac-hidden' }, 'Artist info hidden. ', h('button', { class: 'link', onclick: () => { dismissed.delete(cur.name); update(); } }, 'Show it')));
      el.classList.remove('hidden');
      return;
    }
    if (shown === cur.name && el.childElementCount) {
      // Same artist: only the DNP line may change as posts arrive.
      if (!el.querySelector('.ac-dnp') && dnpOf(cur.name, S.posts).length) shown = '';
      else return;
    }
    shown = cur.name;
    let info;
    try { info = await e6.artist.info(cur.name); } catch (e) { info = null; if (shown === cur.name) el.replaceChildren(h('div', { class: 'small' }, `Artist info couldn't be loaded: ${errText(e)}`)); }
    if (!info || shown !== cur.name) return;
    const close = h('button', { class: 'mini ac-close', title: 'Hide artist info for this artist (Show it brings it back)', 'aria-label': 'Hide artist info', onclick: () => { dismissed.add(cur.name); update(); } }, '✕');
    const c = card(info, { posts: S.posts, onSearch: S.source.type === 'library' ? () => { S.tagStates = new Map([[cur.name, 'on']]); setSource({ type: 'latest' }, { keepTags: true }); } : undefined });
    c.prepend(close);
    el.replaceChildren(c);
    el.classList.remove('hidden');
  }

  /** @type {HTMLElement | null} */
  let pop = null;
  function closePop() { if (pop) { pop.remove(); pop = null; document.removeEventListener('mousedown', outside, true); } }
  /** @param {MouseEvent} e */
  function outside(e) { if (pop && !pop.contains(/** @type {Node} */ (e.target))) closePop(); }

  /**
   * The viewer's ⓘ: a popover next to the button.
   * @param {string} name @param {HTMLElement} anchor @param {Post} post
   */
  async function popover(name, anchor, post) {
    closePop();
    const el = h('div', { class: 'artist-pop', role: 'dialog', 'aria-label': `Artist info: ${prettyTag(name)}` }, h('div', { class: 'small' }, 'Loading…'));
    pop = el;
    document.body.append(el);
    const r = anchor.getBoundingClientRect();
    el.style.top = `${Math.min(r.bottom + 4, window.innerHeight - 80)}px`;
    el.style.left = `${Math.max(8, Math.min(r.left - 260, window.innerWidth - 348))}px`;
    setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
    try {
      const info = await e6.artist.info(name);
      if (pop !== el) return;
      el.replaceChildren(card(info, { posts: [post, ...S.posts], compact: true, onSearch: () => { closePop(); closeViewer(); S.source = { type: 'latest' }; S.tagStates = new Map([[name, 'on']]); setSource({ type: 'latest' }, { keepTags: true }); } }));
      const rr = el.getBoundingClientRect();
      if (rr.bottom > window.innerHeight - 8) el.style.top = `${Math.max(8, window.innerHeight - 8 - rr.height)}px`;
    } catch (e) { if (pop === el) el.replaceChildren(h('div', { class: 'small' }, `Artist info couldn't be loaded: ${errText(e)}`)); }
  }

  function setup() {
    window.addEventListener('keydown', (e) => { if (pop && e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closePop(); } }, true);
  }

  return { update, popover, closePop, setup, card };
})();
