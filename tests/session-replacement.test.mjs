import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSION_REPLACEMENT_SOURCES,
  attachSessionReplacementTracker,
  classifySessionReplacement,
  createSessionReplacementDeduper,
} from '../services/mode-architecture/session-replacement.mjs';
import {createThreadEventStore} from '../services/mode-architecture/thread-events.mjs';

// services/mode-architecture/session-replacement.mjs 的纯逻辑单测：三种触发源归一、去重/幂等、
// 自跳转忽略、非法来源拒绝，以及和真实 thread-events.mjs store 的回放集成。不联网、不碰
// ~/.openclaw、不碰 18789 正式网关；全部状态只存在内存里的 Map，进程退出即消失。
//
// T3-PORT-PLAN.md P2 要求“先造故障复现红测”：下面前三个 test（三种触发源各自产出一条
// session_replaced 事件）就是那个红测——如果 classifySessionReplacement 的 source->reason
// 映射被改错或改没，这三个测试会先变红，而不是静默吞掉某个来源。

test('classifySessionReplacement 三种来源各自映射到正确的 reason（红测：改错映射就会变红）', () => {
  const compaction = classifySessionReplacement({
    source: 'compaction', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b',
  });
  assert.deepEqual(compaction, {reason: 'compaction', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'});

  const midnight = classifySessionReplacement({
    source: 'midnight_rollover', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b',
  });
  assert.deepEqual(midnight, {reason: 'midnight_rollover', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'});

  const newSession = classifySessionReplacement({
    source: 'new_session', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b',
  });
  assert.deepEqual(newSession, {reason: 'new_session', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'});
});

test('SESSION_REPLACEMENT_SOURCES 正好是三个来源，顺序即 compaction/midnight_rollover/new_session', () => {
  assert.deepEqual(SESSION_REPLACEMENT_SOURCES, ['compaction', 'midnight_rollover', 'new_session']);
});

test('classifySessionReplacement 对自跳转（previousSessionKey === newSessionKey）返回 null，不是事件也不是错误', () => {
  for (const source of SESSION_REPLACEMENT_SOURCES) {
    const result = classifySessionReplacement({source, threadId: 't1', previousSessionKey: 'same', newSessionKey: 'same'});
    assert.equal(result, null);
  }
});

test('classifySessionReplacement 对未知/非法来源拒绝', () => {
  assert.throws(
    () => classifySessionReplacement({source: 'manual_rename', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'}),
    TypeError,
  );
  assert.throws(
    () => classifySessionReplacement({source: undefined, threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'}),
    TypeError,
  );
  assert.throws(
    () => classifySessionReplacement({source: 'compaction', threadId: '', previousSessionKey: 'a', newSessionKey: 'b'}),
    TypeError,
  );
  assert.throws(
    () => classifySessionReplacement({source: 'compaction', threadId: 't1', previousSessionKey: '', newSessionKey: 'b'}),
    TypeError,
  );
  assert.throws(
    () => classifySessionReplacement({source: 'compaction', threadId: 't1', previousSessionKey: 'a', newSessionKey: ''}),
    TypeError,
  );
});

// --- createSessionReplacementDeduper：去重/幂等 -------------------------------------------

test('deduper 对完全相同的 (threadId, reason, previousSessionKey, newSessionKey) 元组第二次返回 false', () => {
  const deduper = createSessionReplacementDeduper();
  const normalized = {reason: 'compaction', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'};
  assert.equal(deduper.shouldEmit(normalized), true);
  assert.equal(deduper.shouldEmit(normalized), false);
  assert.equal(deduper.shouldEmit({...normalized}), false, '内容相同但是新对象，仍应判定为重复');
});

test('deduper 对不同 reason 或不同 newSessionKey 的后续变更不去重', () => {
  const deduper = createSessionReplacementDeduper();
  const first = {reason: 'compaction', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'};
  assert.equal(deduper.shouldEmit(first), true);
  // 同一线程紧接着换了原因
  assert.equal(deduper.shouldEmit({reason: 'new_session', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'}), true);
  // 同一线程又换了目标 session
  assert.equal(deduper.shouldEmit({reason: 'compaction', threadId: 't1', previousSessionKey: 'b', newSessionKey: 'c'}), true);
});

test('deduper 按线程独立计算，不同线程互不影响', () => {
  const deduper = createSessionReplacementDeduper();
  const normalized = {reason: 'compaction', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'};
  assert.equal(deduper.shouldEmit(normalized), true);
  assert.equal(deduper.shouldEmit({...normalized, threadId: 't2'}), true, '不同线程不受影响');
});

test('deduper.reset(threadId) 清掉单个线程的记忆，之后同一元组可以再次触发', () => {
  const deduper = createSessionReplacementDeduper();
  const normalized = {reason: 'compaction', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'};
  assert.equal(deduper.shouldEmit(normalized), true);
  assert.equal(deduper.shouldEmit(normalized), false);
  deduper.reset('t1');
  assert.equal(deduper.shouldEmit(normalized), true);
});

test('deduper.reset() 不带参数时清空全部线程', () => {
  const deduper = createSessionReplacementDeduper();
  const a = {reason: 'compaction', threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'};
  const b = {reason: 'compaction', threadId: 't2', previousSessionKey: 'x', newSessionKey: 'y'};
  deduper.shouldEmit(a);
  deduper.shouldEmit(b);
  assert.equal(deduper.shouldEmit(a), false);
  assert.equal(deduper.shouldEmit(b), false);
  deduper.reset();
  assert.equal(deduper.shouldEmit(a), true);
  assert.equal(deduper.shouldEmit(b), true);
});

// --- attachSessionReplacementTracker：和真实 thread-events.mjs store 的集成 ----------------

test('tracker.notifyCompaction 通过 store.appendSessionReplaced 产出一条真实可回放的 session_replaced 事件', () => {
  const store = createThreadEventStore();
  const tracker = attachSessionReplacementTracker(store);
  const envelope = tracker.notifyCompaction({threadId: 't1', previousSessionKey: 'old', newSessionKey: 'new'});
  assert.equal(envelope.kind, 'session_replaced');
  assert.deepEqual(envelope.payload, {reason: 'compaction', previousSessionKey: 'old', newSessionKey: 'new'});

  // 用真实 store 的 replayAfter 验证：这条事件真的进了保留窗口，不是仅仅返回了一个信封。
  const snap = store.replayAfter('t1', undefined);
  assert.equal(snap.mode, 'snapshot');
  assert.equal(snap.events.length, 1);
  assert.equal(snap.events[0].kind, 'session_replaced');
});

test('tracker 三个 notify* 方法各自对应正确的 reason，三条都能通过真实 store 回放拿到', () => {
  const store = createThreadEventStore();
  const tracker = attachSessionReplacementTracker(store);
  tracker.notifyCompaction({threadId: 't1', previousSessionKey: 's0', newSessionKey: 's1'});
  tracker.notifyMidnightRollover({threadId: 't1', previousSessionKey: 's1', newSessionKey: 's2'});
  tracker.notifyNewSession({threadId: 't1', previousSessionKey: 's2', newSessionKey: 's3'});

  const snap = store.replayAfter('t1', undefined);
  assert.equal(snap.events.length, 3);
  assert.deepEqual(snap.events.map((e) => e.payload.reason), ['compaction', 'midnight_rollover', 'new_session']);
});

test('tracker 对重复通知只产出一条事件（去重在 store 层面可见）', () => {
  const store = createThreadEventStore();
  const tracker = attachSessionReplacementTracker(store);
  const raw = {threadId: 't1', previousSessionKey: 'old', newSessionKey: 'new'};
  const first = tracker.notifyCompaction(raw);
  const second = tracker.notifyCompaction({...raw});
  assert.notEqual(first, null);
  assert.equal(second, null, '重复通知应被去重，不应产出第二个信封');

  const snap = store.replayAfter('t1', undefined);
  assert.equal(snap.events.length, 1, 'store 里应该只有一条 session_replaced');
});

test('tracker 对自跳转静默忽略，不进 store', () => {
  const store = createThreadEventStore();
  const tracker = attachSessionReplacementTracker(store);
  const result = tracker.notifyNewSession({threadId: 't1', previousSessionKey: 'same', newSessionKey: 'same'});
  assert.equal(result, null);
  const snap = store.replayAfter('t1', undefined);
  assert.equal(snap.events.length, 0);
});

test('tracker 通过 hooks 的 onEmitted/onDuplicateSkipped/onSelfTransitionIgnored 可观测三种结果', () => {
  const store = createThreadEventStore();
  const emitted = [];
  const duplicates = [];
  const selfTransitions = [];
  const tracker = attachSessionReplacementTracker(store, {
    onEmitted: (envelope) => emitted.push(envelope),
    onDuplicateSkipped: (normalized) => duplicates.push(normalized),
    onSelfTransitionIgnored: (rawEvent) => selfTransitions.push(rawEvent),
  });

  tracker.notifyCompaction({threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'});
  tracker.notifyCompaction({threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'});
  tracker.notifyCompaction({threadId: 't1', previousSessionKey: 'same', newSessionKey: 'same'});

  assert.equal(emitted.length, 1);
  assert.equal(duplicates.length, 1);
  assert.equal(selfTransitions.length, 1);
});

test('attachSessionReplacementTracker 通过 hooks 的订阅函数接入，detach() 后不再响应', () => {
  const store = createThreadEventStore();
  let compactionListener;
  let unsubscribeCalls = 0;
  const tracker = attachSessionReplacementTracker(store, {
    onCompactionBoundary: (listener) => {
      compactionListener = listener;
      return () => { unsubscribeCalls += 1; };
    },
  });

  compactionListener({threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'});
  assert.equal(store.replayAfter('t1', undefined).events.length, 1);

  tracker.detach();
  assert.equal(unsubscribeCalls, 1);
  // detach 两次也安全，不重复 unsubscribe
  tracker.detach();
  assert.equal(unsubscribeCalls, 1);
});

test('attachSessionReplacementTracker 的三个 hook 都是可选的，一个都不传也能正常用 notify*', () => {
  const store = createThreadEventStore();
  const tracker = attachSessionReplacementTracker(store, {});
  const envelope = tracker.notifyMidnightRollover({threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'});
  assert.equal(envelope.kind, 'session_replaced');
});

test('attachSessionReplacementTracker 对非法 store / hooks 参数报错', () => {
  assert.throws(() => attachSessionReplacementTracker(undefined), TypeError);
  assert.throws(() => attachSessionReplacementTracker({}), TypeError, 'store 没有 appendSessionReplaced 应该报错');
  const store = createThreadEventStore();
  assert.throws(() => attachSessionReplacementTracker(store, null), TypeError);
  assert.throws(() => attachSessionReplacementTracker(store, {onCompactionBoundary: 'not-a-function'}), TypeError);
});

test('tracker.resetDedupe 转发到底层 deduper，可以让同一元组再次触发', () => {
  const store = createThreadEventStore();
  const tracker = attachSessionReplacementTracker(store);
  const raw = {threadId: 't1', previousSessionKey: 'a', newSessionKey: 'b'};
  assert.notEqual(tracker.notifyCompaction(raw), null);
  assert.equal(tracker.notifyCompaction({...raw}), null);
  tracker.resetDedupe('t1');
  assert.notEqual(tracker.notifyCompaction({...raw}), null, '重置后应该能再次产出事件（store 里会有 2 条）');
  assert.equal(store.replayAfter('t1', undefined).events.length, 2);
});
