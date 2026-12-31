import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EngineRoutes, selectEngineRoute as actualSelectEngineRoute, projectAdapterEvent, routeSummary, AdapterRoutes} from '../services/mode-architecture/engine-routes.mjs';

const selectEngineRoute = (instance, options = {}) => actualSelectEngineRoute(instance, {environment: {}, ...options});

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-routes-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return path.join(dir, 'routes.json');
}

test('routes and projections survive a fresh instance and update atomically', t => {
  const file = temp(t);
  const first = new EngineRoutes(file);
  first.set('thread-1', {provider: 'codex', providerThreadId: 'external-1', status: 'running', items: [{kind: 'you', text: 'hi'}]});
  const second = new EngineRoutes(file);
  assert.deepEqual(second.get('thread-1'), {provider: 'codex', providerThreadId: 'external-1', status: 'running'});
  second.set('thread-1', {status: 'completed'});
  assert.equal(first.get('thread-1').status, 'completed');
  assert.equal(first.get('thread-1').providerThreadId, 'external-1');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['routes.json']);
});

test('missing routes remain distinguishable from legacy sessions and corruption is not overwritten', t => {
  const file = temp(t), routes = new EngineRoutes(file);
  assert.equal(routes.get('legacy-thread'), null);
  fs.writeFileSync(file, '{broken');
  assert.throws(() => routes.get('legacy-thread'), SyntaxError);
  assert.throws(() => routes.set('new', {provider: 'codex'}), SyntaxError);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
});


test('route selection isolates account directories and never guesses a default account', () => {
  for (const [driver, key, name] of [['claudeAgent', 'homePath', 'CLAUDE_CONFIG_DIR'], ['codex', 'shadowHomePath', 'CODEX_HOME']]) {
    const first = selectEngineRoute({id: driver + '-2', driver, saved: {config: {[key]: '/accounts/a'}}});
    const second = selectEngineRoute({id: driver + '-3', driver, saved: {config: {[key]: '/accounts/b'}}});
    assert.equal(first.env[name], '/accounts/a');
    assert.equal(second.env[name], '/accounts/b');
    assert.equal(selectEngineRoute({id: driver + '-4', driver, saved: {config: {}}}).legacy, true);
    assert.equal(selectEngineRoute({id: driver, driver, saved: null}).legacy, true);
  }
});

test('strict Antigravity is rejected before legacy fallback and unsupported settings fall back', () => {
  assert.throws(() => selectEngineRoute({id: 'antigravity', driver: 'antigravity'}, {level: 'approval-required'}), /Antigravity/);
  assert.equal(selectEngineRoute({id: 'antigravity', driver: 'antigravity'}, {level: 'full-access'}).legacy, true);
  assert.equal(selectEngineRoute({id: 'codex-pinkie', driver: 'codex', saved: {config: {shadowHomePath: '/accounts/a', launchArgs: 'unsupported'}}}).legacy, true);
  assert.equal(selectEngineRoute({id: 'claudeAgent-2', driver: 'claudeAgent', saved: {config: {homePath: '/accounts/a'}}}, {worktree: true}).legacy, true);
});


test('adapter events project streaming messages, approvals and terminal status without duplicate final text', () => {
  let route = {engine: 'codex-2', providerThreadId: null, status: 'running', items: [], pending: [], turnId: 'turn-1'};
  const apply = event => { route = projectAdapterEvent(route, event); };
  apply({kind: 'provider_session.updated', providerThreadId: 'external'});
  apply({kind: 'message.updated', turnId: 'turn-1', delta: 'hel'});
  apply({kind: 'message.updated', turnId: 'turn-1', delta: 'lo'});
  apply({kind: 'message.updated', turnId: 'turn-1', messageId: 'message-1', text: 'hello'});
  assert.equal(route.items.filter(x => x.kind === 'reply').length, 1);
  assert.equal(route.items[0].text, 'hello');
  apply({kind: 'runtime_request.updated', turnId: 'turn-1', requestId: 7, status: 'pending', tool: 'Bash'});
  assert.equal(routeSummary('thread-1', route).status, 'waiting');
  assert.equal(routeSummary('thread-1', route).pending[0].requestId, '7');
  apply({kind: 'runtime_request.updated', requestId: 7, status: 'completed'});
  apply({kind: 'turn.terminal', status: 'completed'});
  const summary = routeSummary('thread-1', route);
  assert.equal(summary.status, 'done');
  assert.equal(summary.pending.length, 0);
  assert.equal(summary.thread.engine, 'codex-2');
  assert.equal(route.providerThreadId, 'external');
});

