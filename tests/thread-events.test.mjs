import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_ITEMS,
  createEnvelope,
  createThreadEventStore,
  lifecyclePayload,
  replayAfterPure,
  sessionReplacedPayload,
} from '../services/mode-architecture/thread-events.mjs';

// services/mode-architecture/thread-events.mjs 的纯逻辑单测：三种 replayAfter 场景、按条数/按字节
// 的留存驱逐边界、session_replaced 与 lifecycle 两类事件构造、以及若干负例。不联网、不碰
// ~/.openclaw、不碰 18789 正式网关；全部状态只存在内存里的 Map，进程退出即消失。

test('createEnvelope 生成的信封字段齐全且不可变', () => {
  const envelope = createEnvelope({sequence: 1, threadId: 'agent:main:t1', kind: 'lifecycle', payload: {state: 'queued'}});
  assert.equal(envelope.sequence, 1);
  assert.equal(envelope.threadId, 'agent:main:t1');
  assert.equal(envelope.kind, 'lifecycle');
  assert.deepEqual(envelope.payload, {state: 'queued'});
  assert.equal(typeof envelope.id, 'string');
  assert.equal(typeof envelope.at, 'number');
  assert.throws(() => { envelope.sequence = 99; }, /Cannot assign/);
});

test('createEnvelope 对 sequence < 1、空 threadId/kind 报错', () => {
  assert.throws(() => createEnvelope({sequence: 0, threadId: 't', kind: 'k'}), TypeError);
  assert.throws(() => createEnvelope({sequence: 1, threadId: '', kind: 'k'}), TypeError);
  assert.throws(() => createEnvelope({sequence: 1, threadId: 't', kind: ''}), TypeError);
  assert.throws(() => createEnvelope({sequence: 1.5, threadId: 't', kind: 'k'}), TypeError);
});

test('sessionReplacedPayload 只认三种原因，其余报错', () => {
  const payload = sessionReplacedPayload({reason: 'compaction', previousSessionKey: 'a', newSessionKey: 'b'});
  assert.deepEqual(payload, {reason: 'compaction', previousSessionKey: 'a', newSessionKey: 'b'});
  for (const reason of ['midnight_rollover', 'new_session']) {
    assert.doesNotThrow(() => sessionReplacedPayload({reason, previousSessionKey: 'a', newSessionKey: 'b'}));
  }
  assert.throws(() => sessionReplacedPayload({reason: 'manual', previousSessionKey: 'a', newSessionKey: 'b'}), TypeError);
  assert.throws(() => sessionReplacedPayload({reason: 'compaction', previousSessionKey: '', newSessionKey: 'b'}), TypeError);
});

test('lifecyclePayload 只认 queued/waiting/interrupted，detail 可选', () => {
  assert.deepEqual(lifecyclePayload({state: 'queued'}), {state: 'queued'});
  assert.deepEqual(lifecyclePayload({state: 'waiting', detail: {position: 2}}), {state: 'waiting', detail: {position: 2}});
  assert.throws(() => lifecyclePayload({state: 'running'}), TypeError);
  assert.throws(() => lifecyclePayload({state: 'completed'}), TypeError);
});

// --- replayAfterPure: 三种场景 -------------------------------------------------------------

test('replayAfterPure 场景 a：无 afterSequence -> 快照 + synchronized', () => {
  const events = [{sequence: 5}, {sequence: 6}];
  const result = replayAfterPure({afterSequence: undefined, retainedEvents: events, prunedUpTo: 4, latestSequence: 6});
  assert.equal(result.mode, 'snapshot');
  assert.equal(result.synchronized, true);
  assert.equal(result.snapshotSequence, 6);
  assert.deepEqual(result.events, events);
});

test('replayAfterPure 场景 a：afterSequence 为 null 同样走快照', () => {
  const result = replayAfterPure({afterSequence: null, retainedEvents: [{sequence: 1}], prunedUpTo: 0, latestSequence: 1});
  assert.equal(result.mode, 'snapshot');
  assert.equal(result.synchronized, true);
});

test('replayAfterPure 场景 b：游标在保留区间内 -> 只回放增量', () => {
  const events = [{sequence: 10}, {sequence: 11}, {sequence: 12}];
  const result = replayAfterPure({afterSequence: 10, retainedEvents: events, prunedUpTo: 9, latestSequence: 12});
  assert.equal(result.mode, 'delta');
  assert.equal(result.synchronized, true);
  assert.deepEqual(result.events.map((e) => e.sequence), [11, 12]);
  assert.equal('snapshotSequence' in result, false);
});

test('replayAfterPure 场景 b 边界：游标恰好等于最新序号 -> 增量为空但仍 synchronized', () => {
  const events = [{sequence: 10}, {sequence: 11}];
  const result = replayAfterPure({afterSequence: 11, retainedEvents: events, prunedUpTo: 9, latestSequence: 11});
  assert.equal(result.mode, 'delta');
  assert.deepEqual(result.events, []);
  assert.equal(result.synchronized, true);
});

