import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  SOURCES,
  createPendingRequest,
  createPendingRequestStore,
} from '../services/mode-architecture/pending-requests.mjs';
import {createThreadEventStore} from '../services/mode-architecture/thread-events.mjs';

// services/mode-architecture/pending-requests.mjs 的纯逻辑单测：三种来源全覆盖、打开前已在等的审批
// 能被打开后拿到（S6 复现）、resolved/expired/cancelled 三种转场、重复注册的幂等性、
// 非法转场被拒、以及和 createThreadEventStore() 的回放集成。不连网、不读文件、不碰
// ~/.openclaw 与 18789 正式网关；全部状态只在内存里的 Map。

test('createPendingRequest 对三种来源均能建记，其余字段齐全且冻结', () => {
  for (const source of SOURCES) {
    const record = createPendingRequest({id: `${source}-1`, threadId: 'agent:main:t1', source, at: 1000, payload: {x: 1}});
    assert.equal(record.id, `${source}-1`);
    assert.equal(record.threadId, 'agent:main:t1');
    assert.equal(record.source, source);
    assert.equal(record.state, 'pending');
    assert.equal(record.createdAt, 1000);
    assert.equal(record.expiresAt, null);
    assert.deepEqual(record.payload, {x: 1});
    assert.equal(record.resolvedAt, null);
    assert.equal(record.resolution, null);
    assert.throws(() => { record.state = 'resolved'; }, /Cannot assign/);
  }
  assert.deepEqual(SOURCES, ['exec_approval', 'session_action_approval', 'user_question']);
});

test('createPendingRequest 对非法 source、空 id/threadId 报错', () => {
  assert.throws(() => createPendingRequest({id: 'a', threadId: 't', source: 'bogus'}), TypeError);
  assert.throws(() => createPendingRequest({id: '', threadId: 't', source: 'user_question'}), TypeError);
  assert.throws(() => createPendingRequest({id: 'a', threadId: '', source: 'user_question'}), TypeError);
  assert.throws(() => createPendingRequest({id: 'a', threadId: 't', source: 'user_question', expiresAt: 'soon'}), TypeError);
});

test('registerPending 对三种来源均能注册，并进入 listPending 快照', () => {
  const store = createPendingRequestStore({now: () => 5000});
  const approvalA = store.registerPending({id: 'approval-1', threadId: 'agent:main:t1', source: 'exec_approval', payload: {command: 'ls'}});
  const approvalB = store.registerPending({id: 'approval-2', threadId: 'agent:main:t1', source: 'session_action_approval', payload: {action: 'write'}});
  const question = store.registerPending({id: 'question-1', threadId: 'agent:main:t1', source: 'user_question', payload: {prompt: 'proceed?'}});
  assert.equal(approvalA.state, 'pending');
  assert.equal(approvalB.state, 'pending');
  assert.equal(question.state, 'pending');
  const snapshot = store.listPending('agent:main:t1');
  assert.deepEqual(snapshot.map((r) => r.id), ['approval-1', 'approval-2', 'question-1']);
  assert.equal(store.listPending('agent:main:other').length, 0);
});

test('S6 复现：打开 UI 前就已在等的审批，注册时间比“打开”时刻早，仍能被 listPending 拿到', () => {
  const store = createPendingRequestStore({now: () => 9000});
  // 模拟审批在 UI 打开前 5 秒就已经在等（at 比“此刻”早）：
  store.registerPending({id: 'preexisting-approval', threadId: 'agent:main:t1', source: 'exec_approval', at: 4000, payload: {command: 'rm -rf tmp'}});
  // UI 打开时来问快照，不带游标：
  const snapshot = store.listPending('agent:main:t1', 9000);
  assert.equal(snapshot.length, 1);
  assert.equal(snapshot[0].id, 'preexisting-approval');
  assert.equal(snapshot[0].createdAt, 4000);
  assert.equal(snapshot[0].state, 'pending');
});

test('resolve/cancel 转场正常工作，转场后不再出现在 listPending', () => {
  const store = createPendingRequestStore({now: () => 1000});
  store.registerPending({id: 'a', threadId: 't1', source: 'exec_approval'});
  store.registerPending({id: 'b', threadId: 't1', source: 'user_question'});
  const resolved = store.resolve('a', {resolution: 'approved', at: 1500});
  assert.equal(resolved.state, 'resolved');
  assert.equal(resolved.resolvedAt, 1500);
  assert.equal(resolved.resolution, 'approved');
  const cancelled = store.cancel('b', {at: 1600});
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(cancelled.resolvedAt, 1600);
  assert.equal(cancelled.resolution, null);
  assert.deepEqual(store.listPending('t1', 2000), []);
  assert.equal(store.get('a').state, 'resolved');
  assert.equal(store.get('b').state, 'cancelled');
});

