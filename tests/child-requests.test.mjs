import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createChildRequestProjection} from '../services/mode-architecture/child-requests.mjs';
import {createPendingRequestStore} from '../services/mode-architecture/pending-requests.mjs';
import {createThreadEventStore} from '../services/mode-architecture/thread-events.mjs';
import {createThreadLifecycleTracker} from '../services/mode-architecture/thread-lifecycle.mjs';

function fixture() {
  const events = createThreadEventStore();
  const pending = createPendingRequestStore({threadEventStore: events, now: () => 100});
  const rows = [{threadId: 'child', parentThreadId: 'parent', title: '整理'},
    {threadId: 'grandchild', parentThreadId: 'child', title: '检查'},
    {threadId: 'other', parentThreadId: 'stranger', title: '无关'}];
  const add = (id, threadId, source = 'exec_approval', extra = {}) => pending.registerPending({id, threadId, source, ...extra});
  return {events, pending, rows, add, projection: createChildRequestProjection({pendingStore: pending, threads: () => rows, subscribeLifecycle: events.subscribe})};
}

test('打开父会话前的多层子孙请求按来源和标题列出，不含父会话或无关线程', () => {
  const {add, projection} = fixture();
  add('old', 'grandchild', 'user_question', {at: 10});
  add('new', 'child', 'session_action_approval', {at: 20});
  add('own', 'parent'); add('outside', 'other');
  assert.deepEqual(projection.list('parent').map(x => [x.id, x.childThreadId, x.childTitle]),
    [['old', 'grandchild', '检查'], ['new', 'child', '整理']]);
});

test('父会话操作落在子线程，重复相同 resolve 幂等，冲突和越权拒绝', () => {
  const {add, projection, events} = fixture();
  add('q', 'grandchild', 'user_question'); add('x', 'other');
  assert.throws(() => projection.resolve('parent', 'x', {resolution: 'yes'}), RangeError);
  const result = projection.resolve('parent', 'q', {resolution: 'yes'});
  assert.equal(projection.resolve('parent', 'q', {resolution: 'yes'}), result);
  assert.throws(() => projection.resolve('parent', 'q', {resolution: 'no'}), RangeError);
  assert.equal(events.replayAfter('grandchild').events.filter(e => e.kind === 'pending_request').length, 2);
  assert.equal(events.replayAfter('parent').events.length, 0);
  assert.deepEqual(projection.list('parent'), []);
});

test('expired requests reject resolution; parent can cancel descendants', () => {
  const {add, projection, pending} = fixture();
  add('late', 'child', 'exec_approval', {expiresAt: 90});
  add('stop', 'child', 'user_question'); add('still', 'grandchild');
  assert.throws(() => projection.resolve('parent', 'late', {resolution: 'yes'}), RangeError);
  assert.equal(pending.get('late').state, 'expired');
  projection.cancel('parent', 'stop');
  assert.equal(pending.get('stop').state, 'cancelled');
  assert.deepEqual(projection.list('parent').map(x => x.id), ['still']);
  projection.cancel('parent', 'still');
  assert.equal(pending.get('still').state, 'cancelled');
});

test('循环关系不会循环遍历，也不会把父线程投影给自己', () => {
  const {rows, add, projection} = fixture();
  rows.push({threadId: 'parent', parentThreadId: 'grandchild'});
  add('parent-request', 'parent'); add('child-request', 'child');
  assert.deepEqual(projection.list('parent').map(x => x.id), ['child-request']);
});

test('normal run end preserves ask_user; interruption cancels the subtree', () => {
  const {add, projection, pending, events} = fixture();
  const lifecycle = createThreadLifecycleTracker(events);
  const unsubscribe = projection.watchThread('child');
  lifecycle.markRunning('child');
  add('question', 'child', 'user_question', {payload: {tool: 'ask_user'}});
  add('nested', 'grandchild', 'user_question');
  add('outside', 'other');
  lifecycle.markEnded('child', 'completed');
  assert.equal(pending.get('question').state, 'pending');
  assert.deepEqual(projection.list('parent').map(x => x.id), ['question', 'nested']);
  lifecycle.markQueued('child');
  lifecycle.markInterrupted('child');
  assert.equal(pending.get('question').state, 'cancelled');
  assert.equal(pending.get('nested').state, 'cancelled');
  assert.equal(pending.get('outside').state, 'pending');
  assert.throws(() => projection.resolve('parent', 'question', {resolution: 'yes'}), RangeError);
  unsubscribe();
});

for (const reason of ['deleted', 'archived']) {
  test(`explicit ${reason} closes the thread and descendants`, () => {
    const {add, projection, pending} = fixture();
    add('question', 'child', 'user_question'); add('nested', 'grandchild'); add('outside', 'other');
    assert.throws(() => projection.closeThread('child', 'ended'), TypeError);
    assert.equal(pending.get('question').state, 'pending');
    assert.deepEqual(projection.closeThread('child', reason).map(x => x.id), ['question', 'nested']);
    assert.equal(pending.get('outside').state, 'pending');
    assert.throws(() => projection.resolve('parent', 'nested', {resolution: 'yes'}), RangeError);
    assert.deepEqual(projection.closeThread('child', reason), []);
  });
}
