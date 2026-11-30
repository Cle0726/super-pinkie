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
  registerThreadRuntime(api, {events, lifecycle, pending, access: {rpc: lists.history || (async () => ({messages: []})), sdk: async () => ({createOperatorApprovalsGatewayClient: async opts => { callbacks = opts; return client; }})}, config: () => ({}), lock: {assertSessionAllowed(key) { if (key === 'locked') throw new Error('locked'); }}});
  const call = async (method, params) => { let result; await methods.get(method)({params, respond: (ok, value, error) => { result = {ok, value, error}; }}); return result; };
  return {hooks, methods, pending, lifecycle, events, call, frame: value => callbacks.onEvent(value), callbacks: () => callbacks, client};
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

test('history recovery rejects answered, malformed and failed questions', async () => {
  const {askToolResultText} = await import('../services/mode-architecture/ask.mjs');
  const old = {role: 'toolResult', toolName: 'ask_user', toolCallId: 'q-old', content: [{type: 'text', text: askToolResultText({id: 'q-old', question: 'Choose', options: ['A', 'B']})}]};
  const histories = {
    answered: [old, {role: 'user', content: 'A'}],
    malformed: [{...old, content: 'invalid'}],
    failed: [{...old, isError: true}],
    valid: [{role: 'user', content: 'Start'}, old, {role: 'user', content: '[System] internal'}],
  };
  const f = fixture({history: async (_method, {sessionKey}) => ({messages: histories[sessionKey]})});
  await f.hooks.get('gateway_start')();
  for (const threadId of ['answered', 'malformed', 'failed']) assert.deepEqual((await f.call('pinkie.thread.pending', {threadId})).value.requests, []);
  assert.deepEqual((await f.call('pinkie.thread.pending', {threadId: 'valid'})).value.requests.map(x => x.id), ['q-old']);
  f.hooks.get('gateway_stop')();
});

test('answer arriving during stale history read cannot resurrect a question', async () => {
  const {askToolResultText} = await import('../services/mode-architecture/ask.mjs');
  let release; const response = new Promise(resolve => { release = resolve; });
  const f = fixture({history: async () => response});
  await f.hooks.get('gateway_start')();
  const read = f.call('pinkie.thread.pending', {threadId: 'race'});
  await new Promise(resolve => setImmediate(resolve));
  f.hooks.get('message_received')({content: 'answer'}, {sessionKey: 'race'});
  release({messages: [{role: 'toolResult', toolName: 'ask_user', content: askToolResultText({id: 'q-race', question: 'Choose', options: ['A', 'B']})}]});
  assert.deepEqual((await read).value.requests, []);
  assert.equal(f.pending.get('q-race'), null);
  f.hooks.get('gateway_stop')();
});

test('history errors fail closed and can be retried', async () => {
  let calls = 0;
  const f = fixture({history: async () => { if (!calls++) throw new Error('offline'); return {messages: []}; }});
  await f.hooks.get('gateway_start')();
  assert.equal((await f.call('pinkie.thread.pending', {threadId: 'retry'})).ok, false);
  assert.equal((await f.call('pinkie.thread.pending', {threadId: 'retry'})).ok, true);
  f.hooks.get('gateway_stop')();
});

test('snapshot races preserve resolution and disconnected uncertainty fails closed', async () => {
  const key = 'agent:main:race';
  let release; let count = 0;
  const f = fixture({'exec.approval.list': [{id: 'r', request: {sessionKey: key}, createdAtMs: 1}]});
  f.client.request = async method => {
    if (method !== 'exec.approval.list') return [];
    if (count++ === 0) return [{id: 'r', request: {sessionKey: key}, createdAtMs: 1}];
    return new Promise(resolve => { release = resolve; });
  };
  await f.hooks.get('gateway_start')();
  assert.equal((await f.call('pinkie.thread.pending', {threadId: key})).value.requests.length, 1);
  f.callbacks().onClose();
  assert.equal((await f.call('pinkie.thread.pending', {threadId: key})).ok, false);
  f.callbacks().onHelloOk();
  f.frame({event: 'exec.approval.resolved', payload: {id: 'r', decision: 'deny'}});
  release([]);
  const reply = await f.call('pinkie.thread.pending', {threadId: key});
  assert.equal(reply.ok, true); assert.deepEqual(reply.value.requests, []);
  assert.equal(f.pending.get('r').state, 'resolved');
  f.hooks.get('gateway_stop')();
});

test('missing approval after reconnect is not falsely called resolved', async () => {
  let active = true;
  const f = fixture();
  f.client.request = async method => method === 'exec.approval.list' && active ? [{id: 'r', request: {sessionKey: 'a'}}] : [];
  await f.hooks.get('gateway_start')();
  assert.equal((await f.call('pinkie.thread.pending', {threadId: 'a'})).ok, true);
  active = false; f.callbacks().onClose(); f.callbacks().onHelloOk();
  assert.equal((await f.call('pinkie.thread.pending', {threadId: 'a'})).ok, false);
  assert.equal(f.pending.get('r').state, 'pending');
  f.hooks.get('gateway_stop')();
});
