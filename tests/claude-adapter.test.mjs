import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createInterface} from 'node:readline';
import {ClaudeAdapter, createClaudeAdapter, claudePermissionMode} from '../services/mode-architecture/adapters/claude.mjs';
import {assertSessionRuntime, normalizeRuntimePolicy} from '../services/mode-architecture/provider-adapter.mjs';
import {runAdapterTraps} from './helpers/provider-adapter-traps.mjs';

// Fake `claude` process: a pair of in-memory pipes speaking stream-json. No real CLI, no account.
const flush = () => new Promise(resolve => setTimeout(resolve, 15));
function makeHarness({interruptReply = true, ...options} = {}) {
  const spawns = [];
  const spawnImpl = (command, args, opts) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.killed = false;
    child.kill = () => { child.killed = true; child.emit('exit', 0); };
    const written = [];
    createInterface({input: child.stdin}).on('line', line => {
      const message = JSON.parse(line);
      written.push(message);
      if (interruptReply && message.type === 'control_request' && message.request.subtype === 'interrupt') {
        child.stdout.write(JSON.stringify({type: 'result', subtype: 'error_during_execution', is_error: true, result: 'interrupted'}) + '\n');
      }
    });
    const spawned = {command, args, opts, child, written, send: message => child.stdout.write(JSON.stringify(message) + '\n')};
    spawns.push(spawned);
    return child;
  };
  const adapter = createClaudeAdapter({spawnImpl, ...options});
  const captured = [];
  (async () => { for await (const event of adapter.events()) captured.push(event); })();
  return {adapter, spawns, captured, last: () => spawns.at(-1)};
}
const send = async (harness, message) => { harness.last().send(message); await flush(); };
const result = (extra = {}) => ({type: 'result', subtype: 'success', is_error: false, result: 'ok', ...extra});

await runAdapterTraps(async () => {
  const harness = makeHarness();
  const {adapter} = harness;
  const controls = {
    beginBackground: () => send(harness, {type: 'system', subtype: 'task_started', task_id: 'bg', task_type: 'local_bash', tool_use_id: 'bash-1'}),
    completeBackground: () => send(harness, {type: 'system', subtype: 'task_notification', task_id: 'bg', status: 'completed'}),
    beginChild: () => send(harness, {type: 'assistant', uuid: 'a1', message: {id: 'm1', content: [{type: 'tool_use', id: 'child', name: 'Task', input: {}}]}}),
    finishParent: () => send(harness, result()),
    openApproval: () => send(harness, {type: 'control_request', request_id: 'req-1', request: {subtype: 'can_use_tool', tool_name: 'Bash', input: {command: 'ls'}}}),
    fail: error => send(harness, result({is_error: true, subtype: 'success', result: `API Error: ${error.message}`,
      api_error_status: Number(/\b(\d{3})\b/.exec(error.message)?.[1]) || undefined})),
    snapshot: async () => { await flush(); return adapter.readThreadSnapshot({threadId: 'parent'}); },
    events: async () => { await flush(); return [...harness.captured]; },
  };
  return {runtime: adapter, controls, dispose: () => adapter.close()};
});

test('implements the full SessionRuntime contract', () => {
  const adapter = createClaudeAdapter({spawnImpl: () => { throw new Error('must not spawn'); }});
  assertSessionRuntime(adapter);
  assert.ok(adapter instanceof ClaudeAdapter);
  adapter.close();
});