test('replayAfterPure 场景 c：游标早于保留窗口（已被驱逐）-> 退回快照', () => {
  const events = [{sequence: 20}, {sequence: 21}];
  const result = replayAfterPure({afterSequence: 5, retainedEvents: events, prunedUpTo: 19, latestSequence: 21});
  assert.equal(result.mode, 'snapshot');
  assert.equal(result.snapshotSequence, 21);
  assert.equal(result.synchronized, true);
  assert.deepEqual(result.events, events);
});

test('replayAfterPure 场景 b 边界：游标恰等于 prunedUpTo 仍可桥接，走增量而不是快照', () => {
  // prunedUpTo 记录的是"最后一条被驱逐的序号"。客户端游标恰好等于它，意味着它已经见过驱逐边界
  // 以内的所有事件；留存区里剩下的事件按构造都满足 sequence > prunedUpTo，所以这正好是可以正确补发的
  // 边界，而不是“已经被驱逐无法桥接”。真正无法桥接的是游标 < prunedUpTo（上面场景 c 已覆）。
  const events = [{sequence: 20}];
  const result = replayAfterPure({afterSequence: 19, retainedEvents: events, prunedUpTo: 19, latestSequence: 20});
  assert.equal(result.mode, 'delta');
  assert.deepEqual(result.events, events);
});

test('replayAfterPure 负例：afterSequence 非法类型报错，不吞错', () => {
  assert.throws(() => replayAfterPure({afterSequence: -1, retainedEvents: [], prunedUpTo: 0, latestSequence: 0}), TypeError);
  assert.throws(() => replayAfterPure({afterSequence: 'abc', retainedEvents: [], prunedUpTo: 0, latestSequence: 0}), TypeError);
  assert.throws(() => replayAfterPure({afterSequence: 0, retainedEvents: [], prunedUpTo: -1, latestSequence: 0}), TypeError);
});

// --- createThreadEventStore: append / subscribe / replayAfter 的集成行为 -------------------

test('store.append 全局序号跨线程递增，不按线程各自归零', () => {
  const store = createThreadEventStore();
  const e1 = store.append('t1', 'lifecycle', {state: 'queued'});
  const e2 = store.append('t2', 'lifecycle', {state: 'queued'});
  const e3 = store.append('t1', 'lifecycle', {state: 'waiting'});
  assert.deepEqual([e1.sequence, e2.sequence, e3.sequence], [1, 2, 3]);
});

test('store.subscribe 收到新事件，unsubscribe 后不再收到', () => {
  const store = createThreadEventStore();
  const received = [];
  const unsubscribe = store.subscribe('t1', (envelope) => received.push(envelope.sequence));
  store.append('t1', 'lifecycle', {state: 'queued'});
  unsubscribe();
  store.append('t1', 'lifecycle', {state: 'waiting'});
  assert.deepEqual(received, [1]);
});

test('store.subscribe 不会收到其他线程的事件', () => {
  const store = createThreadEventStore();
  const received = [];
  store.subscribe('t1', (envelope) => received.push(envelope.sequence));
  store.append('t2', 'lifecycle', {state: 'queued'});
  assert.deepEqual(received, []);
});

test('store.replayAfter 对从未出现过的线程返回空快照而不是报错', () => {
  const store = createThreadEventStore();
  const result = store.replayAfter('never-seen', undefined);
  assert.equal(result.mode, 'snapshot');
  assert.equal(result.snapshotSequence, 0);
  assert.deepEqual(result.events, []);
});

test('store.replayAfter 三种场景通过真实 append 驱动（不只是纯函数）', () => {
  const store = createThreadEventStore({maxItems: 3, maxBytes: DEFAULT_MAX_BYTES});
  for (let i = 0; i < 3; i += 1) store.append('t1', 'lifecycle', {state: 'queued', i});

  // a) 无游标
  const snap = store.replayAfter('t1', undefined);
  assert.equal(snap.mode, 'snapshot');
  assert.equal(snap.events.length, 3);

  // b) 游标在窗口内
  const afterFirst = snap.events[0].sequence;
  const delta = store.replayAfter('t1', afterFirst);
  assert.equal(delta.mode, 'delta');
  assert.equal(delta.events.length, 2);

  // 继续追加，直到把最早那条挤出 128/字节窗口（这里窗口只有 3 条，追加 3 条即可挤满一轮驱逐）
  store.append('t1', 'lifecycle', {state: 'waiting'});
  store.append('t1', 'lifecycle', {state: 'interrupted'});

  // c) 原来的游标现在已经被驱逐
  const stale = store.replayAfter('t1', afterFirst);
  assert.equal(stale.mode, 'snapshot');
});

