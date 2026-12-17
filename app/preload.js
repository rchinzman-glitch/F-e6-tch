'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

/**
 * Calls a main-process handler and unwraps its IpcResult.
 * @param {string} channel
 * @param {...unknown} args
 * @returns {Promise<any>}
 */
async function call(channel, ...args) {
  /** @type {IpcResult<unknown>} */
  const r = await ipcRenderer.invoke(channel, ...args);
  // A plain object, not an Error: an Error crossing to the page keeps only its message, and
  // the page needs the HTTP status too (Reader's offline fallback, "check your API key").
  if (!r.ok) {
    /** @type {BridgeFailure} */
    const failure = { message: r.error, status: r.status ?? 0 };
    throw failure;
  }
  return r.value;
}

/**
 * @template T
 * @param {string} channel
 * @returns {Subscribe<T>}
 */
const on = (channel) => (fn) => {
  /** @param {Electron.IpcRendererEvent} _e @param {T} payload */
  const h = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

/** @type {E6Bridge} */
const bridge = {
  settings: { get: () => call('settings:get'), set: (p) => call('settings:set', p), defaults: () => call('settings:defaults'), appearance: () => call('appearance:get'), onAppearance: on('appearance:changed') },
  posts: {
    search: (o) => call('posts:search', o),
    get: (id) => call('posts:get', id),
    favorite: (id, on) => call('posts:favorite', id, on),
    vote: (id, score) => call('posts:vote', id, score),
    byIds: (ids) => call('posts:byIds', ids),
  },
  tags: { info: (names, prio) => call('tags:info', names, prio), autocomplete: (q) => call('tags:autocomplete', q),
    aliases: (names) => call('tags:aliases', names), suggest: (name) => call('tags:suggest', name) },
  pools: { info: (ids) => call('pools:info', ids), find: (t) => call('pool:find', t), posts: (id) => call('pool:posts', id) },
  sets: { find: (t) => call('set:find', t) },
  library: {
    scan: () => call('library:scan'),
    saved: (ids) => call('library:saved', ids),
    posts: (f) => call('library:posts', f),
    targets: () => call('library:targets'),
    stats: () => call('library:stats'),
    folderPool: (t) => call('library:folderPool', t),
    save: (ids, dest, ref, opts) => call('save:run', ids, dest, ref, opts),
    remove: (ids) => call('library:remove', ids),
    copiesOf: (ids) => call('library:copiesOf', ids),
    onProgress: on('save:progress'),
    onChanged: on('library:changed'),
  },
  compact: { plan: () => call('compact:plan'), tools: () => call('compact:tools'), run: (folders, opts) => call('compact:run', folders, opts), onProgress: on('compact:progress') },
  viewed: { list: () => call('viewed:list'), mark: (ids) => call('viewed:mark', ids), clear: () => call('viewed:clear'), undoClear: () => call('viewed:undoClear'), problem: () => call('viewed:problem') },
  reverse: {
    // Both give { token, name, size }; the file itself stays in the main process and is
    // read through e6media://pick/<token>.
    pick: () => call('reverse:pick'),
    // A file on disk goes by its path; one dragged from a browser (no path) as its bytes.
    fromDrop: async (file) => {
      const p = webUtils.getPathForFile(file);
      if (p) return call('reverse:register', p);
      if (file.size > 200 * 1024 * 1024) throw new Error('That file is over 200 MB');
      return call('reverse:bytes', new Uint8Array(await file.arrayBuffer()), file.name, file.type);
    },
    url: (url) => call('reverse:url', url),
    md5: (token) => call('reverse:md5', token),
    iqdb: (args) => call('reverse:iqdb', args),
    fluffle: (args) => call('reverse:fluffle', args),
  },
  follows: {
    list: () => call('follows:list'),
    status: () => call('follows:status'),
    add: (f) => call('follows:add', f),
    remove: (id) => call('follows:remove', id),
    restore: (id) => call('follows:restore', id),
    setAutoSave: (id, on) => call('follows:autoSave', id, on),
    seen: (id, ids) => call('follows:seen', id, ids),
    checkNow: () => call('follows:checkNow'),
    onStatus: on('follows:status'),
    onChanged: on('follows:changed'),
  },
  record: {
    removedOf: (ids) => call('record:removedOf', ids),
    list: () => call('record:list'),
    unremove: (ids) => call('record:unremove', ids),
    problem: () => call('record:problem'),
  },
  media: {
    readerWanted: (ids, gen) => call('media:readerWanted', ids, gen),
  },
  file: {
    saveJson: (name, data) => call('file:saveJson', name, data),
    openJson: () => call('file:openJson'),
  },
  lock: {
    status: () => call('lock:status'),
    lock: () => call('lock:lock'),
    unlock: (pin) => call('lock:unlock', pin),
    setPin: (current, next) => call('lock:setPin', current, next),
    forgotKey: (key) => call('lock:forgotKey', key),
    forgotReset: () => call('lock:forgotReset'),
    onChanged: on('lock:changed'),
  },
  backup: {
    save: (opts) => call('backup:save', opts),
    open: () => call('backup:open'),
    restore: (token, opts) => call('backup:restore', token, opts),
    undo: () => call('backup:undo'),
    status: () => call('backup:status'),
    openFolder: () => call('backup:openFolder'),
  },
  tidy: {
    duplicates: () => call('tidy:duplicates'),
    removeCopies: (files) => call('tidy:removeCopies', files),
    better: () => call('tidy:better'),
    replace: (oldId, newId, file) => call('tidy:replace', oldId, newId, file),
    ignore: (id, better) => call('tidy:ignore', id, better),
  },
  reader: {
    progress: (poolId) => call('reader:progress', poolId),
    setProgress: (entry) => call('reader:setProgress', entry),
    // For quitting: sendSync, so it arrives before the window goes.
    setProgressNow: (entry) => { ipcRenderer.sendSync('reader:setProgressSync', entry); },
  },
  search: {
    setHistory: (list) => call('search:setHistory', list),
  },
  notes: {
    get: (ids) => call('notes:get', ids),
  },
  artist: {
    info: (name, opts) => call('artist:info', name, opts),
  },
  cbz: {
    plan: (src) => call('cbz:plan', src),
    export: (src, opts) => call('cbz:export', src, opts),
    show: (file) => call('cbz:show', file),
  },
  check: {
    run: (folder, deep) => call('check:run', folder, deep),
    redownload: (items) => call('check:redownload', items),
    addUnlisted: (items) => call('check:addUnlisted', items),
    rebuild: (folder) => call('check:rebuild', folder),
    saveReport: (text) => call('check:saveReport', text),
  },
  jobs: {
    list: () => call('jobs:list'),
    cancel: (id) => call('jobs:cancel', id),
    moveUp: (id) => call('jobs:moveUp', id),
    retry: (id) => call('jobs:retry', id),
    clear: () => call('jobs:clear'),
    onChanged: on('jobs:changed'),
  },
  cache: { stats: () => call('cache:stats'), clear: () => call('cache:clear') },
  shell: {
    open: (url) => call('shell:open', url),
    openPath: (p) => call('shell:openPath', p),
    pickFolder: (start) => call('dialog:folder', start),
  },
  app: { info: () => call('app:info') },
  onApiStatus: on('api:status'),
};

contextBridge.exposeInMainWorld('e6', bridge);
