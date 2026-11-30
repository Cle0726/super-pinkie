import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createContinuationWakeTracker} from '../services/mode-architecture/continuation-wake.mjs';
import {createThreadEventStore} from '../services/mode-architecture/thread-events.mjs';

// services/mode-architecture/continuation-wake.mjs 的纯逻辑单测：父线程活跃/空闲两种场景
// 下后台任务完成是否唤醒、唤醒只触发一次、同线程多个并发后台任务、取消任务的无条件事件，
// 以及非法输入（空 threadId/jobId、重复完成、未知 jobId）的拒绝。全部状态只存在内存里的
// Map，使用真实 createThreadEventStore() 验证发出的事件（不 mock store.append），不联网、
// 不碰 ~/.openclaw、不碰 18789 正式网关。

function makeTracker() {
  const store = createThreadEventStore();
  const tracker = createContinuationWakeTracker(store);
  return {store, tracker};
}

// --- 构造函数的输入校验 ------------------------------------------------------------------

test('反例：store 缺 append 方法应抛 TypeError', () => {
  assert.throws(() => createContinuationWakeTracker({}), TypeError);
  assert.throws(() => createContinuationWakeTracker(null), TypeError);
  assert.throws(() => createContinuationWakeTracker(undefined), TypeError);
});

// --- registerBackgroundWork -----------------------------------------------------------

test('正例：registerBackgroundWork 返回带 jobId/detail/startedAt 的记录', () => {
  const {tracker} = makeTracker();
  const record = tracker.registerBackgroundWork('thread-1', 'job-1', {command: 'npm test'});
  assert.equal(record.jobId, 'job-1');
  assert.deepEqual(record.detail, {command: 'npm test'});
  assert.equal(typeof record.startedAt, 'number');
});

test('反例：空 threadId/jobId 注册应抛 TypeError', () => {
  const {tracker} = makeTracker();
  assert.throws(() => tracker.registerBackgroundWork('', 'job-1'), TypeError);
  assert.throws(() => tracker.registerBackgroundWork('thread-1', ''), TypeError);
  assert.throws(() => tracker.registerBackgroundWork(null, 'job-1'), TypeError);
});

test('反例：同一 jobId 在同一线程重复注册应抛 TypeError（不静默覆盖）', () => {
  const {tracker} = makeTracker();
  tracker.registerBackgroundWork('thread-1', 'job-1');
  assert.throws(() => tracker.registerBackgroundWork('thread-1', 'job-1'), TypeError);
});

test('正例：同一 jobId 可以在不同线程各自注册，互不冲突', () => {
  const {tracker} = makeTracker();
  tracker.registerBackgroundWork('thread-1', 'job-1');
  assert.doesNotThrow(() => tracker.registerBackgroundWork('thread-2', 'job-1'));
});

// --- markBackgroundWorkDone：父线程活跃 vs 已释放空闲 ------------------------------------

test('场景一：父线程仍活跃（从未 markThreadIdle）时完成后台任务，不唤醒', () => {
  const {store, tracker} = makeTracker();
  tracker.markThreadActive('thread-1');
  tracker.registerBackgroundWork('thread-1', 'job-1', {command: 'build'});
  const {record, woke, envelope} = tracker.markBackgroundWorkDone('thread-1', 'job-1', {exitCode: 0});
  assert.equal(woke, false);
  assert.equal(envelope, null);
  assert.equal(record.jobId, 'job-1');
  assert.deepEqual(record.detail, {exitCode: 0});
  assert.equal(typeof record.endedAt, 'number');
  // 没有事件写进线程的事件流。
  const replay = store.replayAfter('thread-1', undefined);
  assert.equal(replay.events.length, 0);
});

