// Transport for the local Codex app-server. It does not inspect login state or credentials.
// The adapter lifecycle/projection is deliberately not wired to the engine bridge yet.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {classifyAdapterFailure, createAdapterEvent, normalizeRuntimePolicy} from '../provider-adapter.mjs';

export class CodexTransport {
  constructor({spawnImpl = spawn, timeout = 60000, env = {}, onNotification = () => {}, onRequest = () => {}, onDisconnect = () => {}} = {}) {
    Object.assign(this, {spawnImpl, timeout, onNotification, onRequest, onDisconnect});
    this.env = {...env};
    this.pending = new Map();
    this.nextId = 1;
    this.process = null;
    this.ready = null;
  }

  open() {
    if (this.ready) return this.ready;
    const ready = this.initialize().catch(error => {
      // An older failed initialization must not close a replacement process.
      if (this.ready === ready) this.close();
      throw error;
    });
    this.ready = ready;
    return ready;
  }

  async initialize() {
    // A fixed command/argument pair avoids interpolating user input into the Windows shell.
    const child = this.spawnImpl('codex', ['app-server'], {
      ...(Object.keys(this.env).length ? {env: {...process.env, ...this.env}} : {}), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, shell: process.platform === 'win32',
    });
    this.process = child;
    const disconnected = () => {
      if (this.process !== child) return;
      this.close();
      this.onDisconnect();
    };
    child.on('error', disconnected);
    child.on('exit', disconnected);
    this.lines = createInterface({input: child.stdout});
    this.lines.on('line', line => this.receive(line));
    child.stdin.on('error', disconnected);
    child.stdout.on('error', disconnected);
    await this.request('initialize', {clientInfo: {name: 'super_pinkie', title: 'Super Pinkie', version: '1'}});
    this.send({method: 'initialized'});
  }

  send(message) {
    if (!this.process || this.process.stdin.destroyed) throw new Error('Codex process unavailable');
    this.process.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Codex request timed out'));
      }, this.timeout);
      timer.unref?.();
      this.pending.set(id, {resolve, reject, timer});
      try { this.send({id, method, params}); } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  receive(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (typeof message.method === 'string') {
      try {
        if (Object.hasOwn(message, 'id')) this.onRequest(message);
        else this.onNotification(message);
      } catch { /* consumer errors must not break the protocol reader */ }
      return;
    }
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      // Only retain the contract's sanitized classification, never the provider message.
      const error = new Error('Codex request failed');
      error.failure = classifyAdapterFailure({...message.error, resetAt: message.error.data?.resetAt});
      entry.reject(error);
    } else entry.resolve(message.result);
  }

  respond(id, result) { this.send({id, result}); }

  failAll(error) {
    for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    this.pending.clear();
  }

  close() {
    this.failAll(new Error('Codex process closed'));
    this.lines?.close();
    this.process?.kill();
    this.process = null;
    this.ready = null;
  }
}


// Standalone runtime: caller IDs are kept separate from IDs assigned by app-server.
export class CodexAdapter {
  constructor(options = {}) {
    this.threads = new Map();
    this.approvals = new Map();
    this.queue = [];
    this.waiters = [];
    this.closed = false;
    this.transport = new CodexTransport({...options,
      onNotification: message => this.onNotification(message),
      onRequest: message => this.onRequest(message),
      onDisconnect: () => this.onDisconnect()});
  }

  emit(kind, fields) {
    const event = createAdapterEvent(kind, fields);
    const waiter = this.waiters.shift();
    if (waiter) waiter({value: event, done: false});
    else this.queue.push(event);
  }

  async *events() {
    while (true) {
      if (this.queue.length) { yield this.queue.shift(); continue; }
      if (this.closed) return;
      const next = await new Promise(resolve => this.waiters.push(resolve));
      if (next.done) return;
      yield next.value;
    }
  }

  state(threadId) {
    let state = this.threads.get(threadId);
    if (!state) {
      state = {threadId, providerThreadId: null, turns: new Map(), children: new Map(), background: new Map()};
      this.threads.set(threadId, state);
    }
    return state;
  }

  providerState(id) { return [...this.threads.values()].find(s => s.providerThreadId === id); }
  turn(state, turnId) {
    let turn = state.turns.get(turnId);
    if (!turn) { turn = {id: turnId, status: 'idle', providerTurnId: null}; state.turns.set(turnId, turn); }
    return turn;
  }
  currentTurn(state, providerTurnId) {
    return [...state.turns.values()].find(t => t.providerTurnId === providerTurnId) ||
      [...state.turns.values()].find(t => ['starting', 'running'].includes(t.status));
  }
  async call(method, params) { await this.transport.open(); return this.transport.request(method, params); }