test('stop before the turn starts spawns nothing and never reports running', async () => {
  const h = makeHarness();
  await h.adapter.interruptTurn({threadId: 't', turnId: 'u'});
  assert.deepEqual(await h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'}), {status: 'interrupted'});
  await flush();
  assert.equal(h.spawns.length, 0);
  assert.equal(h.captured.some(e => e.kind === 'provider_turn.updated' && e.status === 'running'), false);
  assert.equal(h.captured.filter(e => e.kind === 'turn.terminal').length, 1);
  h.adapter.close();
});

test('stop that lands while the turn is still preparing wins over the start', async () => {
  const h = makeHarness();
  const starting = h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'});
  await h.adapter.interruptTurn({threadId: 't', turnId: 'u'});
  assert.equal((await starting).status, 'interrupted');
  assert.equal(h.spawns.length, 0);
  h.adapter.close();
});

test('failure and stop leave no pending approval and cancel the request events', async () => {
  for (const ending of ['failure', 'stop']) {
    const h = makeHarness();
    await h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'});
    await send(h, {type: 'control_request', request_id: 'r1', request: {subtype: 'can_use_tool', tool_name: 'Bash', input: {}}});
    assert.equal((await h.adapter.readThreadSnapshot({threadId: 't'})).pendingApprovals.length, 1);
    if (ending === 'failure') await send(h, result({is_error: true, result: 'boom'}));
    else await h.adapter.interruptTurn({threadId: 't', turnId: 'u'});
    await flush();
    assert.equal((await h.adapter.readThreadSnapshot({threadId: 't'})).pendingApprovals.length, 0);
    assert.ok(h.captured.some(e => e.kind === 'runtime_request.updated' && e.requestId === 'r1' && e.status === 'cancelled'));
    await assert.rejects(h.adapter.respondToRuntimeRequest({requestId: 'r1', decision: 'allow'}), /no longer pending/);
    h.adapter.close();
  }
});

test('failure with a failed terminal always carries failure and retry', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'});
  await send(h, result({is_error: true, result: 'boom'}));
  const terminal = h.captured.find(e => e.kind === 'turn.terminal');
  assert.equal(terminal.status, 'failed');
  assert.deepEqual(terminal.failure, {class: 'unknown'});
  assert.equal(terminal.retry, false);
  assert.equal(terminal.threadDisposition, 'reusable');
  h.adapter.close();
});

test('429 and the usage-limit message become usage_limit with resetAt, without keeping the text', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'});
  await send(h, result({is_error: true, result: 'Claude AI usage limit reached|1900000000'}));
  const terminal = h.captured.find(e => e.kind === 'turn.terminal');
  assert.deepEqual(terminal.failure, {class: 'usage_limit', resetAt: 1900000000000});
  assert.equal(JSON.stringify(terminal).includes('Claude AI'), false);

  await h.adapter.startTurn({threadId: 't', turnId: 'v', input: 'again'});
  await send(h, {type: 'rate_limit_event', rate_limit_info: {status: 'rejected', resetsAt: 1900000600}});
  await send(h, result({is_error: true, result: 'API Error: 429 rate limited', api_error_status: 429}));
  const second = h.captured.filter(e => e.kind === 'turn.terminal').at(-1);
  assert.deepEqual(second.failure, {class: 'usage_limit', resetAt: 1900000600000});
  h.adapter.close();
});

test('auth and network failures are classified', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'});
  await send(h, result({is_error: true, result: 'Invalid API key · Please run /login'}));
  await h.adapter.startTurn({threadId: 't', turnId: 'v', input: 'hi'});
  await send(h, result({is_error: true, result: 'fetch failed: ECONNRESET'}));
  const classes = h.captured.filter(e => e.kind === 'turn.terminal').map(e => e.failure.class);
  assert.deepEqual(classes, ['auth', 'network']);
  h.adapter.close();
});

test('approval answers travel back as control_response allow / deny', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'});
  await send(h, {type: 'control_request', request_id: 'a', request: {subtype: 'can_use_tool', tool_name: 'Edit', input: {path: 'x'}}});
  await send(h, {type: 'control_request', request_id: 'b', request: {subtype: 'can_use_tool', tool_name: 'Bash', input: {}}});
  assert.deepEqual(await h.adapter.respondToRuntimeRequest({requestId: 'a', decision: 'allow'}), {requestId: 'a', decision: 'allow'});
  await h.adapter.respondToRuntimeRequest({requestId: 'b', decision: 'decline'});
  await flush();
  const replies = h.last().written.filter(m => m.type === 'control_response').map(m => m.response);
  assert.deepEqual(replies[0], {subtype: 'success', request_id: 'a', response: {behavior: 'allow', updatedInput: {path: 'x'}}});
  assert.equal(replies[1].response.behavior, 'deny');
  assert.deepEqual(h.captured.filter(e => e.kind === 'runtime_request.updated' && e.status === 'completed').map(e => e.decision), ['allow', 'deny']);
  h.adapter.close();
});

