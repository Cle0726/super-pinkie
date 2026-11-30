// Unified pending-requests state machine for K8-1 P4.
// Background: briefs/cle-core-1120/T3-PORT-PLAN.md section 3 item 5 & section 4 row P4,
// T3-EVENTS.md section 6 item 5, METRE-BOARD-SPEC.md section one row "等你" (S6: "approvals
// that were already pending before opening the UI cannot be retrieved").
//
// Scope: synthesizes pending approvals and user questions from all three sources
// (exec_approval, session_action_approval, user_question) into one unified request record
// with a deterministic state machine: pending -> resolved | expired | cancelled. Every
// transition is appended to a caller-supplied thread-events store (services/mode-architecture
// /thread-events.mjs's createThreadEventStore()) as a `pending_request` event carrying the
// full, current record (full-record overwrite, matching the `session_replaced`/`lifecycle`
// convention already established there) -- so a late-joining UI client's very first
// `replayAfter(threadId)` (no cursor -> snapshot) already contains every pending_request event
// ever appended for that thread, including ones for requests that became pending before the
// client subscribed. That is the direct fix for the known gap above.
//
// This module does not edit services/mode-architecture/index.mjs (owned by P199-A in this
// batch) and does not add thread-lifecycle.mjs (owned by P197). It takes a thread-events store
// instance by duck-typed dependency injection (an object exposing `.append(threadId, kind,
// payload, opts)`) rather than importing thread-events.mjs directly, so it has no import-time
// coupling to that module's internals and can be wired in later by whichever step does the
// actual integration.
//
// Pure in-memory state; nothing here touches the filesystem, network, ~/.openclaw, or any real
// gateway.

export const SOURCES = Object.freeze(['exec_approval', 'session_action_approval', 'user_question']);
const TRANSITIONABLE_STATES = Object.freeze(['resolved', 'expired', 'cancelled']);

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertFiniteNumber(value, label) {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
}

function assertNullableFiniteNumber(value, label) {
  if (value !== null && value !== undefined && !Number.isFinite(value)) {
    throw new TypeError(`${label} must be null or a finite number`);
  }
}

/**
 * Build one pending-request record. Pure and frozen, mirroring thread-events.mjs's
 * createEnvelope() shape so the two compose cleanly.
 */
export function createPendingRequest({id, threadId, source, at, expiresAt, payload, commandId} = {}) {
  assertNonEmptyString(id, 'id');
  assertNonEmptyString(threadId, 'threadId');
  if (!SOURCES.includes(source)) {
    throw new TypeError(`source must be one of ${SOURCES.join(' / ')}, got ${String(source)}`);
  }
  const createdAt = at === undefined ? Date.now() : at;
  assertFiniteNumber(createdAt, 'at');
  const normalizedExpiresAt = expiresAt === undefined ? null : expiresAt;
  assertNullableFiniteNumber(normalizedExpiresAt, 'expiresAt');
  const record = {
    id,
    threadId,
    source,
    state: 'pending',
    createdAt,
    expiresAt: normalizedExpiresAt,
    payload: payload === undefined ? null : payload,
    resolvedAt: null,
    resolution: null,
  };
  if (commandId !== undefined) {
    assertNonEmptyString(commandId, 'commandId');
    record.commandId = commandId;
  }
  return Object.freeze(record);
}

/**
 * Create a store that tracks pending requests across all threads and synthesizes them into
 * the unified state machine. `threadEventStore` is optional (tests exercising the state
 * machine alone can omit it); when present, every registration and every transition emits a
 * `pending_request` event via `threadEventStore.append(threadId, 'pending_request', record)`.
 */
