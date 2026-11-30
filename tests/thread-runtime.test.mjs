import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createThreadEventStore} from '../services/mode-architecture/thread-events.mjs';
import {createThreadLifecycleTracker} from '../services/mode-architecture/thread-lifecycle.mjs';
import {createPendingRequestStore} from '../services/mode-architecture/pending-requests.mjs';
import {registerThreadRuntime} from '../services/mode-architecture/thread-runtime.mjs';

function fixture(lists = {}) {
  const hooks = new Map(), methods = new Map(), events = createThreadEventStore();
  const lifecycle = createThreadLifecycleTracker(events), pending = createPendingRequestStore({threadEventStore: events});
  let callbacks;
  const client = {start() { callbacks.onHelloOk(); }, stop() {}, request: async method => lists[method] || []};
  const api = {on(name, fn) { hooks.set(name, fn); }, registerGatewayMethod(name, fn) { methods.set(name, fn); }, logger: {warn() {}}};
  registerThreadRuntime(api, {events, lifecycle, pending, access: {sdk: async () => ({createOperatorApprovalsGatewayClient: async opts => { callbacks = opts; return client; }})}, config: () => ({}), lock: {assertSessionAllowed(key) { if (key === 'locked') throw new Error('locked'); }}});
  const call = async (method, params) => { let result; await methods.get(method)({params, respond: (ok, value, error) => { result = {ok, value, error}; }}); return result; };
  return {hooks, methods, pending, lifecycle, events, call, frame: value => callbacks.onEvent(value), client};
}

test('existing approvals are recovered and resolution is replayed by cursor', async () => {
  const key = 'agent:chat:a';
  const f = fixture({'exec.approval.list': [{id: 'old', request: {sessionKey: key, command: 'echo ok'}, createdAtMs: 1}]});
  await f.hooks.get('gateway_start')();
  let reply = await f.call('pinkie.thread.pending', {threadId: key});
  assert.equal(reply.ok, true); assert.deepEqual(reply.value.requests.map(r => r.id), ['old']);
  assert.deepEqual((await f.call('pinkie.thread.pending', {threadId: 'agent:chat:b'})).value.requests, []);
  const snapshot = (await f.call('pinkie.thread.events', {threadId: key})).value;
  assert.equal(snapshot.mode, 'snapshot');
  f.frame({event: 'exec.approval.resolved', payload: {id: 'old', decision: 'allow-once'}});
  assert.equal(f.pending.get('old').state, 'resolved');
  assert.deepEqual((await f.call('pinkie.thread.pending', {threadId: key})).value.requests, []);
  const delta = (await f.call('pinkie.thread.events', {threadId: key, afterSequence: snapshot.snapshotSequence})).value;
  assert.equal(delta.mode, 'delta'); assert.equal(delta.events.at(-1).payload.state, 'resolved');
  assert.equal((await f.call('pinkie.thread.pending', {threadId: 'locked'})).ok, false);
  f.hooks.get('gateway_stop')();
});

test('interruption is scoped to the running thread; user questions resolve on user input only', async () => {
  const f = fixture(), a = 'agent:chat:a', b = 'agent:chat:b';
  await f.hooks.get('gateway_start')();
  f.hooks.get('before_agent_run')({}, {sessionKey: a});
  f.hooks.get('before_agent_run')({}, {sessionKey: b});
  f.hooks.get('after_tool_call')({toolName: 'ask_user', toolCallId: 'q', params: {question: 'Choose'}}, {sessionKey: a});
  f.hooks.get('message_received')({content: '[System] internal'}, {sessionKey: a});
  assert.equal(f.pending.get('q').state, 'pending');
  f.hooks.get('message_received')({content: 'answer'}, {sessionKey: a});
  assert.equal(f.pending.get('q').state, 'resolved');
  f.hooks.get('agent_end')({success: false, error: 'interrupted by user'}, {sessionKey: a});
  assert.equal(f.lifecycle.getState(a).state, 'interrupted');
  assert.equal(f.lifecycle.getState(b).state, 'running');
  assert.equal((await f.call('pinkie.thread.events', {threadId: a})).value.events.at(-1).payload.state, 'interrupted');
  f.hooks.get('gateway_stop')();
});
