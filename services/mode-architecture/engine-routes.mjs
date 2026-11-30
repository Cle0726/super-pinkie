// Persistent engine routing/projection storage. A missing entry is a legacy T3 thread.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {ClaudeAdapter} from './adapters/claude.mjs';
import {CodexAdapter} from './adapters/codex.mjs';
import {AntigravityAdapter} from './adapters/antigravity.mjs';

export class EngineRoutes {
  constructor(file) { this.file = file; }

  all() {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('invalid engine routes');
    return data;
  }

  get(threadId) {
    const data = this.all();
    return Object.hasOwn(data, threadId) ? data[threadId] : null;
  }

  set(threadId, patch) {
    if (typeof threadId !== 'string' || !threadId || ['__proto__', 'constructor', 'prototype'].includes(threadId)) throw new TypeError('invalid thread ID');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('invalid route');
    const data = this.all();
    const next = {...(Object.hasOwn(data, threadId) ? data[threadId] : {}), ...patch};
    data[threadId] = next;
    fs.mkdirSync(path.dirname(this.file), {recursive: true});
    const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(data, null, 2), {encoding: 'utf8', mode: 0o600, flag: 'wx'});
      fs.renameSync(temporary, this.file);
    } finally { try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    return next;
  }
}


// Select conservatively: an absent instance directory must never select the CLI default account.
// Antigravity's login is managed by T3 per instance and has no independently usable account path.
export function selectEngineRoute(instance, {level = 'full-access', plan = false, worktree = false, environment = process.env} = {}) {
  const {id, driver, saved} = instance || {};
  if (driver === 'antigravity' && (level !== 'full-access' || plan))
    throw new Error('Antigravity \u76ee\u524d\u53ea\u80fd\u5168\u653e\u624b\u8fd0\u884c\uff0c\u4f60\u9009\u7684\u9650\u5236\u5b83\u505a\u4e0d\u5230');
  const legacy = reason => ({legacy: true, reason});
  if (worktree) return legacy('worktree unsupported');
  if (driver === 'antigravity') return legacy('instance login managed by T3');
  if (!['claudeAgent', 'codex'].includes(driver)) return legacy('unsupported driver');
  if (id === 'codex-pinkie') return legacy('relay authentication requires T3');
  const inherited = driver === 'claudeAgent'
    ? ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL']
    : ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_ORG_ID', 'OPENAI_PROJECT_ID'];
  if (inherited.some(name => Object.hasOwn(environment, name))) return legacy('inherited provider overrides require T3');
  if (driver === 'codex' && plan) return legacy('plan mode unsupported');
  const config = saved?.config || {};
  if (config.launchArgs || (Array.isArray(saved?.environment) && saved.environment.length)) return legacy('unsupported instance configuration');
  const directory = driver === 'claudeAgent' ? config.homePath : config.shadowHomePath;
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) return legacy('missing account directory');
  const env = driver === 'claudeAgent' ? {CLAUDE_CONFIG_DIR: directory} : {CODEX_HOME: directory};
  return {legacy: false, provider: driver, env};
}