test('sweepExpired 把过期的改成 expired，未到期的不动，没有截止时间的不动', () => {
  const store = createPendingRequestStore({now: () => 0});
  store.registerPending({id: 'expiring', threadId: 't1', source: 'user_question', at: 0, expiresAt: 1000});
  store.registerPending({id: 'not-yet', threadId: 't1', source: 'user_question', at: 0, expiresAt: 5000});
  store.registerPending({id: 'no-deadline', threadId: 't1', source: 'user_question', at: 0});
  const expired = store.sweepExpired(2000);
  assert.deepEqual(expired.map((r) => r.id), ['expiring']);
  assert.equal(store.get('expiring').state, 'expired');
  assert.equal(store.get('expiring').resolvedAt, 2000);
  assert.equal(store.get('not-yet').state, 'pending');
  assert.equal(store.get('no-deadline').state, 'pending');
  // 已过期的不再出现在快照里（listPending 内部自己先 sweep一遍）：
  assert.deepEqual(store.listPending('t1', 2000).map((r) => r.id), ['not-yet', 'no-deadline']);
  // 再 sweep 一遍不重复过期已经过期的：
  assert.deepEqual(store.sweepExpired(3000), []);
});

test('重复注册同一 id 是幂等的，不重复还原已有记录；注册详情不一致则报错', () => {
  const store = createPendingRequestStore({now: () => 1000});
  const first = store.registerPending({id: 'dup', threadId: 't1', source: 'exec_approval', payload: {n: 1}});
  const second = store.registerPending({id: 'dup', threadId: 't1', source: 'exec_approval', payload: {n: 2}});
  assert.equal(second, first);
  assert.deepEqual(second.payload, {n: 1});
  assert.throws(
    () => store.registerPending({id: 'dup', threadId: 't2', source: 'exec_approval'}),
    RangeError,
  );
  assert.throws(
    () => store.registerPending({id: 'dup', threadId: 't1', source: 'user_question'}),
    RangeError,
  );
});

test('非法转场被拒绝：已 resolved/cancelled/expired 的不能再转场，不存在的 id 也报错', () => {
  const store = createPendingRequestStore({now: () => 1000});
  store.registerPending({id: 'r', threadId: 't1', source: 'exec_approval'});
  store.resolve('r');
  assert.throws(() => store.resolve('r'), RangeError);
  assert.throws(() => store.cancel('r'), RangeError);

  store.registerPending({id: 'c', threadId: 't1', source: 'exec_approval'});
  store.cancel('c');
  assert.throws(() => store.resolve('c'), RangeError);
  assert.throws(() => store.cancel('c'), RangeError);

  store.registerPending({id: 'e', threadId: 't1', source: 'exec_approval', expiresAt: 500});
  store.sweepExpired(600);
  assert.throws(() => store.resolve('e'), RangeError);
  assert.throws(() => store.cancel('e'), RangeError);

  assert.throws(() => store.resolve('missing'), RangeError);
  assert.throws(() => store.cancel('missing'), RangeError);
});

test('接 createThreadEventStore()：每次注册/转场都发 pending_request 事件，早已在等的请求能被快照回放拿到', () => {
  const threadEventStore = createThreadEventStore();
  const store = createPendingRequestStore({threadEventStore, now: () => 10_000});

  // 模拟“打开前就已在等”：注册时刻早于现在。
  store.registerPending({id: 'early-approval', threadId: 'agent:main:t1', source: 'exec_approval', at: 1000, payload: {command: 'echo hi'}});
  store.registerPending({id: 'early-question', threadId: 'agent:main:t1', source: 'user_question', at: 2000, payload: {prompt: 'ok?'}});

  // 无游标订阅 = 新 UI 客户端打开：应当收到快照，且快照里包含这两条已在等的请求。
  const snapshot = threadEventStore.replayAfter('agent:main:t1');
  assert.equal(snapshot.mode, 'snapshot');
  assert.equal(snapshot.synchronized, true);
  const kinds = snapshot.events.map((e) => e.kind);
  assert.ok(kinds.every((k) => k === 'pending_request'));
  const ids = snapshot.events.map((e) => e.payload.id);
  assert.deepEqual(ids, ['early-approval', 'early-question']);
  assert.ok(snapshot.events.every((e) => e.payload.state === 'pending'));

  // 收过快照的客户端用最新 sequence 当游标往下跟踪。
  const afterSnapshot = snapshot.snapshotSequence;
  const resolved = store.resolve('early-approval', {resolution: 'approved', at: 11_000});
  assert.equal(resolved.state, 'resolved');
  const delta = threadEventStore.replayAfter('agent:main:t1', afterSnapshot);
  assert.equal(delta.mode, 'delta');
  assert.equal(delta.events.length, 1);
  assert.equal(delta.events[0].payload.id, 'early-approval');
  assert.equal(delta.events[0].payload.state, 'resolved');
  assert.equal(delta.events[0].payload.resolution, 'approved');

  // 重复注册不重复发事件：再次执行同样的注册调用后，回放里不应出现新条目。
  const beforeStats = threadEventStore.stats('agent:main:t1');
  store.registerPending({id: 'early-question', threadId: 'agent:main:t1', source: 'user_question', at: 2000, payload: {prompt: 'ok?'}});
  const afterStats = threadEventStore.stats('agent:main:t1');
  assert.equal(afterStats.lastSequence, beforeStats.lastSequence);
});

test('不接 threadEventStore 时纯状态机仍能独立工作（可选依赖）', () => {
  const store = createPendingRequestStore();
  const record = store.registerPending({id: 'solo', threadId: 't1', source: 'exec_approval'});
  assert.equal(record.state, 'pending');
  const resolved = store.resolve('solo');
  assert.equal(resolved.state, 'resolved');
  assert.equal(typeof resolved.resolvedAt, 'number');
});