test('terminal adapter failure is projected without provider error text or credentials', () => {
  const route = projectAdapterEvent({status: 'running', items: [], pending: [], turnId: 'turn-1'},
    {kind: 'turn.terminal', status: 'failed', failure: {class: 'auth', message: 'must-not-leak'}});
  const summary = routeSummary('thread-1', route);
  assert.equal(summary.status, 'failed');
  assert.equal(summary.error.failureClass, 'auth');
  assert.equal(JSON.stringify(route).includes('must-not-leak'), false);
});


class FakeRuntime {
  constructor(options = {}) { this.options = options; this.calls = []; this.messages = []; this.waiter = null; this.closed = false; }
  async ensureThread({threadId}) { this.calls.push('ensure'); return {threadId, providerThreadId: 'external-id'}; }
  async resumeThread({providerThreadId}) { this.calls.push('resume'); if (this.options.failResume) throw new Error('private failure'); return {providerThreadId}; }
  async startTurn(options) { this.calls.push({start: options}); return {status: 'running'}; }
  async interruptTurn(options) { this.calls.push({stop: options}); }
  async respondToRuntimeRequest(options) { this.calls.push({respond: options}); }
  async *events() { while (!this.closed) { const event = this.messages.shift() || await new Promise(resolve => {this.waiter = resolve;}); if (event) yield event; } }
  emit(event) { if (this.waiter) {const done = this.waiter; this.waiter = null; done(event);} else this.messages.push(event); }
  close() { this.closed = true; this.waiter?.(null); }
}
const flush = () => new Promise(resolve => setTimeout(resolve, 10));

test('adapter routes persist per-instance identity, events, stop and restart recovery', async t => {
  const routes = new EngineRoutes(temp(t)), adapters = [];
  const resolve = async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/' + id}}});
  const makeAdapter = options => {const a = new FakeRuntime(options); adapters.push(a); return a;};
  const first = new AdapterRoutes({select: selectEngineRoute, routes, resolve, makeAdapter});
  const a = await first.start({engine: 'codex-2', model: 'm', folder: '/work', text: 'hello'});
  const b = await first.start({engine: 'codex-3', model: 'm', folder: '/work', text: 'hi'});
  assert.equal(adapters[0].options.env.CODEX_HOME, '/accounts/codex-2');
  assert.equal(adapters[1].options.env.CODEX_HOME, '/accounts/codex-3');
  assert.equal(routes.get(a.threadId).engine, 'codex-2');
  assert.equal(routes.get(b.threadId).providerThreadId, 'external-id');
  adapters[0].emit({kind: 'message.updated', turnId: routes.get(a.threadId).turnId, delta: 'answer'});
  await flush();
  assert.equal(first.thread(a.threadId).items.at(-1).text, 'answer');
  await first.stop(a.threadId);
  assert.equal(first.thread(a.threadId).status, 'stopped');
  assert.ok(adapters[0].calls.some(call => call.stop));
  first.close();
  const second = new AdapterRoutes({select: selectEngineRoute, routes, resolve, makeAdapter});
  await second.send({threadId: a.threadId, text: 'again'});
  assert.equal(adapters[2].calls[0], 'resume');
  assert.equal(second.thread(a.threadId).thread.engine, 'codex-2');
  second.close();
});

