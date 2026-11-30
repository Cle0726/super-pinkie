// K8-1 P5-1: Claude Code adapter for the provider-adapter contract.
// It only drives the official `claude` CLI already installed on this machine (stream-json over stdio).
// It never reads, stores or forwards login information: authentication stays inside the CLI itself.
// Not wired to engines-bridge or the old T3 session path yet (that is the later P210 switch-over).
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {classifyAdapterFailure, createAdapterEvent, normalizeRuntimePolicy} from '../provider-adapter.mjs';

const TERMINAL = ['completed', 'failed', 'interrupted', 'cancelled'];
const LIVE = ['starting', 'running'];
const MODE_FLAGS = Object.freeze({'full-access': 'bypassPermissions', 'auto': 'acceptEdits',
  'auto-accept-edits': 'acceptEdits', 'approval-required': 'default'});
const SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]]{0,80}$/;
const SAFE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOW = new Set(['allow', 'accept', 'accepted', 'approve', 'approved']);

// Permission mode a Claude process should run in. Claude has no sandbox/approvalPolicy knobs, so
// those policy fields are ignored; "auto" maps to the stricter acceptEdits, never to bypass.
export function claudePermissionMode(runtime) {
  return runtime.interactionMode === 'plan' ? 'plan' : MODE_FLAGS[runtime.runtimeMode];
}

const toMs = value => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? (n < 1e12 ? Math.round(n * 1000) : Math.round(n)) : undefined;
};

export class ClaudeAdapter {
  constructor({spawnImpl = spawn, command = 'claude', interruptSettleMs = 3000, env = {}} = {}) {
    Object.assign(this, {spawnImpl, command, interruptSettleMs});
    this.env = {...env};
    this.threads = new Map();
    this.approvals = new Map();
    this.queue = [];
    this.waiters = [];
    this.closed = false;
  }

  // ---- event stream (single consumer) ----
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

  // ---- state ----
  state(threadId) {
    if (typeof threadId !== 'string' || !threadId) throw new TypeError('threadId must be a non-empty string');
    let state = this.threads.get(threadId);
    if (!state) {
      state = {threadId, providerThreadId: null, started: false, forkFrom: null, resumeAt: null, model: null,
        proc: null, mode: null, turns: new Map(), resultQueue: [], children: new Map(), background: new Map(),
        taskOwner: new Map(), history: [], limitResetAt: undefined, settle: null, cwd: undefined};
      this.threads.set(threadId, state);
    }
    return state;
  }
  turn(state, turnId) {
    let turn = state.turns.get(turnId);
    if (!turn) { turn = {id: turnId, status: 'idle', lastUuid: null}; state.turns.set(turnId, turn); }
    return turn;
  }
  liveTurn(state) { return state.resultQueue.find(t => LIVE.includes(t.status)); }
  pendingBackground(state) { return [...state.background.values()].filter(s => s === 'running').length; }

  // ---- process plumbing ----
  spawnArgs(state, runtime) {
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--permission-prompt-tool', 'stdio', '--permission-mode', claudePermissionMode(runtime)];
    if (state.model) args.push('--model', state.model);
    if (state.forkFrom) args.push('--resume', state.forkFrom, '--fork-session', '--session-id', state.providerThreadId);
    else if (state.started) args.push('--resume', state.providerThreadId);
    else args.push('--session-id', state.providerThreadId);
    if (state.resumeAt) args.push('--resume-session-at', state.resumeAt);
    return args;
  }
  ensureProcess(state, runtime) {
    if (state.proc) return state.proc;
    // Fixed argv, ids/models validated; cwd goes through the spawn option, never the shell string.
    const child = this.spawnImpl(this.command, this.spawnArgs(state, runtime), {
      cwd: runtime.cwd, ...(Object.keys(this.env).length ? {env: {...process.env, ...this.env}} : {}), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, shell: process.platform === 'win32'});
    const proc = {child, mode: claudePermissionMode(runtime), lines: null, control: 0};
    state.proc = proc;
    state.started = true;
    state.forkFrom = null;
    state.resumeAt = null;
    const gone = error => this.onProcessGone(state, proc, error);
    child.on('error', gone);
    child.on('exit', () => gone());
    child.stdin?.on('error', () => gone());
    child.stdout?.on('error', () => gone());
    proc.lines = createInterface({input: child.stdout});
    proc.lines.on('line', line => this.onLine(state, proc, line));
    return proc;
  }
  write(state, message) {
    const stdin = state.proc?.child.stdin;
    if (!stdin || stdin.destroyed) throw new Error('Claude process unavailable');
    stdin.write(JSON.stringify(message) + '\n');
  }
  control(state, request) {
    this.write(state, {type: 'control_request', request_id: `pk-${state.threadId}-${++state.proc.control}`, request});
  }
  detach(state, reason) {
    const proc = state.proc;
    if (!proc) return;
    state.proc = null;
    proc.lines?.close();
    try { proc.child.kill(); } catch { /* already gone */ }
    for (const [id, status] of state.background) if (status === 'running') this.setBackground(state, id, reason);
    for (const child of state.children.values()) if (child.status === 'running') this.setChild(state, child.id, reason);
    state.resultQueue.length = 0;
    state.settle?.();
  }
  onProcessGone(state, proc, error) {
    if (state.proc !== proc) return;
    // An unexpected exit fails the live turn only; the session id lets the next turn resume.
    const live = this.liveTurn(state);
    this.detach(state, 'cancelled');
    if (live) this.finish(state, live, 'failed', {message: error?.code === 'ENOENT' ? 'claude CLI not found' : 'claude process exited',
      code: error?.code});
  }