test('approval requests with no live turn, or a stale cancel, are denied or dropped quietly', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'});
  await send(h, result());
  await send(h, {type: 'control_request', request_id: 'late', request: {subtype: 'can_use_tool', tool_name: 'Bash', input: {}}});
  assert.equal((await h.adapter.readThreadSnapshot({threadId: 't'})).pendingApprovals.length, 0);
  assert.equal(h.last().written.at(-1).response.response.behavior, 'deny');
  await send(h, {type: 'control_cancel_request', request_id: 'nope'});
  h.adapter.close();
});

test('background work and children are tracked past the end of the parent turn', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'});
  await send(h, {type: 'system', subtype: 'task_started', task_id: 'bg', task_type: 'local_bash'});
  await send(h, {type: 'assistant', uuid: 'a1', message: {content: [{type: 'tool_use', id: 'kid', name: 'Task', input: {}}]}});
  await send(h, {type: 'system', subtype: 'task_started', task_id: 'ag', task_type: 'local_agent', tool_use_id: 'kid'});
  assert.equal(h.adapter.hasPendingBackgroundWork(), true);
  assert.equal(h.adapter.hasPendingBackgroundWorkForThread({threadId: 't'}), true);
  await send(h, result());
  let snap = await h.adapter.readThreadSnapshot({threadId: 't'});
  assert.equal(snap.turnStatus, 'completed');
  assert.deepEqual(snap.children, [{id: 'kid', status: 'running'}]);
  assert.equal(snap.pendingBackgroundWork, 1);
  await send(h, {type: 'system', subtype: 'task_notification', task_id: 'bg', status: 'completed'});
  await send(h, {type: 'system', subtype: 'task_notification', task_id: 'ag', status: 'stopped'});
  snap = await h.adapter.readThreadSnapshot({threadId: 't'});
  assert.deepEqual(snap.children, [{id: 'kid', status: 'cancelled'}]);
  assert.equal(snap.pendingBackgroundWork, 0);
  assert.equal(h.adapter.hasPendingBackgroundWork(), false);
  assert.ok(h.captured.some(e => e.kind === 'background_work.updated' && e.id === 'bg' && e.status === 'completed' && e.turnId === undefined));
  h.adapter.close();
});

test('foreground child ends with its tool_result; a background agent does not', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'u', input: 'hi'});
  await send(h, {type: 'assistant', message: {content: [
    {type: 'tool_use', id: 'fg', name: 'Task', input: {}}, {type: 'tool_use', id: 'bgagent', name: 'Task', input: {run_in_background: true}}]}});
  await send(h, {type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'fg'}, {type: 'tool_result', tool_use_id: 'bgagent'}]}});
  const snap = await h.adapter.readThreadSnapshot({threadId: 't'});
  assert.deepEqual(snap.children, [{id: 'fg', status: 'completed'}, {id: 'bgagent', status: 'running'}]);
  h.adapter.close();
});

test('a late result of an interrupted turn cannot end the next turn', async () => {
  const h = makeHarness({interruptReply: false, interruptSettleMs: 500});
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a'});
  await h.adapter.interruptTurn({threadId: 't', turnId: 'one'});
  const next = h.adapter.startTurn({threadId: 't', turnId: 'two', input: 'b'});
  await flush();
  h.last().send({type: 'result', subtype: 'error_during_execution', is_error: true, result: 'interrupted'});
  await next;
  assert.equal(h.spawns.length, 1, 'the process is reused when the stale result arrives');
  assert.equal((await h.adapter.readThreadSnapshot({threadId: 't'})).turnStatus, 'running');
  await send(h, result());
  assert.equal((await h.adapter.readThreadSnapshot({threadId: 't'})).turnStatus, 'completed');
  h.adapter.close();
});