export function createPendingRequestStore({threadEventStore, now} = {}) {
  const nowFn = typeof now === 'function' ? now : () => Date.now();
  const byId = new Map();
  const idsByThread = new Map();

  function trackThread(threadId, id) {
    let ids = idsByThread.get(threadId);
    if (!ids) {
      ids = new Set();
      idsByThread.set(threadId, ids);
    }
    ids.add(id);
  }

  function emit(record) {
    if (threadEventStore) {
      threadEventStore.append(record.threadId, 'pending_request', {...record});
    }
  }

  /**
   * Register a new pending request, or ingest one that is already pending (e.g. one that
   * existed before this process/UI started watching it -- the S6 reproduction case). `at` may
   * be in the past for ingestion of a pre-existing item; nothing here assumes "now".
   *
   * Idempotent: registering the same `id` again is a no-op that returns the existing record
   * unchanged (no duplicate event is emitted), as long as `threadId` and `source` agree with
   * the first registration -- a mismatch on either is rejected loudly, since that would mean
   * two different requests are colliding on the same id.
   */
  function registerPending({id, threadId, source, at, expiresAt, payload, commandId} = {}) {
    assertNonEmptyString(id, 'id');
    const existing = byId.get(id);
    if (existing) {
      if (existing.threadId !== threadId || existing.source !== source) {
        throw new RangeError(
          `pending request ${id} already registered with threadId=${existing.threadId} source=${existing.source}, ` +
          `got threadId=${String(threadId)} source=${String(source)}`
        );
      }
      return existing;
    }
    const record = createPendingRequest({
      id,
      threadId,
      source,
      at: at === undefined ? nowFn() : at,
      expiresAt,
      payload,
      commandId,
    });
    byId.set(id, record);
    trackThread(record.threadId, id);
    emit(record);
    return record;
  }

  function requirePending(id, verb) {
    const record = byId.get(id);
    if (!record) {
      throw new RangeError(`pending request ${id} not found`);
    }
    if (record.state !== 'pending') {
      throw new RangeError(`cannot ${verb} pending request ${id}: already ${record.state}`);
    }
    return record;
  }

  function transitionTo(id, nextState, verb, extra, at) {
    if (!TRANSITIONABLE_STATES.includes(nextState)) {
      throw new TypeError(`nextState must be one of ${TRANSITIONABLE_STATES.join(' / ')}, got ${String(nextState)}`);
    }
    const current = requirePending(id, verb);
    const resolvedAt = at === undefined ? nowFn() : at;
    assertFiniteNumber(resolvedAt, 'at');
    const updated = Object.freeze({
      ...current,
      state: nextState,
      resolvedAt,
      resolution: extra && 'resolution' in extra ? extra.resolution : current.resolution,
    });
    byId.set(id, updated);
    emit(updated);
    return updated;
  }

  function resolve(id, {resolution, at} = {}) {
    return transitionTo(id, 'resolved', 'resolve', {resolution: resolution === undefined ? null : resolution}, at);
  }

  function cancel(id, {at} = {}) {
    return transitionTo(id, 'cancelled', 'cancel', {}, at);
  }

  /**
   * Sweep every still-pending request whose `expiresAt` has passed `at` (default now) into the
   * `expired` state, emitting one `pending_request` event per expiration. Returns the list of
   * records that were just expired (empty array if none were due).
   */
  function sweepExpired(at) {
    const asOf = at === undefined ? nowFn() : at;
    assertFiniteNumber(asOf, 'at');
    const justExpired = [];
    for (const record of byId.values()) {
      if (record.state === 'pending' && record.expiresAt !== null && record.expiresAt <= asOf) {
        justExpired.push(transitionTo(record.id, 'expired', 'expire', {}, asOf));
      }
    }
    return justExpired;
  }

  /**
   * Snapshot of every currently-pending request for a thread, oldest first. Runs
   * `sweepExpired(at)` first so an item whose deadline has already passed never shows up as
   * pending in the snapshot.
   */
  function listPending(threadId, at) {
    assertNonEmptyString(threadId, 'threadId');
    const asOf = at === undefined ? nowFn() : at;
    sweepExpired(asOf);
    const ids = idsByThread.get(threadId);
    if (!ids) return [];
    return [...ids]
      .map((id) => byId.get(id))
      .filter((record) => record && record.state === 'pending')
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  function get(id) {
    return byId.get(id) || null;
  }

  return Object.freeze({registerPending, resolve, cancel, sweepExpired, listPending, get});
}