  // ---- finishing a turn ----
  finish(state, turn, status, error, detail = {}) {
    if (TERMINAL.includes(turn.status)) return;
    turn.status = status;
    this.clearApprovals(state, turn.id, status !== 'interrupted');
    this.emit('provider_turn.updated', {threadId: state.threadId, turnId: turn.id, status});
    const fields = {threadId: state.threadId, turnId: turn.id, status, threadDisposition: 'reusable'};
    if (status === 'failed') {
      fields.failure = classifyAdapterFailure({message: error?.message, code: error?.code ?? detail.code,
        status: detail.status, resetAt: detail.resetAt ?? state.limitResetAt});
      fields.retry = false;
    }
    this.emit('turn.terminal', fields);
  }
  clearApprovals(state, turnId, deny) {
    for (const [id, approval] of this.approvals) {
      if (approval.threadId !== state.threadId || approval.turnId !== turnId) continue;
      this.approvals.delete(id);
      if (deny) { try { this.answer(state, id, false); } catch { /* process already gone */ } }
      this.emit('runtime_request.updated', {threadId: approval.threadId, turnId, requestId: id, status: 'cancelled'});
    }
  }
  answer(state, requestId, allow, input) {
    this.write(state, {type: 'control_response', response: {subtype: 'success', request_id: requestId,
      response: allow ? {behavior: 'allow', updatedInput: input ?? {}} : {behavior: 'deny', message: 'Denied by user'}}});
  }
  setChild(state, id, status) {
    const child = state.children.get(id) ?? {id};
    state.children.set(id, {...child, status});
    this.emit('subagent.updated', {threadId: state.threadId, id, status});
  }
  setBackground(state, id, status) {
    state.background.set(id, status);
    this.emit('background_work.updated', {threadId: state.threadId, id, status});
    this.emit('provider_thread.updated', {threadId: state.threadId, providerThreadId: state.providerThreadId,
      pendingBackgroundWork: this.pendingBackground(state)});
  }

