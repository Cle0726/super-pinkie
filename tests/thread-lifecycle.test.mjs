import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  RUN_STATES,
  EMITTED_LIFECYCLE_STATES,
  isValidTransition,
  reduceThreadLifecycle,
  projectMetreBoardStatus,
  createThreadLifecycleTracker,
} from '../services/mode-architecture/thread-lifecycle.mjs';
import {createThreadEventStore} from '../services/mode-architecture/thread-events.mjs';

// services/mode-architecture/thread-lifecycle.mjs 的纯逻辑单测：正反例转换、三个新态经
// createThreadEventStore() 的真实 appendLifecycle 发事件并用 replayAfter 核验、Metre 状态
// 投影、以及非法状态/空 threadId 的拒绝。不联网、不碰 ~/.openclaw、不碰 18789 正式网关；
// 全部状态只存在内存里的 Map，进程退出即消失。

// --- isValidTransition / reduceThreadLifecycle：正反例 --------------------------------

test('正例：idle -> queued -> running -> waiting -> running -> completed 全程合法', () => {
  const path = ['idle', 'queued', 'running', 'waiting', 'running', 'completed'];
  for (let i = 0; i < path.length - 1; i += 1) {
    assert.equal(isValidTransition(path[i], path[i + 1]), true, `${path[i]} -> ${path[i + 1]}`);
    assert.equal(reduceThreadLifecycle(path[i], path[i + 1]), path[i + 1]);
  }
});

test('正例：running -> interrupted -> queued 可以重新排队重试', () => {
  assert.equal(isValidTransition('running', 'interrupted'), true);
  assert.equal(isValidTransition('interrupted', 'queued'), true);
  assert.equal(reduceThreadLifecycle('running', 'interrupted'), 'interrupted');
  assert.equal(reduceThreadLifecycle('interrupted', 'queued'), 'queued');
});

test('正例：三个终态（completed/failed/aborted）都能回到 idle 或 queued 开新一轮', () => {
  for (const terminal of ['completed', 'failed', 'aborted']) {
    assert.equal(isValidTransition(terminal, 'idle'), true);
    assert.equal(isValidTransition(terminal, 'queued'), true);
  }
});

test('反例：completed -> running 不是合法转换（终态不能直接跳回运行中）', () => {
  assert.equal(isValidTransition('completed', 'running'), false);
  assert.throws(() => reduceThreadLifecycle('completed', 'running'), TypeError);
});

test('反例：idle -> waiting 跳过排队/运行是不合法的', () => {
  assert.equal(isValidTransition('idle', 'waiting'), false);
  assert.throws(() => reduceThreadLifecycle('idle', 'waiting'), TypeError);
});

test('反例：未知状态名在两侧都应抛 TypeError，不静默放行', () => {
  assert.throws(() => reduceThreadLifecycle('bogus', 'queued'), TypeError);
  assert.throws(() => reduceThreadLifecycle('idle', 'bogus'), TypeError);
  assert.equal(isValidTransition('bogus', 'queued'), false);
});

test('RUN_STATES 恰好 8 个，且包含既有五态与新补三态', () => {
  assert.equal(RUN_STATES.length, 8);
  for (const must of ['idle', 'running', 'completed', 'failed', 'aborted', 'queued', 'waiting', 'interrupted']) {
    assert.ok(RUN_STATES.includes(must), must);
  }
});

test('EMITTED_LIFECYCLE_STATES 恰好是三个新补的态，和 thread-events.mjs 的 lifecyclePayload 白名单一致', () => {
  assert.deepEqual(EMITTED_LIFECYCLE_STATES, ['queued', 'waiting', 'interrupted']);
});

// --- projectMetreBoardStatus ------------------------------------------------------------

test('projectMetreBoardStatus 对三个新态的映射与 metre-board.mjs 既有 BOARD_STATE 一致', () => {
  assert.equal(projectMetreBoardStatus('queued'), 'wait');
  assert.equal(projectMetreBoardStatus('waiting'), 'wait');
  assert.equal(projectMetreBoardStatus('interrupted'), 'fail');
});

test('projectMetreBoardStatus 对既有五态与旧板式别名（done/stopped）全部有映射', () => {
  assert.equal(projectMetreBoardStatus('idle'), 'wait');
  assert.equal(projectMetreBoardStatus('running'), 'run');
  assert.equal(projectMetreBoardStatus('completed'), 'done');
  assert.equal(projectMetreBoardStatus('failed'), 'fail');
  assert.equal(projectMetreBoardStatus('aborted'), 'fail');
  assert.equal(projectMetreBoardStatus('done'), 'done');
  assert.equal(projectMetreBoardStatus('stopped'), 'wait');
});

test('projectMetreBoardStatus 对未知状态报错，不猜测', () => {
  assert.throws(() => projectMetreBoardStatus('something_else'), TypeError);
});

// --- createThreadLifecycleTracker：三个新态经真实 store 发事件 --------------------------

