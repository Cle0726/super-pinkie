// K8-1 30-second disconnect/reconnect end-to-end test (briefs/cle-core-1120/METRE-NEXT.md K8-1).
// Covers real backend (thread-events, thread-lifecycle, pending-requests, session-replacement,
// thread-runtime, metre-board) + real frontend (laolao-thread-events.js, laolao-metre-board.js,
// laolao-metre-board-data.js) over an isolated loopback mock gateway (port 0, never 18789).
//
// Asserts:
//   1. Real >= 30s wall-clock disconnect and reconnect without losing cursor or crashing.
//   2. Strictly contiguous event sequences across pre-disconnect, offline replay, and post-reconnect live events.
//   3. All events emitted during the 30s outage are replayed via afterSequence delta (and snapshot when evicted).
//   4. All three session_replaced causes (compaction, midnight_rollover, new_session) render frontend
//      explanations matching the backend events 1-to-1, with no brand words added.
//   5. Real browser (Playwright) verification follows the repository's browser test pattern (skips cleanly
//      only when Playwright is unavailable locally; runs on CI).
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {createThreadEventStore} from '../services/mode-architecture/thread-events.mjs';
import {createThreadLifecycleTracker} from '../services/mode-architecture/thread-lifecycle.mjs';
import {createPendingRequestStore} from '../services/mode-architecture/pending-requests.mjs';
import {registerThreadRuntime} from '../services/mode-architecture/thread-runtime.mjs';
import {registerMetreBoard} from '../services/mode-architecture/metre-board.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {waitFirstFrame} from './helpers/browser-first-frame.mjs';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const injPath = (name) => path.join(REPO, 'ui/injections', name);
const readInj = (name) => fs.readFileSync(injPath(name), 'utf8');

const PARENT = 'agent:metre:k8-reconnect-30s';
const WORKER = 'agent:project:pinkie-child:k8-worker';
const DISCONNECT_MS = 30_000;
const BRAND_RE = /\b(?:OpenClaw|Super\s*Pinkie|T3\s*Code|C\.le\.)\b|碧琪/i;

const REASON_EXPECT = {
  compaction: /压缩/,
  midnight_rollover: /午夜|跨天/,
  new_session: /新会话/,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, {timeoutMs = 8000, intervalMs = 25, label = 'condition'} = {}) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${label}`);
}

function makeTempRoot(t, prefix) {
  const base = process.env.PINKIE_TEST_TMPDIR || os.tmpdir();
  fs.mkdirSync(base, {recursive: true});
  const root = fs.mkdtempSync(path.join(base, prefix));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
}

/**
 * Isolated real backend + loopback HTTP mock gateway (never touches ~/.openclaw or 18789).
 * `replayMode`:
 *   - 'plugin-only': exposes pinkie.thread.events; rejects thread.events.replay with unknown method (tests fallback)
 *   - 'native-cle':  exposes C.le.#44 thread.events.replay AND pinkie.thread.events
 */
async function createIsolatedBackend(t, {maxItems = 128, replayMode = 'plugin-only'} = {}) {
  const root = makeTempRoot(t, 'pinkie-k8-1-e2e-');
  const events = createThreadEventStore({maxItems});
  const lifecycle = createThreadLifecycleTracker(events);
  const pending = createPendingRequestStore({threadEventStore: events});
  const hooks = new Map();
  const methods = new Map();
  let gatewayDown = false;
  let clientCallbacks = null;
  const rpcCalls = [];
  const liveFrames = [];

  const api = {
    on(name, fn) {
      if (!hooks.has(name)) hooks.set(name, []);
      hooks.get(name).push(fn);
    },
    registerGatewayMethod(name, fn) {
      methods.set(name, fn);
    },
    logger: {info() {}, warn() {}, error() {}},
  };

  const client = {
    start() { clientCallbacks?.onHelloOk?.(); },
    stop() {},
    request: async () => [],
  };

  const callRegistered = async (method, params) => {
    const fn = methods.get(method);
    if (!fn) return {ok: false, error: {code: 'UNKNOWN_METHOD', message: `unknown method: ${method}`}};
    let out = {ok: false, error: {code: 'NO_RESPONSE', message: 'handler did not respond'}};
    await fn({params: params || {}, respond: (ok, value, error) => { out = {ok, value, error}; }});
    return out;
  };

  const threadRuntime = registerThreadRuntime(api, {
    events,
    lifecycle,
    pending,
    access: {
      rpc: async (method, params) => {
        if (method === 'chat.history') return {messages: []};
        const res = await callRegistered(method, params);
        if (!res.ok) throw new Error(res.error?.message || 'rpc failed');
        return res.value;
      },
      sdk: async () => ({
        createOperatorApprovalsGatewayClient: async (opts) => {
          clientCallbacks = opts;
          return client;
        },
      }),
    },
    config: () => ({}),
    lock: {assertSessionAllowed() {}},
  });

  const lineageRecords = {
    [WORKER]: {
      parentKey: PARENT,
      title: '重连验证声部',
      mode: 'project',
      model: 'mock/model',
      createdAt: Date.now() - 5000,
      started: true,
      initiation: 'in_scope',
    },
  };
  const states = {[PARENT]: {cards: [], metreStarts: 1}, [WORKER]: {}};
  const busy = new Set([WORKER]);
  const lineage = {
    lineage: () => lineageRecords,
    state: (key) => states[key] || {},
    familyRows: async () => new Map([
      [PARENT, {key: PARENT, totalTokens: 4000, contextTokens: 128000}],
      [WORKER, {key: WORKER, totalTokens: 800, contextTokens: 128000}],
    ]),
    busy: (key) => busy.has(key),
    metreLimits: () => ({maxRunning: 8, requestCap: 24}),
    turns: new Map(),
    setPaused: () => ({ok: true}),
    access: {
      rpc: async (method, params) => {
        const res = await callRegistered(method, params);
        if (!res.ok) throw new Error(res.error?.message || 'rpc failed');
        return res.value;
      },
    },
  };

  const board = registerMetreBoard(api, {
    root: path.join(root, 'metre-board'),
    lineage,
    metreRoleCatalog: () => null,
    threadEvents: events,
  });

  // Start thread runtime gateway client.
  for (const fn of hooks.get('gateway_start') || []) await fn();

  // Mirror appended thread events to live subscribers only when gateway is online.
  let liveListener = null;
  const unsubEvents = events.subscribe(PARENT, (envelope) => {
    liveFrames.push({online: !gatewayDown, envelope});
    if (!gatewayDown && typeof liveListener === 'function') {
      liveListener({event: 'thread.event', payload: envelope});
    }
  });

  // Loopback HTTP mock gateway server (/rpc and /chat for browser tests).
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/chat') {
      res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
      res.end(`<!doctype html><html data-laolao-mode="metre"><head><meta charset="utf-8"></head><body style="margin:0">