test('场景二：父线程已被释放空闲（markThreadIdle）后完成后台任务，必须唤醒', () => {
  const {store, tracker} = makeTracker();
  tracker.markThreadActive('thread-1');
  tracker.registerBackgroundWork('thread-1', 'job-1', {command: 'build'});
  tracker.markThreadIdle('thread-1'); // 父会话被当作"空闲"释放了
  const {record, woke, envelope} = tracker.markBackgroundWorkDone('thread-1', 'job-1', {exitCode: 0});
  assert.equal(woke, true);
  assert.ok(envelope);
  assert.equal(envelope.kind, 'continuation_wake');
  assert.equal(envelope.threadId, 'thread-1');
  assert.deepEqual(envelope.payload.detail, {exitCode: 0});
  assert.equal(envelope.payload.jobId, 'job-1');
  assert.equal(record.jobId, 'job-1');

  // 事件确实落进了 thread-events 的真实事件流，可以被 replayAfter 看到。
  const replay = store.replayAfter('thread-1', undefined);
  assert.equal(replay.mode, 'snapshot');
  assert.equal(replay.events.length, 1);
  assert.equal(replay.events[0].kind, 'continuation_wake');
});

test('场景三：从未调用过 markThreadActive 的线程，默认视为空闲（与 markThreadIdle 一致），完成即唤醒', () => {
  const {tracker} = makeTracker();
  tracker.registerBackgroundWork('thread-1', 'job-1');
  const {woke, envelope} = tracker.markBackgroundWorkDone('thread-1', 'job-1');
  assert.equal(woke, true);
  assert.ok(envelope);
});

test('唤醒只触发一次：同一 job 不能被二次完成（双重完成应被拒绝，不二次唤醒）', () => {
  const {tracker} = makeTracker();
  tracker.markThreadIdle('thread-1');
  tracker.registerBackgroundWork('thread-1', 'job-1');
  tracker.markBackgroundWorkDone('thread-1', 'job-1');
  assert.throws(() => tracker.markBackgroundWorkDone('thread-1', 'job-1'), TypeError);
});

test('反例：完成一个未注册/未知的 jobId 应抛 TypeError', () => {
  const {tracker} = makeTracker();
  assert.throws(() => tracker.markBackgroundWorkDone('thread-1', 'does-not-exist'), TypeError);
});

test('反例：markBackgroundWorkDone 空 threadId/jobId 应抛 TypeError', () => {
  const {tracker} = makeTracker();
  tracker.registerBackgroundWork('thread-1', 'job-1');
  assert.throws(() => tracker.markBackgroundWorkDone('', 'job-1'), TypeError);
  assert.throws(() => tracker.markBackgroundWorkDone('thread-1', ''), TypeError);
});

// --- 同一线程多个并发后台任务 ------------------------------------------------------------

test('同一线程可以并发注册多个后台任务，各自独立完成/唤醒且互不影响', () => {
  const {tracker} = makeTracker();
  tracker.markThreadIdle('thread-1');
  tracker.registerBackgroundWork('thread-1', 'job-a');
  tracker.registerBackgroundWork('thread-1', 'job-b');
  tracker.registerBackgroundWork('thread-1', 'job-c');

  assert.deepEqual(
    tracker.getPendingWork('thread-1').map((j) => j.jobId),
    ['job-a', 'job-b', 'job-c'],
  );

  const doneA = tracker.markBackgroundWorkDone('thread-1', 'job-a');
  assert.equal(doneA.woke, true);
  assert.deepEqual(
    tracker.getPendingWork('thread-1').map((j) => j.jobId),
    ['job-b', 'job-c'],
  );

  // job-a 完成后已经移除；再次完成它应该被当成未知 job 拒绝。
  assert.throws(() => tracker.markBackgroundWorkDone('thread-1', 'job-a'), TypeError);

  const doneB = tracker.markBackgroundWorkDone('thread-1', 'job-b');
  assert.equal(doneB.woke, true);
  assert.deepEqual(
    tracker.getPendingWork('thread-1').map((j) => j.jobId),
    ['job-c'],
  );
});

test('getPendingWork：未知线程返回空数组，不抛错', () => {
  const {tracker} = makeTracker();
  assert.deepEqual(tracker.getPendingWork('never-seen'), []);
});

test('反例：getPendingWork 空 threadId 应抛 TypeError', () => {
  const {tracker} = makeTracker();
  assert.throws(() => tracker.getPendingWork(''), TypeError);
});

// --- cancelBackgroundWork：无条件发事件 ---------------------------------------------------

