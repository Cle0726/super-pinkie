// Pure in-memory thread-event log for K8-1's `thread-events`.
// Background: briefs/cle-core-1120/T3-PORT-PLAN.md section 3 (P1 row), T3-EVENTS.md (whole file).
// T3-EVENTS's conclusion (file section 2, item 1): C.le.'s biggest gap is the envelope itself --
// no global sequence, no reconnect/replay, no uniform skip rule for unknown event types. This
// module only fills that layer. It does not port or quote any t3code source (license boundary:
// T3-LICENSES.md) and does not touch any existing business module -- a pure new file; later K8-1
// landing steps decide when/how to wire it in.
//
// Public shape (converged from T3-EVENTS.md section 6, item 1):
//   envelope  {id, sequence, threadId, kind, at, payload, commandId?}
//   subscribe(threadId, listener) -> unsubscribe()
//   replayAfter(threadId, afterSequence) -> {mode, events, synchronized, snapshotSequence?}
//     three cases:
//       a) no afterSequence                      -> snapshot + synchronized
//       b) afterSequence still inside the window  -> delta events + synchronized
//       c) afterSequence older than the window /
//          already pruned                        -> snapshot + synchronized
//   retention window is tracked per thread: at most 128 items, at most 1 MiB cumulative
//   (whichever limit is hit first evicts the oldest retained event).
//   An unrecognized `kind` gets no special handling here -- append() does not validate kind
//   content and replayAfter() does not filter by kind, so "unknown kind just advances the
//   sequence, never errors" falls out naturally.

export const DEFAULT_MAX_ITEMS = 128;
export const DEFAULT_MAX_BYTES = 1024 * 1024; // 1 MiB

const SESSION_REPLACED_REASONS = Object.freeze(['compaction', 'midnight_rollover', 'new_session']);
const LIFECYCLE_STATES = Object.freeze(['queued', 'waiting', 'interrupted']);

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertNonNegativeInt(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(`${label} must be an integer >= 0`);
  }
}