  // ---- provider protocol in ----
  onLine(state, proc, line) {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (!msg || typeof msg !== 'object' || state.proc !== proc) return;
    const threadId = state.threadId, turnId = this.liveTurn(state)?.id;
    switch (msg.type) {
      case 'system': return this.onSystem(state, msg, turnId);
      case 'assistant': return this.onBlocks(state, msg, turnId, true);
      case 'user': return this.onBlocks(state, msg, turnId, false);
      case 'stream_event': {
        const delta = msg.event?.delta;
        if (delta?.type === 'text_delta') this.emit('message.updated', {threadId, turnId, delta: delta.text});
        return;
      }
      case 'rate_limit_event': {
        const info = msg.rate_limit_info ?? msg;
        if (info.status === 'rejected') state.limitResetAt = toMs(info.resetsAt);
        return;
      }
      case 'control_request': return this.onControlRequest(state, msg);
      case 'control_cancel_request': {
        const approval = this.approvals.get(msg.request_id);
        if (approval) { this.approvals.delete(msg.request_id);
          this.emit('runtime_request.updated', {...this.brief(approval), requestId: msg.request_id, status: 'cancelled'}); }
        return;
      }
      case 'result': return this.onResult(state, msg);
      default: // unknown message types only advance; they must not break the stream
    }
  }
  brief({threadId, turnId, tool}) { return {threadId, turnId, tool}; }
  onSystem(state, msg, turnId) {
    const threadId = state.threadId;
    if (msg.subtype === 'init') {
      if (typeof msg.session_id === 'string' && msg.session_id !== state.providerThreadId && SAFE_ID.test(msg.session_id)) {
        state.providerThreadId = msg.session_id;
        this.emit('provider_session.updated', {threadId, providerThreadId: msg.session_id});
      }
    } else if (msg.subtype === 'task_started') {
      const owner = msg.tool_use_id;
      if (state.children.has(owner) || /agent/i.test(String(msg.task_type))) {
        const id = owner ?? msg.task_id;
        state.taskOwner.set(msg.task_id, {kind: 'child', id});
        this.setChild(state, id, 'running');
      } else {
        state.taskOwner.set(msg.task_id, {kind: 'background', id: msg.task_id});
        this.setBackground(state, msg.task_id, 'running');
      }
    } else if (msg.subtype === 'task_notification') {
      const owner = state.taskOwner.get(msg.task_id) ?? {kind: 'background', id: msg.task_id};
      const status = msg.status === 'completed' ? 'completed' : msg.status === 'stopped' ? 'cancelled' : 'failed';
      if (owner.kind === 'child') this.setChild(state, owner.id, status);
      else if (state.background.get(owner.id) === 'running') this.setBackground(state, owner.id, status);
    } else if (msg.subtype === 'status' || msg.subtype === 'compact_boundary') {
      this.emit('provider_thread.updated', {threadId, turnId, status: msg.status ?? msg.subtype});
    }
  }
  onBlocks(state, msg, turnId, assistant) {
    const threadId = state.threadId, blocks = Array.isArray(msg.message?.content) ? msg.message.content : [];
    const turn = turnId ? state.turns.get(turnId) : null;
    if (assistant && turn && typeof msg.uuid === 'string') turn.lastUuid = msg.uuid;
    for (const block of blocks) {
      if (assistant && block.type === 'text') {
        this.emit('message.updated', {threadId, turnId, messageId: msg.message?.id, text: block.text});
      } else if (assistant && block.type === 'tool_use') {
        const item = {id: block.id, type: 'tool_use', name: block.name};
        this.emit('turn_item.updated', {threadId, turnId, item, status: 'running'});
        this.emit('node.updated', {threadId, turnId, item, status: 'running'});
        if (block.name === 'Task' || block.name === 'Agent') {
          state.children.set(block.id, {id: block.id, status: 'running', background: block.input?.run_in_background === true});
          this.emit('subagent.updated', {threadId, turnId, id: block.id, status: 'running'});
        }
      } else if (!assistant && block.type === 'tool_result') {
        const failed = block.is_error === true;
        this.emit('turn_item.updated', {threadId, turnId, item: {id: block.tool_use_id, type: 'tool_use'},
          status: failed ? 'failed' : 'completed'});
        const child = state.children.get(block.tool_use_id);
        // A background agent returns its "started" result at once; the task notification ends it.
        if (child?.status === 'running' && !child.background) this.setChild(state, child.id, failed ? 'failed' : 'completed');
      }
    }
  }
  onControlRequest(state, msg) {
    const request = msg.request ?? {};
    if (request.subtype !== 'can_use_tool') {
      try { this.write(state, {type: 'control_response', response: {subtype: 'error', request_id: msg.request_id, error: 'unsupported'}}); } catch { /* gone */ }
      return;
    }
    const turn = this.liveTurn(state);
    if (!turn) { try { this.answer(state, msg.request_id, false); } catch { /* gone */ } return; }
    const approval = {threadId: state.threadId, turnId: turn.id, tool: request.tool_name, input: request.input};
    this.approvals.set(msg.request_id, approval);
    this.emit('runtime_request.updated', {...this.brief(approval), requestId: msg.request_id, status: 'pending'});
  }
  onResult(state, msg) {
    const head = state.resultQueue.shift();
    state.settle?.();
    if (typeof msg.session_id === 'string' && SAFE_ID.test(msg.session_id) && msg.session_id !== state.providerThreadId) {
      state.providerThreadId = msg.session_id;
      this.emit('provider_session.updated', {threadId: state.threadId, providerThreadId: msg.session_id});
    }
    // The reply to an already-interrupted/failed turn is dropped; it must not end a newer turn.
    if (!head || TERMINAL.includes(head.status)) return;
    state.history.push({turnId: head.id, uuid: head.lastUuid});
    if (msg.is_error === true || (typeof msg.subtype === 'string' && msg.subtype.startsWith('error'))) {
      const text = typeof msg.result === 'string' ? msg.result : '';
      const stamp = /usage limit reached\|(\d{9,13})/i.exec(text);
      this.finish(state, head, 'failed', {message: text, code: msg.subtype}, {
        status: msg.api_error_status, resetAt: stamp ? toMs(stamp[1]) : undefined});
    } else this.finish(state, head, 'completed');
  }

