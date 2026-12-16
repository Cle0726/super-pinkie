import test from 'node:test';
import assert from 'node:assert/strict';
import {ADAPTER_EVENT_KINDS, REQUIRED_METHODS, OPTIONAL_METHODS, RUNTIME_MODES,
  createAdapterEvent, assertSessionRuntime, normalizeRuntimePolicy, classifyAdapterFailure}
  from '../services/mode-architecture/provider-adapter.mjs';
import {runAdapterTraps} from './helpers/provider-adapter-traps.mjs';

test('event union is frozen, validates kind and terminal variants', () => {
  assert.ok(Object.isFrozen(ADAPTER_EVENT_KINDS));
  assert.equal(new Set(ADAPTER_EVENT_KINDS).size, 15);
  for (const kind of ADAPTER_EVENT_KINDS) {
    const fields = kind === 'turn.terminal' ? {status: 'completed', threadDisposition: 'reusable'} : {threadId: 't'};
    const event = createAdapterEvent(kind, fields);
    assert.deepEqual(event, {...fields, kind});
    assert.ok(Object.isFrozen(event));
  }
  for (const status of ['completed', 'interrupted', 'cancelled'])
    assert.equal(createAdapterEvent('turn.terminal', {status, threadDisposition: 'broken'}).status, status);
  assert.equal(createAdapterEvent('turn.terminal', {status: 'failed', threadDisposition: 'broken', failure: {}, retry: {}}).status, 'failed');
  assert.throws(() => createAdapterEvent('nope'), /unknown/);
  assert.throws(() => createAdapterEvent('message.updated', null), /fields/);
  assert.throws(() => createAdapterEvent('message.updated', {kind: 'turn.terminal'}), /kind/);
  assert.throws(() => createAdapterEvent('turn.terminal', {status: 'running', threadDisposition: 'reusable'}), /status/);
  assert.throws(() => createAdapterEvent('turn.terminal', {status: 'completed'}), /threadDisposition/);
  assert.throws(() => createAdapterEvent('turn.terminal', {status: 'failed', threadDisposition: 'broken'}), /failure/);
});

test('runtime validates all required methods and event stream, and optional methods', () => {
  assert.ok(Object.isFrozen(REQUIRED_METHODS));
  assert.ok(Object.isFrozen(OPTIONAL_METHODS));
  const runtime = Object.fromEntries(REQUIRED_METHODS.map(name => [name, () => {}]));
  assert.equal(assertSessionRuntime(runtime), runtime);
  assert.equal(assertSessionRuntime({...runtime, events: []}).events.length, 0);
  assert.equal(assertSessionRuntime({...runtime, events: (async function*() {})()}).events !== null, true);
  assert.throws(() => assertSessionRuntime(null), /ensureThread.*resumeThread.*events/);
  assert.throws(() => assertSessionRuntime({...runtime, startTurn: 1, events: {}}), /startTurn.*events/);
  assert.throws(() => assertSessionRuntime({...runtime, events: 'not a stream'}), /events/);
  assert.throws(() => assertSessionRuntime({...runtime, stopTask: true}), /stopTask/);
  assert.doesNotThrow(() => assertSessionRuntime({...runtime, stopTask() {}, mcpApps: {}}));
});

test('runtime policy clamps each requested mode to the administrator ceiling', () => {
  assert.ok(Object.isFrozen(RUNTIME_MODES));
  for (const [i, runtimeMode] of RUNTIME_MODES.entries()) for (const [j, maxRuntimeMode] of RUNTIME_MODES.entries()) {
    const input = {runtimeMode, maxRuntimeMode, interactionMode: 'plan', cwd: '/work', approvalPolicy: {mode: 'ask'}, sandboxPolicy: {mode: 'safe'}};
    assert.deepEqual(normalizeRuntimePolicy(input), {...input, runtimeMode: RUNTIME_MODES[Math.max(i, j)]});
  }
  assert.equal(normalizeRuntimePolicy().runtimeMode, 'full-access');
  assert.equal(normalizeRuntimePolicy().interactionMode, 'default');
  for (const bad of [null, [], 'auto']) assert.throws(() => normalizeRuntimePolicy(bad), /policy/);
  assert.throws(() => normalizeRuntimePolicy({runtimeMode: 'bogus'}), /runtimeMode/);
  assert.throws(() => normalizeRuntimePolicy({maxRuntimeMode: 'bogus'}), /maxRuntimeMode/);
  assert.throws(() => normalizeRuntimePolicy({interactionMode: 'bogus'}), /interactionMode/);
  assert.throws(() => normalizeRuntimePolicy({cwd: ' '}), /cwd/);
});

