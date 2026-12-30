import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {FakeElement, createDocument} = require('./fixtures/mini-dom.cjs');

const source = fs.readFileSync(
  path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../ui/injections/laolao-context-compact.js'),
  'utf8',
);

Object.defineProperty(FakeElement.prototype, 'innerHTML', {
  configurable: true,
  set(html) {
    this.replaceChildren();
    const stack = [this];
    for (const [, close, tag, attrs, selfClose, text] of String(html).matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g)) {
      const top = stack[stack.length - 1];
      if (text !== undefined) { top.append(text); continue; }
      if (close) { stack.pop(); continue; }
      const node = this.ownerDocument.createElement(tag);
      for (const [, name, dq, sq] of attrs.matchAll(/([^\s=/]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g)) {
        const value = dq ?? sq ?? '';
        if (name === 'class') node.className = value;
        else if (name.startsWith('data-')) node.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
        else node.setAttribute(name, value);
      }
      top.append(node);
      if (!selfClose) stack.push(node);
    }
  },
});
FakeElement.prototype.contains = function contains(node) {
  for (let n = node; n; n = n.parentElement) if (n === this) return true;
  return false;
};
Object.defineProperty(FakeElement.prototype, 'open', {
  configurable: true,
  get() { return this.attributes.has('open') || undefined; },
});

const flush = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return {promise, resolve, reject};
}

function boot({session = 'agent:main:s1', sessions = {}, gwRequest} = {}) {
  let now = 1_700_000_000_000;
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const document = createDocument();
  document.head = document.createElement('head');
  document.getElementById = (id) => document.body.querySelector(`#${id}`) || document.head.querySelector(`#${id}`);
  const el = (tag, cls, parent = document.body) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    parent.append(node);
    return node;
  };
  const composer = el('div', 'agent-chat__composer');
  el('div', 'agent-chat__composer-actions', composer);
  el('div', 'agent-chat__composer-meta', composer);
  const listeners = {};
  const store = new Map();
  const timers = [];
  let nextTimerId = 1;
  const h = {
    document,
    sessions,
    calls: [],
    advance(ms) { now += ms; },
    runTimers() {
      const batch = timers.splice(0);
      for (const item of batch) if (!item.cleared) item.fn();
    },
    el,
  };
  const defaultRpc = async (method, params) => {
    h.calls.push([method, params]);
    if (method === 'sessions.list') {
      return {sessions: Object.entries(h.sessions).map(([key, row]) => ({key, ...row})), defaults: {}};
    }
    return null;
  };
  const window = {
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    dispatchEvent(event) { (listeners[event.type] || []).forEach((fn) => fn(event)); },
    Pinkie: {domWatch: {poll(fn) { h.tick = fn; }}},
    __laolaoSidebar: {gwRequest: gwRequest || defaultRpc},
  };
  h.window = window;
  h.location = {search: `?session=${encodeURIComponent(session)}`, href: 'http://pinkie.test/chat'};
  vm.runInNewContext(source, {
    window,
    document,
    location: h.location,
    Date: FakeDate,
    URLSearchParams,
    URL,
    Event,
    CustomEvent,
    innerWidth: 1024,
    innerHeight: 768,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    setTimeout(fn, ms) {
      const item = {id: nextTimerId++, fn, ms, cleared: false};
      timers.push(item);
      return item.id;
    },
    clearTimeout(id) {
      const found = timers.find((item) => item.id === id);
      if (found) found.cleared = true;
    },
  });
  h.api = window.__laolaoContextCompact;
  h.emit = (event, payload) => (listeners['pinkie:gateway-event'] || []).forEach((fn) => fn({detail: {event, payload}}));
  h.count = (method) => h.calls.filter(([name]) => name === method).length;
  h.viewer = () => document.querySelector('.laolao-context-viewer');
  h.summary = () => h.viewer()?.querySelector('summary');
  h.panel = () => h.viewer()?.__lcvPanel;
  h.open = () => { h.viewer().setAttribute('open', ''); h.viewer().dispatch('toggle'); };
  return h;
}

test('per-request updates show immediately even when integer percent stays the same', async () => {
  const key = 'agent:main:s1';
  const h = boot({sessions: {[key]: {totalTokens: 121000, contextTokens: 1000000, hasActiveRun: true}}});
  await flush();
  assert.equal(h.viewer().classList.contains('is-live-tick'), false, 'initial load must not flash');
  assert.equal(h.summary().title, '121k / 1M（12.1%）');
  h.open();
  assert.equal(h.panel().querySelector('.lcv-amount').textContent, '121k / 1M');

  // Next model call in the same run adds 3k tokens: integer percent stays 12%, but title, aria, dataset, panel, and live tick all update.
  h.emit('session.message', {
    sessionKey: key,
    message: {role: 'assistant', usage: {input: 4000, cacheRead: 118000, cacheWrite: 2000, output: 300}},
    session: {contextTokens: 1000000, hasActiveRun: true},
  });
  assert.equal(h.api.currentUsage().used, 124000);
  assert.equal(h.api.currentUsage().percent, 12);
  assert.equal(h.summary().title, '124k / 1M（12.4%）');
  assert.match(h.summary().getAttribute('aria-label'), /124,000 \/ 1,000,000/);
  assert.equal(h.panel().querySelector('.lcv-amount').textContent, '124k / 1M');
  assert.equal(h.viewer().dataset.usage, `${key}:124000/1000000`);
  assert.equal(h.viewer().classList.contains('is-live-tick'), true);
});