// Adapter events are reduced to the small projection consumed by the existing engine UI.
// Never persist arbitrary provider errors or the full approval payload.
export function projectAdapterEvent(route, event) {
  if (!event || typeof event !== 'object') return route;
  if (event.turnId && route.turnId && event.turnId !== route.turnId) return route;
  const next = {...route, items: [...(route.items || [])], pending: [...(route.pending || [])]};
  if (typeof event.providerThreadId === 'string' && event.providerThreadId) next.providerThreadId = event.providerThreadId;
  if (event.kind === 'message.updated') {
    const value = typeof event.text === 'string' ? event.text : typeof event.delta === 'string' ? event.delta
      : event.content?.type === 'text' && typeof event.content.text === 'string' ? event.content.text : '';
    if (value) {
      const kind = event.role === 'reasoning' ? 'thinking' : 'reply';
      const id = String(event.messageId || event.itemId || ''), turnId = String(event.turnId || '');
      let index = id ? next.items.findIndex(item => item.kind === kind && item.id === id) : -1;
      if (index < 0) {
        const last = next.items.at(-1);
        if (last?.kind === kind && last.turnId === turnId && (!last.id || !id || last.streaming)) index = next.items.length - 1;
      }
      const previous = index < 0 ? null : next.items[index];
      const isDelta = typeof event.delta === 'string' || !!event.content;
      const item = {id: id || previous?.id || '', kind, turnId, text: isDelta ? (previous?.text || '') + value : value, streaming: isDelta};
      if (index < 0) next.items.push(item); else next.items[index] = item;
    }
  } else if (event.kind === 'turn_item.updated' && event.item && typeof event.item === 'object') {
    const item = event.item, id = String(item.id || item.toolCallId || '');
    if (id && (item.type === 'commandExecution' || item.type === 'tool_use')) {
      const index = next.items.findIndex(row => row.id === id && ['command', 'tool'].includes(row.kind));
      const previous = index < 0 ? {} : next.items[index];
      const projected = item.type === 'commandExecution'
        ? {...previous, id, kind: 'command', command: String(item.command || previous.command || '').slice(0, 2000),
          output: String(item.aggregatedOutput ?? previous.output ?? '').slice(-6000),
          exitCode: Number.isInteger(item.exitCode) ? item.exitCode : previous.exitCode ?? null,
          status: event.status || previous.status || ''}
        : {...previous, id, kind: 'tool', name: String(item.name || previous.name || 'Tool').slice(0, 200), status: event.status || ''};
      if (index < 0) next.items.push(projected); else next.items[index] = projected;
    }
  } else if (event.kind === 'command_output.delta' && typeof event.delta === 'string') {
    const index = next.items.findIndex(row => row.id === String(event.itemId || '') && row.kind === 'command');
    if (index >= 0) next.items[index] = {...next.items[index], output: String((next.items[index].output || '') + event.delta).slice(-6000)};
  } else if (event.kind === 'runtime_request.updated' && event.requestId != null) {
    const requestId = String(event.requestId);
    next.pending = next.pending.filter(item => item.requestId !== requestId);
    const index = next.items.findIndex(item => item.kind === 'approval' && item.requestId === requestId);
    if (event.status === 'pending') {
      const approval = {id: `approval-${requestId}`, kind: 'approval', requestId, requestKind: 'approval',
        prompt: String(event.tool || event.method || 'Approval').slice(0, 200), open: true,
        options: [{decision: 'accept', label: '\u5141\u8bb8'}, {decision: 'decline', label: '\u62d2\u7edd'}]};
      next.pending.push({requestId, nativeRequestId: event.requestId, kind: 'approval'});
      if (index < 0) next.items.push(approval); else next.items[index] = approval;
    } else if (index >= 0) next.items[index] = {...next.items[index], open: false};
  } else if (event.kind === 'turn.terminal') {
    if (['completed', 'failed', 'interrupted', 'cancelled'].includes(event.status)) next.status = event.status;
    next.pending = [];
    next.items = next.items.map(item => item.kind === 'approval' ? {...item, open: false} : {...item, streaming: false});
    if (event.status === 'failed') {
      const kind = ['usage_limit', 'auth', 'network', 'interrupted', 'unknown'].includes(event.failure?.class) ? event.failure.class : 'unknown';
      next.failure = {class: kind, ...(kind === 'usage_limit' && event.failure.resetAt != null ? {resetAt: event.failure.resetAt} : {})};
    }
  }
  return next;
}

export function routeSummary(threadId, route) {
  const live = ['starting', 'running'].includes(route.status);
  const status = route.pending?.length ? 'waiting' : live ? 'running' : route.status === 'completed' ? 'done'
    : ['interrupted', 'cancelled'].includes(route.status) ? 'stopped' : route.status || 'idle';
  return {thread: {id: threadId, title: route.title || '', engine: route.engine || '', engineName: route.engine || '',
    model: route.model || '', level: route.level || '', plan: route.plan === true, branch: null, worktree: null, archived: false, createdAt: null, updatedAt: null},
    status, activeRunId: live ? route.turnId || null : null, runId: route.turnId || null, runStartedAt: null, runCompletedAt: null,
    items: route.items || [], pending: route.pending || [], changes: route.changes || [], turnCount: route.turnCount || 0,
    error: route.failure ? {text: route.reason || '', failureClass: route.failure.class, resetAt: route.failure.resetAt || null} : null};
}


