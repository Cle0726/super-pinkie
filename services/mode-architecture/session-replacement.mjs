// Pure session-replacement adapter for K8-1's thread-events -- unifies the three
// "record changeover" sources (compaction / midnight rollover / new session) into the
// single `session_replaced` event kind that services/mode-architecture/thread-events.mjs
// already defines (appendSessionReplaced). Background: briefs/cle-core-1120/T3-PORT-PLAN.md
// section 3 item 2 and section 4 row P2; briefs/cle-core-1120/T3-EVENTS.md section 6 item 2.
//
// T3-PORT-PLAN.md P2 calls for: build a red (failing) reproduction test for the three
// trigger sources first, then ship the smallest fix that turns it green -- "only land the
// fix, the test must go red if reverted". This module IS that fix: a pure classifier plus
// a small stateful dedupe/attach layer. It does not touch any existing business module
// (no caller in this repo subscribes to it yet -- that wiring, e.g. into
// services/mode-architecture/index.mjs, is an explicit later step owned by a different
// in-flight change (P199-A) and is intentionally out of scope here).
//
// Public shape:
//   classifySessionReplacement({source, threadId, previousSessionKey, newSessionKey})
//     -> normalized {reason, threadId, previousSessionKey, newSessionKey} | null
//     Pure. Maps source -> reason ('compaction' | 'midnight_rollover' | 'new_session'),
//     rejects unknown/invalid sources, and returns null (a no-op signal, not an event) for
//     self-transitions where previousSessionKey === newSessionKey.
//   createSessionReplacementDeduper()
//     Pure-ish (encapsulated local state only): tracks the last emitted
//     (threadId, reason, previousSessionKey, newSessionKey) tuple per thread so duplicate
//     notifications for an already-reported changeover do not produce a second event.
//   attachSessionReplacementTracker(store, hooks = {})
//     Wires up to three *optional* subscribe-style hooks -- onCompactionBoundary,
//     onMidnightRollover, onSessionOperation -- each shaped
//     (listener) => unsubscribe | void. The tracker itself stays decoupled from whatever
//     gateway/session machinery eventually supplies those hooks (index.mjs wiring is a
//     separate, later step). Also exposes direct notifyCompaction / notifyMidnightRollover
//     / notifyNewSession methods so a caller -- or a test -- can push a raw transition
//     without going through a hook subscription at all. Returns a frozen handle with a
//     detach() that unsubscribes everything that was actually hooked.

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

// Source -> reason: kept as an explicit map (not identity) so the three trigger-source
// names stay decoupled from thread-events.mjs's own reason vocabulary, even though today
// they happen to read the same.
const SOURCE_TO_REASON = Object.freeze({
  compaction: 'compaction',
  midnight_rollover: 'midnight_rollover',
  new_session: 'new_session',
});
export const SESSION_REPLACEMENT_SOURCES = Object.freeze(Object.keys(SOURCE_TO_REASON));

/**
 * Pure classifier/normalizer (T3-PORT-PLAN.md P2's "merge the three sources into one
 * event" requirement). Returns null -- not an event, not an error -- for a no-op
 * self-transition so callers can tell "nothing happened" apart from "invalid input".
 */
export function classifySessionReplacement({source, threadId, previousSessionKey, newSessionKey} = {}) {
  if (!Object.hasOwn(SOURCE_TO_REASON, source)) {
    throw new TypeError(`source must be one of ${SESSION_REPLACEMENT_SOURCES.join(' / ')}, got ${String(source)}`);
  }
  assertNonEmptyString(threadId, 'threadId');
  assertNonEmptyString(previousSessionKey, 'previousSessionKey');
  assertNonEmptyString(newSessionKey, 'newSessionKey');
  if (previousSessionKey === newSessionKey) return null;
  return Object.freeze({
    reason: SOURCE_TO_REASON[source],
    threadId,
    previousSessionKey,
    newSessionKey,
  });
}

