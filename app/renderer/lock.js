'use strict';
/* global e6, S, h, $$, toast, errText, Dialogs, Keys, Actions, Slideshow, repaint, Follows */

// The lock screen. With a PIN set the app starts locked; it locks again after the idle time
// in Settings, when the computer locks or sleeps, and on Ctrl+Shift+L. While it's up, every
// picture and video in the window is unloaded (and put back after), and the main process
// answers nothing but the lock. It hides the app; it doesn't encrypt anything.

const PinLock = (() => {
  /** @type {HTMLElement | null} */
  let screen = null;
  /** @type {LockStatus} */
  let st = { hasPin: false, hasKey: false, locked: false, idleMin: 15, waitMs: 0 };
  /** @type {Array<() => void>} */
  let waiting = [];
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let tick;

  /** Every picture and video, unloaded; the source kept to put back. */
  function unloadMedia() {
    for (const v of /** @type {HTMLVideoElement[]} */ ($$('video'))) { try { v.pause(); } catch { /* gone */ } }
    for (const el of /** @type {Array<HTMLImageElement | HTMLVideoElement>} */ ($$('img[src], video[src]'))) {
      if (screen && screen.contains(el)) continue;
      el.dataset.lockSrc = el.getAttribute('src') || '';
      el.removeAttribute('src');
      if (el instanceof HTMLVideoElement) el.load();
    }
  }
  function reloadMedia() {
    for (const el of /** @type {HTMLElement[]} */ ($$('[data-lock-src]'))) {
      const src = el.dataset.lockSrc || '';
      delete el.dataset.lockSrc;
      if (src) el.setAttribute('src', src);
    }
  }

  /** Each element's inert state before locking, put back after. @type {Map<Element, boolean>} */
  let wasInert = new Map();
  /** While locked, keys reach only the lock screen. @param {KeyboardEvent} e */
  const guard = (e) => { if (screen && !(e.target instanceof Node && screen.contains(e.target))) { e.stopImmediatePropagation(); e.preventDefault(); } };

  function show() {
    if (screen) return;
    window.addEventListener('keydown', guard, true);
    Actions.closeZoom();
    if (typeof Slideshow !== 'undefined') Slideshow.pause();
    // Full screen would hide the lock screen.
    if (document.fullscreenElement) document.exitFullscreen().catch(() => { /* already out */ });
    unloadMedia();
    // Everything else stays as it was (an open dialog too), out of sight and out of reach.
    wasInert = new Map([...document.body.children].map((el) => [el, /** @type {HTMLElement} */ (el).inert]));
    for (const el of wasInert.keys()) /** @type {HTMLElement} */ (el).inert = true;
    document.body.classList.add('locked');
    /** When the wait after wrong PINs ends (0: no wait). */
    let waitingUntil = 0;
    const pin = /** @type {HTMLInputElement} */ (h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 8, placeholder: 'PIN', 'aria-label': 'PIN', spellcheck: 'false' }));
    const msg = h('div', { class: 'lock-msg', role: 'status' });
    const go = /** @type {HTMLButtonElement} */ (h('button', { class: 'accent' }, 'Unlock'));
    const tryIt = async () => {
      go.disabled = true;
      try {
        const r = await e6.lock.unlock(pin.value);
        pin.value = '';
        if (r.ok) return; // lock:changed hides the screen
        countdown(r.waitMs, r.left);
      } catch (e) { msg.textContent = errText(e); } finally { if (waitingUntil <= Date.now()) go.disabled = false; pin.focus(); }
    };
    /** @param {number} waitMs @param {number | null} left */
    function countdown(waitMs, left) {
      clearInterval(tick);
      if (waitMs <= 0) { msg.textContent = left ? `That PIN isn't right. ${left} more ${left === 1 ? 'try' : 'tries'} before you have to wait.` : 'That PIN isn\'t right.'; return; }
      waitingUntil = Date.now() + waitMs;
      const paint = () => {
        const s = Math.ceil((waitingUntil - Date.now()) / 1000);
        if (s <= 0) { clearInterval(tick); waitingUntil = 0; go.disabled = false; pin.disabled = false; msg.textContent = 'Try again.'; pin.focus(); return; }
        go.disabled = true; pin.disabled = true;
        msg.textContent = `Too many wrong PINs. Wait ${s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`}.`;
      };
      paint();
      tick = setInterval(paint, 500);
    }
    pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); tryIt(); } e.stopPropagation(); });
    pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 8); });
    go.onclick = tryIt;
    const forgot = h('button', { class: 'link' }, 'Forgot PIN?');
    // Forgot PIN: the saved e621 API key removes the PIN (nothing else). Without it, the PIN
    // goes together with what it kept private: the sign-in, search history, viewed list and cache.
    // Everything is asked on the lock screen itself (dialogs can't open while locked).
    /** @param {HTMLElement} box where the sign-out step is shown */
    const resetStep = (box) => {
      const go2 = h('button', { class: 'danger' }, 'Yes, sign out');
      const keep = h('button', {}, 'Keep it');
      const out = h('div', { class: 'small' });
      const ask = h('div', { class: 'lock-confirm' },
        h('div', {}, 'This also clears your saved e621 username and API key, your search history, your list of viewed posts and the cache. Saved posts, saved searches, follows and other settings stay. The app restarts.'),
        h('div', { class: 'lock-row' }, go2, keep), out);
      go2.onclick = async () => {
        go2.disabled = true; keep.disabled = true;
        try { await e6.lock.forgotReset(); out.textContent = 'Signed out. Restarting…'; } catch (e) { out.textContent = errText(e); go2.disabled = false; keep.disabled = false; }
      };
      keep.onclick = () => { box.replaceChildren(resetBtn(box)); };
      box.replaceChildren(ask);
      keep.focus(); // a stray Enter keeps the PIN
    };
    /** @param {HTMLElement} box */
    const resetBtn = (box) => h('button', { class: 'danger', onclick: () => resetStep(box) }, 'Sign out and remove the PIN');
    forgot.onclick = () => {
      if (!st.hasKey) {
        const box = h('div', {});
        msg.replaceChildren(h('div', {}, 'No e621 API key is saved, so the PIN can only be removed by signing out.'), box);
        box.replaceChildren(resetBtn(box));
        return;
      }
      const key = /** @type {HTMLInputElement} */ (h('input', { type: 'password', class: 'lock-key', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your e621 API key', placeholder: 'Your e621 API key' }));
      const send = /** @type {HTMLButtonElement} */ (h('button', { class: 'accent' }, 'Remove PIN'));
      const note = h('div', { class: 'small', role: 'status' });
      /** @type {ReturnType<typeof setInterval> | undefined} */
      let keyTick;
      /** @param {number} waitMs */
      const keyWait = (waitMs) => {
        clearInterval(keyTick);
        const until = Date.now() + waitMs;
        const paint = () => {
          const left = Math.ceil((until - Date.now()) / 1000);
          if (left <= 0) { clearInterval(keyTick); key.disabled = false; send.disabled = false; note.textContent = 'Try again.'; key.focus(); return; }
          key.disabled = true; send.disabled = true;
          note.textContent = `Too many wrong tries. Wait ${left >= 60 ? `${Math.floor(left / 60)} min ${left % 60} s` : `${left} s`}.`;
        };
        paint();
        keyTick = setInterval(paint, 500);
      };
      const tryKey = async () => {
        if (!key.value.trim()) { key.focus(); return; }
        send.disabled = true;
        let waiting = false;
        try {
          const r = await e6.lock.forgotKey(key.value);
          key.value = '';
          if (r.ok) { note.textContent = 'PIN removed. Restarting…'; return; }
          if (r.waitMs) { waiting = true; keyWait(r.waitMs); return; }
          note.textContent = 'That isn\'t the saved API key. If you\'ve made a new key on e621 since, sign out below instead.';
        } catch (e) { note.textContent = errText(e); } finally { if (!waiting) send.disabled = false; }
      };
      send.onclick = tryKey;
      key.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); tryKey(); } e.stopPropagation(); });
      const box = h('div', {});
      box.replaceChildren(resetBtn(box));
      msg.replaceChildren(
        h('div', {}, 'Enter the e621 API key saved in this app to remove the PIN. Nothing else changes. You can copy it from e621 (Account → Manage API Access), as long as you haven\'t made a new one since.'),
        h('div', { class: 'lock-row' }, key, send), note,
        h('div', { class: 'small' }, 'Don\'t have it? You can remove the PIN by signing out instead:'), box);
      if (waitingUntil > Date.now()) keyWait(waitingUntil - Date.now());
      setTimeout(() => key.focus(), 0);
    };
    screen = h('div', { id: 'lockScreen', class: 'lock-screen', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Locked' },
      h('div', { class: 'lock-box' },
        h('div', { class: 'lock-title' }, 'F-e6-tch'),
        h('div', { class: 'lock-sub' }, st.hasPin ? 'Locked. Enter your PIN to go on.' : 'Locked.'),
        st.hasPin ? h('div', { class: 'lock-row' }, pin, go) : h('div', { class: 'lock-row' }, go),
        msg,
        st.hasPin ? forgot : null));
    document.body.append(screen);
    if (st.waitMs > 0) countdown(st.waitMs, 0);
    setTimeout(() => (st.hasPin ? pin : go).focus(), 50);
  }

  function hide() {
    clearInterval(tick);
    if (!screen) return;
    window.removeEventListener('keydown', guard, true);
    screen.remove();
    screen = null;
    document.body.classList.remove('locked');
    for (const [el, was] of wasInert) /** @type {HTMLElement} */ (el).inert = was;
    wasInert = new Map();
    reloadMedia();
    // Pictures asked for while locked were refused: ask again. Follows caught up too.
    if (S.settings) { repaint(); Follows.refresh(); }
    const w = waiting; waiting = [];
    for (const f of w) f();
  }

  /** @param {LockStatus} s */
  function apply(s) {
    st = s;
    if (s.locked) show(); else hide();
  }

  /** At start: waits while the app is locked. */
  async function gate() {
    e6.lock.onChanged(apply);
    try { st = await e6.lock.status(); } catch { return; }
    if (!st.locked) return;
    await new Promise((resolve) => { waiting.push(() => resolve(undefined)); show(); });
  }

  function setup() {
    Keys.on('lock', () => { e6.lock.lock().then(apply).catch((e) => toast(errText(e), 'err')); });
  }

  /** The PIN dialog: set, change or remove. @param {boolean} hasPin @param {() => void} done */
  function pinDialog(hasPin, done) {
    const cur = /** @type {HTMLInputElement} */ (h('input', { type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'off' }));
    const next = /** @type {HTMLInputElement} */ (h('input', { type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'off' }));
    const again = /** @type {HTMLInputElement} */ (h('input', { type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'off' }));
    const msg = h('div', { class: 'note' });
    const ok = h('button', { class: 'accent' }, hasPin ? 'Change PIN' : 'Set PIN');
    const remove = h('button', { class: 'danger' }, 'Remove PIN');
    /** @param {string} n */
    const submit = async (n) => {
      if (n && !/^\d{4,8}$/.test(n)) { msg.textContent = 'A PIN is 4 to 8 digits.'; return; }
      if (n && n !== again.value) { msg.textContent = 'The two new PINs don\'t match.'; return; }
      try {
        st = await e6.lock.setPin(cur.value, n);
        Dialogs.close(); // goes back to Settings (onClose)
        toast(n ? 'PIN set. The app asks for it when it starts and after you\'ve been away.' : 'PIN removed.', 'ok', 6000);
      } catch (e) { msg.textContent = errText(e); }
    };
    ok.onclick = () => submit(next.value);
    remove.onclick = () => submit('');
    for (const el of [cur, next, again]) {
      el.addEventListener('input', () => { el.value = el.value.replace(/\D/g, '').slice(0, 8); });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } });
    }
    const row = (/** @type {string} */ label, /** @type {HTMLElement} */ el) => h('div', { class: 'row' }, h('label', {}, label), el);
    Dialogs.show(hasPin ? 'Change PIN' : 'Set a PIN', [
      hasPin ? row('Current PIN', cur) : null,
      row('New PIN (4 to 8 digits)', next),
      row('New PIN again', again),
      msg,
      h('div', { class: 'note' }, 'The lock hides the app from anyone at your computer. It doesn\'t encrypt anything: your saved posts are ordinary files in your folders.'),
    ], [h('button', { onclick: () => Dialogs.close() }, 'Cancel'), ...(hasPin ? [remove] : []), ok], { onClose: done });
    setTimeout(() => (hasPin ? cur : next).focus(), 50);
  }

  /** The Settings part.
   * @param {UiSettings} s @param {() => Promise<boolean>} saveFirst  saves the Settings dialog's edits */
  function settingsPart(s, saveFirst) {
    const idle = /** @type {HTMLSelectElement} */ (h('select', {}, ...[[0, 'never'], [5, 'after 5 min'], [15, 'after 15 min'], [30, 'after 30 min'], [60, 'after 1 hour']]
      .map(([v, t]) => h('option', { value: String(v), selected: s.lockIdleMin === v }, String(t)))));
    const state = h('span', { class: 'small' }, st.hasPin ? 'A PIN is set.' : 'No PIN set.');
    const btn = h('button', {}, st.hasPin ? 'Change or remove PIN…' : 'Set a PIN…');
    // Saves the rest of Settings first; Settings comes back after, with the new state.
    btn.onclick = async () => { if (await saveFirst()) pinDialog(st.hasPin, () => Dialogs.open('settings')); };
    const el = h('div', {},
      h('div', { class: 'row' }, btn, state),
      h('div', { class: 'row' }, h('label', {}, 'Lock when I\'m away'), idle, h('span', { class: 'small' }, 'away = no mouse or keyboard on this computer')),
      h('div', { class: 'note' }, 'With a PIN, the app asks for it when it starts, after the time above, and when your computer locks or sleeps. Ctrl+Shift+L locks it at once (with no PIN it just covers the screen). The lock hides the app; it doesn\'t encrypt your folders.'));
    return { el, value: () => ({ lockIdleMin: Number(idle.value) }) };
  }

  return { gate, setup, settingsPart, apply, isLocked: () => !!screen };
})();