test('if the interrupted turn never answers, the process is recycled with --resume', async () => {
  const h = makeHarness({interruptReply: false, interruptSettleMs: 30});
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a'});
  const first = h.last();
  await h.adapter.interruptTurn({threadId: 't', turnId: 'one'});
  await h.adapter.startTurn({threadId: 't', turnId: 'two', input: 'b'});
  assert.equal(first.child.killed, true);
  assert.equal(h.spawns.length, 2);
  const id = first.args[first.args.indexOf('--session-id') + 1];
  assert.deepEqual(h.last().args.slice(h.last().args.indexOf('--resume')), ['--resume', id]);
  assert.equal(h.last().args.includes('--session-id'), false);
  h.adapter.close();
});

test('unexpected process exit fails the live turn, keeps the thread reusable and resumes later', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a'});
  await send(h, {type: 'system', subtype: 'task_started', task_id: 'bg', task_type: 'local_bash'});
  h.last().child.emit('exit', 1);
  await flush();
  const terminal = h.captured.find(e => e.kind === 'turn.terminal');
  assert.equal(terminal.status, 'failed');
  assert.equal(terminal.threadDisposition, 'reusable');
  assert.ok(h.captured.some(e => e.kind === 'background_work.updated' && e.id === 'bg' && e.status === 'cancelled'));
  await h.adapter.startTurn({threadId: 't', turnId: 'two', input: 'b'});
  assert.equal(h.spawns.length, 2);
  assert.ok(h.last().args.includes('--resume'));
  h.adapter.close();
});

test('a missing claude CLI fails the turn with a classified, message-free failure', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a'});
  h.last().child.emit('error', Object.assign(new Error('spawn claude ENOENT'), {code: 'ENOENT'}));
  await flush();
  const terminal = h.captured.find(e => e.kind === 'turn.terminal');
  assert.deepEqual(terminal.failure, {class: 'unknown'});
  assert.equal(JSON.stringify(terminal).includes('ENOENT'), false);
  h.adapter.close();
});

test('spawn arguments: official CLI only, fixed flags, mode mapping, no environment or credentials passed', async () => {
  const h = makeHarness({command: 'claude'});
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a',
    policy: {runtimeMode: 'approval-required', cwd: 'C:/work', approvalPolicy: 'never'}, model: 'claude-sonnet-5-5'});
  const {command, args, opts} = h.last();
  assert.equal(command, 'claude');
  assert.deepEqual(args.slice(0, 8), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--permission-prompt-tool', 'stdio']);
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'default');
  assert.equal(args[args.indexOf('--model') + 1], 'claude-sonnet-5-5');
  assert.match(args[args.indexOf('--session-id') + 1], /^[0-9a-f-]{36}$/);
  assert.equal(opts.cwd, 'C:/work');
  assert.equal(Object.hasOwn(opts, 'env'), false);
  assert.ok(!args.some(a => /key|token|secret|password/i.test(a)));
  assert.deepEqual(h.last().written[0].message, {role: 'user', content: 'a'});
  h.adapter.close();
});

test('permission mode mapping never widens: auto stays acceptEdits, plan overrides', () => {
  const mode = policy => claudePermissionMode(normalizeRuntimePolicy(policy));
  assert.equal(mode({}), 'bypassPermissions');
  assert.equal(mode({runtimeMode: 'auto'}), 'acceptEdits');
  assert.equal(mode({runtimeMode: 'auto-accept-edits'}), 'acceptEdits');
  assert.equal(mode({runtimeMode: 'approval-required'}), 'default');
  assert.equal(mode({runtimeMode: 'full-access', interactionMode: 'plan'}), 'plan');
  assert.equal(mode({runtimeMode: 'full-access', maxRuntimeMode: 'approval-required'}), 'default');
});