export class AdapterRoutes {
  constructor({routes, resolve, legacyStart, makeAdapter, logger, select = selectEngineRoute} = {}) {
    Object.assign(this, {routes, resolve, legacyStart, logger, select});
    this.makeAdapter = makeAdapter || ((options, provider) => provider === 'claudeAgent' ? new ClaudeAdapter(options)
      : provider === 'codex' ? new CodexAdapter(options) : new AntigravityAdapter(options));
    this.live = new Map();
  }
  policy(route) { return {cwd: route.folder, runtimeMode: route.level || 'full-access', interactionMode: route.plan ? 'plan' : 'default'}; }
  async start(request) {
    const instance = await this.resolve(request.engine);
    const selected = this.select(instance, request);
    if (selected.legacy) {
      this.logger?.warn?.(`engines legacy route: ${selected.reason}`);
      const result = await this.legacyStart(request);
      if (!result?.threadId) throw new Error('legacy engine did not return a thread id');
      this.routes.set(result.threadId, {legacy: true, engine: instance.id, reason: selected.reason});
      return result;
    }
    const threadId = crypto.randomUUID();
    const accountPath = selected.env.CODEX_HOME || selected.env.CLAUDE_CONFIG_DIR;
    const route = {legacy: false, engine: instance.id, provider: selected.provider, accountPath, providerThreadId: null,
      folder: request.folder, model: request.model, level: request.level || 'full-access', plan: request.plan === true,
      title: String(request.title || request.text || '').split(/\r?\n/)[0].slice(0, 80), status: 'starting', items: [], pending: [], queued: [], turnCount: 0};
    this.routes.set(threadId, route);
    const adapter = this.makeAdapter({env: selected.env}, selected.provider);
    this.live.set(threadId, adapter); this.consume(threadId, adapter);
    try {
      const started = await adapter.ensureThread({threadId, policy: this.policy(route), model: route.model});
      if (!started?.providerThreadId) throw new Error('provider did not return a session id');
      this.routes.set(threadId, {providerThreadId: started.providerThreadId, status: 'idle'});
      const summary = await this.send({threadId, text: request.text});
      return {threadId, summary};
    } catch (error) {
      this.routes.set(threadId, {status: 'failed', reason: 'adapter start failed'});
      throw error;
    }
  }
  thread(threadId) {
    const route = this.routes.get(threadId);
    if (!route || route.legacy) throw new Error('not an adapter thread');
    return routeSummary(threadId, route);
  }
  async adapter(threadId) {
    if (this.live.has(threadId)) return this.live.get(threadId);
    const route = this.routes.get(threadId);
    if (!route || route.legacy) throw new Error('not an adapter thread');
    let adapter;
    try {
      const instance = await this.resolve(route.engine);
      const selected = this.select(instance, route);
      const accountPath = selected.env?.CODEX_HOME || selected.env?.CLAUDE_CONFIG_DIR;
      if (selected.legacy || selected.provider !== route.provider || accountPath !== route.accountPath || !route.providerThreadId)
        throw new Error('instance identity changed');
      adapter = this.makeAdapter({env: selected.env}, selected.provider);
      await adapter.resumeThread({threadId, providerThreadId: route.providerThreadId, policy: this.policy(route), model: route.model});
      this.routes.set(threadId, {status: ['running', 'starting'].includes(route.status) ? 'interrupted' : route.status, pending: []});
    } catch {
      adapter?.close?.();
      const reason = '\u5916\u90e8\u5f15\u64ce\u4e0d\u652f\u6301\u6216\u65e0\u6cd5\u6062\u590d\u4f1a\u8bdd\uff0c\u7ebf\u7a0b\u5df2\u4e2d\u65ad';
      this.routes.set(threadId, {status: 'interrupted', reason, pending: [],
        items: [...(route.items || []), {id: crypto.randomUUID(), kind: 'note', text: reason}]});
      throw new Error('\u5916\u90e8\u5f15\u64ce\u65e0\u6cd5\u6062\u590d\u4f1a\u8bdd\uff0c\u5df2\u4e2d\u65ad');
    }
    this.live.set(threadId, adapter); this.consume(threadId, adapter);
    return adapter;
  }
  async send({threadId, text, mode = 'queue'} = {}) {
    if (!String(text || '').trim()) throw new Error('empty message');
    const adapter = await this.adapter(threadId), route = this.routes.get(threadId);
    if (['starting', 'running'].includes(route.status)) {
      if (mode === 'steer' && route.turnId && typeof adapter.steerTurn === 'function') {
        await adapter.steerTurn({threadId, turnId: route.turnId, input: text});
        return this.thread(threadId);
      }
      if (mode === 'queue') {
        this.routes.set(threadId, {queued: [...(route.queued || []), String(text)]});
        return this.thread(threadId);
      }
      throw new Error('adapter turn still running');
    }
    const turnId = crypto.randomUUID();
    this.routes.set(threadId, {turnId, status: 'starting', failure: null, reason: '', pending: [], turnCount: (route.turnCount || 0) + 1,
      items: [...(route.items || []), {id: crypto.randomUUID(), kind: 'you', text: String(text)}]});
    try {
      await adapter.startTurn({threadId, turnId, input: String(text), policy: this.policy(route), model: route.model});
      if (this.routes.get(threadId).status === 'starting') this.routes.set(threadId, {status: 'running'});
    } catch (error) {
      this.routes.set(threadId, {status: 'failed', failure: {class: 'unknown'}, reason: 'adapter turn failed'});
      throw error;
    }
    return this.thread(threadId);
  }
  async respond({threadId, requestId, decision} = {}) {
    const route = this.routes.get(threadId), approval = route?.pending?.find(item => item.requestId === String(requestId));
    if (!approval || !['accept', 'decline', 'allow', 'deny'].includes(decision)) throw new Error('approval is no longer pending');
    const adapter = this.live.get(threadId);
    if (!adapter) throw new Error('approval cannot be resumed');
    await adapter.respondToRuntimeRequest({threadId, requestId: approval.nativeRequestId, decision});
    return this.thread(threadId);
  }
  async stop(threadId) {
    const route = this.routes.get(threadId);
    if (!route || route.legacy) throw new Error('not an adapter thread');
    const adapter = this.live.get(threadId);
    this.routes.set(threadId, {status: 'interrupted', pending: [], queued: []});
    if (adapter && route.turnId && ['starting', 'running'].includes(route.status)) await adapter.interruptTurn({threadId, turnId: route.turnId});
    return this.thread(threadId);
  }
  async consume(threadId, adapter) {
    try {
      for await (const event of adapter.events()) {
        if (this.live.get(threadId) !== adapter) break;
        const route = this.routes.get(threadId);
        if (!route || route.legacy || event.turnId && route.turnId && event.turnId !== route.turnId) continue;
        if (route.status === 'interrupted' && event.kind === 'turn.terminal' && event.status !== 'interrupted') continue;
        const next = projectAdapterEvent(route, event);
        this.routes.set(threadId, next);
        if (event.kind === 'turn.terminal' && event.status === 'completed' && next.status === 'completed' && next.queued?.length) {
          const [text, ...queued] = next.queued;
          this.routes.set(threadId, {queued});
          try { await this.send({threadId, text}); } catch { /* state records the failed queued turn */ }
        }
      }
    } catch {
      if (this.live.get(threadId) === adapter) this.routes.set(threadId, {status: 'interrupted', reason: 'adapter event stream interrupted'});
    }
  }
  close() {
    const adapters = [...this.live.values()]; this.live.clear();
    for (const adapter of adapters) adapter.close?.();
  }
}