test('suppressed tool-step sessions.changed updates mid-run meter immediately without regressing on stale snapshots', async () => {
  const key = 'agent:main:s1';
  const h = boot({sessions: {[key]: {totalTokens: 20000, contextTokens: 1000000, hasActiveRun: true}}});
  await flush();
  const initialCalls = h.count('sessions.list');

  h.emit('session.message', {
    sessionKey: key,
    message: {role: 'assistant', usage: {input: 124000}},
  });
  assert.equal(h.api.currentUsage().used, 124000);

  // Display-suppressed tool-call assistant message emits sessions.changed with fresh transcript usage.
  h.emit('sessions.changed', {
    sessionKey: key,
    phase: 'message',
    session: {totalTokens: 145000, totalTokensFresh: true, contextTokens: 1000000, hasActiveRun: true},
  });
  // Paired laolao:sessions-changed from the same WS frame must not trigger a redundant sessions.list.
  h.window.dispatchEvent(new Event('laolao:sessions-changed'));
  assert.equal(h.api.currentUsage().used, 145000);
  assert.equal(h.summary().title, '145k / 1M（14.5%）');
  assert.equal(h.count('sessions.list'), initialCalls);

  // A stale mid-run sessions.changed (e.g. toolResult write reading pre-run totalTokens) must not pull the meter back.
  h.emit('sessions.changed', {
    sessionKey: key,
    phase: 'message',
    session: {totalTokens: 20000, totalTokensFresh: true, contextTokens: 1000000, hasActiveRun: true},
  });
  assert.equal(h.api.currentUsage().used, 145000);

  // Another session's sessions.changed must not touch this meter or fire sessions.list.
  h.emit('sessions.changed', {
    sessionKey: 'agent:main:other',
    phase: 'message',
    session: {totalTokens: 900000, totalTokensFresh: true, contextTokens: 1000000, hasActiveRun: false},
  });
  h.window.dispatchEvent(new Event('laolao:sessions-changed'));
  await flush();
  assert.equal(h.api.currentUsage().used, 145000);
  assert.equal(h.count('sessions.list'), initialCalls);
});

test('late in-flight sessions.list never overwrites newer live usage or a newer fetch', async () => {
  const key = 'agent:main:s1';
  const queue = [];
  const calls = [];
  const h = boot({
    session: key,
    gwRequest: (method, params) => {
      calls.push([method, params]);
      const d = deferred();
      queue.push(d);
      return d.promise;
    },
  });
  assert.equal(queue.length, 1, 'boot starts first sessions.list');

  // While request #1 is still in flight, a real session.message arrives (without knowing contextTokens yet!).
  h.emit('session.message', {
    sessionKey: key,
    message: {role: 'assistant', usage: {input: 63000}},
  });
  // Request #2 should have been started to learn the limit, or #1 can backfill limit without wiping liveUsage.
  // Resolve #1 with a stale pre-run snapshot (totalTokens: 20000, hasActiveRun: false).
  queue[0].resolve({sessions: [{key, totalTokens: 20000, contextTokens: 200000, hasActiveRun: false}], defaults: {}});
  await flush();
  if (queue.length > 1) {
    queue[1].resolve({sessions: [{key, totalTokens: 20000, contextTokens: 200000, hasActiveRun: true}], defaults: {}});
    await flush();
  }
  assert.equal(h.api.currentUsage()?.used, 63000, 'late pre-event snapshot must never wipe liveUsage or drop to 20k');
  assert.equal(h.api.currentUsage()?.limit, 200000);

  // Now test two overlapping forced fetches: #A (slow, old 30k) then #B (fast, new 90k).
  const before = queue.length;
  h.emit('chat', {sessionKey: key, state: 'final', runId: 'r1'});
  const slowA = queue[before];
  assert.ok(slowA);
  h.emit('chat', {sessionKey: key, state: 'final', runId: 'r2'});
  const fastB = queue[before + 1];
  assert.ok(fastB, 'a newer forced refresh must not be silently dropped while an older request is in flight');

  fastB.resolve({sessions: [{key, totalTokens: 90000, contextTokens: 200000, hasActiveRun: false}], defaults: {}});
  await flush();
  assert.equal(h.api.currentUsage()?.used, 90000);

  // Now slow #A arrives late with stale 30k: it must be ignored completely.
  slowA.resolve({sessions: [{key, totalTokens: 30000, contextTokens: 200000, hasActiveRun: false}], defaults: {}});
  await flush();
  assert.equal(h.api.currentUsage()?.used, 90000);
});