test('留存窗口按条数驱逐：超过 maxItems 后最旧的事件被挤出', () => {
  const store = createThreadEventStore({maxItems: 128, maxBytes: DEFAULT_MAX_BYTES});
  assert.equal(DEFAULT_MAX_ITEMS, 128);
  for (let i = 0; i < 130; i += 1) store.append('t1', 'lifecycle', {state: 'queued', i});
  const stats = store.stats('t1');
  assert.equal(stats.retainedCount, 128);
  assert.equal(stats.lastSequence, 130);
  // 最早两条（序号 1、2）应该已经被驱逐
  assert.equal(stats.prunedUpTo, 2);
  const snap = store.replayAfter('t1', undefined);
  assert.equal(snap.events[0].sequence, 3);
});

test('留存窗口按字节驱逐：超过 maxBytes 后最旧的事件被挤出', () => {
  const store = createThreadEventStore({maxItems: 1000, maxBytes: 2000});
  const bigPayload = {blob: 'x'.repeat(500)};
  for (let i = 0; i < 20; i += 1) store.append('t1', 'lifecycle', {state: 'queued', i, ...bigPayload});
  const stats = store.stats('t1');
  assert.ok(stats.retainedBytes <= 2000, `retainedBytes ${stats.retainedBytes} 应 <= 2000`);
  assert.ok(stats.retainedCount < 20, '字节上限应先于 1000 条的条数上限生效');
  assert.ok(stats.prunedUpTo > 0);
});

test('留存窗口驱逐是按线程各自计算的，不会互相影响', () => {
  const store = createThreadEventStore({maxItems: 2, maxBytes: DEFAULT_MAX_BYTES});
  for (let i = 0; i < 5; i += 1) store.append('t1', 'lifecycle', {state: 'queued', i});
  store.append('t2', 'lifecycle', {state: 'queued'});
  assert.equal(store.stats('t1').retainedCount, 2);
  assert.equal(store.stats('t2').retainedCount, 1);
  assert.equal(store.stats('t2').prunedUpTo, 0);
});

test('单条事件本身超过 maxBytes 时，追加后立刻被驱逐（极端边界，不抛错、不卡住窗口）', () => {
  const store = createThreadEventStore({maxItems: 100, maxBytes: 100});
  const huge = store.append('t1', 'lifecycle', {state: 'queued', blob: 'x'.repeat(1000)});
  const stats = store.stats('t1');
  assert.equal(stats.retainedCount, 0);
  assert.equal(stats.prunedUpTo, huge.sequence);
  assert.equal(stats.lastSequence, huge.sequence);
});

test('appendSessionReplaced 产出的事件 kind 固定为 session_replaced，载荷来自 sessionReplacedPayload', () => {
  const store = createThreadEventStore();
  const envelope = store.appendSessionReplaced('t1', {
    reason: 'midnight_rollover',
    previousSessionKey: 'agent:main:old',
    newSessionKey: 'agent:main:new',
  });
  assert.equal(envelope.kind, 'session_replaced');
  assert.deepEqual(envelope.payload, {
    reason: 'midnight_rollover',
    previousSessionKey: 'agent:main:old',
    newSessionKey: 'agent:main:new',
  });
});

test('appendLifecycle 产出的事件 kind 固定为 lifecycle，三种状态都能用', () => {
  const store = createThreadEventStore();
  for (const state of ['queued', 'waiting', 'interrupted']) {
    const envelope = store.appendLifecycle('t1', {state});
    assert.equal(envelope.kind, 'lifecycle');
    assert.deepEqual(envelope.payload, {state});
  }
});

test('append 对未知 kind 不校验、不报错，只管推进序号（向前兼容的跳过规则）', () => {
  const store = createThreadEventStore();
  const envelope = store.append('t1', 'some_future_kind_v9', {anything: true});
  assert.equal(envelope.kind, 'some_future_kind_v9');
  assert.equal(envelope.sequence, 1);
  const snap = store.replayAfter('t1', undefined);
  assert.equal(snap.events.length, 1);
  assert.equal(snap.events[0].kind, 'some_future_kind_v9');
});

test('store 构造参数非法时报错：maxItems/maxBytes 必须是 >=1 的整数', () => {
  assert.throws(() => createThreadEventStore({maxItems: 0}), TypeError);
  assert.throws(() => createThreadEventStore({maxBytes: 0}), TypeError);
  assert.throws(() => createThreadEventStore({maxItems: 1.5}), TypeError);
});

test('append/subscribe/replayAfter 对空 threadId 报错', () => {
  const store = createThreadEventStore();
  assert.throws(() => store.append('', 'lifecycle', {}), TypeError);
  assert.throws(() => store.subscribe('', () => {}), TypeError);
  assert.throws(() => store.replayAfter(''), TypeError);
});

test('subscribe 的 listener 必须是函数', () => {
  const store = createThreadEventStore();
  assert.throws(() => store.subscribe('t1', 'not-a-function'), TypeError);
});
