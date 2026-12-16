'use strict';
// The job manager: saves (by hand and auto-save), Compact and the other long tasks run
// here, so the Jobs drawer can show them all and cancel or retry them.
//
// Jobs that download share one "net" lane and run one at a time; local jobs (Compact,
// exports) have their own lane and can run alongside one download. api.js still spaces
// every request. Nothing is kept across restarts, and there is no pause.

const { errorMessage } = require('./util');

const KEEP_FINISHED = 50;

/**
 * @typedef {object} JobContext
 * @property {(done: number, total?: number) => void} progress
 * @property {(bytes: number) => void} addBytes
 * @property {(id: number | null, reason: string) => void} fail
 * @property {() => boolean} cancelled  true once Cancel is clicked; stop after the current item
 */

/**
 * @typedef {object} JobSpec
 * @property {JobKind} kind
 * @property {string} label
 * @property {'net' | 'local'} lane
 * @property {number} [total]
 * @property {(ctx: JobContext) => Promise<any>} run
 * @property {(failedIds: number[]) => JobSpec | null} [retry]  the job for "Retry failed"
 */

/** @typedef {JobInfo & { spec: JobSpec, cancelRequested: boolean, promise: Promise<any>, start: () => void, settle: (v: any) => void }} Job */

/** @type {Job[]} */
const jobs = [];
let nextId = 1;
/** @type {(list: JobInfo[]) => void} */
let onChange = () => { /* set by setListener */ };
/** @type {NodeJS.Timeout | null} */
let pending = null;

/** @param {Job} j @returns {JobInfo} */
function info(j) {
  const { id, kind, label, lane, total, done, failed, bytes, startedAt, finishedAt, state, error, canRetry } = j;
  return { id, kind, label, lane, total, done, failed: failed.slice(0, 200), failedCount: failed.length, bytes, startedAt, finishedAt, state, error, canRetry };
}
function list() { return jobs.map(info); }

/** Tells the window, at most a few times a second. */
function changed() {
  if (pending) return;
  pending = setTimeout(() => { pending = null; try { onChange(list()); } catch { /* window gone */ } }, 250);
}

/** Starts the next queued job in each lane that is free. Saves the user started go ahead
 *  of auto-saves; otherwise the list order (Move up) decides. */
function pump() {
  for (const lane of ['net', 'local']) {
    if (jobs.some((j) => j.lane === lane && j.state === 'running')) continue;
    const queued = jobs.filter((j) => j.lane === lane && j.state === 'queued');
    const next = queued.find((j) => j.kind !== 'autosave') || queued[0];
    if (next) next.start();
  }
}

/** Drops the oldest finished jobs beyond the limit. */
function trim() {
  const finished = jobs.filter((j) => j.state !== 'queued' && j.state !== 'running');
  for (const j of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) jobs.splice(jobs.indexOf(j), 1);
}

/**
 * Queues a job.
 * @param {JobSpec} spec
 * @returns {{ id: number, promise: Promise<any> }}
 */
function submit(spec) {
  /** @type {(v: any) => void} */
  let resolve = () => { /* replaced below */ };
  /** @type {(e: unknown) => void} */
  let reject = () => { /* replaced below */ };
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  /** @type {Job} */
  const job = {
    id: nextId++, kind: spec.kind, label: spec.label, lane: spec.lane, total: spec.total || 0, done: 0,
    failed: [], failedCount: 0, bytes: 0, startedAt: 0, finishedAt: 0, state: 'queued', error: '', canRetry: false,
    spec, cancelRequested: false, promise, settle: resolve,
    start: () => {
      job.state = 'running'; job.startedAt = Date.now(); changed();
      /** @type {JobContext} */
      const ctx = {
        progress: (done, total) => { job.done = done; if (total !== undefined) job.total = total; changed(); },
        addBytes: (b) => { job.bytes += b; changed(); },
        fail: (id, reason) => { job.failed.push({ id, reason }); changed(); },
        cancelled: () => job.cancelRequested,
      };
      // Through a promise, so a run that throws straight away still ends the job.
      Promise.resolve().then(() => spec.run(ctx)).then((v) => {
        job.state = job.cancelRequested ? 'cancelled' : 'done';
        resolve(v);
      }, (e) => {
        job.state = job.cancelRequested ? 'cancelled' : 'failed';
        job.error = errorMessage(e);
        reject(e);
      }).finally(() => {
        job.finishedAt = Date.now();
        job.canRetry = !!spec.retry && job.failed.some((f) => f.id !== null);
        trim(); changed(); pump();
      });
    },
  };
  // Nobody may be waiting on it (auto-save); its outcome is shown in the drawer.
  promise.catch(() => { /* reported through the job's state */ });
  jobs.push(job);
  changed();
  pump();
  return { id: job.id, promise };
}

/** @param {unknown} id */
const find = (id) => jobs.find((j) => j.id === Number(id));

/**
 * Cancel: a queued job never starts; a running one stops after its current item.
 * @param {unknown} id
 */
function cancel(id) {
  const j = find(id);
  if (!j) return;
  if (j.state === 'queued') {
    j.state = 'cancelled'; j.finishedAt = Date.now();
    j.settle(null);
  } else if (j.state === 'running') j.cancelRequested = true;
  changed();
}

/**
 * Moves a queued job ahead of the queued job before it in its lane.
 * @param {unknown} id
 */
function moveUp(id) {
  const j = find(id);
  if (!j || j.state !== 'queued') return;
  const i = jobs.indexOf(j);
  for (let k = i - 1; k >= 0; k--) {
    if (jobs[k].lane === j.lane && jobs[k].state === 'queued') { jobs.splice(i, 1); jobs.splice(k, 0, j); break; }
  }
  changed();
}

/**
 * Queues the failures of a finished job as a new job.
 * @param {unknown} id
 */
function retryFailed(id) {
  const j = find(id);
  if (!j || !j.canRetry || !j.spec.retry) return null;
  const ids = [...new Set(j.failed.map((f) => f.id).filter((x) => x !== null))];
  const spec = j.spec.retry(/** @type {number[]} */ (ids));
  j.canRetry = false; changed();
  return spec ? submit(spec).id : null;
}

/** Removes finished jobs from the list. */
function clearFinished() {
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].state !== 'queued' && jobs[i].state !== 'running') jobs.splice(i, 1);
  changed();
}

/** How many jobs are queued or running. */
function active() { return jobs.filter((j) => j.state === 'queued' || j.state === 'running').length; }

/** @param {(list: JobInfo[]) => void} fn */
function setListener(fn) { onChange = fn; }

module.exports = { submit, list, cancel, moveUp, retryFailed, clearFinished, active, setListener };
