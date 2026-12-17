'use strict';

// Help: the user guide (docs/USER_GUIDE.md), bundled with the app and read offline through
// e6media://help/. The Markdown is turned into HTML here: only what the guide uses
// (headings, paragraphs, lists, tables, code, links, pictures, bold, italics and <kbd>),
// with every other bit of HTML in it shown as text.

const Help = (() => {
  const BASE = 'e6media://help/';
  const REPO = 'https://github.com/rchinzman-glitch/F-e6-tch/blob/main/docs/';

  /** @param {string} s */
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  /**
   * GitHub's anchor for a heading, so the guide's own contents links work.
   * @param {string} text
   */
  function slug(text) {
    return text.toLowerCase().replace(/<[^>]*>/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
  }

  /**
   * One line's inline Markdown, as safe HTML.
   * @param {string} raw
   */
  function inline(raw) {
    /** @type {string[]} */
    const kept = [];
    const keep = (/** @type {string} */ html) => `\u0000${kept.push(html) - 1}\u0000`;
    let s = raw.replace(/`([^`]+)`/g, (_m, c) => keep(`<code>${esc(c)}</code>`));
    s = esc(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, src) => {
      const u = src.replace(/&amp;/g, '&');
      return /^images\/[\w.-]+\.png$/.test(u) ? keep(`<img src="${esc(BASE + u)}" alt="${alt}" loading="lazy">`) : alt;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text, href) => {
      const u = href.replace(/&amp;/g, '&');
      if (u.startsWith('#')) return keep(`<a href="#" data-anchor="${esc(u.slice(1))}">`) + text + keep('</a>');
      const ext = /^https:\/\//i.test(u) ? u : /^[\w./-]+$/.test(u) ? new URL(u, REPO).toString() : null;
      return ext ? keep(`<a href="#" data-href="${esc(ext)}" title="${esc(ext)}">`) + text + keep('</a>') : text;
    });
    s = s.replace(/&lt;kbd&gt;(.*?)&lt;\/kbd&gt;/g, '<kbd>$1</kbd>');
    s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    s = s.replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, '$1<i>$2</i>');
    // eslint-disable-next-line no-control-regex -- \u0000 marks the kept pieces: it can't occur in the guide's text
    return s.replace(/\u0000(\d+)\u0000/g, (_m, i) => kept[Number(i)]);
  }

  // What the rendered guide may hold once it's in the page; anything else is shown as text.
  const TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
    'PRE', 'CODE', 'A', 'IMG', 'B', 'I', 'KBD', 'BLOCKQUOTE', 'FIGURE']);
  /** @type {Record<string, (v: string) => boolean>} */
  const ATTRS = {
    id: (v) => /^help-[\p{L}\p{N}_-]*$/u.test(v), href: (v) => v === '#', 'data-anchor': () => true,
    'data-href': (v) => /^https:\/\//i.test(v), title: () => true, alt: () => true, loading: (v) => v === 'lazy',
    src: (v) => /^e6media:\/\/help\/images\/[\w.-]+\.png$/.test(v),
  };

  /**
   * The rendered guide as page nodes. Parsed inert (DOMParser runs no scripts and loads
   * nothing), then copied over through the lists above, so even a mistake in render()
   * can't put a script, a handler or an outside picture in the window.
   * @param {string} html
   * @returns {DocumentFragment}
   */
  function toNodes(html) {
    const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html');
    const frag = document.createDocumentFragment();
    /** @param {Node} from @param {Node} to */
    const copy = (from, to) => {
      for (const n of from.childNodes) {
        if (n.nodeType === Node.TEXT_NODE) { to.appendChild(document.createTextNode(n.textContent || '')); continue; }
        if (!(n instanceof Element)) continue;
        if (!TAGS.has(n.tagName)) { to.appendChild(document.createTextNode(n.textContent || '')); continue; }
        const el = document.createElement(n.tagName.toLowerCase());
        for (const a of n.attributes) if (Object.hasOwn(ATTRS, a.name) && ATTRS[a.name](a.value)) el.setAttribute(a.name, a.value);
        copy(n, el);
        to.appendChild(el);
      }
    };
    copy(doc.body, frag);
    return frag;
  }

  /** @param {string} line */
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => inline(c.trim().replace(/\\\|/g, '|')));

  /**
   * The guide as HTML, and its sections (for the contents list and search).
   * @param {string} md
   * @returns {{ html: string, sections: Array<{ id: string, title: string, level: number, text: string }> }}
   */
  function render(md) {
    const lines = md.replace(/\r\n?/g, '\n').split('\n');
    /** @type {string[]} */
    const out = [];
    /** @type {Array<{ id: string, title: string, level: number, text: string }>} */
    const sections = [];
    /** @type {Set<string>} */
    const ids = new Set();
    /** @type {string[]} */
    let para = [];
    const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
    const note = (/** @type {string} */ t) => { if (sections.length) sections[sections.length - 1].text += ' ' + t.toLowerCase(); };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^```/.test(line)) {
        flush();
        const code = [];
        for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
        i++;
        out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
        note(code.join(' '));
        continue;
      }
      const hd = line.match(/^(#{1,6})\s+(.*)$/);
      if (hd) {
        flush();
        const level = hd[1].length;
        let id = slug(hd[2]);
        for (let n = 1; ids.has(id); n++) id = `${slug(hd[2])}-${n}`;
        ids.add(id);
        out.push(`<h${level} id="help-${esc(id)}">${inline(hd[2])}</h${level}>`);
        sections.push({ id, title: hd[2].replace(/[*`]/g, ''), level, text: hd[2].toLowerCase() });
        i++;
        continue;
      }
      if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
        flush();
        const head = cells(line);
        const rows = [];
        for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) { rows.push(cells(lines[i])); note(lines[i]); }
        out.push(`<table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
        continue;
      }
      if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
        flush();
        // A list, nested by indent; indented lines that aren't items carry on the item above.
        /** @type {Array<{ indent: number, tag: string }>} */
        const stack = [];
        let html = '';
        while (i < lines.length) {
          const m = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
          if (!m) {
            if (/^\s+\S/.test(lines[i]) && stack.length) { html += ' ' + inline(lines[i].trim()); note(lines[i]); i++; continue; }
            break;
          }
          const indent = m[1].length;
          const tag = /\d/.test(m[2]) ? 'ol' : 'ul';
          while (stack.length && indent < stack[stack.length - 1].indent) html += `</li></${/** @type {{ tag: string }} */ (stack.pop()).tag}>`;
          if (!stack.length || indent > stack[stack.length - 1].indent) { html += `<${tag}>`; stack.push({ indent, tag }); }
          else html += '</li>';
          html += `<li>${inline(m[3])}`;
          note(m[3]);
          i++;
        }
        while (stack.length) html += `</li></${/** @type {{ tag: string }} */ (stack.pop()).tag}>`;
        out.push(html);
        continue;
      }
      if (/^>\s?/.test(line)) {
        flush();
        const q = [];
        for (; i < lines.length && /^>\s?/.test(lines[i]); i++) q.push(lines[i].replace(/^>\s?/, ''));
        out.push(`<blockquote>${inline(q.join(' '))}</blockquote>`);
        note(q.join(' '));
        continue;
      }
      if (!line.trim()) { flush(); i++; continue; }
      if (/^\s*!\[[^\]]*\]\([^)]+\)\s*$/.test(line)) { flush(); out.push(`<figure>${inline(line.trim())}</figure>`); i++; continue; }
      para.push(line.trim());
      note(line);
      i++;
    }
    flush();
    return { html: out.join('\n'), sections };
  }

  // Where each dialog is explained, for F1 while it's open.
  /** @type {Array<[RegExp, string]>} */
  const SECTIONS = [
    [/^Settings$/, 'settings-and-blacklist'], [/^Reverse search$/, 'reverse-search'], [/^Compact/, 'compact'],
    [/^Offline library$/, 'library'], [/^(Browse mode|Start from a post)$/, 'browse-mode'], [/^Following$/, 'following'],
    [/^Tidy up$/, 'tidy-up'], [/^Export as CBZ$/, 'export-as-cbz'], [/^(Back up|Restore a backup)$/, 'backup-and-restore'],
    [/^Keyboard shortcuts$/, 'keyboard'], [/^(Artist|Tag search|Pool|Post set|Favorites|Post)$/, 'artist-tags-pool-set-favorites-post'],
    [/^Save .* offline$/, 'saving-posts-offline'], [/^Welcome/, 'connecting-your-e621-account'], [/^Artist info/, 'artist-info'],
    [/^PIN/, 'pin-lock'],
  ];
  /** The guide's section for the dialog that's open, if there is one. */
  function sectionForDialog() {
    if ($('#modal').classList.contains('hidden')) return undefined;
    const title = ($('#dlg > h2')?.textContent || '').trim();
    return SECTIONS.find(([re]) => re.test(title))?.[1];
  }
  /** Where the guide was left, so it opens there again while the app runs. */
  let lastScroll = 0;

  /** @type {Promise<string> | null} */
  let loading = null;
  const load = () => {
    loading ??= fetch(BASE + 'USER_GUIDE.md').then((r) => {
      if (!r.ok) throw new Error('the user guide isn\'t with this copy of the app');
      return r.text();
    }).catch((e) => { loading = null; throw e; });
    return loading;
  };

  /**
   * Opens the guide over whatever is open (which comes back when it closes), at the section
   * named, else at the open dialog's section, else where it was last left.
   * @param {string} [at] a heading's anchor, as in the guide's own links
   */
  async function open(at) {
    if (document.querySelector('#modal:not(.hidden) #dlg.help')) return;
    at ??= sectionForDialog();
    let md;
    try { md = await load(); } catch (e) { toast('Couldn\'t open the user guide: ' + errText(e), 'err'); return; }
    const { html, sections } = render(md);
    const article = h('article', { class: 'help-doc', tabindex: '-1' });
    article.append(toNodes(html));
    const go = (/** @type {string} */ id) => {
      const el = article.querySelector(`#help-${CSS.escape(id)}`);
      if (el) { el.scrollIntoView({ block: 'start' }); lastScroll = article.scrollTop; }
    };
    article.addEventListener('scroll', () => { if (article.isConnected) lastScroll = article.scrollTop; }, { passive: true });
    article.addEventListener('click', (e) => {
      const a = e.target instanceof Element ? e.target.closest('a') : null;
      if (!a) return;
      e.preventDefault();
      if (a.dataset.anchor) go(a.dataset.anchor);
      else if (a.dataset.href) e6.shell.open(a.dataset.href).catch((err) => toast(errText(err), 'err'));
    });
    const toc = h('nav', { class: 'help-toc' });
    const find = h('input', { type: 'search', placeholder: 'Find a section…', 'aria-label': 'Find a section of the guide', title: 'Lists the sections that mention every word you type' });
    const drawToc = () => {
      const q = find.value.trim().toLowerCase();
      const words = q.split(/\s+/).filter(Boolean);
      const shown = sections.filter((s) => s.level >= 2 && s.level <= 3 && words.every((w) => s.text.includes(w)));
      toc.replaceChildren(...(shown.length ? shown.map((s) => h('a', { href: '#', class: 'lvl' + s.level, onclick: (/** @type {Event} */ e) => { e.preventDefault(); go(s.id); } }, s.title))
        : [h('div', { class: 'small' }, 'Nothing in the guide matches that.')]));
    };
    find.addEventListener('input', drawToc);
    find.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const first = /** @type {HTMLElement | null} */ (toc.querySelector('a'));
      if (first) first.click();
    });
    drawToc();
    Dialogs.show('User guide', [h('div', { class: 'help-body' }, h('div', { class: 'help-side' }, find, toc), article)],
      [h('button', { title: 'What changed in this version', onclick: () => { Dialogs.close(); WhatsNew.open(); } }, 'What\'s new'),
        h('button', { title: 'The same guide on the web, in your browser', onclick: () => e6.shell.open(REPO + 'USER_GUIDE.md').catch((e) => toast(errText(e), 'err')) }, 'Open on GitHub'),
        h('button', { class: 'accent', onclick: () => Dialogs.close() }, 'Close')],
      { cls: 'help', over: true });
    setTimeout(() => { if (at) go(at); else article.scrollTop = lastScroll; }, 0);
  }

  return { open, render };
})();