test('adapter title and user bubble use the original message, not the decorated engine input', async t => {
  const routes = new EngineRoutes(temp(t));
  const runtime = new AdapterRoutes({routes, select: selectEngineRoute, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/a'}}}), makeAdapter: () => new FakeRuntime()});
  try {
    const {threadId} = await runtime.start({engine: 'codex-2', model: 'm', folder: '/work', text: '【Metre · 派活说明】内部说明\n\n你好', historyText: '你好'});
    assert.equal(runtime.thread(threadId).thread.title, '你好');
    assert.equal(runtime.thread(threadId).items[0].text, '你好');
  } finally { runtime.close(); }
});

test('fallback is recorded and an unsupported resume marks the thread interrupted', async t => {
  const routes = new EngineRoutes(temp(t));
  const old = new AdapterRoutes({select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex'}),
    legacyStart: async () => ({threadId: 'old-thread'}), logger: {warn() {}}});
  await old.start({engine: 'codex', model: 'm', folder: '/work', text: 'hello'});
  assert.equal(routes.get('old-thread').legacy, true);
  old.close();
  routes.set('fresh', {legacy: false, engine: 'codex-2', provider: 'codex', providerThreadId: 'external-id', accountPath: '/accounts/a',
    status: 'running', folder: '/work', model: 'm', level: 'full-access', items: [], pending: []});
  const next = new AdapterRoutes({select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/a'}}}),
    makeAdapter: () => new FakeRuntime({failResume: true})});
  await assert.rejects(next.send({threadId: 'fresh', text: 'again'}));
  assert.equal(routes.get('fresh').status, 'interrupted');
  assert.ok(routes.get('fresh').reason);
  assert.equal(JSON.stringify(routes.get('fresh')).includes('private failure'), false);
  next.close();
});


test('adapter turn queues messages and ignores late terminal events from older turns', async t => {
  const routes = new EngineRoutes(temp(t)), adapters = [];
  const runtime = new AdapterRoutes({select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/a'}}}),
    makeAdapter: options => {const adapter = new FakeRuntime(options); adapters.push(adapter); return adapter;}});
  const {threadId} = await runtime.start({engine: 'codex-2', model: 'm', folder: '/work', text: 'first'});
  const firstTurn = routes.get(threadId).turnId;
  await runtime.send({threadId, text: 'second', mode: 'queue'});
  assert.equal(routes.get(threadId).queued.length, 1);
  adapters[0].emit({kind: 'turn.terminal', turnId: firstTurn, status: 'completed'});
  await flush();
  const secondTurn = routes.get(threadId).turnId;
  assert.notEqual(secondTurn, firstTurn);
  assert.equal(routes.get(threadId).queued.length, 0);
  adapters[0].emit({kind: 'turn.terminal', turnId: firstTurn, status: 'failed'});
  await flush();
  assert.equal(routes.get(threadId).status, 'running');
  await runtime.stop(threadId);
  runtime.close();
});


test('approval responses preserve the native request id and stale completion cannot undo stop', async t => {
  const routes = new EngineRoutes(temp(t)), adapters = [];
  const runtime = new AdapterRoutes({select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/a'}}}),
    makeAdapter: options => {const adapter = new FakeRuntime(options); adapters.push(adapter); return adapter;}});
  const {threadId} = await runtime.start({engine: 'codex-2', model: 'm', folder: '/work', text: 'go'});
  const turnId = routes.get(threadId).turnId;
  adapters[0].emit({kind: 'runtime_request.updated', turnId, requestId: 7, status: 'pending', method: 'approval'});
  await flush();
  await runtime.respond({threadId, requestId: '7', decision: 'accept'});
  assert.equal(adapters[0].calls.find(call => call.respond).respond.requestId, 7);
  await runtime.stop(threadId);
  adapters[0].emit({kind: 'turn.terminal', turnId, status: 'completed'});
  await flush();
  assert.equal(routes.get(threadId).status, 'interrupted');
  runtime.close();
});


test('Antigravity loadSession failure is recorded interrupted, with a human-readable reason', async t => {
  const routes = new EngineRoutes(temp(t)), adapters = [];
  routes.set('antigravity-thread', {legacy: false, engine: 'antigravity-2', provider: 'antigravity', providerThreadId: 'acp-id',
    status: 'running', folder: '/work', model: 'm', level: 'full-access', items: [], pending: []});
  const runtime = new AdapterRoutes({routes, resolve: async id => ({id, driver: 'antigravity'}),
    select: () => ({legacy: false, provider: 'antigravity', env: {}}),
    makeAdapter: () => {const a = new FakeRuntime({failResume: true}); adapters.push(a); return a;}});
  await assert.rejects(runtime.send({threadId: 'antigravity-thread', text: 'continue'}), /\u6062\u590d/);
  assert.deepEqual(adapters[0].calls, ['resume']);
  assert.equal(routes.get('antigravity-thread').status, 'interrupted');
  assert.ok(routes.get('antigravity-thread').reason);
  assert.equal(runtime.thread('antigravity-thread').items.at(-1).kind, 'note');
  runtime.close();
});


test('command execution events update one UI item and append output deltas', () => {
  let route = {status: 'running', items: [], pending: [], turnId: 't'};
  route = projectAdapterEvent(route, {kind: 'turn_item.updated', turnId: 't', status: 'running',
    item: {id: 'cmd', type: 'commandExecution', command: 'npm test', pinkieStatus: '验证构建脚本'}});
  route = projectAdapterEvent(route, {kind: 'command_output.delta', turnId: 't', itemId: 'cmd', delta: 'ok'});
  route = projectAdapterEvent(route, {kind: 'turn_item.updated', turnId: 't', status: 'completed',
    item: {id: 'cmd', type: 'commandExecution', command: 'npm test', exitCode: 0}});
  assert.equal(route.items.length, 1);
  assert.equal(route.items[0].kind, 'command');
  assert.equal(route.items[0].command, 'npm test');
  assert.equal(route.items[0].pinkieStatus, '验证构建脚本');
  assert.equal(route.items[0].output, 'ok');
  assert.equal(route.items[0].status, 'completed');
});


test('inherited provider configuration falls back rather than changing the selected account', () => {
  const instance = {id: 'claudeAgent-2', driver: 'claudeAgent', saved: {config: {homePath: '/accounts/a'}}};
  const selected = selectEngineRoute(instance, {environment: {ANTHROPIC_BASE_URL: 'example'}});
  assert.equal(selected.legacy, true);
  assert.equal(JSON.stringify(selected).includes('example'), false);
});


test('switching adapters sends a bounded labeled history and missing history interrupts', async t => {
  const routes = new EngineRoutes(temp(t)), adapters = [];
  const runtime = new AdapterRoutes({select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/' + id}}}),
    makeAdapter: options => { const a = new FakeRuntime(options); adapters.push(a); return a; }});
  const {threadId} = await runtime.start({engine: 'one', model: 'm', folder: '/work', text: 'first task'});
  adapters[0].emit({kind: 'message.updated', turnId: routes.get(threadId).turnId, text: 'first answer'});
  adapters[0].emit({kind: 'turn.terminal', turnId: routes.get(threadId).turnId, status: 'completed'});
  await flush();
  await runtime.configure({threadId, engine: 'two', model: 'm'});
  await runtime.send({threadId, text: 'continue'});
  const input = adapters[1].calls.find(c => c.start).start.input;
  assert.match(input, /\u63a5\u624b\u524d\u6458\u5f55/); assert.match(input, /first task/); assert.match(input, /first answer/); assert.match(input, /continue/);
  adapters[1].emit({kind: 'turn.terminal', turnId: routes.get(threadId).turnId, status: 'completed'});
  await flush();
  runtime.history.remove(threadId);
  await assert.rejects(runtime.configure({threadId, engine: 'three', model: 'm'}), /\u5386\u53f2/);
  assert.equal(routes.get(threadId).status, 'interrupted');
  assert.equal(routes.get(threadId).engine, 'two');
  runtime.close();
});


test('route file does not persist raw messages, queued inputs or tool output', t => {
  const file = temp(t), routes = new EngineRoutes(file);
  routes.set('one', {status: 'running', title: 'safe', items: [{kind: 'command', output: 'tool-output-marker'}, {kind: 'you', text: 'raw-message-marker'}], queued: ['queued-marker']});
  const raw = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /tool-output-marker|raw-message-marker|queued-marker/);
  assert.equal(routes.get('one').items.length, 2);
});


test('restarted projection reads sanitized history and excludes agent messages', async t => {
  const routes = new EngineRoutes(temp(t));
  const opts = {select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/a'}}}), makeAdapter: () => new FakeRuntime()};
  const first = new AdapterRoutes(opts);
  const {threadId} = await first.start({engine: 'one', model: 'm', folder: '/work', text: 'user task'});
  await first.stop(threadId);
  await first.send({threadId, text: 'agent private output', from: 'agent'});
  first.close();
  const second = new AdapterRoutes({...opts, routes: new EngineRoutes(routes.file)});
  assert.equal(second.thread(threadId).items[0].text, 'user task');
  assert.doesNotMatch(JSON.stringify(second.history.read(threadId)), /agent private output/);
  second.close();
});


test('deleting an adapter thread removes its route and history only', async t => {
  const routes = new EngineRoutes(temp(t));
  const runtime = new AdapterRoutes({select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/a'}}}), makeAdapter: () => new FakeRuntime()});
  const a = await runtime.start({engine: 'one', model: 'm', folder: '/work', text: 'first'});
  const b = await runtime.start({engine: 'two', model: 'm', folder: '/work', text: 'second'});
  await runtime.remove(a.threadId);
  assert.equal(routes.get(a.threadId), null); assert.equal(runtime.history.read(a.threadId).length, 0);
  assert.equal(runtime.history.read(b.threadId).length, 1); runtime.close();
});


test('terminal completion writes final reply and ignores command output', async t => {
  const routes = new EngineRoutes(temp(t)), adapters = [];
  const runtime = new AdapterRoutes({select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/a'}}}), makeAdapter: () => {const a = new FakeRuntime(); adapters.push(a); return a;}});
  const {threadId} = await runtime.start({engine: 'one', model: 'm', folder: '/work', text: 'task'});
  const turnId = routes.get(threadId).turnId;
  adapters[0].emit({kind: 'turn_item.updated', turnId, item: {id: 'cmd', type: 'commandExecution', aggregatedOutput: 'private-tool-output'}});
  adapters[0].emit({kind: 'message.updated', turnId, text: 'final answer'});
  adapters[0].emit({kind: 'turn.terminal', turnId, status: 'completed'});
  await flush();
  assert.deepEqual(runtime.history.read(threadId).map(r => r.text), ['task', 'final answer']);
  assert.deepEqual(runtime.events.replayAfter(threadId).events.map(e => e.kind), ['message.user', 'message.assistant_final']);
  assert.doesNotMatch(fs.readFileSync(routes.file, 'utf8'), /private-tool-output/);
  runtime.close();
});


test('handoff terminal failure interrupts and restores the original provider session', async t => {
  const routes = new EngineRoutes(temp(t)), adapters = [];
  const runtime = new AdapterRoutes({select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/' + id}}}), makeAdapter: () => {const a = new FakeRuntime(); adapters.push(a); return a;}});
  const {threadId} = await runtime.start({engine: 'one', model: 'm', folder: '/work', text: 'task'});
  adapters[0].emit({kind: 'turn.terminal', turnId: routes.get(threadId).turnId, status: 'completed'}); await flush();
  await runtime.configure({threadId, engine: 'two', model: 'm'});
  await runtime.send({threadId, text: 'continue'});
  adapters[1].emit({kind: 'turn.terminal', turnId: routes.get(threadId).turnId, status: 'failed'}); await flush();
  assert.equal(routes.get(threadId).engine, 'one');
  assert.equal(routes.get(threadId).status, 'interrupted');
  assert.equal(routes.get(threadId).providerThreadId, 'external-id');
  runtime.close();
});


test('updates preserve pre-existing route data without rewriting its projection', t => {
  const file = temp(t);
  fs.writeFileSync(file, JSON.stringify({old: {status: 'idle', items: [{kind: 'you', text: 'old message'}], queued: []}}));
  const routes = new EngineRoutes(file);
  routes.set('old', {status: 'interrupted', items: [{kind: 'you', text: 'new message'}]});
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).old.items, [{kind: 'you', text: 'old message'}]);
  assert.equal(routes.get('old').items[0].text, 'new message');
  routes.set('old', {status: 'running'});
  assert.equal(routes.get('old').items[0].text, 'new message');
});


test('bounded handoff keeps the first task and the newest turns', async t => {
  const routes = new EngineRoutes(temp(t)), adapters = [];
  const runtime = new AdapterRoutes({select: selectEngineRoute, routes, resolve: async id => ({id, driver: 'codex', saved: {config: {shadowHomePath: '/accounts/' + id}}}), makeAdapter: () => {const a = new FakeRuntime(); adapters.push(a); return a;}});
  const {threadId} = await runtime.start({engine: 'one', model: 'm', folder: '/work', text: 'original task'});
  await runtime.stop(threadId);
  for (let i = 0; i < 12; i++) runtime.history.append(threadId, 'assistant_final', 'recent-' + i + ' ' + 'word '.repeat(700));
  await runtime.configure({threadId, engine: 'two', model: 'm'});
  await runtime.send({threadId, text: 'continue'});
  const input = adapters[1].calls.find(c => c.start).start.input;
  assert.match(input, /original task/); assert.match(input, /recent-11/);
  assert.ok(input.indexOf('recent-11') < 16100);
  runtime.close();
});
