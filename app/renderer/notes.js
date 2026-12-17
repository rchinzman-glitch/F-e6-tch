'use strict';

// Translation notes: boxes over the picture in the viewer and the Reader, with the note's
// text on hover (or keyboard focus). Only posts e621 marks has_notes are asked about, at a
// low priority; saved posts carry theirs. The text is a small, safe part of DText ([b],
// [i], [u], [s], [sup], [sub], [spoiler], line breaks), built from text nodes: never HTML.
// N shows or hides them; thumbnails never have them.

const Notes = (() => {
  /** Shown or hidden: remembered between runs. */
  let on = localStorage.getItem('notes.hidden') !== '1';
  /** id -> notes (an empty list: none). @type {Map<number, Note[]>} */
  const known = new Map();
  /** @type {Map<number, Promise<Note[]>>} */
  const asking = new Map();
  /** Overlays shown now, to place again when the window or picture changes size. @type {Set<() => void>} */
  const placers = new Set();
  /** Each layer's clean-up (its ResizeObserver). @type {Map<Element, () => void>} */
  const observers = new Map();
  /** The latest attach per holder. @type {WeakMap<Element, symbol>} */
  const tokens = new WeakMap();

  /** @param {Post} p @returns {Promise<Note[]>} */
  function of(p) {
    if (Array.isArray(p.notes)) return Promise.resolve(p.notes);
    if (!p.hasNotes) return Promise.resolve([]);
    const k = known.get(p.id);
    if (k) return Promise.resolve(k);
    let a = asking.get(p.id);
    if (!a) {
      a = e6.notes.get([p.id]).then((r) => { if (!(p.id in r)) return []; known.set(p.id, r[p.id]); return r[p.id]; }, () => []).finally(() => asking.delete(p.id));
      asking.set(p.id, a);
    }
    return a;
  }

  /** Asks for several at once (the Reader's next and previous pages). @param {Post[]} posts */
  function prefetch(posts) {
    const ids = posts.filter((p) => p && p.hasNotes && !Array.isArray(p.notes) && !known.has(p.id) && !asking.has(p.id)).map((p) => p.id);
    if (!ids.length) return;
    // Only what e621 answered is kept: ids left out (rate limited, offline) are asked again when shown.
    const a = e6.notes.get(ids).then((r) => { for (const id of ids) if (id in r) known.set(id, r[id]); }, () => { /* asked again when shown */ });
    for (const id of ids) asking.set(id, a.then(() => known.get(id) || []).finally(() => asking.delete(id)));
  }

  const TAGS = new Set(['b', 'i', 'u', 's', 'sup', 'sub', 'spoiler']);
  /** DText to nodes, text only. @param {string} text @returns {Node} */
  function dtext(text) {
    const root = document.createDocumentFragment();
    /** @type {Array<{ tag: string, el: Node }>} */
    const stack = [{ tag: '', el: root }];
    const top = () => stack[stack.length - 1].el;
    const addText = (/** @type {string} */ t) => {
      t.split(/\r?\n/).forEach((line, i) => { if (i) top().appendChild(document.createElement('br')); if (line) top().appendChild(document.createTextNode(line)); });
    };
    // Links and wiki links read as their text.
    const plain = String(text)
      .replace(/"([^"]+)":\[?https?:\/\/[^\s\]]+\]?/g, '$1')
      .replace(/\[url=[^\]]*\]([\s\S]*?)\[\/url\]/gi, '$1')
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a, b) => b || a.replace(/_/g, ' '));
    for (const part of plain.split(/(\[\/?[a-z]+(?:=[^\]]*)?\])/i)) {
      const m = part.match(/^\[(\/?)([a-z]+)(?:=[^\]]*)?\]$/i);
      const tag = m ? m[2].toLowerCase() : '';
      if (m && (TAGS.has(tag) || tag === 'color' || tag === 'quote')) {
        if (m[1]) {
          const at = stack.map((x) => x.tag).lastIndexOf(tag);
          if (at > 0) stack.length = at;
        } else {
          const el = document.createElement(tag === 'spoiler' ? 'span' : TAGS.has(tag) ? tag : 'span');
          if (tag === 'spoiler') el.className = 'spoiler';
          top().appendChild(el);
          stack.push({ tag, el });
        }
      } else addText(part.replace(/<\/?[a-z][^>]*>/gi, ''));
    }
    return root;
  }

  /**
   * Notes over a picture. The layer sits exactly over the image (wherever object-fit and
   * the page put it) and the boxes are placed in percent of the original size, so any
   * scale works. Calls back with the count (for the "Notes (n)" chip).
   * @param {HTMLImageElement} img @param {Post} p @param {(n: number) => void} [count]
   */
  async function attach(img, p, count) {
    const holder = img.parentElement;
    if (!holder) return;
    // The newest call for a picture wins: an older one still waiting for its notes adds nothing.
    const token = Symbol('notes');
    tokens.set(holder, token);
    clear(holder);
    const list = await of(p);
    if (tokens.get(holder) !== token) return;
    count?.(list.length);
    clear(holder);
    if (!list.length || !img.isConnected || img.parentElement !== holder || !p.width || !p.height) return;
    const W = /** @type {number} */ (p.width), H = /** @type {number} */ (p.height);
    const layer = h('div', { class: 'notes-layer', 'aria-label': 'Translation notes' });
    for (const n of list) {
      const box = h('div', { class: 'note-box', tabindex: 0, style: { left: `${(n.x / W) * 100}%`, top: `${(n.y / H) * 100}%`, width: `${(n.width / W) * 100}%`, height: `${(n.height / H) * 100}%` } });
      const body = h('div', { class: 'note-body' });
      body.append(dtext(n.body));
      box.append(body);
      // The text opens below its box, or above it (and shifted left) when that would run
      // past the edge of what shows the picture.
      const fit = () => {
        body.classList.remove('up', 'left');
        const clip = (holder.closest('.v-stage, .r-stage') || holder).getBoundingClientRect();
        const r = body.getBoundingClientRect();
        if (r.bottom > clip.bottom - 4 && box.getBoundingClientRect().top - clip.top > r.height + 8) body.classList.add('up');
        if (r.right > clip.right - 4) body.classList.add('left');
      };
      box.addEventListener('mouseenter', fit);
      box.addEventListener('focus', fit);
      // Esc hides the text (and only that) until the pointer or focus leaves the box.
      box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !box.classList.contains('quiet')) { box.classList.add('quiet'); e.preventDefault(); e.stopPropagation(); } });
      box.addEventListener('mouseleave', () => box.classList.remove('quiet'));
      box.addEventListener('blur', () => box.classList.remove('quiet'));
      layer.append(box);
    }
    holder.append(layer);
    if (getComputedStyle(holder).position === 'static') holder.style.position = 'relative';
    // Box sizes in object-fit: contain: the picture inside the img element.
    const place = () => {
      if (!layer.isConnected) { placers.delete(place); return; }
      const hr = holder.getBoundingClientRect(), ir = img.getBoundingClientRect();
      const nw = img.naturalWidth || W, nh = img.naturalHeight || H;
      const sc = Math.min(ir.width / nw, ir.height / nh);
      const w = nw * sc, ht = nh * sc;
      Object.assign(layer.style, { left: `${ir.left - hr.left + holder.scrollLeft + (ir.width - w) / 2}px`, top: `${ir.top - hr.top + holder.scrollTop + (ir.height - ht) / 2}px`, width: `${w}px`, height: `${ht}px` });
    };
    placers.add(place);
    if (img.complete) place(); else img.addEventListener('load', place, { once: true });
    const ro = new ResizeObserver(() => { if (layer.isConnected && img.isConnected) place(); else { ro.disconnect(); placers.delete(place); } });
    ro.observe(img);
    observers.set(layer, () => { ro.disconnect(); placers.delete(place); });
  }

  /** Takes a holder's notes away, and stops watching their picture. @param {Element} holder */
  function clear(holder) {
    holder.querySelectorAll(':scope > .notes-layer').forEach((x) => { observers.get(x)?.(); observers.delete(x); x.remove(); });
  }

  function toggle() {
    on = !on;
    localStorage.setItem('notes.hidden', on ? '0' : '1');
    paint();
    toast(on ? 'Translation notes shown.' : 'Translation notes hidden (N shows them again).', 'ok', 2500);
    return on;
  }

  function paint() {
    document.body.classList.toggle('notes-off', !on);
    for (const c of document.querySelectorAll('.notes-chip')) { c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on)); }
  }

  /** The "Notes (n)" chip: hidden with none. @param {number} n */
  function chip(n) {
    return h('button', { class: `mini notes-chip${on ? ' on' : ''}${n ? '' : ' hidden'}`, 'aria-pressed': String(on), title: TIP, onclick: () => toggle() }, `Notes (${n})`);
  }

  const TIP = 'Show or hide translation notes (N). Hover a box, or Tab to it, to read it.';

  function setup() {
    paint();
    // Esc while pointing at a note (focus elsewhere) hides its text too.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const box = document.querySelector('.note-box:hover:not(.quiet)');
      if (box) { box.classList.add('quiet'); e.preventDefault(); e.stopPropagation(); }
    }, true);
    window.addEventListener('resize', () => {
      for (const p of placers) p();
      // Layers gone with their page (the Reader moved on): let go of them.
      for (const [layer, stop] of observers) if (!layer.isConnected) { stop(); observers.delete(layer); }
    });
  }

  return { of, prefetch, attach, toggle, chip, dtext, setup, TIP, get shown() { return on; } };
})();