test('markQueued/markWaiting/markInterrupted 各自把一条 lifecycle 事件打进真实 store，可被 replayAfter 取到', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);

  tracker.markQueued('t1', {position: 3});
  tracker.markRunning('t1');
  tracker.markWaiting('t1', {reason: 'approval_pending'});
  tracker.markRunning('t1');
  tracker.markInterrupted('t1', {cause: 'provider_disconnect'});

  const snap = store.replayAfter('t1', undefined);
  assert.equal(snap.mode, 'snapshot');
  // markRunning 不发事件，所以只应看到 3 条：queued/waiting/interrupted
  assert.equal(snap.events.length, 3);
  assert.deepEqual(snap.events.map((e) => e.kind), ['lifecycle', 'lifecycle', 'lifecycle']);
  assert.deepEqual(snap.events.map((e) => e.payload.state), ['queued', 'waiting', 'interrupted']);
  assert.deepEqual(snap.events[0].payload.detail, {position: 3});
  assert.deepEqual(snap.events[1].payload.detail, {reason: 'approval_pending'});
  assert.deepEqual(snap.events[2].payload.detail, {cause: 'provider_disconnect'});
});

test('markQueued 不带 detail 时事件 payload 只有 state，没有多余字段', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  tracker.markQueued('t1');
  const snap = store.replayAfter('t1', undefined);
  assert.deepEqual(snap.events[0].payload, {state: 'queued'});
});

test('markRunning / markEnded 不经 thread-events 发事件，只更新本地状态', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  tracker.markQueued('t1');
  tracker.markRunning('t1');
  tracker.markEnded('t1', 'completed');
  const snap = store.replayAfter('t1', undefined);
  assert.equal(snap.events.length, 1, '只有 queued 那一条进了 store');
  assert.equal(tracker.getState('t1').state, 'completed');
});

test('markEnded 只接受 completed/failed/aborted 三个终态，其余报错', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  tracker.markQueued('t1');
  tracker.markRunning('t1');
  assert.throws(() => tracker.markEnded('t1', 'waiting'), TypeError);
  assert.throws(() => tracker.markEnded('t1', 'queued'), TypeError);
});

test('getState 对未见过的 threadId 返回默认 idle 态，不报错', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  const state = tracker.getState('never-seen');
  assert.equal(state.state, 'idle');
  assert.equal(state.updatedAt, null);
});

test('snapshot() 汇总所有已跟踪线程的当前状态', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  tracker.markQueued('t1');
  tracker.markQueued('t2');
  tracker.markRunning('t2');
  const snap = tracker.snapshot();
  assert.equal(snap.length, 2);
  const byThread = Object.fromEntries(snap.map((s) => [s.threadId, s.state]));
  assert.deepEqual(byThread, {t1: 'queued', t2: 'running'});
});

test('toMetreBoardStatus 对跟踪中的线程做 Metre 投影', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  tracker.markQueued('t1');
  assert.equal(tracker.toMetreBoardStatus('t1'), 'wait');
  tracker.markRunning('t1');
  assert.equal(tracker.toMetreBoardStatus('t1'), 'run');
  tracker.markEnded('t1', 'failed');
  assert.equal(tracker.toMetreBoardStatus('t1'), 'fail');
});

test('toMetreBoardStatus 对从未跟踪的线程默认 idle -> wait', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  assert.equal(tracker.toMetreBoardStatus('never-seen'), 'wait');
});

// --- 非法状态与空 threadId 拒绝 ----------------------------------------------------------

test('tracker 对非法转换抛错，且不改变已记录的状态（失败不留副作用）', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  tracker.markQueued('t1');
  tracker.markRunning('t1');
  tracker.markEnded('t1', 'completed');
  assert.throws(() => tracker.markWaiting('t1'), TypeError, 'completed -> waiting 不合法');
  assert.equal(tracker.getState('t1').state, 'completed', '失败的转换不应改变已记录状态');
  assert.equal(store.replayAfter('t1', undefined).events.length, 1, '失败的转换不应多发事件');
});

test('tracker 对空 threadId 的所有写方法一致拒绝', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  assert.throws(() => tracker.markQueued(''), TypeError);
  assert.throws(() => tracker.markWaiting(''), TypeError);
  assert.throws(() => tracker.markInterrupted(''), TypeError);
  assert.throws(() => tracker.markRunning(''), TypeError);
  assert.throws(() => tracker.markEnded('', 'completed'), TypeError);
  assert.throws(() => tracker.getState(''), TypeError);
});

test('createThreadLifecycleTracker 对不实现 appendLifecycle 的 store 报错', () => {
  assert.throws(() => createThreadLifecycleTracker(undefined), TypeError);
  assert.throws(() => createThreadLifecycleTracker({}), TypeError);
});

test('两个线程各自独立的状态机，互不影响', () => {
  const store = createThreadEventStore();
  const tracker = createThreadLifecycleTracker(store);
  tracker.markQueued('t1');
  tracker.markQueued('t2');
  tracker.markRunning('t1');
  assert.equal(tracker.getState('t1').state, 'running');
  assert.equal(tracker.getState('t2').state, 'queued');
});