test('missing upstream usage never fabricates an estimate and polls faster while a run is active', async () => {
  const key = 'agent:main:s1';
  const h = boot({sessions: {[key]: {totalTokens: null, contextTokens: 200000, hasActiveRun: true}}});
  await flush();
  assert.equal(h.api.currentUsage(), null);
  assert.equal(h.viewer().querySelector('.laolao-context-viewer__percent').textContent, '—');

  // Assistant message with long text but no usage field must not invent a guessed token count.
  const callsBefore = h.count('sessions.list');
  h.emit('session.message', {
    sessionKey: key,
    message: {role: 'assistant', content: 'x'.repeat(20000)},
  });
  await flush();
  assert.equal(h.api.currentUsage(), null, 'must stay empty rather than estimating from text');
  assert.equal(h.count('sessions.list'), callsBefore + 1, 'checks real gateway usage when assistant usage is absent');

  // Active run polls again after >3s instead of waiting 15s.
  const afterAssistant = h.count('sessions.list');
  h.advance(3100);
  h.tick();
  await flush();
  assert.equal(h.count('sessions.list'), afterAssistant + 1, 'active run refreshes within ~3s');

  // Once idle, 3.1s stays cached until 15s.
  h.sessions[key] = {totalTokens: 50000, contextTokens: 200000, hasActiveRun: false};
  h.advance(3100);
  h.tick();
  await flush();
  assert.equal(h.api.currentUsage().used, 50000);
  const idleCount = h.count('sessions.list');
  h.advance(3100);
  h.tick();
  await flush();
  assert.equal(h.count('sessions.list'), idleCount, 'idle session keeps 15s throttle');
});

test('chat terminal applies final usage immediately and session switch A -> B -> A drops stale in-flight fetches', async () => {
  const keyA = 'agent:main:a';
  const keyB = 'agent:main:b';
  const queue = [];
  const h = boot({
    session: keyA,
    gwRequest: (method, params) => {
      const d = deferred();
      queue.push({method, params, ...d});
      return d.promise;
    },
  });
  const firstA = queue[0];
  // Switch A -> B -> A while firstA is still in flight.
  h.location.search = `?session=${encodeURIComponent(keyB)}`;
  h.tick();
  h.location.search = `?session=${encodeURIComponent(keyA)}`;
  h.tick();
  const secondA = queue[queue.length - 1];
  assert.notEqual(secondA, firstA);
  secondA.resolve({sessions: [{key: keyA, totalTokens: 70000, contextTokens: 200000, hasActiveRun: true}], defaults: {}});
  await flush();
  assert.equal(h.api.currentUsage()?.used, 70000);
  // Old firstA resolves late with 10k: must be discarded.
  firstA.resolve({sessions: [{key: keyA, totalTokens: 10000, contextTokens: 200000, hasActiveRun: false}], defaults: {}});
  await flush();
  assert.equal(h.api.currentUsage()?.used, 70000);

  // chat final carries final message usage: updates synchronously before sessions.list returns.
  const beforeFinal = queue.length;
  h.emit('chat', {
    sessionKey: keyA,
    state: 'final',
    runId: 'r9',
    message: {role: 'assistant', usage: {input: 82000}},
  });
  h.window.dispatchEvent(new Event('laolao:sessions-changed'));
  assert.equal(h.api.currentUsage()?.used, 82000);
  assert.equal(queue.length, beforeFinal + 1, 'paired laolao:sessions-changed is deduplicated');
  queue[beforeFinal].resolve({sessions: [{key: keyA, totalTokens: 83000, contextTokens: 200000, hasActiveRun: false}], defaults: {}});
  await flush();
  assert.equal(h.api.currentUsage()?.used, 83000, 'post-final sessions.list reconciles persisted truth cleanly');
});

