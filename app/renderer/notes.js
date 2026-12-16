'use strict';
/* global e6, h */

// Translation notes: boxes over the picture in the viewer and the Reader, with the note's
// text on hover (or keyboard focus). Only posts e621 marks has_notes are asked about, at a
// low priority; saved posts carry theirs. The text is a small, safe part of DText ([b],
// [i], [u], [s], [sup], [sub], [spoiler], line breaks), built from text nodes: never HTML.
// N shows or hides them; thumbnails never have them.

const Notes = (() => {
  let on = true;
  /** id -> notes (an empty list: none). @type {Map<number, Note[]>} */
  const known = new Map();
  /** @type {Map<number, Promise<Note[]>>} */
  const asking = new Map();
  /** Overlays shown now, to place again when the window or picture changes size. @type {Set<() => void>} */
  const placers = new Set();

  /** @param {Post} p @returns {Promise<Note[]>} */
  function of(p) {
    if (Array.isArray(p.notes)) return Promise.resolve(p.notes);
    if (!p.hasNotes) return Promise.resolve([]);
    const k = known.get(p.id);
    if (k) return Promise.resolve(k);
    let a = asking.get(p.id);
    if (!a) {
      a = e6.notes.get([p.id]).then((r) => { const l = r[p.id] || []; known.set(p.id, l); return l; }, () => []).finally(() => asking.delete(p.id));
      asking.set(p.id, a);
    }
    return a;
  }

  /** Asks for several at once (the Reader's next and previous pages). @param {Post[]} posts */
  function prefetch(posts) {
    const ids = posts.filter((p) => p && p.hasNotes && !Array.isArray(p.notes) && !known.has(p.id) && !asking.has(p.id)).map((p) => p.id);
    if (!ids.length) return;
    const a = e6.notes.get(ids).then((r) => { for (const id of ids) known.set(id, r[id] || []); }, () => { /* asked again when shown */ });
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
    for (const part of String(text).split(/(\[\/?[a-z]+(?:=[^\]]*)?\])/i)) {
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
    holder.querySelectorAll(':scope > .notes-layer').forEach((x) => x.remove());
    const list = await of(p);
    count?.(list.length);
    if (!list.length || !img.isConnected || img.parentElement !== holder || !p.width || !p.height) return;
    const W = /** @type {number} */ (p.width), H = /** @type {number} */ (p.height);
    const layer = h('div', { class: 'notes-layer', 'aria-label': 'Translation notes' });
    for (const n of list) {
      const box = h('div', { class: 'note-box', tabindex: 0, style: { left: `${(n.x / W) * 100}%`, top: `${(n.y / H) * 100}%`, width: `${(n.width / W) * 100}%`, height: `${(n.height / H) * 100}%` } });
      const body = h('div', { class: 'note-body' });
      body.append(dtext(n.body));
      box.append(body);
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
    new ResizeObserver(place).observe(img);
  }

  function toggle() {
    on = !on;
    document.body.classList.toggle('notes-off', !on);
    for (const c of document.querySelectorAll('.notes-chip')) c.classList.toggle('on', on);
    return on;
  }

  /** The "Notes (n)" chip: hidden with none. @param {number} n */
  function chip(n) {
    return h('button', { class: `mini notes-chip${on ? ' on' : ''}${n ? '' : ' hidden'}`, title: 'Show or hide the translation notes (N). Hover a box to read it.', onclick: () => toggle() }, `Notes (${n})`);
  }

  function setup() {
    window.addEventListener('resize', () => { for (const p of placers) p(); });
  }

  return { of, prefetch, attach, toggle, chip, dtext, setup, get shown() { return on; } };
})();