  // ---- SessionRuntime ----
  async ensureThread({threadId, policy = {}, model, providerThreadId}) {
    const state = this.state(threadId), runtime = normalizeRuntimePolicy(policy);
    state.cwd = runtime.cwd ?? state.cwd;
    if (model !== undefined) this.setModel(state, model);
    if (!state.providerThreadId) {
      if (providerThreadId !== undefined && !SAFE_ID.test(providerThreadId)) throw new TypeError('providerThreadId must be a UUID');
      state.providerThreadId = providerThreadId ?? randomUUID();
      this.emit('provider_thread.updated', {threadId, providerThreadId: state.providerThreadId});
    }
    return {threadId, providerThreadId: state.providerThreadId};
  }
  async resumeThread({threadId, providerThreadId, policy = {}, model}) {
    if (typeof providerThreadId !== 'string' || !SAFE_ID.test(providerThreadId)) throw new TypeError('providerThreadId must be a UUID');
    const state = this.state(threadId);
    state.cwd = normalizeRuntimePolicy(policy).cwd ?? state.cwd;
    if (model !== undefined) this.setModel(state, model);
    if (state.providerThreadId !== providerThreadId) this.detach(state, 'cancelled');
    state.providerThreadId = providerThreadId;
    state.started = true;
    this.emit('provider_session.updated', {threadId, providerThreadId});
    return {threadId, providerThreadId};
  }
  setModel(state, model) {
    if (model !== null && (typeof model !== 'string' || !SAFE_MODEL.test(model))) throw new TypeError('invalid model name');
    state.model = model;
  }
  async startTurn({threadId, turnId, input = '', policy = {}, model}) {
    if (typeof turnId !== 'string' || !turnId) throw new TypeError('turnId must be a non-empty string');
    const state = this.state(threadId), turn = this.turn(state, turnId);
    if (turn.status !== 'idle') return {status: turn.status};
    // Invalid input is rejected before the turn changes state: no terminal event, no process.
    const runtime = normalizeRuntimePolicy(policy);
    if (model !== undefined) this.setModel(state, model);
    this.userMessage(state, input);
    turn.status = 'starting';
    try {
      await this.ensureThread({threadId, policy});
      await this.settleStale(state);
      // A stop that arrived while we were preparing wins: no process, no running event.
      if (turn.status !== 'starting') return {status: turn.status};
      const proc = this.ensureProcess(state, {...runtime, cwd: runtime.cwd ?? state.cwd});
      const mode = claudePermissionMode(runtime);
      if (proc.mode !== mode) { this.control(state, {subtype: 'set_permission_mode', mode}); proc.mode = mode; }
      state.resultQueue.push(turn);
      turn.status = 'running';
      this.emit('provider_turn.updated', {threadId, turnId, status: 'running', providerThreadId: state.providerThreadId});
      this.write(state, this.userMessage(state, input));
      return {status: 'running', providerThreadId: state.providerThreadId};
    } catch (error) {
      if (LIVE.includes(turn.status)) this.finish(state, turn, 'failed', error);
      throw error;
    }
  }
  userMessage(state, input) {
    if (typeof input !== 'string' && !Array.isArray(input)) throw new TypeError('input must be a string or content blocks');
    return {type: 'user', message: {role: 'user', content: input}, parent_tool_use_id: null, session_id: state.providerThreadId};
  }
  // After an interrupt Claude still sends one result for that turn; wait for it (bounded) so it
  // cannot be mistaken for the next turn's result, and recycle the process if it never comes.
  async settleStale(state) {
    const stale = () => state.resultQueue.some(t => TERMINAL.includes(t.status));
    if (!stale()) return;
    await new Promise(resolve => {
      const done = () => { clearTimeout(timer); state.settle = null; resolve(); };
      const timer = setTimeout(done, this.interruptSettleMs);
      timer.unref?.();
      state.settle = () => { if (!stale()) done(); };
    });
    if (stale()) this.detach(state, 'cancelled');
  }
  async steerTurn({threadId, turnId, input}) {
    const state = this.state(threadId), turn = state.turns.get(turnId);
    if (!turn || !LIVE.includes(turn.status)) throw new Error('turn is not running');
    this.write(state, this.userMessage(state, input));
    this.emit('steer.updated', {threadId, turnId, status: 'completed'});
    return {status: 'completed'};
  }
  async interruptTurn({threadId, turnId}) {
    const state = this.state(threadId), turn = this.turn(state, turnId);
    if (TERMINAL.includes(turn.status)) return;
    const wasLive = LIVE.includes(turn.status) && state.resultQueue.includes(turn);
    this.finish(state, turn, 'interrupted');
    if (wasLive && state.proc) { try { this.control(state, {subtype: 'interrupt'}); } catch { /* already gone */ } }
  }
  async respondToRuntimeRequest({threadId, requestId, decision, input}) {
    const approval = this.approvals.get(requestId);
    if (!approval || (threadId !== undefined && approval.threadId !== threadId)) throw new Error('approval is no longer pending');
    const allow = ALLOW.has(String(decision).toLowerCase());
    this.answer(this.state(approval.threadId), requestId, allow, input ?? approval.input);
    this.approvals.delete(requestId);
    this.emit('runtime_request.updated', {...this.brief(approval), requestId, status: 'completed', decision: allow ? 'allow' : 'deny'});
    return {requestId, decision: allow ? 'allow' : 'deny'};
  }
  async readThreadSnapshot({threadId}) {
    const state = this.state(threadId);
    return {threadId, providerThreadId: state.providerThreadId, model: state.model,
      turnStatus: [...state.turns.values()].at(-1)?.status ?? 'idle',
      children: [...state.children.values()].map(({id, status}) => ({id, status})),
      background: [...state.background].map(([id, status]) => ({id, status})),
      pendingBackgroundWork: this.pendingBackground(state),
      pendingApprovals: [...this.approvals].filter(([, a]) => a.threadId === threadId)
        .map(([id, a]) => ({id, turnId: a.turnId, tool: a.tool}))};
  }
  // Rewind by resuming the session at an earlier assistant message (applied when the process restarts).
  async rollbackThread({threadId, numTurns = 1}) {
    const state = this.state(threadId);
    if (!Number.isInteger(numTurns) || numTurns < 1 || numTurns > state.history.length) throw new RangeError('cannot roll back that many turns');
    if (state.resultQueue.some(t => LIVE.includes(t.status))) throw new Error('cannot roll back while a turn is running');
    const keep = state.history.slice(0, state.history.length - numTurns);
    const target = keep.at(-1)?.uuid;
    if (!target || !SAFE_ID.test(target)) throw new RangeError('no earlier message to roll back to');
    this.detach(state, 'cancelled');
    state.history = keep;
    state.resumeAt = target;
    return {threadId, providerThreadId: state.providerThreadId, remainingTurns: keep.length};
  }
  async forkThread({threadId, newThreadId}) {
    const source = this.state(threadId);
    if (!source.providerThreadId || !source.started) throw new Error('thread has no Claude session to fork yet');
    if (this.threads.has(newThreadId)) throw new Error('newThreadId already exists');
    const fork = this.state(newThreadId);
    Object.assign(fork, {providerThreadId: randomUUID(), forkFrom: source.providerThreadId, model: source.model, cwd: source.cwd});
    this.emit('app_thread.created', {threadId: newThreadId, parentThreadId: threadId, providerThreadId: fork.providerThreadId});
    return {threadId: newThreadId, providerThreadId: fork.providerThreadId};
  }

  // ---- optional methods ----
  hasPendingBackgroundWork() { return [...this.threads.values()].some(s => this.pendingBackground(s) > 0); }
  hasPendingBackgroundWorkForThread({threadId}) {
    const state = this.threads.get(threadId);
    return !!state && this.pendingBackground(state) > 0;
  }
  async applyModelSelection({threadId, model}) {
    const state = this.state(threadId);
    this.setModel(state, model);
    if (state.proc && model) this.control(state, {subtype: 'set_model', model});
  }
  async unloadThread({threadId}) {
    const state = this.threads.get(threadId);
    if (!state) return;
    for (const turn of state.turns.values()) if (LIVE.includes(turn.status)) this.finish(state, turn, 'cancelled');
    this.detach(state, 'cancelled');
    this.threads.delete(threadId);
  }
  close() {
    this.closed = true;
    for (const state of this.threads.values()) this.detach(state, 'cancelled');
    for (const resolve of this.waiters.splice(0)) resolve({done: true});
  }
}

export function createClaudeAdapter(options) { return new ClaudeAdapter(options); }