test('取消后台任务：父线程活跃时依然无条件发 continuation_cancelled 事件', () => {
  const {store, tracker} = makeTracker();
  tracker.markThreadActive('thread-1');
  tracker.registerBackgroundWork('thread-1', 'job-1', {command: 'long-running'});
  const {record, envelope} = tracker.cancelBackgroundWork('thread-1', 'job-1', {reason: 'killed'});
  assert.ok(envelope);
  assert.equal(envelope.kind, 'continuation_cancelled');
  assert.deepEqual(envelope.payload.detail, {reason: 'killed'});
  assert.equal(record.jobId, 'job-1');

  const replay = store.replayAfter('thread-1', undefined);
  assert.equal(replay.events.length, 1);
  assert.equal(replay.events[0].kind, 'continuation_cancelled');
});

test('取消后台任务：父线程空闲时同样发 continuation_cancelled 事件', () => {
  const {tracker} = makeTracker();
  tracker.markThreadIdle('thread-1');
  tracker.registerBackgroundWork('thread-1', 'job-1');
  const {envelope} = tracker.cancelBackgroundWork('thread-1', 'job-1');
  assert.ok(envelope);
  assert.equal(envelope.kind, 'continuation_cancelled');
});

test('反例：取消一个未注册/未知的 jobId 应抛 TypeError', () => {
  const {tracker} = makeTracker();
  assert.throws(() => tracker.cancelBackgroundWork('thread-1', 'does-not-exist'), TypeError);
});

test('反例：取消已完成的 job 应抛 TypeError（完成后记录已被移除）', () => {
  const {tracker} = makeTracker();
  tracker.registerBackgroundWork('thread-1', 'job-1');
  tracker.markBackgroundWorkDone('thread-1', 'job-1');
  assert.throws(() => tracker.cancelBackgroundWork('thread-1', 'job-1'), TypeError);
});

test('反例：cancelBackgroundWork 空 threadId/jobId 应抛 TypeError', () => {
  const {tracker} = makeTracker();
  tracker.registerBackgroundWork('thread-1', 'job-1');
  assert.throws(() => tracker.cancelBackgroundWork('', 'job-1'), TypeError);
  assert.throws(() => tracker.cancelBackgroundWork('thread-1', ''), TypeError);
});

// --- markThreadActive / markThreadIdle 的输入校验 -----------------------------------------

test('反例：markThreadActive/markThreadIdle 空 threadId 应抛 TypeError', () => {
  const {tracker} = makeTracker();
  assert.throws(() => tracker.markThreadActive(''), TypeError);
  assert.throws(() => tracker.markThreadIdle(''), TypeError);
});

test('markThreadActive 之后再 markThreadIdle 会切换唤醒行为', () => {
  const {tracker} = makeTracker();
  tracker.markThreadActive('thread-1');
  tracker.registerBackgroundWork('thread-1', 'job-1');
  assert.equal(tracker.markBackgroundWorkDone('thread-1', 'job-1').woke, false);

  tracker.markThreadIdle('thread-1');
  tracker.registerBackgroundWork('thread-1', 'job-2');
  assert.equal(tracker.markBackgroundWorkDone('thread-1', 'job-2').woke, true);
});

// --- snapshot --------------------------------------------------------------------------

test('snapshot：汇总每个线程的 active 状态与仍挂起的任务', () => {
  const {tracker} = makeTracker();
  tracker.markThreadActive('thread-1');
  tracker.registerBackgroundWork('thread-1', 'job-1');
  tracker.markThreadIdle('thread-2');
  tracker.registerBackgroundWork('thread-2', 'job-2');
  tracker.registerBackgroundWork('thread-2', 'job-3');

  const snap = tracker.snapshot();
  const byThread = Object.fromEntries(snap.map((entry) => [entry.threadId, entry]));

  assert.equal(byThread['thread-1'].active, true);
  assert.deepEqual(byThread['thread-1'].pending.map((j) => j.jobId), ['job-1']);

  assert.equal(byThread['thread-2'].active, false);
  assert.deepEqual(byThread['thread-2'].pending.map((j) => j.jobId), ['job-2', 'job-3']);
});

test('snapshot：没见过的线程不出现在结果里（不凑空记录）', () => {
  const {tracker} = makeTracker();
  tracker.markThreadActive('thread-1');
  const snap = tracker.snapshot();
  assert.equal(snap.length, 1);
  assert.equal(snap[0].threadId, 'thread-1');
});