  async ensureThread({threadId, policy = {}, ...params}) {
    const state = this.state(threadId);
    if (state.providerThreadId) return {threadId, providerThreadId: state.providerThreadId};
    const runtime = normalizeRuntimePolicy(policy);
    const result = await this.call('thread/start', {...params, ...this.policyParams(runtime)});
    state.providerThreadId = result.thread.id;
    this.emit('provider_thread.updated', {threadId, providerThreadId: state.providerThreadId});
    return {threadId, providerThreadId: state.providerThreadId};
  }
  policyParams(policy) {
    const mode = policy.runtimeMode;
    return {cwd: policy.cwd, approvalPolicy: policy.approvalPolicy ??
      (mode === 'approval-required' ? 'on-request' : mode === 'auto-accept-edits' ? 'on-request' : 'never'),
    sandbox: policy.sandboxPolicy ?? (mode === 'full-access' ? 'danger-full-access' : 'workspace-write')};
  }
  async resumeThread({threadId, providerThreadId, policy = {}, ...params}) {
    const result = await this.call('thread/resume', {...params, ...this.policyParams(normalizeRuntimePolicy(policy)), threadId: providerThreadId});
    this.state(threadId).providerThreadId = result.thread.id;
    this.emit('provider_session.updated', {threadId, providerThreadId: result.thread.id});
    return result;
  }
  async startTurn({threadId, turnId, input = [], policy = {}, ...params}) {
    const state = this.state(threadId), turn = this.turn(state, turnId);
    if (turn.status !== 'idle') return {status: turn.status};
    turn.status = 'starting';
    try {
      if (!state.providerThreadId) await this.ensureThread({threadId, policy});
      if (turn.status !== 'starting') return {status: turn.status};
      const runtime = normalizeRuntimePolicy(policy);
      const result = await this.call('turn/start', {...params, threadId: state.providerThreadId,
        input: typeof input === 'string' ? [{type: 'text', text: input, text_elements: []}] : input,
        cwd: runtime.cwd, approvalPolicy: this.policyParams(runtime).approvalPolicy,
        sandboxPolicy: runtime.sandboxPolicy ?? (runtime.runtimeMode === 'full-access'
          ? {type: 'dangerFullAccess'} : {type: 'workspaceWrite'})});
      turn.providerTurnId = result.turn.id;
      if (turn.status === 'interrupted') {
        await this.call('turn/interrupt', {threadId: state.providerThreadId, turnId: turn.providerTurnId});
        return {status: turn.status};
      }
      if (turn.status === 'starting') {
        turn.status = 'running';
        this.emit('provider_turn.updated', {threadId, turnId, status: 'running', providerTurnId: turn.providerTurnId});
      }
      return result;
    } catch (error) {
      if (turn.status !== 'interrupted') this.finish(state, turn, 'failed', error);
      throw error;
    }
  }
  async steerTurn({threadId, turnId, input}) {
    const state = this.state(threadId), turn = this.turn(state, turnId);
    const result = await this.call('turn/steer', {threadId: state.providerThreadId,
      expectedTurnId: turn.providerTurnId, input: typeof input === 'string' ? [{type: 'text', text: input, text_elements: []}] : input});
    this.emit('steer.updated', {threadId, turnId, status: 'completed'});
    return result;
  }
  async interruptTurn({threadId, turnId}) {
    const state = this.state(threadId), turn = this.turn(state, turnId);
    if (['completed', 'failed', 'interrupted', 'cancelled'].includes(turn.status)) return;
    const providerTurnId = turn.providerTurnId;
    this.finish(state, turn, 'interrupted');
    if (providerTurnId) await this.call('turn/interrupt', {threadId: state.providerThreadId, turnId: providerTurnId});
  }
  clearApprovals(threadId, turnId) {
    for (const [id, approval] of this.approvals) {
      if (approval.threadId !== threadId || approval.turnId !== turnId) continue;
      this.approvals.delete(id);
      this.emit('runtime_request.updated', {threadId, turnId, requestId: id, status: 'cancelled'});
    }
  }
  finish(state, turn, status, error, threadDisposition = 'reusable') {
    if (['completed', 'failed', 'interrupted', 'cancelled'].includes(turn.status)) return;
    turn.status = status;
    this.clearApprovals(state.threadId, turn.id);
    const fields = {threadId: state.threadId, turnId: turn.id, status, threadDisposition};
    if (status === 'failed') { fields.failure = error?.failure || classifyAdapterFailure({...error, message: error?.message, resetAt: error?.resetAt ?? error?.data?.resetAt}); fields.retry = false; }
    this.emit('provider_turn.updated', {threadId: state.threadId, turnId: turn.id, status});
    this.emit('turn.terminal', fields);
  }
  async respondToRuntimeRequest({requestId, decision, result}) {
    const approval = this.approvals.get(requestId);
    if (!approval) throw new Error('Codex approval no longer pending');
    this.transport.respond(requestId, result ?? {decision});
    this.approvals.delete(requestId);
    this.emit('runtime_request.updated', {...approval, requestId, status: 'completed'});
  }
  async readThreadSnapshot({threadId}) {
    const state = this.state(threadId);
    const result = state.providerThreadId ? await this.call('thread/read', {threadId: state.providerThreadId, includeTurns: true}) : null;
    return {threadId, providerThreadId: state.providerThreadId, thread: result?.thread,
      turnStatus: [...state.turns.values()].at(-1)?.status ?? 'idle',
      children: [...state.children.values()], pendingApprovals: [...this.approvals.entries()]
        .filter(([, a]) => a.threadId === threadId).map(([id, a]) => ({id, ...a}))};
  }
  async rollbackThread({threadId, numTurns}) {
    const state = this.state(threadId);
    return this.call('thread/rollback', {threadId: state.providerThreadId, numTurns});
  }
  async forkThread({threadId, newThreadId, ...params}) {
    const state = this.state(threadId);
    const result = await this.call('thread/fork', {...params, threadId: state.providerThreadId});
    this.state(newThreadId).providerThreadId = result.thread.id;
    this.emit('app_thread.created', {threadId: newThreadId, parentThreadId: threadId, providerThreadId: result.thread.id});
    return result;
  }
  onDisconnect() {
    for (const state of this.threads.values()) {
      for (const turn of state.turns.values()) {
        if (['starting', 'running'].includes(turn.status)) this.finish(state, turn, 'failed', {message: 'network disconnected'}, 'broken');
      }
      state.providerThreadId = null;
    }
  }
  onRequest({id, method, params = {}}) {
    const state = this.providerState(params.threadId);
    if (!state) { this.transport.respond(id, {decision: 'decline'}); return; }
    const turn = this.currentTurn(state, params.turnId);
    if (!turn || !['starting', 'running'].includes(turn.status)) { this.transport.respond(id, {decision: 'decline'}); return; }
    const approval = {threadId: state.threadId, turnId: turn.id, method, params};
    this.approvals.set(id, approval);
    this.emit('runtime_request.updated', {...approval, requestId: id, status: 'pending'});
  }
  onNotification({method, params = {}}) {
    const state = this.providerState(params.threadId || params.thread?.id);
    if (!state) return;
    const threadId = state.threadId, turn = this.currentTurn(state, params.turnId || params.turn?.id);
    const turnId = turn?.id;
    if (method === 'turn/completed' && turn) {
      const status = params.turn?.status;
      this.finish(state, turn, status === 'completed' ? 'completed' : status === 'interrupted' ? 'interrupted' : 'failed', params.turn?.error);
    } else if (method === 'error' && turn && !params.willRetry) {
      this.finish(state, turn, 'failed', params.error);
    } else if (method === 'item/started' || method === 'item/completed') {
      const item = params.item || {}, status = method === 'item/started' ? 'running' : 'completed';
      this.emit('turn_item.updated', {threadId, turnId, item, status});
      this.emit('node.updated', {threadId, turnId, item, status});
      if (item.type === 'collabAgentToolCall') {
        for (const id of item.receiverThreadIds || []) {
          const child = {id, status: status === 'running' ? 'running' : (item.agentsStates?.[id]?.status || 'running')};
          state.children.set(id, child);
          this.emit('subagent.updated', {threadId, turnId, ...child});
        }
      }
      if (item.type === 'commandExecution' && item.id) {
        state.background.set(item.id, status);
        this.emit('background_work.updated', {threadId, turnId, id: item.id, status});
      }
    } else if (method === 'item/agentMessage/delta') {
      this.emit('message.updated', {threadId, turnId, itemId: params.itemId, delta: params.delta});
    } else if (method === 'item/commandExecution/outputDelta') {
      this.emit('command_output.delta', {threadId, turnId, itemId: params.itemId, delta: params.delta});
    } else if (method === 'thread/status/changed') {
      this.emit('provider_thread.updated', {threadId, status: params.status});
    } else if (method === 'turn/plan/updated') {
      this.emit('plan.updated', {threadId, turnId, plan: params.plan});
    }
  }
  close() {
    this.closed = true;
    this.transport.close();
    for (const resolve of this.waiters.splice(0)) resolve({done: true});
  }
}

export function createCodexAdapter(options) { return new CodexAdapter(options); }
