import {isInternalMessage, messageText} from './session-titles.mjs';
import {parseAskToolResult} from './ask.mjs';
import {attachSessionReplacementTracker} from './session-replacement.mjs';

// The optional childRequests adapter is deliberately not supplied until P7 lands.
export function registerThreadRuntime(api, {events, lifecycle, pending, access, config, lock, resolveParent = () => '', childRequests = null}) {
  let client;
  let ready = false;
  let stopping = false;
  let generation = 0;
  let collecting = false;
  let buffered = [];
  let initial = Promise.resolve();
  let sessionCards = () => [];
  const timers = new Map();
  const knownApprovals = new Map();
  const uncertain = new Set();
  const questionActivity = new Map();
  const hydrated = new Set();
  const replacements = typeof events?.appendSessionReplaced === 'function' ? attachSessionReplacementTracker(events) : null;
  const keyOf = (event, ctx) => String(ctx?.sessionKey || event?.sessionKey || '');
  const fail = error => api.logger?.warn?.(`thread runtime: ${String(error?.message || error)}`);
  const guarded = fn => (event, ctx) => { try { return fn(event || {}, ctx || {}); } catch (error) { fail(error); } };

  function replacementKeys(event = {}, ctx = {}) {
    const explicitPrev = String(event.previousSessionKey || '');
    const explicitNext = String(event.newSessionKey || '');
    if (explicitPrev && explicitNext && explicitPrev !== explicitNext) {
      return {previousSessionKey: explicitPrev, newSessionKey: explicitNext};
    }
    const prevId = String(event.previousSessionId || event.sessionId || ctx.sessionId || '');
    const nextId = String(
      event.nextSessionId
      || (event.previousSessionId ? (event.sessionId || ctx.sessionId || event.sessionFile || '') : ''),
    );
    if (prevId && nextId && prevId !== nextId) {
      return {previousSessionKey: prevId, newSessionKey: nextId};
    }
    const prevKey = String(event.sessionKey || ctx.sessionKey || '');
    const nextKey = String(event.nextSessionKey || '');
    if (prevKey && nextKey && prevKey !== nextKey) {
      return {previousSessionKey: prevKey, newSessionKey: nextKey};
    }
    return null;
  }

  function recordReplacement(rawReason, event = {}, ctx = {}) {
    if (!replacements) return null;
    const threadId = String(event.threadId || keyOf(event, ctx) || '');
    if (!threadId) return null;
    const keys = replacementKeys(event, ctx);
    if (!keys) return null;
    const reason = String(rawReason || '').toLowerCase();
    if (reason === 'compaction' || reason === 'compact') {
      return replacements.notifyCompaction({threadId, ...keys});
    }
    if (reason === 'midnight_rollover' || reason === 'daily' || reason === 'rollover') {
      return replacements.notifyMidnightRollover({threadId, ...keys});
    }
    if (reason === 'new_session' || reason === 'new' || reason === 'reset') {
      return replacements.notifyNewSession({threadId, ...keys});
    }
    return null;
  }

  // Read the same persisted tool result as the existing question card, on first
  // access to each thread. A live message/tool hook wins over an in-flight read.
  async function hydrateQuestion(threadId) {
    if (hydrated.has(threadId)) return;
    const version = questionActivity.get(threadId) || 0;
    if (version) { hydrated.add(threadId); return; }
    const history = await access.rpc('chat.history', {sessionKey: threadId, limit: 1000});
    if (!Array.isArray(history?.messages)) throw new Error('invalid question history');
    if ((questionActivity.get(threadId) || 0) !== version) { hydrated.add(threadId); return; }
    let boundary = false;
    for (const message of [...history.messages].reverse()) {
      if (message?.role === 'user') {
        const text = messageText(message.content);
        if (text.trim() && !isInternalMessage(text) && message.provenance?.kind !== 'inter_session') { boundary = true; break; }
      }
      if (/^toolresult$/i.test(String(message?.role || '')) && message.toolName === 'ask_user') {
        boundary = true;
        if (message.isError === true) break;
        const record = parseAskToolResult(messageText(message.content));
        const id = String(record?.id || message.toolCallId || '');
        if (record && id && !pending.get(id)) pending.registerPending({id, threadId, source: 'user_question', payload: record});
        break;
      }
    }
    if (!boundary && history.messages.length >= 1000) throw new Error('question history exceeds recovery window');
    hydrated.add(threadId);
  }

  function ingest(item, source) {
    const request = item?.request || {};
    const threadId = String(request.sessionKey || item?.sessionKey || '');
    const id = String(item?.id || '');
    if (!threadId || !id || pending.get(id)) return;
    const expiresAt = Number.isFinite(item.expiresAtMs) ? item.expiresAtMs : null;
    pending.registerPending({id, threadId, source, at: Number.isFinite(item.createdAtMs) ? item.createdAtMs : Date.now(), expiresAt, payload: request});
    knownApprovals.set(id, threadId);
    childRequests?.onRequest?.(pending.get(id));
    if (expiresAt !== null) {
      const delay = Math.max(0, Math.min(2147483647, expiresAt - Date.now()));
      const timer = setTimeout(() => { timers.delete(id); pending.sweepExpired(); uncertain.delete(id); }, delay);
      timer.unref?.();
      timers.set(id, timer);
    }
  }

  function sessionCard(threadId, card, live = false) {
    if (!threadId || !card?.id) return;
    const id = String(card.id);
    if (!pending.get(id) && (card.state === 'pending' || live)) {
      pending.registerPending({id, threadId, source: 'session_action_approval', at: card.createdAt, expiresAt: card.expiresAt, payload: card});
      if (card.state === 'pending' && Number.isFinite(card.expiresAt)) {
        const timer = setTimeout(() => { timers.delete(id); pending.sweepExpired(); }, Math.max(0, Math.min(2147483647, card.expiresAt - Date.now())));
        timer.unref?.(); timers.set(id, timer);
      }
    }
    const record = pending.get(id);
    if (record?.state !== 'pending') return;
    if (card.state !== 'pending') { clearTimeout(timers.get(id)); timers.delete(id); }
    if (card.state === 'dismissed') pending.cancel(id);
    else if (card.state === 'expired') pending.sweepExpired();
    else if (card.state !== 'pending') pending.resolve(id, {resolution: card.state});
  }

  function resolved(item) {
    const id = String(item?.id || '');
    const record = pending.get(id);
    if (!record || record.state !== 'pending') return;
    clearTimeout(timers.get(id)); timers.delete(id);
    pending.resolve(id, {resolution: item.decision ?? null});
    uncertain.delete(id);
    childRequests?.onRequest?.(pending.get(id));
  }

  function applyEvent(frame) {
    const eventName = String(frame?.event || '');
    const source = eventName.startsWith('exec.approval.') ? 'exec_approval'
      : eventName.startsWith('plugin.approval.') ? 'session_action_approval' : '';
    if (source) {
      if (eventName.endsWith('.requested')) ingest(frame.payload, source);
      if (eventName.endsWith('.resolved')) resolved(frame.payload);
      return;
    }
    if (eventName === 'session.replaced' || eventName === 'session_replaced') {
      recordReplacement(frame?.payload?.reason, frame?.payload);
      return;
    }
    if (eventName === 'session.operation' && frame?.payload?.operation === 'compact'
      && frame?.payload?.phase === 'end' && frame?.payload?.completed === true) {
      recordReplacement('compaction', frame.payload);
      return;
    }
    if (eventName === 'sessions.changed' && frame?.payload?.reason) {
      recordReplacement(frame.payload.reason, frame.payload);
    }
  }

  function onEvent(frame) {
    if (collecting) buffered.push(frame);
    else applyEvent(frame);
  }

  async function sync() {
    const current = ++generation;
    ready = false;
    collecting = true;
    buffered = [];
    const [exec, plugin] = await Promise.all([
      client.request('exec.approval.list', {}), client.request('plugin.approval.list', {}),
    ]);
    if (current !== generation || stopping) return;
    if (!Array.isArray(exec) || !Array.isArray(plugin)) throw new Error('invalid approval list response');
    for (const item of exec) ingest(item, 'exec_approval');
    for (const item of plugin) ingest(item, 'session_action_approval');
    const present = new Set([...exec, ...plugin].map(item => String(item.id)));
    for (const id of knownApprovals.keys()) {
      if (pending.get(id)?.state === 'pending' && !present.has(id)) uncertain.add(id);
    }
    collecting = false;
    for (const frame of buffered) applyEvent(frame);
    buffered = [];
    ready = true;
  }

  api.on?.('gateway_start', async () => {
    try {
      stopping = false;
      const sdk = await access.sdk('gateway-runtime');
      if (typeof sdk?.createOperatorApprovalsGatewayClient !== 'function') throw new Error('approval event client unavailable');
      client = await sdk.createOperatorApprovalsGatewayClient({config: config(), clientDisplayName: 'Pinkie thread runtime',
        onEvent: guarded(onEvent),
        onHelloOk: () => { initial = sync().catch(error => { collecting = false; ready = false; fail(error); }); },
        onClose: () => { ready = false; ++generation; }, onConnectError: fail});
      client.start();
    } catch (error) { fail(error); }
  });
  api.on?.('gateway_stop', () => {
    stopping = true; ready = false; ++generation; client?.stop();
    replacements?.detach?.();
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  });

  api.on?.('before_agent_run', guarded((event, ctx) => {
    const key = keyOf(event, ctx); if (!key) return;
    const state = lifecycle.getState(key).state;
    if (state === 'running') return;
    if (['completed', 'failed', 'aborted'].includes(state)) lifecycle.markQueued(key);
    lifecycle.markRunning(key);
  }));
  api.on?.('agent_end', guarded((event, ctx) => {
    const key = keyOf(event, ctx); if (!key) return;
    const state = lifecycle.getState(key).state;
    if (!['running', 'waiting', 'queued'].includes(state)) return;
    if (/abort|cancel|interrupt|stop requested/i.test(String(event.error || ''))) lifecycle.markInterrupted(key);
    else if (state === 'running') lifecycle.markEnded(key, event.success === true ? 'completed' : 'failed');
  }));
  api.on?.('after_tool_call', guarded((event, ctx) => {
    const key = keyOf(event, ctx);
    if (!key || (event.toolName || event.name) !== 'ask_user' || event.error || event.isError || event.result?.isError) return;
    questionActivity.set(key, (questionActivity.get(key) || 0) + 1);
    const id = String(event.toolCallId || ctx.toolCallId || event.result?.details?.id || '');
    if (!id || pending.get(id)) return;
    pending.registerPending({id, threadId: key, source: 'user_question', payload: event.result?.details || event.params || {}});
    if (lifecycle.getState(key).state === 'running') lifecycle.markWaiting(key);
  }));
  api.on?.('message_received', guarded((event, ctx) => {
    const key = keyOf(event, ctx); const text = messageText(event.content ?? event.body ?? event.prompt);
    if (!key || !text.trim() || isInternalMessage(text) || event.provenance?.kind === 'inter_session') return;
    questionActivity.set(key, (questionActivity.get(key) || 0) + 1);
    for (const record of pending.listPending(key)) if (record.source === 'user_question') resolved({id: record.id});
  }));
  api.on?.('after_compaction', guarded((event, ctx) => { recordReplacement('compaction', event, ctx); }));
  api.on?.('session_end', guarded((event, ctx) => { recordReplacement(event.reason, event, ctx); }));

  const method = (name, fn) => api.registerGatewayMethod(name, async ({params, respond}) => {
    try {
      const threadId = typeof params?.threadId === 'string' ? params.threadId.trim() : '';
      if (!threadId) throw new Error('threadId is required');
      lock?.assertSessionAllowed?.(threadId);
      lock?.assertSessionAllowed?.(resolveParent(threadId) || threadId);
      await initial;
      if (!ready) throw new Error('approval state is unavailable');
      if ([...uncertain].some(id => knownApprovals.get(id) === threadId && pending.get(id)?.state === 'pending')) throw new Error('approval state could not be recovered after disconnect');
      for (const card of sessionCards(threadId)) sessionCard(threadId, card);
      await hydrateQuestion(threadId);
      if (!ready) throw new Error('approval state is unavailable');
      respond(true, fn(threadId, params));
    } catch (error) { respond(false, undefined, {code: 'UNAVAILABLE', message: String(error?.message || error)}); }
  }, {scope: 'operator.admin'});
  method('pinkie.thread.pending', threadId => ({requests: pending.listPending(threadId)}));
  method('pinkie.thread.events', (threadId, params) => ({
    ...events.replayAfter(threadId, params.afterSequence),
    lastSequence: events.stats(threadId).lastSequence,
    lifecycle: lifecycle.getState(threadId),
  }));
  return {
    sessionCard: (key, card) => sessionCard(key, card, true),
    setSessionCards: fn => { sessionCards = fn; },
    recordReplacement: (reason, event, ctx) => recordReplacement(reason, event, ctx),
  };
}