test('failure classification handles provider errors without leaking messages', () => {
  for (const text of ['\u989d\u5ea6\u7528\u5b8c', '\u914d\u989d\u8017\u5c3d', 'rate limit', 'usage limit', 'HTTP 429', 'resource_exhausted'])
    assert.deepEqual(classifyAdapterFailure(text), {class: 'usage_limit'});
  assert.deepEqual(classifyAdapterFailure({status: 429, resetAt: '2030-01-01T00:00:00Z'}), {class: 'usage_limit', resetAt: '2030-01-01T00:00:00Z'});
  assert.deepEqual(classifyAdapterFailure({class: 'usage_limit', resetAt: 0}), {class: 'usage_limit', resetAt: 0});
  for (const [input, expected] of [[new Error('login expired'), 'auth'], [{statusCode: 401}, 'auth'],
    [{code: 'ECONNRESET'}, 'network'], [new Error('fetch failed'), 'network'],
    [{name: 'AbortError'}, 'interrupted'], ['\u53d6\u6d88\u64cd\u4f5c', 'interrupted'], [null, 'unknown'],
    ['unrelated failure', 'unknown']]) assert.deepEqual(classifyAdapterFailure(input), {class: expected});
  assert.deepEqual(classifyAdapterFailure({message: '401 rate limit', resetAt: ''}), {class: 'usage_limit'});
});

// An isolated provider simulator. Controls feed provider messages; the runtime projects
// them and emits adapter events. A later CLI adapter supplies its own fixture controls.
function makeMemoryRuntime({leakApprovals = false} = {}) {
  let stopped = false;
  const state = {turnStatus: 'idle', children: [], pendingApprovals: []};
  const events = [];
  const emit = (kind, fields) => events.push(createAdapterEvent(kind, fields));
  const runtime = Object.fromEntries(REQUIRED_METHODS.map(name => [name, async () => {}]));
  runtime.events = events;
  runtime.startTurn = async () => {
    if (stopped) return;
    state.turnStatus = 'running';
    emit('provider_turn.updated', {threadId: 'parent', status: 'running'});
  };
  runtime.interruptTurn = async () => {
    stopped = true; state.turnStatus = 'interrupted';
    if (!leakApprovals) state.pendingApprovals = [];
    emit('turn.terminal', {status: 'interrupted', threadDisposition: 'reusable'});
  };
  const controls = {
    beginBackground: async () => emit('background_work.updated', {threadId: 'parent', status: 'running'}),
    completeBackground: async () => emit('background_work.updated', {threadId: 'parent', status: 'completed'}),
    beginChild: async () => { state.children.push({id: 'child', status: 'running'}); },
    finishParent: async () => { state.turnStatus = 'completed'; emit('turn.terminal', {status: 'completed', threadDisposition: 'reusable'}); },
    openApproval: async () => { state.pendingApprovals.push({id: 'approval'}); },
    fail: async error => {
      state.turnStatus = 'failed';
      if (!leakApprovals) state.pendingApprovals = [];
      emit('turn.terminal', {status: 'failed', threadDisposition: 'reusable', failure: classifyAdapterFailure(error), retry: {}});
    },
    snapshot: async () => structuredClone(state),
    events: async () => [...events],
  };
  return {runtime, controls};
}

test('five adapter traps pass with an isolated memory adapter', async () => {
  await runAdapterTraps(() => makeMemoryRuntime());
});
test('trap checker detects an adapter that leaks approvals', async () => {
  await assert.rejects(runAdapterTraps(() => makeMemoryRuntime({leakApprovals: true})), /failure left a pending approval/);
});