<div class="shell" style="display:flex;height:100vh"><aside class="sidebar shell-nav" style="width:260px;flex:none"><div class="laolao-session-controls"></div></aside>
<main style="flex:1;display:flex;flex-direction:column"><div class="chat-thread" style="flex:1"><div data-pinkie-compaction="${PARENT}"></div></div><div class="agent-chat__input" style="height:90px"></div></main></div></body></html>`);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/rpc') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const {method, params} = JSON.parse(raw || '{}');
      rpcCalls.push({at: performance.now(), method, params, down: gatewayDown});
      if (gatewayDown) {
        res.writeHead(503, {'content-type': 'application/json'});
        res.end(JSON.stringify({ok: false, error: {code: 'OFFLINE', message: 'gateway disconnected'}}));
        return;
      }
      if (method === 'thread.events.replay') {
        if (replayMode === 'native-cle') {
          const threadId = String(params?.threadId || '').trim();
          const result = events.replayAfter(threadId, params?.afterSequence);
          res.writeHead(200, {'content-type': 'application/json'});
          res.end(JSON.stringify({
            ok: true,
            payload: {
              threadId,
              mode: result.mode,
              events: result.events,
              lastSequence: events.stats(threadId).lastSequence,
              synchronized: true,
            },
          }));
          return;
        }
        res.writeHead(404, {'content-type': 'application/json'});
        res.end(JSON.stringify({ok: false, error: {code: 'UNKNOWN_METHOD', message: 'unknown method: thread.events.replay'}}));
        return;
      }
      if (method === 'pinkie.metre.memory') {
        res.writeHead(200, {'content-type': 'application/json'});
        res.end(JSON.stringify({ok: true, payload: {ok: true, items: [], count: 0, known: 0, byCategory: {}}}));
        return;
      }
      if (method === 'pinkie.fs.stat') {
        res.writeHead(200, {'content-type': 'application/json'});
        res.end(JSON.stringify({ok: true, payload: {stats: []}}));
        return;
      }
      if (methods.has(method)) {
        const result = await callRegistered(method, params);
        res.writeHead(result.ok ? 200 : 503, {'content-type': 'application/json'});
        res.end(JSON.stringify(result.ok ? {ok: true, payload: result.value} : {ok: false, error: result.error}));
        return;
      }
      res.writeHead(404, {'content-type': 'application/json'});
      res.end(JSON.stringify({ok: false, error: {code: 'UNKNOWN_METHOD', message: `unknown method: ${method}`}}));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address();
  assert.notEqual(port, 18789, 'isolated mock gateway must never bind formal port 18789');

  const close = async () => {
    unsubEvents();
    for (const fn of hooks.get('gateway_stop') || []) fn();
    board.flush();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  };
  t.after(close);

  const fire = (name, event, ctx) => {
    for (const fn of hooks.get(name) || []) fn(event, ctx);
  };

  return {
    root,
    port,
    origin: `http://127.0.0.1:${port}`,
    events,
    lifecycle,
    pending,
    board,
    threadRuntime,
    busy,
    rpcCalls,
    liveFrames,
    fire,
    callRegistered,
    setLiveListener(fn) { liveListener = fn; },
    disconnect() {
      gatewayDown = true;
      clientCallbacks?.onClose?.();
    },
    reconnect() {
      gatewayDown = false;
      clientCallbacks?.onHelloOk?.();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Minimal real-DOM harness for running real ui/injections/*.js in Node without Playwright.
// ---------------------------------------------------------------------------------------------
function createDomHarness({sessionKey, origin}) {
  const timers = new Set();
  const winListeners = new Map();
  const docListeners = new Map();

  class FakeClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    _sync(str) { this.set = new Set(String(str || '').trim().split(/\s+/).filter(Boolean)); }
    add(...names) { for (const n of names) if (n) this.set.add(n); }
    remove(...names) { for (const n of names) this.set.delete(n); }
    toggle(name, force) {
      const on = force === undefined ? !this.set.has(name) : Boolean(force);
      if (on) this.set.add(name); else this.set.delete(name);
      return on;
    }
    contains(name) { return this.set.has(name); }
    toString() { return [...this.set].join(' '); }
  }

  class FakeElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = String(tagName || 'div').toUpperCase();
      this.attributes = new Map();
      this.dataset = new Proxy({}, {
        get: (_, prop) => this.attributes.get('data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())),
        set: (_, prop, val) => {
          this.attributes.set('data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), String(val));
          return true;
        },
        deleteProperty: (_, prop) => {
          this.attributes.delete('data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()));
          return true;
        },
      });
      this.classList = new FakeClassList(this);
      this.style = {setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; }};
      this.children = [];
      this.parentElement = null;
      this.hidden = false;
      this.disabled = false;
      this._text = '';
      this._html = '';
      this._listeners = new Map();
      this.scrollTop = 0;
      this.offsetTop = 0;
      this.offsetHeight = 24;
    }
    get id() { return this.attributes.get('id') || ''; }
    set id(v) { this.attributes.set('id', String(v)); }
    contains(element) {
      for (let n = element; n; n = n.parentElement) if (n === this) return true;
      return false;
    }
    get className() { return this.classList.toString(); }
    set className(v) { this.classList._sync(v); }
    get isConnected() {
      let cur = this;
      while (cur) { if (cur === document.documentElement) return true; cur = cur.parentElement; }
      return false;
    }
    get textContent() {
      if (this.children.length) return this.children.map((c) => c.textContent).join('');
      if (this._html) return this._html.replace(/<[^>]+>/g, '');
      return this._text;
    }
    set textContent(v) {
      this.children = [];
      this._html = '';
      this._text = String(v ?? '');
    }
    get innerHTML() { return this._html; }
    set innerHTML(html) {
      this.children = [];
      this._text = '';
      this._html = String(html ?? '');
      // Parse simple nested elements needed by laolao-metre-board.js / data.js / thread-events.js.
      parseSimpleHtmlInto(this, this._html);
    }
    setAttribute(name, value) {
      const k = String(name);
      const v = String(value);
      this.attributes.set(k, v);
      if (k === 'class') this.classList._sync(v);
      notifyAttrObservers(this, k);
    }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    hasAttribute(name) { return this.attributes.has(name); }
    removeAttribute(name) { this.attributes.delete(name); notifyAttrObservers(this, name); }
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === 'string') { this._text += n; continue; }
        if (!n) continue;
        if (n.parentElement) n.remove();
        n.parentElement = this;
        this.children.push(n);
      }
    }
    prepend(...nodes) {
      for (const n of [...nodes].reverse()) {
        if (!n || typeof n === 'string') continue;
        if (n.parentElement) n.remove();
        n.parentElement = this;
        this.children.unshift(n);
      }
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentElement = null;
      this.children = [];
      this._html = '';
      this._text = '';
      this.append(...nodes);
    }
    replaceWith(next) {
      if (!this.parentElement) return;
      const siblings = this.parentElement.children;
      const idx = siblings.indexOf(this);
      if (idx >= 0) {
        if (next.parentElement) next.remove();
        next.parentElement = this.parentElement;
        siblings[idx] = next;
        this.parentElement = null;
      }
    }
    remove() {
      if (!this.parentElement) return;
      const siblings = this.parentElement.children;
      const idx = siblings.indexOf(this);
      if (idx >= 0) siblings.splice(idx, 1);
      this.parentElement = null;
    }
    get lastChild() { return this.children.at(-1) || null; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    getBoundingClientRect() { return {left: 0, right: 260, top: 0, bottom: 900, width: 260, height: 900}; }
    focus() {}
    matches(selector) { return matchesSelector(this, selector); }
    closest(selector) {
      let cur = this;
      while (cur) { if (matchesSelector(cur, selector)) return cur; cur = cur.parentElement; }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matchesSelector(child, selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }

  function parseSimpleHtmlInto(parent, html) {
    // Lightweight parser for tag structure created by metre-board & thread-events (nested tags + attributes + text).
    const stack = [parent];
    const tokenRe = /<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    const voidTags = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'path', 'circle', 'rect']);
    let m;
    while ((m = tokenRe.exec(html)) !== null) {
      const cur = stack.at(-1);
      if (m[1]) {
        const closing = m[1].toUpperCase();
        for (let i = stack.length - 1; i > 0; i -= 1) {
          if (stack[i].tagName === closing) { stack.length = i; break; }
        }
      } else if (m[2]) {
        const tag = m[2];
        const attrs = m[3] || '';
        const selfClosing = /\/\s*$/.test(attrs) || voidTags.has(tag.toLowerCase());
        const el = new FakeElement(tag);
        const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
        let am;
        while ((am = attrRe.exec(attrs)) !== null) {
          const name = am[1];
          if (name === '/') continue;
          const val = am[2] ?? am[3] ?? '';
          if (name === 'class') el.classList._sync(val);
          else el.attributes.set(name, val);
        }
        el.parentElement = cur;
        cur.children.push(el);
        if (!selfClosing) stack.push(el);
      } else if (m[4]) {
        const text = m[4];
        if (cur === parent && cur.children.length === 0) cur._text += text;
        else if (cur !== parent) cur._text += text;
      }
    }
  }

  function matchesSimple(el, part) {
    let rest = part.trim();
    if (!rest) return false;
    const tagMatch = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(rest);
    if (tagMatch) {
      if (el.tagName !== tagMatch[1].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    const tokenRe = /#([a-zA-Z0-9_-]+)|\.([a-zA-Z0-9_-]+)|\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
    let m;
    let consumed = 0;
    while ((m = tokenRe.exec(rest)) !== null) {
      consumed += m[0].length;
      if (m[1]) { if (el.id !== m[1]) return false; }
      else if (m[2]) { if (!el.classList.contains(m[2])) return false; }
      else if (m[3]) {
        const attrVal = el.getAttribute(m[3]);
        if (attrVal === null) return false;
        const expected = m[4] ?? m[5] ?? m[6];
        if (expected !== undefined && attrVal !== expected) return false;
      }
    }
    return consumed === rest.length;
  }

  function matchesChain(el, selector) {
    const parts = selector.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return false;
    if (!matchesSimple(el, parts.at(-1))) return false;
    let cur = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i -= 1) {
      while (cur && !matchesSimple(cur, parts[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }

  function matchesSelector(el, selector) {
    return String(selector || '').split(',').some((s) => matchesChain(el, s));
  }

  const observers = [];
  function notifyAttrObservers(target, attrName) {
    for (const obs of observers) {
      if (obs.target === target && (!obs.filter || obs.filter.includes(attrName))) {
        queueMicrotask(() => obs.cb([{type: 'attributes', target, attributeName: attrName}]));
      }
    }
  }
  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; }
    observe(target, opts = {}) {
      this.target = target;
      this.filter = Array.isArray(opts.attributeFilter) ? opts.attributeFilter : null;
      observers.push(this);
    }
    disconnect() {
      const idx = observers.indexOf(this);
      if (idx >= 0) observers.splice(idx, 1);
    }
  }

  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const documentElement = new FakeElement('html');
  documentElement.setAttribute('data-laolao-mode', 'metre');
  const body = new FakeElement('body');
  documentElement.append(body);
  const shell = new FakeElement('div');
  shell.className = 'shell';
  const sidebar = new FakeElement('aside');
  sidebar.className = 'sidebar shell-nav';
  const controls = new FakeElement('div');
  controls.className = 'laolao-session-controls';
  sidebar.append(controls);
  const main = new FakeElement('main');
  const threadEl = new FakeElement('div');
  threadEl.className = 'chat-thread';
  const compactionSlot = new FakeElement('div');
  compactionSlot.setAttribute('data-pinkie-compaction', sessionKey);
  threadEl.append(compactionSlot);
  main.append(threadEl);
  shell.append(sidebar, main);
  body.append(shell);

  const document = {
    readyState: 'complete',
    documentElement,
    body,
    activeElement: null,
    createElement: (tag) => new FakeElement(tag),
    getElementById: (id) => documentElement.querySelector(`#${id}`),
    querySelector: (sel) => documentElement.querySelector(sel),
    querySelectorAll: (sel) => documentElement.querySelectorAll(sel),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of [...(docListeners.get(ev.type) || [])]) fn(ev);
      return true;
    },
  };

  const conn = {online: true, attempt: 0};
  const trackedSetTimeout = (fn, ms, ...args) => {
    const id = setTimeout(() => { timers.delete(id); fn(...args); }, ms, ...args);
    timers.add(id);
    return id;
  };
  const trackedClearTimeout = (id) => { timers.delete(id); clearTimeout(id); };

  const location = {href: `${origin}/chat?session=${encodeURIComponent(sessionKey)}`, search: `?session=${encodeURIComponent(sessionKey)}`};
  const window = {
    innerWidth: 1440,
    innerHeight: 900,
    location,
    document,
    Element: FakeElement,
    Event: FakeEvent,
    CustomEvent: FakeEvent,
    MutationObserver: FakeMutationObserver,
    matchMedia: () => ({matches: true}),
    localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
      return true;
    },
    __pinkieRunStatus: {get state() { return {key: sessionKey, status: {active: false}, conn: {...conn}}; }},
    __laolaoSidebar: {
      navigateSession() {},
      toast() {},
      gwRequest: async (method, params) => {
        const resp = await fetch(`${origin}/rpc`, {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({method, params}),
        });
        const bodyJson = await resp.json();
        if (!resp.ok || !bodyJson.ok) {
          throw new Error(bodyJson?.error?.message || `rpc ${method} failed (${resp.status})`);
        }
        return bodyJson.payload;
      },
    },
  };

  const sandbox = {
    window,
    globalThis: window,
    document,
    location,
    URL,
    URLSearchParams,
    Event: FakeEvent,
    CustomEvent: FakeEvent,
    Element: FakeElement,
    MutationObserver: FakeMutationObserver,
    localStorage: window.localStorage,
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    queueMicrotask,
    Promise,
    Date,
    Math,
    Number,
    String,
    Object,
    Array,
    Map,
    Set,
    JSON,
    RegExp,
    Error,
    TypeError,
    console,
  };
  vm.createContext(sandbox);

  const loadInjection = (filename) => {
    const filePath = injPath(filename);
    assert.ok(fs.existsSync(filePath), `missing injection file: ui/injections/${filename}`);
    vm.runInContext(fs.readFileSync(filePath, 'utf8'), sandbox, {filename: filePath});
  };

  const cleanup = () => {
    for (const id of timers) clearTimeout(id);
    timers.clear();
    observers.length = 0;
  };

  return {window, document, conn, loadInjection, cleanup};
}

function assertContiguousMatch(frontendEvents, backendEvents, label) {
  const plainFront = JSON.parse(JSON.stringify(frontendEvents));
  const plainBack = JSON.parse(JSON.stringify(backendEvents));
  const backendSeqs = plainBack.map((e) => e.sequence);
  const frontendSeqs = plainFront.map((e) => e.sequence);
  assert.ok(backendSeqs.length > 0, `${label}: backend must have events`);
  for (let i = 1; i < backendSeqs.length; i += 1) {
    assert.equal(backendSeqs[i], backendSeqs[i - 1] + 1, `${label}: backend sequences must be strictly contiguous (${backendSeqs.join(',')})`);
  }
  assert.deepEqual(frontendSeqs, backendSeqs, `${label}: frontend sequences must match backend sequences without gaps or duplicates`);
  assert.deepEqual(
    plainFront.map((e) => ({sequence: e.sequence, kind: e.kind, payload: e.payload})),
    plainBack.map((e) => ({sequence: e.sequence, kind: e.kind, payload: e.payload})),
    `${label}: frontend events must match backend events item-by-item`,
  );
}

function assertReplacementNoticesMatch(renderedNotices, backendReplacements, label) {
  assert.equal(renderedNotices.length, backendReplacements.length, `${label}: rendered count must match backend session_replaced count`);
  for (let i = 0; i < backendReplacements.length; i += 1) {
    const expected = backendReplacements[i];
    const actual = renderedNotices[i];
    assert.equal(Number(actual.seq), expected.sequence, `${label}[${i}]: sequence mismatch`);
    assert.equal(actual.reason, expected.payload.reason, `${label}[${i}]: reason mismatch`);
    assert.equal(actual.prevSession, expected.payload.previousSessionKey, `${label}[${i}]: previousSessionKey mismatch`);
    assert.equal(actual.newSession, expected.payload.newSessionKey, `${label}[${i}]: newSessionKey mismatch`);
    assert.ok(actual.text.trim().length > 0, `${label}[${i}]: displayed explanation must not be blank`);
    assert.match(actual.text, REASON_EXPECT[expected.payload.reason], `${label}[${i}]: explanation "${actual.text}" must match reason ${expected.payload.reason}`);
    assert.doesNotMatch(actual.text, BRAND_RE, `${label}[${i}]: UI explanation must not contain brand words: "${actual.text}"`);
  }
}

// =============================================================================================
// Test 1: Full 30-second disconnect & reconnect e2e (Node + real backend + real frontend)
// =============================================================================================
test('K8-1 e2e: >=30s disconnect & reconnect preserves contiguous sequences, replays all offline events, and matches all 3 session_replaced notices 1-to-1', {timeout: 90_000}, async (t) => {
  const backend = await createIsolatedBackend(t, {replayMode: 'plugin-only'});
  const dom = createDomHarness({sessionKey: PARENT, origin: backend.origin});
  t.after(dom.cleanup);

  // Wire live gateway frames from mock gateway to real frontend CustomEvent bus.
  backend.setLiveListener((frame) => {
    dom.window.dispatchEvent(new dom.window.CustomEvent('pinkie:gateway-event', {detail: frame}));
  });

  // Load real frontend injection scripts in the exact head order.
  dom.loadInjection('laolao-thread-events.js');
  dom.loadInjection('laolao-metre-board.js');
  dom.loadInjection('laolao-metre-board-data.js');

  assert.ok(dom.window.Pinkie?.threadEvents, 'real laolao-thread-events.js must expose window.Pinkie.threadEvents');

  // Open real Metre board and wait for initial live data.
  dom.window.__pinkieMetreBoard.open();
  await waitFor(
    () => dom.document.getElementById('pk-metre-board-pending')?.dataset.metreState === 'live'
      && dom.window.Pinkie.threadEvents.getState(PARENT).synchronized === true,
    {label: 'initial live board and thread-events sync'},
  );

  // Phase 1 (Online): emit real backend lifecycle + pending_request events before disconnect.
  backend.fire('before_agent_run', {}, {sessionKey: PARENT});
  backend.fire('after_tool_call', {toolName: 'ask_user', toolCallId: 'q-pre', params: {question: '断线前确认？'}}, {sessionKey: PARENT});
  backend.fire('message_received', {content: '好的'}, {sessionKey: PARENT});

  const preBackend = backend.events.replayAfter(PARENT, undefined).events;
  assert.equal(preBackend.length, 3, 'pre-disconnect should have 3 events (ask pending, waiting, ask resolved)');
  await waitFor(
    () => dom.window.Pinkie.threadEvents.getState(PARENT).events.length === preBackend.length,
    {label: 'pre-disconnect live events delivered to frontend'},
  );
  const cursorBeforeDisconnect = dom.window.Pinkie.threadEvents.getState(PARENT).cursor;
  assert.equal(cursorBeforeDisconnect, preBackend.at(-1).sequence);
  assertContiguousMatch(dom.window.Pinkie.threadEvents.getState(PARENT).events, preBackend, 'pre-disconnect');

  // Phase 2: Disconnect for a REAL >= 30 seconds wall-clock duration!
  const offlineStart = performance.now();
  backend.disconnect();
  dom.conn.online = false;
  dom.window.dispatchEvent(new dom.window.Event('pinkie:sidebar-gateway-lost'));
  dom.window.dispatchEvent(new dom.window.CustomEvent('pinkie:run-view', {detail: {}}));

  await waitFor(() => dom.window.__pinkieMetreBoardData.stale === true, {label: 'board enters stale state'});
  const offlineNotice = dom.document.querySelector('#pk-metre-board .pk-metre-board__notice')?.textContent || '';
  assert.match(offlineNotice, /断线/, 'board notice must indicate disconnected state');
  const offlineBoardText = dom.document.getElementById('pk-metre-board')?.textContent || '';
  assert.match(offlineBoardText, /断线前在奏/, 'running worker row must render as 断线前在奏 while offline');
  assert.equal((await backend.callRegistered('pinkie.thread.events', {threadId: PARENT})).ok, false, 'backend must fail closed while disconnected');

  // Emit backend events across the 30-second offline window (live frames are dropped while gateway is down!).
  // t + 4s: past frontend's 3s retry probe
  await sleep(4_000);
  assert.equal(dom.window.__pinkieMetreBoardData.stale, true, 'must remain stale after 3s retry probe while offline');
  backend.fire('before_agent_run', {}, {sessionKey: PARENT});
  backend.fire('after_tool_call', {toolName: 'ask_user', toolCallId: 'q-off', params: {question: '断线中提问？'}}, {sessionKey: PARENT});

  // t + 10s: Case 1 — compaction (plus duplicate compaction notification to verify dedupe!)
  await sleep(6_000);
  backend.fire('after_compaction', {
    previousSessionId: 'rec-0',
    sessionId: 'rec-1',
    compactedCount: 14,
    messageCount: 24,
  }, {sessionKey: PARENT, sessionId: 'rec-1'});
  backend.fire('session_end', {
    reason: 'compaction',
    sessionId: 'rec-0',
    nextSessionId: 'rec-1',
    sessionKey: PARENT,
    nextSessionKey: PARENT,
  }, {sessionKey: PARENT, sessionId: 'rec-0'});

  // t + 17s: Case 2 — midnight rollover (4am daily reset)
  await sleep(7_000);
  backend.fire('session_end', {
    reason: 'daily',
    sessionId: 'rec-1',
    nextSessionId: 'rec-2',
    sessionKey: PARENT,
    nextSessionKey: PARENT,
  }, {sessionKey: PARENT, sessionId: 'rec-1'});

  // t + 24s: past frontend's 20s watchdog retry; Case 3 — user started new session
  await sleep(7_000);
  assert.equal(dom.window.__pinkieMetreBoardData.stale, true, 'must remain stale after 20s watchdog retry while offline');
  backend.fire('session_end', {
    reason: 'new',
    sessionId: 'rec-2',
    nextSessionId: 'rec-3',
    sessionKey: PARENT,
    nextSessionKey: PARENT,
  }, {sessionKey: PARENT, sessionId: 'rec-2'});
  backend.fire('message_received', {content: '断线期间已答'}, {sessionKey: PARENT});
  backend.fire('agent_end', {success: false, error: 'interrupted by user'}, {sessionKey: PARENT});

  // Verify frontend has NOT received offline events while disconnected.
  assert.equal(dom.window.Pinkie.threadEvents.getState(PARENT).cursor, cursorBeforeDisconnect, 'frontend cursor must not advance while offline');

  // Hold disconnect until a FULL 30 seconds have genuinely elapsed.
  const remainingMs = DISCONNECT_MS + 100 - (performance.now() - offlineStart);
  if (remainingMs > 0) await sleep(remainingMs);
  const offlineElapsedMs = performance.now() - offlineStart;
  assert.ok(offlineElapsedMs >= DISCONNECT_MS, `disconnect duration must be >= 30000ms, got ${Math.round(offlineElapsedMs)}ms`);

  // Phase 3: Reconnect after >= 30s and verify full replay + 1-to-1 consistency.
  const callsBeforeReconnect = backend.rpcCalls.length;
  backend.reconnect();
  dom.conn.online = true;
  dom.window.dispatchEvent(new dom.window.Event('pinkie:sidebar-gateway-ready'));
  dom.window.dispatchEvent(new dom.window.CustomEvent('pinkie:run-view', {detail: {}}));

  const backendAfterOffline = backend.events.replayAfter(PARENT, undefined).events;
  const backendReplacements = backendAfterOffline.filter((e) => e.kind === 'session_replaced');
  assert.deepEqual(
    backendReplacements.map((e) => e.payload),
    [
      {reason: 'compaction', previousSessionKey: 'rec-0', newSessionKey: 'rec-1'},
      {reason: 'midnight_rollover', previousSessionKey: 'rec-1', newSessionKey: 'rec-2'},
      {reason: 'new_session', previousSessionKey: 'rec-2', newSessionKey: 'rec-3'},
    ],
    'backend must contain all 3 deduplicated session_replaced events',
  );

  await waitFor(() => {
    const st = dom.window.Pinkie.threadEvents.getState(PARENT);
    return st.synchronized === true
      && st.events.length === backendAfterOffline.length
      && dom.window.__pinkieMetreBoardData.stale === false
      && dom.document.querySelectorAll('#pk-metre-board-timeline li[data-event-kind="session_replaced"]').length === backendReplacements.length;
  }, {timeoutMs: 10_000, label: 'reconnect replay & board recovery'});

  // Verify reconnect replay used the exact pre-disconnect afterSequence cursor (delta mode).
  const reconnectReplayCalls = backend.rpcCalls
    .slice(callsBeforeReconnect)
    .filter((c) => !c.down && (c.method === 'pinkie.thread.events' || c.method === 'thread.events.replay'));
  assert.ok(
    reconnectReplayCalls.some((c) => c.params?.threadId === PARENT && c.params?.afterSequence === cursorBeforeDisconnect),
    `expected reconnect replay with afterSequence=${cursorBeforeDisconnect}, got ${JSON.stringify(reconnectReplayCalls)}`,
  );
  const frontendState = dom.window.Pinkie.threadEvents.getState(PARENT);
  assert.equal(frontendState.lastMode, 'delta', 'in-window 30s reconnect must replay delta events');
  assert.equal(frontendState.cursor, backendAfterOffline.at(-1).sequence);
  assertContiguousMatch(frontendState.events, backendAfterOffline, 'post-30s-reconnect');

  // Verify chat notices match backend session_replaced events 1-to-1.
  const chatNotices = dom.document.querySelectorAll('.pk-thread-notice[data-replace-reason]').map((node) => ({
    seq: node.dataset.threadSeq,
    reason: node.dataset.replaceReason,
    prevSession: node.dataset.prevSession,
    newSession: node.dataset.newSession,
    text: node.textContent,
  }));
  assertReplacementNoticesMatch(chatNotices, backendReplacements, 'chat-notices');

  // Verify Metre board timeline rows match backend session_replaced events 1-to-1.
  const boardNotices = dom.document
    .querySelectorAll('#pk-metre-board-timeline li[data-event-kind="session_replaced"]')
    .map((node) => ({
      seq: node.dataset.threadSeq,
      reason: node.dataset.replaceReason,
      prevSession: node.dataset.prevSession,
      newSession: node.dataset.newSession,
      text: node.textContent,
    }));
  assertReplacementNoticesMatch(boardNotices, backendReplacements, 'metre-board-timeline');

  // Phase 4: Post-reconnect live continuity — a new replacement event advances sequence contiguously.
  backend.fire('session_end', {
    reason: 'reset',
    sessionId: 'rec-3',
    nextSessionId: 'rec-4',
    sessionKey: PARENT,
    nextSessionKey: PARENT,
  }, {sessionKey: PARENT, sessionId: 'rec-3'});
  const backendFinal = backend.events.replayAfter(PARENT, undefined).events;
  await waitFor(
    () => dom.window.Pinkie.threadEvents.getState(PARENT).events.length === backendFinal.length,
    {label: 'post-reconnect live event'},
  );
  assertContiguousMatch(dom.window.Pinkie.threadEvents.getState(PARENT).events, backendFinal, 'post-reconnect-live');
  const finalChatNotices = dom.document.querySelectorAll('.pk-thread-notice[data-replace-reason]').map((node) => ({
    seq: node.dataset.threadSeq,
    reason: node.dataset.replaceReason,
    prevSession: node.dataset.prevSession,
    newSession: node.dataset.newSession,
    text: node.textContent,
  }));
  assertReplacementNoticesMatch(
    finalChatNotices,
    backendFinal.filter((e) => e.kind === 'session_replaced'),
    'post-reconnect-chat-notices',
  );
});

// =============================================================================================
// Test 2: C.le.#44 native thread.events.replay + evicted-cursor snapshot fallback
// =============================================================================================
test('K8-1 e2e: prefers C.le. thread.events.replay when available and falls back to snapshot when cursor is evicted', {timeout: 30_000}, async (t) => {
  const backend = await createIsolatedBackend(t, {maxItems: 4, replayMode: 'native-cle'});
  const dom = createDomHarness({sessionKey: PARENT, origin: backend.origin});
  t.after(dom.cleanup);

  backend.setLiveListener((frame) => {
    dom.window.dispatchEvent(new dom.window.CustomEvent('pinkie:gateway-event', {detail: frame}));
  });

  dom.loadInjection('laolao-thread-events.js');
  await waitFor(
    () => dom.window.Pinkie.threadEvents.getState(PARENT).synchronized === true,
    {label: 'initial native-cle sync'},
  );

  // Emit 1 event online -> cursor = 1.
  backend.fire('after_compaction', {previousSessionId: 'ev-0', sessionId: 'ev-1'}, {sessionKey: PARENT, sessionId: 'ev-1'});
  await waitFor(() => dom.window.Pinkie.threadEvents.getState(PARENT).cursor === 1, {label: 'cursor=1'});

  // Go offline and overflow maxItems=4 so cursor=1 is evicted (prunedUpTo >= 2).
  backend.disconnect();
  dom.conn.online = false;
  dom.window.dispatchEvent(new dom.window.Event('pinkie:sidebar-gateway-lost'));
  backend.fire('session_end', {reason: 'daily', sessionId: 'ev-1', nextSessionId: 'ev-2', sessionKey: PARENT}, {sessionKey: PARENT});
  backend.fire('session_end', {reason: 'new', sessionId: 'ev-2', nextSessionId: 'ev-3', sessionKey: PARENT}, {sessionKey: PARENT});
  backend.fire('after_compaction', {previousSessionId: 'ev-3', sessionId: 'ev-4'}, {sessionKey: PARENT, sessionId: 'ev-4'});
  backend.fire('session_end', {reason: 'daily', sessionId: 'ev-4', nextSessionId: 'ev-5', sessionKey: PARENT}, {sessionKey: PARENT});
  backend.fire('session_end', {reason: 'new', sessionId: 'ev-5', nextSessionId: 'ev-6', sessionKey: PARENT}, {sessionKey: PARENT});

  // Reconnect -> backend must return snapshot mode, frontend must reconcile cleanly.
  backend.reconnect();
  dom.conn.online = true;
  dom.window.dispatchEvent(new dom.window.Event('pinkie:sidebar-gateway-ready'));

  const retained = backend.events.replayAfter(PARENT, undefined).events;
  assert.equal(retained.length, 4, 'retention cap maxItems=4 must evict oldest events');

  await waitFor(() => {
    const st = dom.window.Pinkie.threadEvents.getState(PARENT);
    return st.synchronized === true && st.cursor === retained.at(-1).sequence;
  }, {label: 'evicted cursor snapshot recovery'});

  const st = dom.window.Pinkie.threadEvents.getState(PARENT);
  assert.equal(st.lastMode, 'snapshot', 'evicted cursor must trigger snapshot reconciliation');
  assertContiguousMatch(st.events, retained, 'evicted-snapshot');
  assert.ok(
    backend.rpcCalls.some((c) => !c.down && c.method === 'thread.events.replay'),
    'must use C.le.#44 native thread.events.replay when supported by gateway',
  );
  assert.equal(
    backend.rpcCalls.filter((c) => c.method === 'pinkie.thread.events').length,
    0,
    'must not fall back to pinkie.thread.events when native thread.events.replay succeeds',
  );

  const notices = dom.document.querySelectorAll('.pk-thread-notice[data-replace-reason]').map((node) => ({
    seq: node.dataset.threadSeq,
    reason: node.dataset.replaceReason,
    prevSession: node.dataset.prevSession,
    newSession: node.dataset.newSession,
    text: node.textContent,
  }));
  assertReplacementNoticesMatch(notices, retained, 'evicted-snapshot-notices');
});

// =============================================================================================
// Test 3: Installer & UI registration contract
// =============================================================================================
test('K8-1 contract: session-replacement.mjs is bundled in both installers and laolao-thread-events.js is registered in head + regions', () => {
  for (const rel of ['services/mode-architecture/setup.py', 'installer/macos/apply-theme.sh']) {
    const text = fs.readFileSync(path.join(REPO, rel), 'utf8');
    assert.ok(text.includes('session-replacement.mjs'), `${rel} must include session-replacement.mjs`);
  }
  const head = readInj('laolao-head.fragment.html');
  assert.match(head, /<script\s+defer\s+src="\/laolao-thread-events\.js\?v=@hash"><\/script>/, 'laolao-head.fragment.html must load laolao-thread-events.js with ?v=@hash');
  assert.ok(
    head.indexOf('laolao-thread-events.js') < head.indexOf('laolao-metre-board-data.js'),
    'laolao-thread-events.js must load before laolao-metre-board-data.js',
  );
  const regions = JSON.parse(readInj('regions.json'));
  const allFiles = regions.regions.flatMap((r) => r.files || []);
  assert.ok(allFiles.includes('laolao-thread-events.js'), 'regions.json must register laolao-thread-events.js');
});

// =============================================================================================
// Test 4: Real headless browser (Playwright) 30-second reconnect e2e
// Follows tests/metre-backstage-sync.test.mjs & tests/metre-trim-copy.test.mjs launch pattern:
// skips cleanly when Playwright is not installed locally; runs in Chromium/Edge/WebKit on CI.
// =============================================================================================
let browser = null;
let browserWhy = '';
before(async () => {
  let lib;
  try { lib = playwright(); } catch { browserWhy = 'Playwright is not installed here'; return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  const channel = engine === 'chromium'
    ? (process.env.PINKIE_UI_CHANNEL || (process.platform === 'win32' ? 'msedge' : ''))
    : '';
  try {
    browser = await lib[engine].launch({headless: true, ...(channel ? {channel} : {})});
  } catch (error) {
    if (engine === 'chromium' && channel) {
      try { browser = await lib[engine].launch({headless: true}); }
      catch (fallbackErr) { browserWhy = 'no browser: ' + fallbackErr.message.split('\n')[0]; return; }
    } else {
      browserWhy = 'no browser: ' + error.message.split('\n')[0];
      return;
    }
  }
  await waitFirstFrame(browser, `thread-reconnect-30s-e2e (${engine})`);
}, {timeout: 120_000});

after(async () => { await browser?.close(); });

test('K8-1 real browser e2e: >=30s disconnect & reconnect renders contiguous replayed events and all 3 session_replaced notices with zero page errors', {timeout: 120_000}, async (t) => {
  if (!browser) { t.skip(browserWhy || 'no browser'); return; }
  const backend = await createIsolatedBackend(t, {replayMode: 'plugin-only'});
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  const pageErrors = [];
  try {
    const tab = await context.newPage();
    tab.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));

    await tab.goto(`${backend.origin}/chat?session=${encodeURIComponent(PARENT)}`);
    for (const css of ['laolao-metre-board.css', 'laolao-metre-skin.css']) {
      await tab.addStyleTag({path: injPath(css)});
    }
    await tab.evaluate(({origin, parent}) => {
      window.__conn = {online: true, attempt: 0};
      window.__pinkieRunStatus = {get state() { return {key: parent, status: {active: false}, conn: {...window.__conn}}; }};
      window.__laolaoSidebar = {
        navigateSession() {},
        toast() {},
        gwRequest: async (method, params) => {
          const resp = await fetch(`${origin}/rpc`, {
            method: 'POST',
            headers: {'content-type': 'application/json'},
            body: JSON.stringify({method, params}),
          });
          const data = await resp.json();
          if (!resp.ok || !data.ok) throw new Error(data?.error?.message || `rpc ${method} failed`);
          return data.payload;
        },
      };
    }, {origin: backend.origin, parent: PARENT});

    for (const js of ['laolao-thread-events.js', 'laolao-metre-board.js', 'laolao-metre-board-data.js']) {
      await tab.addScriptTag({path: injPath(js)});
    }

    // Forward live online thread.event frames into the real page.
    backend.setLiveListener((frame) => {
      void tab.evaluate((detail) => {
        window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail}));
      }, frame).catch(() => {});
    });

    await tab.evaluate(() => window.__pinkieMetreBoard.open());
    await tab.waitForFunction(
      (parent) => document.getElementById('pk-metre-board-pending')?.dataset.metreState === 'live'
        && window.Pinkie?.threadEvents?.getState(parent)?.synchronized === true,
      PARENT,
      {timeout: 10_000},
    );

    // Phase 1: Pre-disconnect online event.
    backend.fire('before_agent_run', {}, {sessionKey: PARENT});
    backend.fire('after_tool_call', {toolName: 'ask_user', toolCallId: 'q-br-1', params: {question: '浏览器断线前提问'}}, {sessionKey: PARENT});
    const preEvents = backend.events.replayAfter(PARENT, undefined).events;
    await tab.waitForFunction(
      ({parent, count}) => (window.Pinkie?.threadEvents?.getState(parent)?.events?.length || 0) === count,
      {parent: PARENT, count: preEvents.length},
      {timeout: 10_000},
    );
    const cursorBefore = await tab.evaluate((parent) => window.Pinkie.threadEvents.getState(parent).cursor, PARENT);
    assert.equal(cursorBefore, preEvents.at(-1).sequence);

    // Phase 2: Disconnect for FULL >= 30 seconds.
    const offlineStart = performance.now();
    backend.disconnect();
    await tab.evaluate(() => {
      window.__conn.online = false;
      window.dispatchEvent(new Event('pinkie:sidebar-gateway-lost'));
      window.dispatchEvent(new CustomEvent('pinkie:run-view', {detail: {}}));
    });
    await tab.waitForFunction(() => window.__pinkieMetreBoardData?.stale === true, null, {timeout: 5_000});

    // Emit compaction, midnight_rollover, new_session + resolution while disconnected across the 30s window.
    await sleep(5_000);
    backend.fire('after_compaction', {previousSessionId: 'br-0', sessionId: 'br-1', compactedCount: 8, messageCount: 16}, {sessionKey: PARENT, sessionId: 'br-1'});
    await sleep(10_000);
    backend.fire('session_end', {reason: 'daily', sessionId: 'br-1', nextSessionId: 'br-2', sessionKey: PARENT, nextSessionKey: PARENT}, {sessionKey: PARENT});
    await sleep(10_000);
    backend.fire('session_end', {reason: 'new', sessionId: 'br-2', nextSessionId: 'br-3', sessionKey: PARENT, nextSessionKey: PARENT}, {sessionKey: PARENT});
    backend.fire('message_received', {content: '浏览器断线期间已答'}, {sessionKey: PARENT});

    const remain = DISCONNECT_MS + 100 - (performance.now() - offlineStart);
    if (remain > 0) await sleep(remain);
    const offlineElapsedMs = performance.now() - offlineStart;
    assert.ok(offlineElapsedMs >= DISCONNECT_MS, `browser disconnect duration must be >= 30000ms, got ${Math.round(offlineElapsedMs)}ms`);

    // Phase 3: Reconnect and verify real DOM notices + sequence continuity.
    backend.reconnect();
    await tab.evaluate(() => {
      window.__conn.online = true;
      window.dispatchEvent(new Event('pinkie:sidebar-gateway-ready'));
      window.dispatchEvent(new CustomEvent('pinkie:run-view', {detail: {}}));
    });

    const backendAll = backend.events.replayAfter(PARENT, undefined).events;
    const backendReplacements = backendAll.filter((e) => e.kind === 'session_replaced');
    await tab.waitForFunction(
      ({parent, count, replaceCount}) => {
        const st = window.Pinkie?.threadEvents?.getState(parent);
        return st?.synchronized === true
          && st.events.length === count
          && window.__pinkieMetreBoardData?.stale === false
          && document.querySelectorAll('#pk-metre-board-timeline li[data-event-kind="session_replaced"]').length === replaceCount;
      },
      {parent: PARENT, count: backendAll.length, replaceCount: backendReplacements.length},
      {timeout: 15_000},
    );

    const browserResult = await tab.evaluate((parent) => ({
      state: window.Pinkie.threadEvents.getState(parent),
      chatNotices: [...document.querySelectorAll('.pk-thread-notice[data-replace-reason]')].map((n) => ({
        seq: n.dataset.threadSeq,
        reason: n.dataset.replaceReason,
        prevSession: n.dataset.prevSession,
        newSession: n.dataset.newSession,
        text: n.textContent || '',
      })),
      boardNotices: [...document.querySelectorAll('#pk-metre-board-timeline li[data-event-kind="session_replaced"]')].map((n) => ({
        seq: n.dataset.threadSeq,
        reason: n.dataset.replaceReason,
        prevSession: n.dataset.prevSession,
        newSession: n.dataset.newSession,
        text: n.textContent || '',
      })),
    }), PARENT);

    assert.equal(browserResult.state.lastMode, 'delta');
    assertContiguousMatch(browserResult.state.events, backendAll, 'browser-post-30s');
    assertReplacementNoticesMatch(browserResult.chatNotices, backendReplacements, 'browser-chat-notices');
    assertReplacementNoticesMatch(browserResult.boardNotices, backendReplacements, 'browser-metre-board-timeline');
    assert.deepEqual(pageErrors, [], `unexpected browser page errors: ${pageErrors.join('; ')}`);
  } finally {
    await context.close();
  }
});