function dedupeKey({threadId, reason, previousSessionKey, newSessionKey}) {
  return `${threadId}\u0000${reason}\u0000${previousSessionKey}\u0000${newSessionKey}`;
}

/**
 * Per-thread idempotency guard. Only suppresses an *exact repeat* of the last emitted
 * tuple for that thread -- a different reason, or a changeover that moves on to yet
 * another newSessionKey, is never suppressed, only back-to-back identical notifications
 * (e.g. the same compaction boundary reported twice by two listeners).
 */
export function createSessionReplacementDeduper() {
  const lastKeyByThread = new Map();

  function shouldEmit(normalized) {
    const key = dedupeKey(normalized);
    if (lastKeyByThread.get(normalized.threadId) === key) return false;
    lastKeyByThread.set(normalized.threadId, key);
    return true;
  }

  function reset(threadId) {
    if (threadId === undefined) {
      lastKeyByThread.clear();
    } else {
      lastKeyByThread.delete(threadId);
    }
  }

  return Object.freeze({shouldEmit, reset});
}

function attachHook(hooks, hookName, listener, detachers) {
  const subscribe = hooks[hookName];
  if (subscribe === undefined) return;
  if (typeof subscribe !== 'function') {
    throw new TypeError(`hooks.${hookName} must be a function`);
  }
  const maybeUnsubscribe = subscribe(listener);
  if (typeof maybeUnsubscribe === 'function') detachers.push(maybeUnsubscribe);
}

/**
 * Wire thread-events.mjs's appendSessionReplaced up to the three session-replacement
 * sources, deduplicated and with self-transitions ignored. `hooks` lets a caller attach
 * without this module knowing anything about gateways/session machinery -- each hook is
 * (listener) => unsubscribe?, called once at attach time with an internal listener that
 * expects {threadId, previousSessionKey, newSessionKey}. All three hooks are optional;
 * omitting one just means that source is wired manually (or not at all) via the returned
 * notify* methods instead.
 */
export function attachSessionReplacementTracker(store, hooks = {}) {
  if (!store || typeof store.appendSessionReplaced !== 'function') {
    throw new TypeError('store must implement appendSessionReplaced (see thread-events.mjs)');
  }
  if (hooks === null || typeof hooks !== 'object') {
    throw new TypeError('hooks must be an object');
  }

  const deduper = createSessionReplacementDeduper();
  const detachers = [];

  function handle(source, rawEvent) {
    const normalized = classifySessionReplacement({source, ...rawEvent});
    if (normalized === null) {
      hooks.onSelfTransitionIgnored?.({source, ...rawEvent});
      return null;
    }
    if (!deduper.shouldEmit(normalized)) {
      hooks.onDuplicateSkipped?.(normalized);
      return null;
    }
    const envelope = store.appendSessionReplaced(normalized.threadId, {
      reason: normalized.reason,
      previousSessionKey: normalized.previousSessionKey,
      newSessionKey: normalized.newSessionKey,
    });
    hooks.onEmitted?.(envelope);
    return envelope;
  }

  const notifyCompaction = (rawEvent) => handle('compaction', rawEvent);
  const notifyMidnightRollover = (rawEvent) => handle('midnight_rollover', rawEvent);
  const notifyNewSession = (rawEvent) => handle('new_session', rawEvent);

  attachHook(hooks, 'onCompactionBoundary', notifyCompaction, detachers);
  attachHook(hooks, 'onMidnightRollover', notifyMidnightRollover, detachers);
  attachHook(hooks, 'onSessionOperation', notifyNewSession, detachers);

  let detached = false;
  function detach() {
    if (detached) return;
    detached = true;
    for (const off of detachers) off();
  }

  return Object.freeze({
    notifyCompaction,
    notifyMidnightRollover,
    notifyNewSession,
    resetDedupe: deduper.reset,
    detach,
  });
}
