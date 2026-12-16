'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) { const e = new Error(r.error); e.status = r.status; throw e; }
  return r.value;
}

const on = (channel) => (fn) => {
  const h = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('e6', {
  settings: { get: () => call('settings:get'), set: (p) => call('settings:set', p), defaults: () => call('settings:defaults') },
  posts: {
    search: (o) => call('posts:search', o),
    get: (id) => call('posts:get', id),
    byIds: (ids) => call('posts:byIds', ids),
  },
  tags: { info: (names, prio) => call('tags:info', names, prio), autocomplete: (q) => call('tags:autocomplete', q) },
  pools: { info: (ids) => call('pools:info', ids), find: (t) => call('pool:find', t), posts: (id) => call('pool:posts', id) },
  sets: { find: (t) => call('set:find', t) },
  library: {
    scan: () => call('library:scan'),
    saved: (ids) => call('library:saved', ids),
    posts: (f) => call('library:posts', f),
    targets: () => call('library:targets'),
    save: (ids, dest) => call('save:run', ids, dest),
    onProgress: on('save:progress'),
    onChanged: on('library:changed'),
  },
  compact: { plan: () => call('compact:plan'), tools: () => call('compact:tools'), run: (folders, format, useJxl) => call('compact:run', folders, format, useJxl), onProgress: on('compact:progress') },
  reverse: {
    // Both give { token, name, size }; the file itself stays in the main process and is
    // read through e6media://pick/<token>.
    pick: () => call('reverse:pick'),
    fromDrop: (file) => call('reverse:register', webUtils.getPathForFile(file)),
    md5: (token) => call('reverse:md5', token),
    iqdb: (args) => call('reverse:iqdb', args),
  },
  cache: { stats: () => call('cache:stats'), clear: () => call('cache:clear') },
  shell: {
    open: (url) => call('shell:open', url),
    openPath: (p) => call('shell:openPath', p),
    pickFolder: (start) => call('dialog:folder', start),
  },
  app: { info: () => call('app:info') },
  onApiStatus: on('api:status'),
});
