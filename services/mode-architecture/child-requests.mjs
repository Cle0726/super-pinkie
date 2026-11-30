// K8-1 P7: project pending requests from a thread's descendants without copying state.
// Relationships are supplied by the caller as {threadId, parentThreadId, title} records.
// Inject thread-events.subscribe and call watchThread for each thread when it is registered.
// A normal run ending does not close the thread; deletion/archive uses closeThread explicitly.
export function createChildRequestProjection({pendingStore, threads, subscribeLifecycle} = {}) {
  if (!pendingStore || ['listPending', 'get', 'resolve', 'cancel', 'sweepExpired'].some(key => typeof pendingStore[key] !== 'function')) {
    throw new TypeError('pendingStore must implement the P4 request store interface');
  }
  if (typeof threads !== 'function') throw new TypeError('threads must be a function');
  if (typeof subscribeLifecycle !== 'function') throw new TypeError('subscribeLifecycle must be a function');
  const nonempty = (value, name) => {
    if (typeof value !== 'string' || !value) throw new TypeError(`${name} must be a non-empty string`);
  };
  function descendants(parentThreadId) {
    nonempty(parentThreadId, 'parentThreadId');
    const children = new Map();
    for (const row of threads()) {
      if (!row || typeof row.threadId !== 'string' || !row.threadId || typeof row.parentThreadId !== 'string') continue;
      const entries = children.get(row.parentThreadId) || [];
      entries.push(row);
      children.set(row.parentThreadId, entries);
    }
    const seen = new Set([parentThreadId]), result = [], queue = [parentThreadId];
    while (queue.length) {
      for (const row of children.get(queue.shift()) || []) {
        if (seen.has(row.threadId)) continue;
        seen.add(row.threadId);
        result.push(row);
        queue.push(row.threadId);
      }
    }
    return result;
  }
  function list(parentThreadId, at) {
    return descendants(parentThreadId).flatMap(row => pendingStore.listPending(row.threadId, at)
      .map(request => ({...request, childThreadId: row.threadId, childTitle: row.title || '子会话'})))
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  function transition(parentThreadId, requestId, operation, options = {}) {
    nonempty(requestId, 'requestId');
    const related = new Set(descendants(parentThreadId).map(row => row.threadId));
    pendingStore.sweepExpired(options.at);
    const current = pendingStore.get(requestId);
    if (!current || !related.has(current.threadId)) throw new RangeError('request is not a descendant of this thread');
    // A duplicate delivery of the same action is safe; conflicting actions still fail.
    if (current.state === 'resolved' && operation === 'resolve' &&
        JSON.stringify(current.resolution) === JSON.stringify(options.resolution ?? null)) return current;
    return pendingStore[operation](requestId, options);
  }
  function cancelSubtree(threadId, at) {
    nonempty(threadId, 'threadId');
    return [threadId, ...descendants(threadId).map(row => row.threadId)]
      .flatMap(id => pendingStore.listPending(id, at).map(item => pendingStore.cancel(item.id, {at})));
  }
  function closeThread(threadId, reason, at) {
    if (!['deleted', 'archived'].includes(reason)) throw new TypeError('reason must be deleted or archived');
    return cancelSubtree(threadId, at);
  }
  function watchThread(threadId) {
    nonempty(threadId, 'threadId');
    // Subscriptions are per-thread; the returned unsubscribe is owned by the caller.
    return subscribeLifecycle(threadId, event => {
      if (event.threadId === threadId && event.kind === 'lifecycle' && event.payload?.state === 'interrupted') {
        cancelSubtree(threadId);
      }
    });
  }
  return Object.freeze({list, resolve: (parent, id, options) => transition(parent, id, 'resolve', options),
    cancel: (parent, id, options) => transition(parent, id, 'cancel', options), closeThread, watchThread});
}
