/* K8-1 thread-events frontend consumer: tracks per-thread event sequence cursors,
 * replays missed envelopes after disconnect via thread.events.replay (with fallback
 * to pinkie.thread.events), and renders factual explanations for session_replaced
 * events (compaction / midnight_rollover / new_session). */
(() => {
  'use strict';
  const NS = (window.Pinkie = window.Pinkie || {});
  if (NS.threadEvents) return;

  const MAX_RETAINED_EVENTS = 256;
  const RPC_TIMEOUT_MS = 15_000;
  const UNKNOWN_METHOD_RE = /unknown method|method not found|not found|not implemented|unsupported/i;

  const REPLACE_COPY = Object.freeze({
    compaction: Object.freeze({
      label: '压缩换记录',
      text: '上下文已压缩，已切换到新记录',
    }),
    midnight_rollover: Object.freeze({
      label: '跨天换记录',
      text: '跨过午夜节点，已自动切换到新记录',
    }),
    new_session: Object.freeze({
      label: '新会话记录',
      text: '已开启新会话，切换到新记录',
    }),
  });

  const threads = new Map();
  let preferredRpc = '';
  let online = true;

  const connOnline = () => window.__pinkieRunStatus?.state?.conn?.online !== false;

  const currentSessionKey = () => {
    try {
      const routed = new URLSearchParams(location.search).get('session') || '';
      if (routed.trim()) return routed.trim();
    } catch {}
    const paneKey = document.querySelector('openclaw-chat-pane')?.state?.sessionKey;
    if (typeof paneKey === 'string' && paneKey.trim()) return paneKey.trim();
    const activeRow = document.querySelector('.sidebar-recent-session--active[data-session-key]');
    return activeRow?.dataset?.sessionKey?.trim() || '';
  };

  const gwRequest = () => {
    const fn = window.__laolaoSidebar?.gwRequest;
    return typeof fn === 'function' ? fn : null;
  };

  function formatSessionReplaced(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const reason = typeof payload.reason === 'string' ? payload.reason : '';
    const copy = REPLACE_COPY[reason];
    if (!copy) return null;
    return {
      reason,
      label: copy.label,
      text: copy.text,
      previousSessionKey: typeof payload.previousSessionKey === 'string' ? payload.previousSessionKey : '',
      newSessionKey: typeof payload.newSessionKey === 'string' ? payload.newSessionKey : '',
    };
  }

  function stateOf(threadId) {
    let state = threads.get(threadId);
    if (!state) {
      state = {
        threadId,
        cursor: null,
        events: [],
        bySeq: new Map(),
        synchronized: false,
        lastMode: '',
        lastSyncAt: 0,
        replaying: false,
        pendingReplay: false,
      };
      threads.set(threadId, state);
    }
    return state;
  }

  function isValidEnvelope(envelope) {
    return Boolean(
      envelope
      && typeof envelope === 'object'
      && Number.isInteger(envelope.sequence)
      && envelope.sequence >= 1
      && typeof envelope.threadId === 'string'
      && envelope.threadId.length > 0
      && typeof envelope.kind === 'string'
      && envelope.kind.length > 0,
    );
  }

  function insertEnvelope(state, envelope) {
    if (!isValidEnvelope(envelope)) return false;
    if (state.bySeq.has(envelope.sequence)) return false;
    state.bySeq.set(envelope.sequence, envelope);
    state.events.push(envelope);
    state.events.sort((a, b) => a.sequence - b.sequence);
    while (state.events.length > MAX_RETAINED_EVENTS) {
      const removed = state.events.shift();
      if (removed) state.bySeq.delete(removed.sequence);
    }
    if (state.cursor === null || envelope.sequence > state.cursor) {
      state.cursor = envelope.sequence;
    }
    return true;
  }

  function replacementEntries(threadId) {
    const state = threads.get(threadId);
    if (!state) return [];
    const out = [];
    for (const envelope of state.events) {
      if (envelope.kind !== 'session_replaced') continue;
      const formatted = formatSessionReplaced(envelope.payload);
      if (!formatted) continue;
      out.push({
        id: envelope.id || '',
        sequence: envelope.sequence,
        at: envelope.at || 0,
        kind: 'session_replaced',
        reason: formatted.reason,
        label: formatted.label,
        text: formatted.text,
        previousSessionKey: formatted.previousSessionKey,
        newSessionKey: formatted.newSessionKey,
      });
    }
    return out;
  }

  function renderChatNotices(threadId) {
    if (!threadId || threadId !== currentSessionKey()) return;
    const host = Array.from(document.querySelectorAll('[data-pinkie-compaction]'))
      .find((node) => node.dataset?.pinkieCompaction === threadId)
      || document.querySelector('[data-pinkie-compaction]')
      || document.querySelector('.chat-thread');
    if (!host) return;
    const items = replacementEntries(threadId);
    const existing = host.querySelector('.pk-thread-notices');
    if (!items.length) {
      existing?.remove();
      return;
    }
    const container = existing || document.createElement('div');
    if (!existing) {
      container.className = 'pk-thread-notices';
      container.setAttribute('aria-live', 'polite');
      host.append(container);
    }
    container.dataset.threadId = threadId;
    const nodes = items.map((item) => {
      const row = document.createElement('div');
      row.className = 'pk-thread-notice';
      row.setAttribute('role', 'status');
      row.dataset.threadSeq = String(item.sequence);
      row.dataset.eventId = item.id;
      row.dataset.eventKind = 'session_replaced';
      row.dataset.replaceReason = item.reason;
      row.dataset.prevSession = item.previousSessionKey;
      row.dataset.newSession = item.newSessionKey;
      const label = document.createElement('b');
      label.textContent = item.label;
      const text = document.createElement('span');
      text.textContent = item.text;
      row.append(label, text);
      return row;
    });
    container.replaceChildren(...nodes);
  }

  function emitUpdated(threadId, detail = {}) {
    renderChatNotices(threadId);
    window.dispatchEvent(new CustomEvent('pinkie:thread-events-updated', {
      detail: {threadId, ...detail},
    }));
  }

  function ingest(envelope) {
    if (!isValidEnvelope(envelope)) return false;
    const state = stateOf(envelope.threadId);
    const added = insertEnvelope(state, envelope);
    if (added) {
      emitUpdated(envelope.threadId, {mode: 'live', cursor: state.cursor, count: 1});
    }
    return added;
  }

  async function requestReplay(threadId, afterSequence) {
    const rpc = gwRequest();
    if (!rpc) throw new Error('offline');
    const params = afterSequence === null || afterSequence === undefined
      ? {threadId}
      : {threadId, afterSequence};
    const primary = preferredRpc || 'thread.events.replay';
    try {
      const res = await rpc(primary, params, RPC_TIMEOUT_MS);
      if (!preferredRpc) preferredRpc = primary;
      return res;
    } catch (error) {
      const message = String(error?.message || error);
      if (primary === 'thread.events.replay' && UNKNOWN_METHOD_RE.test(message)) {
        preferredRpc = 'pinkie.thread.events';
        return rpc('pinkie.thread.events', params, RPC_TIMEOUT_MS);
      }
      throw error;
    }
  }

  function applyReplay(threadId, response) {
    if (!response || !Array.isArray(response.events) || response.synchronized !== true) {
      throw new Error('invalid thread events replay response');
    }
    const state = stateOf(threadId);
    const mode = response.mode === 'delta' ? 'delta' : 'snapshot';
    const maxFromMeta = Math.max(
      Number.isInteger(response.snapshotSequence) ? response.snapshotSequence : 0,
      Number.isInteger(response.lastSequence) ? response.lastSequence : 0,
    );

    if (mode === 'snapshot') {
      const incomingMax = response.events.reduce(
        (acc, env) => (isValidEnvelope(env) && env.sequence > acc ? env.sequence : acc),
        maxFromMeta,
      );
      // Keep any newer live envelopes that arrived while the snapshot RPC was in flight.
      const newerLive = state.events.filter((env) => env.sequence > incomingMax);
      state.events = [];
      state.bySeq.clear();
      state.cursor = incomingMax;
      for (const env of response.events) insertEnvelope(state, env);
      for (const env of newerLive) insertEnvelope(state, env);
    } else {
      for (const env of response.events) insertEnvelope(state, env);
      if (maxFromMeta > (state.cursor ?? 0)) state.cursor = maxFromMeta;
      if (state.cursor === null) state.cursor = maxFromMeta;
    }

    state.synchronized = true;
    state.lastMode = mode;
    state.lastSyncAt = Date.now();
    emitUpdated(threadId, {mode, cursor: state.cursor, count: response.events.length});
    return getState(threadId);
  }

  async function sync(threadId = currentSessionKey()) {
    const key = typeof threadId === 'string' ? threadId.trim() : '';
    if (!key) return null;
    const state = stateOf(key);
    if (state.replaying) {
      state.pendingReplay = true;
      return null;
    }
    state.replaying = true;
    try {
      const response = await requestReplay(key, state.cursor);
      return applyReplay(key, response);
    } catch {
      state.synchronized = false;
      return null;
    } finally {
      state.replaying = false;
      if (state.pendingReplay) {
        state.pendingReplay = false;
        void sync(key);
      }
    }
  }

  function markOffline() {
    online = false;
    const key = currentSessionKey();
    if (key && threads.has(key)) threads.get(key).synchronized = false;
  }

  function markOnlineAndSync() {
    online = true;
    const key = currentSessionKey();
    if (key) void sync(key);
  }

  function getState(threadId = currentSessionKey()) {
    const key = typeof threadId === 'string' ? threadId.trim() : '';
    if (!key) {
      return {threadId: '', cursor: null, synchronized: false, online, lastMode: '', events: [], sessionReplacements: []};
    }
    const state = stateOf(key);
    return {
      threadId: key,
      cursor: state.cursor,
      synchronized: state.synchronized,
      online,
      lastMode: state.lastMode,
      lastSyncAt: state.lastSyncAt,
      events: state.events.slice(),
      sessionReplacements: replacementEntries(key),
    };
  }

  function timelineEntries(threadId = currentSessionKey()) {
    const key = typeof threadId === 'string' ? threadId.trim() : '';
    if (!key) return [];
    return replacementEntries(key);
  }

  window.addEventListener('pinkie:gateway-event', (event) => {
    const detail = event.detail || {};
    if (detail.event === 'thread.event' && detail.payload) {
      ingest(detail.payload);
    }
  });
  window.addEventListener('pinkie:sidebar-gateway-lost', () => markOffline());
  window.addEventListener('pinkie:sidebar-gateway-ready', () => markOnlineAndSync());
  window.addEventListener('pinkie:gateway-reconnected', () => markOnlineAndSync());
  window.addEventListener('pinkie:run-view', () => {
    const nowOnline = connOnline();
    if (!nowOnline && online) markOffline();
    else if (nowOnline && !online) markOnlineAndSync();
  });
  window.addEventListener('pinkie:session-selected', () => {
    const key = currentSessionKey();
    if (key) {
      renderChatNotices(key);
      void sync(key);
    }
  });

  online = connOnline();
  const initialKey = currentSessionKey();
  if (initialKey && online && gwRequest()) {
    void sync(initialKey);
  }

  NS.threadEvents = Object.freeze({
    formatSessionReplaced,
    getState,
    timelineEntries,
    ingest,
    sync,
    renderChatNotices,
  });
})();
