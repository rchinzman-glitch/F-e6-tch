'use strict';
/* global e6, S, h, toast, prettyTag, fmtNum, renderSidebar, renderGrid, updateCounts, reload, isClientSource, Dialogs */

// Smarter tag entry: typed aliases switch to their tag, tags with no posts get a red
// underline and "Did you mean…", invalid tags an orange one, and every active tag's hover
// shows its post count and type. Metatags and wildcards are left alone.

const TagCheck = (() => {
  // e621ng's TagQuery::METATAGS (app/logical/tag_query.rb), plus the category counts
  // (arttags, gentags, …) and their long forms.
  const METATAGS = new Set(`md5 order limit child randseed ratinglocked notelocked statuslocked
    id filetype type rating description parent user user_id approver flagger deletedby delreason
    source status pool set search fav favoritedby note locked
    upvote votedup upvoted voteup downvote voteddown downvoted votedown voted vote
    width height mpixels ratio filesize duration score favcount date age change tagcount
    commenter comm noter noteupdater flagreason flagnote flaggedby comment_count
    hassource hasdescription isparent ischild hasparent haschild haschildren inpool pending_replacements artverified`.split(/\s+/));
  const CAT_COUNT = /^(gen|art|contributor|copy|char|spec|inv|meta|lor|general|artist|copyright|character|species|invalid|lore)_?tags$/;

  /** A metatag (rating:s, order:score, arttags:>3) or a wildcard: not checked. @param {string} t */
  function skip(t) {
    if (t.includes('*')) return true;
    const i = t.indexOf(':');
    if (i <= 0) return false;
    const k = t.slice(0, i).toLowerCase();
    return METATAGS.has(k) || CAT_COUNT.test(k);
  }

  /** @type {Map<string, { count: number, category: TagCategory }>} */
  const info = new Map();
  /** @type {Map<string, AutocompleteItem[]>} */
  const sugg = new Map();
  /** @type {Set<string>} */
  const asking = new Set();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;

  /** Counts already known from elsewhere (autocomplete). @param {AutocompleteItem[]} items */
  function note(items) { for (const it of items) info.set(it.name, { count: it.count, category: it.category }); }

  /**
   * Typed tags, with aliases switched to the tag they stand for (unless the setting keeps
   * them): wolfy → wolf. Offline or on error, the typed tags as they are.
   * @param {Array<[string, TagState]>} pairs
   * @returns {Promise<Array<[string, TagState]>>}
   */
  async function resolveTyped(pairs) {
    if (S.settings.keepTypedTags) return pairs;
    const names = pairs.map(([t]) => t).filter((t) => !skip(t));
    if (!names.length) return pairs;
    /** @type {Record<string, string | null>} */
    let map;
    // Typing mustn't hang on a slow or offline e621: after 4 s, the tags go in as typed.
    try {
      map = await Promise.race([e6.tags.aliases(names), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000))]);
    } catch { return pairs; }
    /** @type {string[]} */
    const changed = [];
    const out = pairs.map(([t, st]) => {
      const to = map[t];
      if (!to || to === t) return /** @type {[string, TagState]} */ ([t, st]);
      changed.push(`${prettyTag(t)} → ${prettyTag(to)}`);
      return /** @type {[string, TagState]} */ ([to, st]);
    });
    if (changed.length) toast(`Alias: ${changed.join(', ')} (e621 treats ${changed.length === 1 ? 'them' : 'each pair'} as the same tag).`, '', 5000);
    return out;
  }

  /** Looks up the active tags not known yet (batched), then redraws. @param {string[]} names */
  function ensure(names) {
    for (const t of names) if (!skip(t) && !info.has(t)) asking.add(t);
    if (!asking.size || timer) return;
    timer = setTimeout(async () => {
      timer = undefined;
      const list = [...asking];
      asking.clear();
      try {
        await lookup(list);
        renderSidebar();
      } catch { /* offline: the tags just aren't marked */ }
    }, 150);
  }

  /** @param {string[]} list */
  async function lookup(list) {
    const need = list.filter((t) => !skip(t) && !info.has(t));
    if (!need.length) return;
    const got = await e6.tags.info(need, 2);
    for (const [n, i] of Object.entries(got)) {
      info.set(n, { count: i.count, category: i.category });
      if (i.count > 0) S.cats.set(n, i.category);
    }
    // "Did you mean…" for tags with no posts, one small request each.
    for (const n of need) {
      if (info.get(n)?.count === 0 && !sugg.has(n)) {
        try { sugg.set(n, await e6.tags.suggest(n)); } catch { sugg.set(n, []); }
      }
    }
  }

  /** @param {string} t */
  const empty = (t) => !skip(t) && info.get(t)?.count === 0;

  /** Extra classes for an active tag: unknown (no posts) or invalid. @param {string} t */
  function cls(t) {
    const i = skip(t) ? null : info.get(t);
    if (!i) return '';
    if (i.count === 0) return 'unknown';
    return i.category === 'invalid' ? 'invalid' : '';
  }

  /** Hover text for an active tag: its count and type on e621. @param {string} t */
  function title(t) {
    if (skip(t)) return 'A metatag: e621 reads it as a search option, not a tag.';
    const i = info.get(t);
    if (!i) return '';
    if (i.count === 0) return 'No posts with this tag on e621.';
    const kind = i.category === 'invalid' ? 'invalid (e621 marks it as a tag to fix; few posts keep it)' : i.category;
    return `${fmtNum(i.count)} posts on e621 · ${kind}`;
  }

  /**
   * Under a tag with no posts: "No posts with this tag. Did you mean: …", each a button
   * that swaps the tag in place.
   * @param {string} t
   */
  function hint(t) {
    if (!empty(t)) return null;
    const list = sugg.get(t) || [];
    return h('div', { class: 'tag-hint' }, 'No posts with this tag.',
      list.length ? h('span', {}, ' Did you mean: ', ...list.map((s, i) => h('span', {}, i ? ', ' : '',
        h('button', { class: 'link', title: `${fmtNum(s.count)} posts · ${s.category}`, onclick: () => swap(t, s.name) }, prettyTag(s.name))))) : null);
  }

  /** Replaces a tag, keeping its state and place. @param {string} from @param {string} to */
  function swap(from, to) {
    const st = S.tagStates.get(from);
    if (!st) return;
    // Already there: keep that one as it is and drop the misspelt one.
    S.tagStates = S.tagStates.has(to) ? new Map([...S.tagStates].filter(([k]) => k !== from))
      : new Map([...S.tagStates].map(([k, v]) => (k === from ? [to, v] : [k, v])));
    renderSidebar();
    if (isClientSource()) { renderGrid(); updateCounts(); } else reload();
  }

  /**
   * Before saving a search or following it: "N tags have no posts. Save anyway?"
   * @param {string[]} names @param {string} what  e.g. 'Save' or 'Follow'
   * @returns {Promise<boolean>}
   */
  async function confirmEmpty(names, what) {
    try { await lookup(names); } catch { return true; } // offline: nothing to warn about
    const bad = names.filter(empty);
    if (!bad.length) return true;
    return Dialogs.confirm(`${bad.length} tag${bad.length === 1 ? ' has' : 's have'} no posts`,
      `${bad.map(prettyTag).join(', ')} ${bad.length === 1 ? 'has' : 'have'} no posts on e621, so this search may never find anything. ${what} anyway?`, `${what} anyway`);
  }

  return { skip, note, resolveTyped, ensure, cls, title, hint, confirmEmpty };
})();