test('a mode change between turns is sent to the running process', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a', policy: {runtimeMode: 'approval-required'}});
  await send(h, result());
  await h.adapter.startTurn({threadId: 't', turnId: 'two', input: 'b', policy: {runtimeMode: 'approval-required', interactionMode: 'plan'}});
  await flush();
  assert.equal(h.spawns.length, 1);
  assert.ok(h.last().written.some(m => m.type === 'control_request' && m.request.subtype === 'set_permission_mode' && m.request.mode === 'plan'));
  h.adapter.close();
});

test('model names and session ids are validated before they reach the command line', async () => {
  const h = makeHarness();
  await assert.rejects(h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a', model: 'x & calc'}), /invalid model/);
  await assert.rejects(h.adapter.resumeThread({threadId: 't', providerThreadId: 'abc; rm -rf'}), /UUID/);
  await assert.rejects(h.adapter.ensureThread({threadId: 't2', providerThreadId: '../x'}), /UUID/);
  assert.equal(h.spawns.length, 0);
  assert.equal((await h.adapter.readThreadSnapshot({threadId: 't'})).turnStatus, 'idle');
  await assert.rejects(h.adapter.startTurn({threadId: '', turnId: 'x'}), /threadId/);
  await assert.rejects(h.adapter.startTurn({threadId: 't', turnId: 'two', input: 5}), /input/);
  h.adapter.close();
});

test('resume, steer and fork use the CLI session flags', async () => {
  const h = makeHarness();
  const sid = '11111111-1111-4111-8111-111111111111';
  await h.adapter.resumeThread({threadId: 't', providerThreadId: sid});
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a'});
  assert.deepEqual(h.last().args.slice(h.last().args.indexOf('--resume')), ['--resume', sid]);
  await h.adapter.steerTurn({threadId: 't', turnId: 'one', input: 'also this'});
  await flush();
  assert.equal(h.last().written.at(-1).message.content, 'also this');
  assert.ok(h.captured.some(e => e.kind === 'steer.updated' && e.status === 'completed'));
  await send(h, result());
  await assert.rejects(h.adapter.steerTurn({threadId: 't', turnId: 'one', input: 'late'}), /not running/);

  const forked = await h.adapter.forkThread({threadId: 't', newThreadId: 'child-thread'});
  await flush();
  assert.ok(h.captured.some(e => e.kind === 'app_thread.created' && e.parentThreadId === 't'));
  await h.adapter.startTurn({threadId: 'child-thread', turnId: 'x', input: 'go'});
  const args = h.last().args;
  assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 4),
    ['--resume', sid, '--fork-session', '--session-id']);
  assert.equal(args[args.indexOf('--session-id') + 1], forked.providerThreadId);
  await assert.rejects(h.adapter.forkThread({threadId: 't', newThreadId: 'child-thread'}), /exists/);
  await assert.rejects(h.adapter.forkThread({threadId: 'fresh', newThreadId: 'n2'}), /no Claude session/);
  h.adapter.close();
});

test('rollback resumes at the previous assistant message and rejects impossible requests', async () => {
  const h = makeHarness();
  const u1 = '22222222-2222-4222-8222-222222222222', u2 = '33333333-3333-4333-8333-333333333333';
  for (const [turnId, uuid] of [['one', u1], ['two', u2]]) {
    await h.adapter.startTurn({threadId: 't', turnId, input: turnId});
    await send(h, {type: 'assistant', uuid, message: {content: [{type: 'text', text: 'hi'}]}});
    await send(h, result());
  }
  await assert.rejects(h.adapter.rollbackThread({threadId: 't', numTurns: 2}), /no earlier message/);
  await assert.rejects(h.adapter.rollbackThread({threadId: 't', numTurns: 3}), /cannot roll back/);
  await h.adapter.startTurn({threadId: 't', turnId: 'three', input: 'three'});
  await assert.rejects(h.adapter.rollbackThread({threadId: 't', numTurns: 1}), /while a turn is running/);
  await send(h, result());
  assert.equal((await h.adapter.rollbackThread({threadId: 't', numTurns: 1})).remainingTurns, 2);
  await h.adapter.startTurn({threadId: 't', turnId: 'four', input: 'four'});
  const args = h.last().args;
  assert.equal(args[args.indexOf('--resume-session-at') + 1], u2);
  h.adapter.close();
});

