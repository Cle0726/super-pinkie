// ACP client for an already installed official Antigravity ACP executable.
// It never installs, authenticates, or reads the provider's credentials.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {classifyAdapterFailure, createAdapterEvent, normalizeRuntimePolicy} from '../provider-adapter.mjs';

const ended = status => ['completed', 'interrupted', 'cancelled', 'failed'].includes(status);
const unsupported = operation => { throw new Error(`Antigravity ACP does not support ${operation}`); };

export class AntigravityTransport {
  constructor({executable = 'agy_acp_server', args = [], spawnImpl = spawn, timeout = 60000,
    onNotification = () => {}, onRequest = () => {}, onDisconnect = () => {}} = {}) {
    Object.assign(this, {executable, args, spawnImpl, timeout, onNotification, onRequest, onDisconnect});
    this.pending = new Map(); this.nextId = 1; this.child = null; this.opening = null;
  }
  open() {
    if (this.opening) return this.opening;
    const opening = this.initialize().catch(error => { if (this.opening === opening) this.close(); throw error; });
    this.opening = opening;
    return opening;
  }
  async initialize() {
    const child = this.spawnImpl(this.executable, this.args, {stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, shell: false});
    this.child = child;
    const disconnect = () => { if (this.child !== child) return; this.close(); this.onDisconnect(); };
    child.on('error', disconnect); child.on('exit', disconnect);
    child.stdin.on('error', disconnect); child.stdout.on('error', disconnect);
    this.lines = createInterface({input: child.stdout});
    this.lines.on('line', line => this.receive(line));
    this.capabilities = await this.request('initialize', {protocolVersion: 1, clientCapabilities: {}, clientInfo: {name: 'super-pinkie', version: '1'}});
    if (this.capabilities?.protocolVersion !== 1) throw new Error('Unsupported ACP protocol version');
    return this.capabilities;
  }
  send(message) {
    if (!this.child || this.child.stdin.destroyed) throw new Error('Antigravity ACP unavailable');
    this.child.stdin.write(JSON.stringify({jsonrpc: '2.0', ...message}) + '\n');
  }
  request(method, params, {timeout = this.timeout} = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeout > 0 ? setTimeout(() => { this.pending.delete(id); reject(new Error('ACP request timed out')); }, timeout) : null;
      timer?.unref?.();
      this.pending.set(id, {resolve, reject, timer});
      try { this.send({id, method, params}); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  receive(line) {
    let message; try { message = JSON.parse(line); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (typeof message.method === 'string') {
      if (Object.hasOwn(message, 'id')) this.onRequest(message);
      else this.onNotification(message);
      return;
    }
    const entry = this.pending.get(message.id); if (!entry) return;
    this.pending.delete(message.id); clearTimeout(entry.timer);
    if (message.error) {
      const error = new Error('Antigravity ACP request failed');
      error.failure = classifyAdapterFailure({...message.error, resetAt: message.error.data?.resetAt});
      entry.reject(error);
    } else entry.resolve(message.result);
  }
  respond(id, result) { this.send({id, result}); }
  reject(id) { this.send({id, error: {code: -32601, message: 'Method not supported'}}); }
  close() {
    const child = this.child; this.child = null; this.opening = null;
    for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('ACP connection closed')); }
    this.pending.clear(); this.lines?.close(); child?.kill();
  }
}

export class AntigravityAdapter {
  constructor(options = {}) {
    this.threads = new Map(); this.approvals = new Map(); this.queue = []; this.waiters = []; this.closed = false;
    this.transport = new AntigravityTransport({...options, onNotification: m => this.onNotification(m),
      onRequest: m => this.onRequest(m), onDisconnect: () => this.onDisconnect()});
  }
  emit(kind, fields) {
    const event = createAdapterEvent(kind, fields), waiter = this.waiters.shift();
    if (waiter) waiter({value: event, done: false}); else this.queue.push(event);
  }
  async *events() {
    while (true) {
      if (this.queue.length) { yield this.queue.shift(); continue; }
      if (this.closed) return;
      const next = await new Promise(resolve => this.waiters.push(resolve));
      if (next.done) return; yield next.value;
    }
  }
  state(threadId) {
    if (!this.threads.has(threadId)) this.threads.set(threadId, {threadId, sessionId: null, turns: new Map(), children: new Map(), background: new Map()});
    return this.threads.get(threadId);
  }
  turn(state, id) {
    if (!state.turns.has(id)) state.turns.set(id, {id, status: 'idle'});
    return state.turns.get(id);
  }
  active(state) { return [...state.turns.values()].find(t => ['starting', 'running'].includes(t.status)); }
  bySession(id) { return [...this.threads.values()].find(s => s.sessionId === id); }
  async call(method, params, options) { await this.transport.open(); return this.transport.request(method, params, options); }
  policy(policy) {
    const normalized = normalizeRuntimePolicy(policy);
    // ACP has no standard sandbox or plan controls. Never pretend to enforce a ceiling.
    if (normalized.runtimeMode !== 'full-access' || normalized.interactionMode !== 'default' || normalized.approvalPolicy != null || normalized.sandboxPolicy != null)
      unsupported('the requested runtime policy');
    if (!normalized.cwd) throw new Error('ACP requires a working directory');
    return normalized;
  }
  async ensureThread({threadId, policy = {}}) {
    const state = this.state(threadId); if (state.sessionId) return {threadId, providerThreadId: state.sessionId};
    const normalized = this.policy(policy), {cwd} = normalized;
    state.policy = normalized;
    if (!state.creating) state.creating = this.call('session/new', {cwd, mcpServers: []}).finally(() => { state.creating = null; });
    const result = await state.creating;
    if (!result?.sessionId) throw new Error('ACP session has no ID');
    state.sessionId = result.sessionId;
    this.emit('provider_thread.updated', {threadId, providerThreadId: state.sessionId});
    return {threadId, providerThreadId: state.sessionId};
  }
  async resumeThread({threadId, providerThreadId, policy = {}}) {
    const {cwd} = this.policy(policy); await this.transport.open();
    if (!this.transport.capabilities?.agentCapabilities?.loadSession) unsupported('session loading');
    await this.transport.request('session/load', {sessionId: providerThreadId, cwd, mcpServers: []});
    this.state(threadId).sessionId = providerThreadId;
    this.state(threadId).policy = this.policy(policy);
    this.emit('provider_session.updated', {threadId, providerThreadId});
    return {threadId, providerThreadId};
  }
  async startTurn({threadId, turnId, input = '', policy = {}}) {
    const state = this.state(threadId), turn = this.turn(state, turnId);
    if (turn.status !== 'idle') return {status: turn.status};
    if (this.active(state) || [...state.turns.values()].some(t => t.promptPending)) throw new Error('Another turn is active or still cancelling');
    turn.status = 'starting';
    try {
      if (!state.sessionId) await this.ensureThread({threadId, policy});
      else this.policy(Object.keys(policy).length ? policy : state.policy);
      if (turn.status !== 'starting') return {status: turn.status};
      const prompt = typeof input === 'string' ? [{type: 'text', text: input}] : input;
      turn.status = 'running'; this.emit('provider_turn.updated', {threadId, turnId, status: 'running'});
      // session/prompt resolves only when the turn ends; do not block startTurn on it.
      turn.promptPending = true;
      this.transport.request('session/prompt', {sessionId: state.sessionId, prompt}, {timeout: 0}).then(result => {
        this.finish(state, turn, result?.stopReason === 'cancelled' ? 'interrupted' : 'completed');
      }, error => this.finish(state, turn, 'failed', error)).finally(() => { turn.promptPending = false; });
      return {status: 'running'};
    } catch (error) { if (!ended(turn.status)) this.finish(state, turn, 'failed', error); throw error; }
  }
  async steerTurn() { unsupported('steering'); }
  async interruptTurn({threadId, turnId}) {
    const state = this.state(threadId), turn = this.turn(state, turnId);
    if (ended(turn.status)) return;
    const running = turn.status === 'running'; this.finish(state, turn, 'interrupted');
    if (running && state.sessionId) this.transport.send({method: 'session/cancel', params: {sessionId: state.sessionId}});
  }
  clearApprovals(state, turn) {
    for (const [id, item] of this.approvals) if (item.threadId === state.threadId && item.turnId === turn.id) {
      this.approvals.delete(id);
      try { this.transport.respond(id, {outcome: {outcome: 'cancelled'}}); } catch {}
      this.emit('runtime_request.updated', {threadId: state.threadId, turnId: turn.id, requestId: id, status: 'cancelled'});
    }
  }
  finish(state, turn, status, error, disposition = 'reusable') {
    if (ended(turn.status)) return;
    turn.status = status; this.clearApprovals(state, turn);
    const fields = {threadId: state.threadId, turnId: turn.id, status, threadDisposition: disposition};
    if (status === 'failed') { fields.failure = error?.failure || classifyAdapterFailure(error); fields.retry = false; }
    this.emit('provider_turn.updated', {threadId: state.threadId, turnId: turn.id, status});
    this.emit('turn.terminal', fields);
  }
  async respondToRuntimeRequest({requestId, optionId}) {
    const approval = this.approvals.get(requestId);
    if (!approval || !approval.options.some(o => o.optionId === optionId)) throw new Error('Invalid or expired ACP approval');
    this.transport.respond(requestId, {outcome: {outcome: 'selected', optionId}});
    this.approvals.delete(requestId);
    this.emit('runtime_request.updated', {threadId: approval.threadId, turnId: approval.turnId, requestId, status: 'completed'});
  }
  async readThreadSnapshot({threadId}) {
    const s = this.state(threadId);
    return {threadId, providerThreadId: s.sessionId, turnStatus: [...s.turns.values()].at(-1)?.status || 'idle',
      children: [...s.children.values()], pendingApprovals: [...this.approvals.entries()].filter(([, a]) => a.threadId === threadId).map(([id, a]) => ({id, ...a}))};
  }
  async rollbackThread() { unsupported('rollback'); }
  async forkThread() { unsupported('fork'); }
  onRequest({id, method, params = {}}) {
    if (method !== 'session/request_permission') { this.transport.reject(id); return; }
    const state = this.bySession(params.sessionId), turn = state && this.active(state);
    if (!turn || this.approvals.has(id)) { this.transport.respond(id, {outcome: {outcome: 'cancelled'}}); return; }
    const options = (params.options || []).map(({optionId, name, kind}) => ({optionId, name, kind}));
    const approval = {threadId: state.threadId, turnId: turn.id, options, toolCall: params.toolCall};
    this.approvals.set(id, approval); this.emit('runtime_request.updated', {...approval, requestId: id, status: 'pending'});
  }
  onNotification({method, params = {}}) {
    if (method !== 'session/update') return;
    const state = this.bySession(params.sessionId); if (!state) return;
    const update = params.update || {}, threadId = state.threadId, turnId = this.active(state)?.id;
    if (update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'agent_thought_chunk') {
      this.emit('message.updated', {threadId, turnId, content: update.content, role: update.sessionUpdate === 'agent_thought_chunk' ? 'reasoning' : 'assistant'});
    } else if (update.sessionUpdate === 'plan') this.emit('plan.updated', {threadId, turnId, plan: update.entries});
    else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      const id = update.toolCallId, previous = state.background.get(id), kind = update.kind || previous?.kind;
      const status = update.status || previous?.status || 'pending';
      const item = {...previous, ...update, kind, status}; state.background.set(id, item);
      this.emit('turn_item.updated', {threadId, turnId, item});
      this.emit('node.updated', {threadId, turnId, item});
      if (kind === 'execute') this.emit('background_work.updated', {threadId, turnId, id, status: status === 'in_progress' ? 'running' : status});
      if (kind === 'think' && update._meta?.subagentId) {
        const child = {id: update._meta.subagentId, status: status === 'in_progress' ? 'running' : status};
        state.children.set(child.id, child); this.emit('subagent.updated', {threadId, turnId, ...child});
      }
    }
  }
  onDisconnect() {
    for (const state of this.threads.values()) {
      for (const turn of state.turns.values()) if (['starting', 'running'].includes(turn.status)) this.finish(state, turn, 'failed', {message: 'network disconnected'}, 'broken');
      state.sessionId = null;
    }
  }
  close() { this.onDisconnect(); this.closed = true; this.transport.close(); for (const resolve of this.waiters.splice(0)) resolve({done: true}); }
}
export function createAntigravityAdapter(options) { return new AntigravityAdapter(options); }
