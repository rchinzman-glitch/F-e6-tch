'use strict';
/* global e6, h, $, setSource, toast, fmtBytes, errText, refreshLibraryCount */

// The Jobs drawer: saves, auto-saves, Compact and other long tasks, run by the job manager
// in the main process (main/jobs.js). Cancel, Move up, Retry failed and Clear finished.

const Jobs = (() => {
  /** @type {JobInfo[]} */
  let jobs = [];
  /** @type {Set<number>} jobs already seen finishing, so the library recount runs once each */
  const finished = new Set();

  const isActive = (/** @type {JobInfo} */ j) => j.state === 'queued' || j.state === 'running';

  /** @param {number} sec */
  function dur(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '';
    if (sec < 60) return `${Math.round(sec)} s`;
    if (sec < 3600) return `${Math.round(sec / 60)} min`;
    return `${(sec / 3600).toFixed(1)} h`;
  }

  /** @param {JobInfo} j */
  function rateText(j) {
    if (j.state !== 'running' || !j.startedAt) return '';
    const sec = (Date.now() - j.startedAt) / 1000;
    if (sec < 2 || !j.done) return '';
    const parts = [];
    if (j.bytes) parts.push(`${fmtBytes(j.bytes / sec)}/s`);
    else parts.push(`${(j.done / sec * 60).toFixed(j.done / sec < 1 ? 1 : 0)}/min`);
    if (j.total > j.done) parts.push(`about ${dur((j.total - j.done) / (j.done / sec))} left`);
    return parts.join(' · ');
  }

  const STATE = { queued: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };

  /** @param {JobInfo} j */
  function row(j) {
    const pct = j.total ? Math.min(100, 100 * j.done / j.total) : (j.state === 'done' ? 100 : 0);
    const fails = j.failedCount ? h('details', {},
      h('summary', {}, `${j.failedCount} failed`),
      h('div', { class: 'fails' }, ...j.failed.map((f) => h('div', {},
        f.id !== null ? h('a', { href: '#', title: 'Open this post', onclick: (/** @type {Event} */ e) => { e.preventDefault(); close(); setSource({ type: 'post', id: /** @type {number} */ (f.id) }); } }, `#${f.id}`) : null,
        f.id !== null ? ': ' : '', f.reason)),
      j.failedCount > j.failed.length ? h('div', { class: 'small' }, `…and ${j.failedCount - j.failed.length} more`) : null)) : null;
    /** @param {string} label @param {string} title @param {() => Promise<unknown>} fn */
    const btn = (label, title, fn) => h('button', { title, onclick: () => fn().catch((e) => toast(errText(e), 'err')) }, label);
    return h('div', { class: `job ${j.state}` },
      h('div', { class: 'job-h' },
        h('span', { class: 'job-label', title: j.label }, j.label),
        h('span', { class: 'small' }, STATE[j.state] + (j.total ? ` · ${j.done}/${j.total}` : ''))),
      h('div', { class: 'progress' }, h('div', { style: { width: `${pct.toFixed(1)}%` } })),
      h('div', { class: 'job-f' },
        h('span', { class: 'small' }, j.error ? `Stopped: ${j.error}` : rateText(j)),
        h('span', { class: 'grow' }),
        j.state === 'queued' ? btn('Move up', 'Run this before the job queued ahead of it', () => e6.jobs.moveUp(j.id)) : null,
        isActive(j) ? btn('Cancel', j.state === 'running' ? 'Stop after the current file. What\'s saved stays saved.' : 'Don\'t run this', () => e6.jobs.cancel(j.id)) : null,
        j.canRetry ? btn('Retry failed', 'Try only the failed posts again, as a new job', () => e6.jobs.retry(j.id)) : null),
      fails);
  }

  function render() {
    const n = jobs.filter(isActive).length;
    const btn = $('#jobsBtn');
    btn.textContent = `Jobs (${n})`;
    btn.classList.toggle('busy', n > 0);
    btn.classList.toggle('idle', n === 0);
    const run = jobs.find((j) => j.state === 'running' && j.lane === 'net') || jobs.find((j) => j.state === 'running');
    $('#stJobs').textContent = run ? `${run.label}: ${run.done}/${run.total || '?'}` : '';
    const drawer = $('#jobsDrawer');
    if (drawer.classList.contains('hidden')) return;
    const list = $('#jobsList');
    list.replaceChildren(...(jobs.length ? [...jobs].reverse().map(row) : [h('div', { class: 'note' }, 'No jobs. Saves, auto-saves and Compact show up here while they run.')]));
  }

  function open() { $('#jobsDrawer').classList.remove('hidden'); render(); }
  function close() { $('#jobsDrawer').classList.add('hidden'); }

  /** @param {JobInfo[]} list */
  function update(list) {
    jobs = list;
    // A save that finished changes the library.
    let recount = false;
    for (const j of jobs) {
      if (!isActive(j) && !finished.has(j.id)) { finished.add(j.id); if (j.kind === 'save' || j.kind === 'autosave' || j.kind === 'compact') recount = true; }
    }
    if (recount) refreshLibraryCount();
    render();
  }

  function setup() {
    $('#jobsBtn').onclick = () => ($('#jobsDrawer').classList.contains('hidden') ? open() : close());
    $('#jobsClose').onclick = close;
    $('#jobsClear').onclick = () => e6.jobs.clear().catch((e) => toast(errText(e), 'err'));
    // Esc closes the drawer (before the grid or viewer sees it), unless a dialog is on top.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || $('#jobsDrawer').classList.contains('hidden') || !$('#modal').classList.contains('hidden')) return;
      e.preventDefault(); e.stopPropagation(); close();
    }, true);
    e6.jobs.onChanged(update);
    e6.jobs.list().then((l) => { for (const j of l) if (!isActive(j)) finished.add(j.id); update(l); }).catch(() => { /* shown on the next change */ });
    // Speed and time left move on even when no event comes.
    setInterval(() => { if (jobs.some((j) => j.state === 'running')) render(); }, 2000);
  }

  return { setup, open, close };
})();
