// Persistent engine routing/projection storage. A missing entry is a legacy T3 thread.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {ClaudeAdapter} from './adapters/claude.mjs';
import {CodexAdapter} from './adapters/codex.mjs';
import {AntigravityAdapter} from './adapters/antigravity.mjs';
import {EngineHistory, visibleEngineUserText} from './engine-history.mjs';
import {createThreadEventStore} from './thread-events.mjs';
import {sanitizeHistoryText} from './feedback-sanitize.mjs';

export class EngineRoutes {
  constructor(file) { this.file = file; this.transient = new Map(); }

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
    return Object.hasOwn(data, threadId) ? {...data[threadId], ...this.transient.get(threadId)} : null;
  }

  remove(threadId) {
    const data = this.all();
    if (!Object.hasOwn(data, threadId)) return;
    delete data[threadId];
    const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(temporary, JSON.stringify(data, null, 2), {encoding: 'utf8', mode: 0o600, flag: 'wx'}); fs.renameSync(temporary, this.file); }
    finally { try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    this.transient.delete(threadId);
  }

  set(threadId, patch) {
    if (typeof threadId !== 'string' || !threadId || ['__proto__', 'constructor', 'prototype'].includes(threadId)) throw new TypeError('invalid thread ID');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('invalid route');
    const data = this.all();
    const next = {...(Object.hasOwn(data, threadId) ? data[threadId] : {}), ...patch};
    const {items, queued, ...durable} = next;
    const transient = {...this.transient.get(threadId)};
    if (Object.hasOwn(patch, 'items')) transient.items = items;
    if (Object.hasOwn(patch, 'queued')) transient.queued = queued;
    this.transient.set(threadId, transient);
    // Do not migrate or discard projections written by an older draft. New projections stay in memory.
    const previous = data[threadId];
    if (previous && Object.hasOwn(previous, 'items')) durable.items = previous.items;
    if (previous && Object.hasOwn(previous, 'queued')) durable.queued = previous.queued;
    data[threadId] = durable;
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
export function selectEngineRoute(instance, {level = 'full-access', plan = false, worktree = false, attachments = [], modelOptions = null, environment = process.env} = {}) {
  const {id, driver, saved} = instance || {};
  if (driver === 'antigravity' && (level !== 'full-access' || plan))
    throw new Error('Antigravity \u76ee\u524d\u53ea\u80fd\u5168\u653e\u624b\u8fd0\u884c\uff0c\u4f60\u9009\u7684\u9650\u5236\u5b83\u505a\u4e0d\u5230');
  const legacy = reason => ({legacy: true, reason});
  if (worktree) return legacy('worktree unsupported');
  if (Array.isArray(attachments) && attachments.length) return legacy('attachments require T3');
  if (modelOptions && typeof modelOptions === 'object' && Object.keys(modelOptions).length) return legacy('model options require T3');
  if (driver === 'antigravity') return legacy('instance login managed by T3');
  if (!['claudeAgent', 'codex'].includes(driver)) return legacy('unsupported driver');
  if (['claudeAgent-pinkie', 'codex-pinkie', 'opencode-pinkie'].includes(id)) return legacy('relay authentication requires T3');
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
      const purpose = item.pinkieStatus ?? item.input?.pinkieStatus;
      if (typeof purpose === 'string' && purpose.length <= 120) projected.pinkieStatus = purpose;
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
    model: route.model || '', level: route.level || '', plan: route.plan === true, branch: null, worktree: null, archived: route.archived === true, pinned: route.pinned === true, createdAt: null, updatedAt: null},
    status, activeRunId: live ? route.turnId || null : null, runId: route.turnId || null, runStartedAt: null, runCompletedAt: null,
    items: route.items || [], pending: route.pending || [], changes: route.changes || [], turnCount: route.turnCount || 0,
    error: route.failure ? {text: route.reason || '', failureClass: route.failure.class, resetAt: route.failure.resetAt || null} : null};
}