function byteSizeOf(value) {
  // Approximate an event's footprint by its JSON-serialized UTF-8 byte length, matching how
  // the rest of the repo sizes things (TextEncoder/Buffer.byteLength usage elsewhere).
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

let eventIdCounter = 0;
function nextEventId() {
  eventIdCounter += 1;
  return `tev_${Date.now().toString(36)}_${eventIdCounter.toString(36)}`;
}

/**
 * Build one envelope. `sequence` is assigned by the caller (the store); this function only
 * validates shape and freezes the result, so it stays a pure, easily-tested helper.
 */
export function createEnvelope({sequence, threadId, kind, at, payload, commandId} = {}) {
  assertNonNegativeInt(sequence, 'sequence');
  if (sequence < 1) throw new TypeError('sequence must be >= 1');
  assertNonEmptyString(threadId, 'threadId');
  assertNonEmptyString(kind, 'kind');
  const occurredAt = at === undefined ? Date.now() : at;
  if (!Number.isFinite(occurredAt)) {
    throw new TypeError('at must be a finite timestamp (ms)');
  }
  const envelope = {
    id: nextEventId(),
    sequence,
    threadId,
    kind,
    at: occurredAt,
    payload: payload === undefined ? null : payload,
  };
  if (commandId !== undefined) {
    assertNonEmptyString(commandId, 'commandId');
    envelope.commandId = commandId;
  }
  return Object.freeze(envelope);
}

/**
 * Payload for `session_replaced`: compaction / 4am record rollover / user-started-new-session
 * are merged into one event kind (T3-EVENTS.md section 6, item 2). Payload carries the old
 * record key, the new record key, and the reason.
 */
export function sessionReplacedPayload({reason, previousSessionKey, newSessionKey} = {}) {
  if (!SESSION_REPLACED_REASONS.includes(reason)) {
    throw new TypeError(`reason must be one of ${SESSION_REPLACED_REASONS.join(' / ')}, got ${String(reason)}`);
  }
  assertNonEmptyString(previousSessionKey, 'previousSessionKey');
  assertNonEmptyString(newSessionKey, 'newSessionKey');
  return Object.freeze({reason, previousSessionKey, newSessionKey});
}

/**
 * Payload for `lifecycle`: fills in the three missing run states -- queued / waiting /
 * interrupted (T3-EVENTS.md section 6, item 4).
 */
export function lifecyclePayload({state, detail} = {}) {
  if (!LIFECYCLE_STATES.includes(state)) {
    throw new TypeError(`state must be one of ${LIFECYCLE_STATES.join(' / ')}, got ${String(state)}`);
  }
  return Object.freeze(detail === undefined ? {state} : {state, detail});
}

/**
 * Pure version of replayAfter: reads no external state, so the three scenarios and the edge
 * cases are trivial to unit test in isolation.
 *   retainedEvents:  envelopes currently held in the window, ascending by sequence (may be []).
 *   prunedUpTo:      highest sequence ever evicted for this thread (0 if nothing was pruned).
 *   latestSequence:  highest sequence ever seen for this thread (0 if nothing happened yet).
 */
export function replayAfterPure({afterSequence, retainedEvents, prunedUpTo = 0, latestSequence}) {
  const events = Array.isArray(retainedEvents) ? retainedEvents.slice() : [];
  assertNonNegativeInt(latestSequence, 'latestSequence');
  assertNonNegativeInt(prunedUpTo, 'prunedUpTo');

  // a) No cursor at all: hand back a snapshot.
  if (afterSequence === undefined || afterSequence === null) {
    return {mode: 'snapshot', snapshotSequence: latestSequence, events, synchronized: true};
  }
  assertNonNegativeInt(afterSequence, 'afterSequence');

  // c) Cursor is older than the retained window -- already evicted, can't be bridged.
  if (afterSequence < prunedUpTo) {
    return {mode: 'snapshot', snapshotSequence: latestSequence, events, synchronized: true};
  }

  // b) Cursor is inside the window (including "already caught up, nothing new"): delta only.
  const delta = events.filter((event) => event.sequence > afterSequence);
  return {mode: 'delta', events: delta, synchronized: true};
}

/**
 * Create a store that keeps one retention window per thread. `sequence` itself is global
 * across the whole store (T3-EVENTS.md section 2.1: "the sequence is global, each event is a
 * full-record overwrite") even though eviction is scoped per thread.
 */
export function createThreadEventStore({maxItems = DEFAULT_MAX_ITEMS, maxBytes = DEFAULT_MAX_BYTES} = {}) {
  if (!Number.isInteger(maxItems) || maxItems < 1) throw new TypeError('maxItems must be an integer >= 1');
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new TypeError('maxBytes must be an integer >= 1');

  let globalSequence = 0;
  const threads = new Map();
  const subscribers = new Map();

  function stateFor(threadId) {
    let state = threads.get(threadId);
    if (!state) {
      state = {events: [], byteSize: 0, prunedUpTo: 0, lastSequence: 0};
      threads.set(threadId, state);
    }
    return state;
  }

  function evictIfNeeded(state) {
    // Whichever limit is hit first (count or bytes) evicts the oldest retained event.
    // A single event bigger than maxBytes is evicted right after being appended too -- the
    // window never guarantees room for any one event, only that it never exceeds the caps.
    // That is an intentional edge-case behavior, covered by a dedicated unit test.
    while (state.events.length > 0 && (state.events.length > maxItems || state.byteSize > maxBytes)) {
      const removed = state.events.shift();
      state.byteSize -= removed.size;
      state.prunedUpTo = removed.envelope.sequence;
    }
  }

  function append(threadId, kind, payload, {at, commandId} = {}) {
    assertNonEmptyString(threadId, 'threadId');
    assertNonEmptyString(kind, 'kind');
    const state = stateFor(threadId);
    globalSequence += 1;
    const envelope = createEnvelope({sequence: globalSequence, threadId, kind, at, payload, commandId});
    const size = byteSizeOf(envelope);
    state.events.push({envelope, size});
    state.byteSize += size;
    state.lastSequence = envelope.sequence;
    evictIfNeeded(state);
    const subs = subscribers.get(threadId);
    if (subs) {
      for (const listener of subs) listener(envelope);
    }
    return envelope;
  }

  function appendSessionReplaced(threadId, details, opts) {
    return append(threadId, 'session_replaced', sessionReplacedPayload(details), opts);
  }

  function appendLifecycle(threadId, details, opts) {
    return append(threadId, 'lifecycle', lifecyclePayload(details), opts);
  }

  function subscribe(threadId, listener) {
    assertNonEmptyString(threadId, 'threadId');
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    let subs = subscribers.get(threadId);
    if (!subs) {
      subs = new Set();
      subscribers.set(threadId, subs);
    }
    subs.add(listener);
    return function unsubscribe() {
      subs.delete(listener);
      if (subs.size === 0) subscribers.delete(threadId);
    };
  }

  function replayAfter(threadId, afterSequence) {
    assertNonEmptyString(threadId, 'threadId');
    const state = threads.get(threadId);
    const events = state ? state.events.map((entry) => entry.envelope) : [];
    const prunedUpTo = state ? state.prunedUpTo : 0;
    const latestSequence = state ? state.lastSequence : 0;
    return replayAfterPure({afterSequence, retainedEvents: events, prunedUpTo, latestSequence});
  }

  function stats(threadId) {
    assertNonEmptyString(threadId, 'threadId');
    const state = threads.get(threadId);
    return {
      retainedCount: state ? state.events.length : 0,
      retainedBytes: state ? state.byteSize : 0,
      prunedUpTo: state ? state.prunedUpTo : 0,
      lastSequence: state ? state.lastSequence : 0,
    };
  }

  return Object.freeze({append, appendSessionReplaced, appendLifecycle, subscribe, replayAfter, stats});
}
