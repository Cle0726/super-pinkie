// Pure continuation-wake tracker for K8-1 P6 -- equivalent of `ProviderContinuationService`.
// Background: briefs/cle-core-1120/T3-PORT-PLAN.md section 4, row P6 ("后台命令完成后叫醒父
// 线程... 子任务跑完后台命令，父会话必须被唤醒，不当'空闲'释放"); briefs/cle-core-1120/
// T3-EVENTS.md's `command_execution` row (`monitor` / `completionWake`, marked "要适配... C.le.
// 缺") and `run.background-work-cancelled` row (marked "C.le. 缺").
//
// This is a pure new module. It does not touch services/mode-architecture/index.mjs (owned
// by the parallel P199-A change) and does not add pending-requests.mjs (owned by the
// parallel P198 change). It emits onto services/mode-architecture/thread-events.mjs's
// generic `append` only -- that module's own docstring says an unrecognized `kind` simply
// advances the sequence and is never validated or filtered, so a new `continuation_wake` /
// `continuation_cancelled` kind composes safely here without needing to edit
// thread-events.mjs itself (license/edit boundary: this file never quotes or ports any
// t3code source, see T3-LICENSES.md).
//
// What this module is deliberately NOT: it does not own run-lifecycle state (that is
// services/mode-architecture/thread-lifecycle.mjs's job). A caller that already tracks a
// thread as running/idle/waiting via thread-lifecycle.mjs tells this tracker the same thing
// through markThreadActive/markThreadIdle so the two modules stay decoupled but composable.
//
// Public shape:
//   createContinuationWakeTracker(store):
//     registerBackgroundWork(threadId, jobId, detail) -> record
//       Starts tracking one background command/subtask for a thread. Throws on an empty
//       threadId/jobId or on registering an already-pending jobId twice.
//     markThreadActive(threadId) / markThreadIdle(threadId)
//       Tells the tracker whether the parent thread is currently attended (running) or has
//       already been released idle/waiting. Threads default to "idle" the first time
//       they're seen, matching thread-lifecycle.mjs's own default.
//     markBackgroundWorkDone(threadId, jobId, detail) -> {record, woke, envelope}
//       Completes a registered job. If the parent thread was already idle at completion
//       time, emits a `continuation_wake` envelope via store.append (woke === true,
//       envelope !== null); if the parent was still active, no wake is needed (woke ===
//       false, envelope === null) -- the parent will see the result through its own
//       already-attended stream. Throws on an empty threadId/jobId or on an unknown/already
//       -completed jobId (double-completion is rejected, not silently ignored).
//     cancelBackgroundWork(threadId, jobId, detail) -> {record, envelope}
//       Cancels a registered job. Unlike completion, cancellation always emits a
//       `continuation_cancelled` envelope regardless of whether the parent is active or
//       idle (T3-EVENTS.md's `run.background-work-cancelled` is unconditional). Throws on
//       an empty threadId/jobId or on an unknown/already-resolved jobId.
//     getPendingWork(threadId) -> [{jobId, detail, startedAt}, ...]
//       Still-registered (not yet completed/cancelled) jobs for a thread, oldest first.
//     snapshot() -> [{threadId, active, pending: [...]}, ...]
//       Every thread the tracker has ever seen, each with its current active flag and
//       still-pending jobs.

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

/**
 * Create a tracker bound to one thread-events store. `store` must implement `append` (see
 * thread-events.mjs's createThreadEventStore -- it does).
 */
export function createContinuationWakeTracker(store) {
  if (!store || typeof store.append !== 'function') {
    throw new TypeError('store must implement append (see thread-events.mjs)');
  }

  // threadId -> {active: boolean, jobs: Map<jobId, {detail, startedAt}>}
  const threads = new Map();

  function stateFor(threadId) {
    let state = threads.get(threadId);
    if (!state) {
      state = {active: false, jobs: new Map()};
      threads.set(threadId, state);
    }
    return state;
  }

  function requireJob(state, threadId, jobId, action) {
    const job = state.jobs.get(jobId);
    if (!job) {
      throw new TypeError(`cannot ${action}: no pending background work ${jobId} for thread ${threadId}`);
    }
    return job;
  }

  function registerBackgroundWork(threadId, jobId, detail) {
    assertNonEmptyString(threadId, 'threadId');
    assertNonEmptyString(jobId, 'jobId');
    const state = stateFor(threadId);
    if (state.jobs.has(jobId)) {
      throw new TypeError(`background work ${jobId} is already registered for thread ${threadId}`);
    }
    const record = {jobId, detail, startedAt: Date.now()};
    state.jobs.set(jobId, record);
    return {...record};
  }

  function markThreadActive(threadId) {
    assertNonEmptyString(threadId, 'threadId');
    stateFor(threadId).active = true;
  }

  function markThreadIdle(threadId) {
    assertNonEmptyString(threadId, 'threadId');
    stateFor(threadId).active = false;
  }

  function markBackgroundWorkDone(threadId, jobId, detail) {
    assertNonEmptyString(threadId, 'threadId');
    assertNonEmptyString(jobId, 'jobId');
    const state = stateFor(threadId);
    const job = requireJob(state, threadId, jobId, 'complete');
    state.jobs.delete(jobId);
    const record = {jobId, detail: detail === undefined ? job.detail : detail, startedAt: job.startedAt, endedAt: Date.now()};

    // The whole point of this module: only wake the parent when it had already been
    // released idle/waiting. An active (attended) parent will see the result through its
    // own already-open stream, so waking it again would be a duplicate signal.
    const woke = state.active === false;
    let envelope = null;
    if (woke) {
      envelope = store.append(threadId, 'continuation_wake', {
        jobId,
        detail: record.detail,
        startedAt: record.startedAt,
        endedAt: record.endedAt,
      });
    }
    return {record, woke, envelope};
  }

  function cancelBackgroundWork(threadId, jobId, detail) {
    assertNonEmptyString(threadId, 'threadId');
    assertNonEmptyString(jobId, 'jobId');
    const state = stateFor(threadId);
    const job = requireJob(state, threadId, jobId, 'cancel');
    state.jobs.delete(jobId);
    const record = {jobId, detail: detail === undefined ? job.detail : detail, startedAt: job.startedAt, endedAt: Date.now()};

    // Cancellation is unconditional (T3-EVENTS.md's run.background-work-cancelled has no
    // "only if idle" carve-out): the parent needs to know its background work was killed
    // whether or not it is currently attended, so it never just silently waits forever.
    const envelope = store.append(threadId, 'continuation_cancelled', {
      jobId,
      detail: record.detail,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
    });
    return {record, envelope};
  }

  function getPendingWork(threadId) {
    assertNonEmptyString(threadId, 'threadId');
    const state = threads.get(threadId);
    if (!state) return [];
    return [...state.jobs.values()]
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((job) => ({...job}));
  }

  function snapshot() {
    return [...threads.entries()].map(([threadId, state]) => ({
      threadId,
      active: state.active,
      pending: [...state.jobs.values()]
        .sort((a, b) => a.startedAt - b.startedAt)
        .map((job) => ({...job})),
    }));
  }

  return Object.freeze({
    registerBackgroundWork,
    markThreadActive,
    markThreadIdle,
    markBackgroundWorkDone,
    cancelBackgroundWork,
    getPendingWork,
    snapshot,
  });
}