export class AdapterRoutes {
  constructor({routes, resolve, legacyStart, makeAdapter, logger, history, events = createThreadEventStore(), select = selectEngineRoute} = {}) {
    Object.assign(this, {routes, resolve, legacyStart, logger, select});
    this.makeAdapter = makeAdapter || ((options, provider) => provider === 'claudeAgent' ? new ClaudeAdapter(options)
      : provider === 'codex' ? new CodexAdapter(options) : new AntigravityAdapter(options));
    this.events = events;
    this.history = history || new EngineHistory(path.join(path.dirname(routes.file), 'threads'), {events});
    this.history.cleanup();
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
      title: sanitizeHistoryText(visibleEngineUserText(request.title || request.historyText || request.text || '')).split(/\r?\n/)[0].slice(0, 80), status: 'starting', items: [], pending: [], queued: [], turnCount: 0};
    this.routes.set(threadId, route);
    const adapter = this.makeAdapter({env: selected.env}, selected.provider);
    this.live.set(threadId, adapter); this.consume(threadId, adapter);
    try {
      const started = await adapter.ensureThread({threadId, policy: this.policy(route), model: route.model});
      if (!started?.providerThreadId) throw new Error('provider did not return a session id');
      this.routes.set(threadId, {providerThreadId: started.providerThreadId, status: 'idle'});
      const summary = await this.send({threadId, text: request.text, from: request.from, historyText: request.historyText});
      return {threadId, summary};
    } catch (error) {
      this.routes.set(threadId, {status: 'failed', reason: 'adapter start failed'});
      throw error;
    }
  }
  thread(threadId) {
    const route = this.routes.get(threadId);
    if (!route || route.legacy) throw new Error('not an adapter thread');
    if (!route.items) route.items = this.history.read(threadId).map((row, index) => ({id: `history-${index}`, kind: row.kind === 'user' ? 'you' : 'reply', text: row.text}));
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
      this.routes.set(threadId, {...(route.handoffPending && route.previousRoute ? route.previousRoute : {}), handoffPending: false, previousRoute: null, status: 'interrupted', reason, pending: [],
        items: [...(route.items || []), {id: crypto.randomUUID(), kind: 'note', text: reason}]});
      throw new Error('\u5916\u90e8\u5f15\u64ce\u65e0\u6cd5\u6062\u590d\u4f1a\u8bdd\uff0c\u5df2\u4e2d\u65ad');
    }
    this.live.set(threadId, adapter); this.consume(threadId, adapter);
    return adapter;
  }
  async send({threadId, text, mode = 'queue', from = 'user', historyText = text} = {}) {
    if (!String(text || '').trim()) throw new Error('empty message');
    const adapter = await this.adapter(threadId), route = this.routes.get(threadId);
    if (['starting', 'running'].includes(route.status)) {
      if (mode === 'steer' && route.turnId && typeof adapter.steerTurn === 'function') {
        await adapter.steerTurn({threadId, turnId: route.turnId, input: text});
        if (from === 'user') this.history.append(threadId, 'user', String(historyText));
        return this.thread(threadId);
      }
      if (mode === 'queue') {
        this.routes.set(threadId, {queued: [...(route.queued || []), {text: String(text), from, historyText}]});
        return this.thread(threadId);
      }
      throw new Error('adapter turn still running');
    }
    const turnId = crypto.randomUUID();
    const priorItems = route.items || this.history.read(threadId).map((row, index) => ({id: `history-${index}`, kind: row.kind === 'user' ? 'you' : 'reply', text: row.text}));
    this.routes.set(threadId, {turnId, status: 'starting', failure: null, reason: '', pending: [], turnCount: (route.turnCount || 0) + 1,
      items: [...priorItems, {id: crypto.randomUUID(), kind: 'you', text: visibleEngineUserText(from === 'user' ? historyText : text)}]});
    try {
      let input = String(text);
      if (route.handoffPending) {
        const rows = this.history.read(threadId);
        if (!rows.length) throw new Error('\u5386\u53f2\u7f3a\u5931\uff0c\u65e0\u6cd5\u4ea4\u63a5');
        const first = rows.find(row => row.kind === 'user');
        const firstLine = first ? `${first.kind}: ${first.text.slice(0, 3000)}` : '';
        let budget = 16000 - firstLine.length, recent = [];
        for (const row of rows.slice(-12).filter(row => row !== first).reverse()) {
          const line = `${row.kind}: ${row.text.slice(0, 3000)}`;
          if (budget <= 1) break;
          recent.unshift(line.slice(0, budget - 1)); budget -= Math.min(line.length + 1, budget);
        }
        const excerpt = [firstLine, ...recent].filter(Boolean).join('\n');
        input = `\u3010\u63a5\u624b\u524d\u6458\u5f55\u3011\n${excerpt}\n\u3010\u65b0\u6d88\u606f\u3011\n${input}`;
      }
      if (from === 'user') this.history.append(threadId, 'user', String(historyText));
      await adapter.startTurn({threadId, turnId, input, policy: this.policy(route), model: route.model});
      if (this.routes.get(threadId).status === 'starting') this.routes.set(threadId, {status: 'running'});
    } catch (error) {
      if (route.handoffPending && route.previousRoute) {
        adapter.close?.(); this.live.delete(threadId);
        this.routes.set(threadId, {...route.previousRoute, previousRoute: null, handoffPending: false, status: 'interrupted', reason: '\u4ea4\u63a5\u5931\u8d25\uff0c\u539f\u4f1a\u8bdd\u5df2\u4fdd\u7559'});
      } else this.routes.set(threadId, {status: 'failed', failure: {class: 'unknown'}, reason: 'adapter turn failed'});
      throw error;
    }
    return this.thread(threadId);
  }
  async configure({threadId, engine, model, level, plan} = {}) {
    const route = this.routes.get(threadId);
    if (!route || route.legacy) throw new Error('not an adapter thread');
    if (route.handoffPending || ['starting', 'running'].includes(route.status)) throw new Error('\u8bf7\u5148\u5b8c\u6210\u6216\u505c\u6b62\u5f53\u524d\u4efb\u52a1');
    const target = engine || route.engine;
    const nextLevel = level || route.level, nextPlan = typeof plan === 'boolean' ? plan : route.plan;
    const selected = this.select(await this.resolve(target), {level: nextLevel, plan: nextPlan});
    if (!selected.legacy && target === route.engine && selected.provider === route.provider &&
        (selected.env?.CODEX_HOME || selected.env?.CLAUDE_CONFIG_DIR) === route.accountPath) {
      this.routes.set(threadId, {model: model || route.model, level: nextLevel, plan: nextPlan});
      return this.thread(threadId);
    }
    const interrupt = reason => { this.routes.set(threadId, {status: 'interrupted', reason}); throw new Error(reason); };
    if (!this.history.read(threadId).some(row => row.kind === 'user')) interrupt('\u5386\u53f2\u7f3a\u5931\uff0c\u65e0\u6cd5\u4ea4\u63a5\uff0c\u539f\u4f1a\u8bdd\u5df2\u4fdd\u7559');
    if (selected.legacy) interrupt('\u65b0\u5f15\u64ce\u65e0\u6cd5\u63a5\u624b\uff0c\u539f\u4f1a\u8bdd\u5df2\u4fdd\u7559');
    const replacement = this.makeAdapter({env: selected.env}, selected.provider);
    let started;
    try { started = await replacement.ensureThread({threadId, policy: this.policy({...route, level: nextLevel, plan: nextPlan}), model: model || route.model});
      if (!started?.providerThreadId) throw new Error('missing provider session');
    } catch { replacement.close?.(); interrupt('\u4ea4\u63a5\u5931\u8d25\uff0c\u539f\u4f1a\u8bdd\u5df2\u4fdd\u7559'); }
    const old = this.live.get(threadId);
    const {items, queued, ...previousRoute} = route;
    this.routes.set(threadId, {previousRoute, engine: target, provider: selected.provider, accountPath: selected.env.CODEX_HOME || selected.env.CLAUDE_CONFIG_DIR,
      providerThreadId: started.providerThreadId, model: model || route.model, level: nextLevel, plan: nextPlan, status: 'idle', handoffPending: true});
    this.live.set(threadId, replacement); this.consume(threadId, replacement); old?.close?.();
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
  async remove(threadId) {
    const route = this.routes.get(threadId);
    if (!route || route.legacy) throw new Error('not an adapter thread');
    await this.stop(threadId);
    const adapter = this.live.get(threadId); this.live.delete(threadId); adapter?.close?.();
    this.history.remove(threadId);
    this.routes.remove(threadId);
    return {ok: true};
  }
  organize(threadId, action) {
    const patch = {pin: {pinned: true}, unpin: {pinned: false}, archive: {archived: true}, unarchive: {archived: false}}[action];
    if (!patch) throw new Error('unknown action');
    this.routes.set(threadId, patch); return {ok: true};
  }
  async stop(threadId) {
    const route = this.routes.get(threadId);
    if (!route || route.legacy) throw new Error('not an adapter thread');
    const adapter = this.live.get(threadId);
    this.routes.set(threadId, {status: 'interrupted', pending: [], queued: []});
    if (adapter && route.turnId && ['starting', 'running'].includes(route.status)) await adapter.interruptTurn({threadId, turnId: route.turnId});
    if (route.handoffPending && route.previousRoute) {
      this.live.delete(threadId); adapter?.close?.();
      this.routes.set(threadId, {...route.previousRoute, previousRoute: null, handoffPending: false, status: 'interrupted', pending: [], queued: [], reason: '\u4ea4\u63a5\u5df2\u505c\u6b62\uff0c\u539f\u4f1a\u8bdd\u5df2\u4fdd\u7559'});
    }
    return this.thread(threadId);
  }
  async consume(threadId, adapter) {
    try {
      for await (const event of adapter.events()) {
        if (this.live.get(threadId) !== adapter) break;
        const route = this.routes.get(threadId);
        if (!route || route.legacy || event.turnId && route.turnId && event.turnId !== route.turnId) continue;
        if (route.status === 'interrupted' && event.kind === 'turn.terminal' && event.status !== 'interrupted') continue;
        if (route.handoffPending && route.previousRoute && event.kind === 'turn.terminal' && event.status !== 'completed') {
          const reason = '\u4ea4\u63a5\u5931\u8d25\uff0c\u539f\u4f1a\u8bdd\u5df2\u4fdd\u7559';
          this.routes.set(threadId, {...route.previousRoute, previousRoute: null, handoffPending: false, status: 'interrupted', reason, pending: [], queued: []});
          this.live.delete(threadId); adapter.close?.(); break;
        }
        const next = projectAdapterEvent(route, event);
        if (route.handoffPending && event.kind === 'turn.terminal' && event.status === 'completed') {
          next.handoffPending = false; next.previousRoute = null;
        }
        this.routes.set(threadId, next);
        if (event.kind === 'turn.terminal' && event.status === 'completed' && next.status === 'completed') {
          const final = next.items.filter(item => item.kind === 'reply' && item.turnId === route.turnId).at(-1);
          if (final?.text) this.history.append(threadId, 'assistant_final', final.text);
        }
        if (event.kind === 'turn.terminal' && event.status === 'completed' && next.status === 'completed' && next.queued?.length) {
          const [message, ...queued] = next.queued;
          this.routes.set(threadId, {queued});
          try { await this.send({threadId, ...(typeof message === 'string' ? {text: message} : message)}); } catch { /* state records the failed queued turn */ }
        }
      }
    } catch {
      if (this.live.get(threadId) === adapter) {
        const route = this.routes.get(threadId);
        this.routes.set(threadId, {...(route?.handoffPending && route.previousRoute ? route.previousRoute : {}),
          previousRoute: null, handoffPending: false, status: 'interrupted', reason: '\u4e8b\u4ef6\u4e2d\u65ad\uff0c\u539f\u4f1a\u8bdd\u5df2\u4fdd\u7559'});
        this.live.delete(threadId); adapter.close?.();
      }
    }
  }
  close() {
    const adapters = [...this.live.values()]; this.live.clear();
    for (const adapter of adapters) adapter.close?.();
  }
}