test('model changes reach the running process; unload cancels live work and forgets the thread', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a'});
  await h.adapter.applyModelSelection({threadId: 't', model: 'claude-opus-5-5'});
  await flush();
  assert.ok(h.last().written.some(m => m.request?.subtype === 'set_model' && m.request.model === 'claude-opus-5-5'));
  await h.adapter.unloadThread({threadId: 't'});
  await flush();
  assert.equal(h.last().child.killed, true);
  assert.equal(h.captured.find(e => e.kind === 'turn.terminal').status, 'cancelled');
  assert.equal(h.adapter.threads.size, 0);
  h.adapter.close();
});

test('garbage lines and unknown message types are ignored; text and tool items become events', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a'});
  h.last().child.stdout.write('not json\n{"type":"brand_new","x":1}\n[]\n');
  await send(h, {type: 'assistant', uuid: 'u', message: {id: 'm', content: [{type: 'text', text: 'hello'}, {type: 'tool_use', id: 'tool', name: 'Bash', input: {}}]}});
  await send(h, {type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'tool', is_error: true}]}});
  await send(h, {type: 'stream_event', event: {delta: {type: 'text_delta', text: 'he'}}});
  assert.ok(h.captured.some(e => e.kind === 'message.updated' && e.text === 'hello' && e.turnId === 'one'));
  assert.ok(h.captured.some(e => e.kind === 'turn_item.updated' && e.item.id === 'tool' && e.status === 'running'));
  assert.ok(h.captured.some(e => e.kind === 'turn_item.updated' && e.item.id === 'tool' && e.status === 'failed'));
  assert.ok(h.captured.some(e => e.kind === 'message.updated' && e.delta === 'he'));
  assert.equal((await h.adapter.readThreadSnapshot({threadId: 't'})).turnStatus, 'running');
  h.adapter.close();
});

test('closing the adapter ends the event stream and kills every process', async () => {
  const h = makeHarness();
  await h.adapter.startTurn({threadId: 't', turnId: 'one', input: 'a'});
  h.adapter.close();
  await flush();
  assert.equal(h.last().child.killed, true);
  const it = h.adapter.events();
  assert.equal((await it.next()).done, true);
});


test('instance environment reaches only its own Claude child without reading the directory', async () => {
  const read = fs.readFileSync;
  let credentialReads = 0;
  fs.readFileSync = function(file, ...args) {
    if (String(file).includes('/nonexistent/account-')) { credentialReads++; throw new Error('credential read forbidden'); }
    return read.call(this, file, ...args);
  };
  const first = makeHarness({env: {CLAUDE_CONFIG_DIR: '/nonexistent/account-a', ANTHROPIC_BASE_URL: 'http://127.0.0.1:1234', ANTHROPIC_MODEL: 'relay-model'}});
  const second = makeHarness({env: {CLAUDE_CONFIG_DIR: '/nonexistent/account-b'}});
  try {
    await first.adapter.startTurn({threadId: 'a', turnId: '1', input: 'hello'});
    await second.adapter.startTurn({threadId: 'b', turnId: '1', input: 'hello'});
    assert.equal(first.last().opts.env.CLAUDE_CONFIG_DIR, '/nonexistent/account-a');
    assert.equal(first.last().opts.env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:1234');
    assert.equal(first.last().opts.env.ANTHROPIC_MODEL, 'relay-model');
    assert.equal(second.last().opts.env.CLAUDE_CONFIG_DIR, '/nonexistent/account-b');
    assert.equal(credentialReads, 0);
  } finally { fs.readFileSync = read; first.adapter.close(); second.adapter.close(); }
});