test('stale post-run sessions.changed never reverts live usage back to pre-run tokens, reconciles via retry, and honors real compaction', async () => {
  const key = 'agent:main:s1';
  const h = boot({sessions: {[key]: {totalTokens: 20000, contextTokens: 1000000, hasActiveRun: true, compactionCount: 0}}});
  await flush();
  assert.equal(h.api.currentUsage()?.used, 20000);

  // Mid-run step brings usage up to 65k.
  h.emit('session.message', {
    sessionKey: key,
    message: {role: 'assistant', usage: {input: 65000}},
    session: {contextTokens: 1000000, hasActiveRun: true, compactionCount: 0},
  });
  assert.equal(h.api.currentUsage()?.used, 65000);

  // Terminal lifecycle broadcasts sessions.changed BEFORE updateSessionStoreAfterAgentRun finishes writing disk:
  // totalTokens is still the stale pre-run 20k and hasActiveRun flips to false.
  h.emit('sessions.changed', {
    sessionKey: key,
    phase: 'end',
    session: {totalTokens: 20000, totalTokensFresh: true, contextTokens: 1000000, hasActiveRun: false, compactionCount: 0},
  });
  assert.equal(h.api.currentUsage()?.used, 65000, 'stale pre-write terminal snapshot must not regress ring to 20k');

  // Even an immediate sessions.list still seeing stale 20k before disk write completes must hold 65k.
  const beforeRetry = h.count('sessions.list');
  h.sessions[key] = {totalTokens: 20000, totalTokensFresh: true, contextTokens: 1000000, hasActiveRun: false, compactionCount: 0};
  h.runTimers();
  await flush();
  assert.ok(h.count('sessions.list') > beforeRetry, 'stale post-run snapshot schedules reconcile refresh');
  assert.equal(h.api.currentUsage()?.used, 65000);

  // Once the store write finishes with 67k, follow-up refresh reconciles cleanly.
  h.sessions[key] = {totalTokens: 67000, totalTokensFresh: true, contextTokens: 1000000, hasActiveRun: false, compactionCount: 0};
  h.advance(3100);
  h.tick();
  await flush();
  assert.equal(h.api.currentUsage()?.used, 67000);

  // Next run reaches 180k then genuinely compacts to 18k (compactionCount 0 -> 1): must drop immediately.
  h.emit('session.message', {
    sessionKey: key,
    message: {role: 'assistant', usage: {input: 180000}},
    session: {contextTokens: 1000000, hasActiveRun: true, compactionCount: 0},
  });
  assert.equal(h.api.currentUsage()?.used, 180000);
  h.emit('sessions.changed', {
    sessionKey: key,
    phase: 'end',
    session: {totalTokens: 18000, totalTokensFresh: true, contextTokens: 1000000, hasActiveRun: false, compactionCount: 1},
  });
  assert.equal(h.api.currentUsage()?.used, 18000, 'real compaction must immediately lower ring count');
});

test('currentSessionKey falls back to native chat pane when URL and sidebar active item are absent, and reacts to session/gateway events', async () => {
  const key = 'agent:main:native-pane';
  const h = boot({session: '', sessions: {[key]: {totalTokens: 42000, contextTokens: 1000000, hasActiveRun: false}}});
  h.location.search = '';
  const pane = h.el('openclaw-chat-pane');
  pane.state = {sessionKey: key};

  assert.equal(h.api.currentSessionKey(), key);
  const before = h.count('sessions.list');
  h.window.dispatchEvent(new CustomEvent('pinkie:session-selected', {detail: {sessionKey: key}}));
  await flush();
  assert.equal(h.count('sessions.list'), before + 1);
  assert.equal(h.api.currentUsage()?.used, 42000);

  // Live event now matches instead of being silently dropped.
  h.emit('session.message', {
    sessionKey: key,
    message: {role: 'assistant', usage: {input: 55000}},
  });
  assert.equal(h.api.currentUsage()?.used, 55000);

  // Gateway ready triggers an immediate refresh even within idle throttle.
  const beforeReady = h.count('sessions.list');
  h.window.dispatchEvent(new Event('pinkie:sidebar-gateway-ready'));
  await flush();
  assert.equal(h.count('sessions.list'), beforeReady + 1);
});

test('switching can share the picker snapshot, but reselecting reads fresh usage', async () => {
  const key = 'agent:main:second';
  const h = boot({sessions: {[key]: {totalTokens: 900, contextTokens: 10000}}});
  await flush();
  vm.runInNewContext(fs.readFileSync(new URL('../ui/injections/laolao-session-display.js', import.meta.url), 'utf8'), {window: h.window});
  const before = h.count('sessions.list');
  h.location.search = '?session=' + encodeURIComponent(key);
  const select = () => h.window.dispatchEvent(new CustomEvent('pinkie:session-selected', {detail: {sessionKey: key}}));
  const picker = h.window.Pinkie.sessionDisplay(h.window.__laolaoSidebar.gwRequest, key, 'picker');
  select();
  await picker;
  await flush();
  assert.equal(h.count('sessions.list'), before + 1);
  assert.equal(h.api.currentUsage()?.used, 900);
  h.sessions[key].totalTokens = 1200;
  select();
  await flush();
  assert.equal(h.count('sessions.list'), before + 2);
  assert.equal(h.api.currentUsage()?.used, 1200);
});
