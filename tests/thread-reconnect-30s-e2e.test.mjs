// K8-1 30-second disconnect/reconnect end-to-end test (briefs/cle-core-1120/METRE-NEXT.md K8-1).
// Covers real backend (thread-events, thread-lifecycle, pending-requests, session-replacement,
// thread-runtime, metre-board) + the installed C.le. thread-events boot and
// the real packaged native Metre board consumers over an isolated loopback mock gateway (port 0, never 18789).
//
// Asserts:
//   1. Real >= 30s wall-clock disconnect and reconnect without losing cursor or crashing.
//   2. Strictly contiguous event sequences across pre-disconnect, offline replay, and post-reconnect live events.
//   3. All events emitted during the 30s outage are replayed via afterSequence delta (and snapshot when evicted).
//   4. All three session_replaced causes (compaction, midnight_rollover, new_session) render frontend
//      explanations matching the backend events 1-to-1, with no brand words added.
//   5. The real packaged module wins ownership without any legacy thread-events asset.
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createThreadEventStore} from '../services/mode-architecture/thread-events.mjs';
import {createThreadLifecycleTracker} from '../services/mode-architecture/thread-lifecycle.mjs';
import {createPendingRequestStore} from '../services/mode-architecture/pending-requests.mjs';
import {registerThreadRuntime} from '../services/mode-architecture/thread-runtime.mjs';
import {registerMetreBoard} from '../services/mode-architecture/metre-board.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';
import {waitFirstFrame} from './helpers/browser-first-frame.mjs';
import {installRealControlUi, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const injPath = (name) => path.join(REPO, 'ui/injections', name);
const readInj = (name) => fs.readFileSync(injPath(name), 'utf8');

let installed;
let nativeEntry;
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
    if (req.method === 'GET' && url.pathname.startsWith('/assets/')) {
      const target = path.join(installed.controlUiDir, 'assets', path.basename(url.pathname));
      const type = target.endsWith('.css') ? 'text/css' : 'text/javascript';
      if (fs.existsSync(target)) {res.writeHead(200, {'content-type': type}); res.end(fs.readFileSync(target)); return;}
    }
    if (req.method === 'GET' && url.pathname === '/chat') {
      res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
      res.end(`<!doctype html><html data-laolao-mode="metre"><head><meta charset="utf-8"><script type="module" src="${nativeEntry}"></script></head><body style="margin:0">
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
// Test 3: Installer & UI registration contract
// =============================================================================================
test('K8-1 contract: both installers retain session-replacement.mjs, only the native bundle owns thread-events', async () => {
  for (const rel of ['services/mode-architecture/setup.py', 'installer/macos/apply-theme.sh']) {
    const text = fs.readFileSync(path.join(REPO, rel), 'utf8');
    assert.ok(text.includes('session-replacement.mjs'), `${rel} must include session-replacement.mjs`);
  }
  const head = readInj('laolao-head.fragment.html');
  assert.doesNotMatch(head, /laolao-thread-events\.js/);
  assert.doesNotMatch(head,/laolao-metre-board(?:-data)?\.js/);
  const {metreBoardSources}=await import('./helpers/native-metre-board.mjs');
  assert.match((await metreBoardSources()).data,/pinkie:thread-events-updated/,'native data owner consumes thread events');
  const regions = JSON.parse(readInj('regions.json'));
  assert.ok(!regions.regions.flatMap(r => r.files || []).includes('laolao-thread-events.js'));
  assert.equal(fs.existsSync(injPath('laolao-thread-events.js')), false);
  assert.equal(fs.existsSync(path.join(installed.controlUiDir, 'laolao-thread-events.js')), false);
  assert.ok(nativeEntry, 'the actual installed native module is registered');
});

// =============================================================================================
// All behavior cases exercise the actual native entry in a real browser. A
// missing package/browser is a setup error, not an apparent passing test.
// =============================================================================================
let browser = null;
before(async () => {
  installed = installRealControlUi();
  const index = fs.readFileSync(path.join(installed.controlUiDir, 'index.html'), 'utf8');
  const module = index.match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/);
  assert.ok(module, 'C.le. built UI must provide a native module');
  assert.match(module[1], /^(?:\.\/|\/)assets\/index-[a-z0-9_-]+\.js$/i);
  nativeEntry = '/' + module[1].replace(/^\.?\//, '');
  const lib = playwright();
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  const channel = engine === 'chromium'
    ? (process.env.PINKIE_UI_CHANNEL || (process.platform === 'win32' ? 'msedge' : ''))
    : '';
  try {
    browser = await lib[engine].launch({headless: true, ...(channel ? {channel} : {})});
  } catch (error) {
    if (engine !== 'chromium' || !channel) throw error;
    browser = await lib[engine].launch({headless: true});
  }
  await waitFirstFrame(browser, `thread-reconnect-30s-e2e (${process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'})`);
}, {timeout: 120_000});

after(async () => { try { await browser?.close(); } finally { installed?.cleanup(); } });

test('K8-1 real browser e2e: >=30s disconnect & reconnect renders contiguous replayed events and all 3 session_replaced notices with zero page errors', {timeout: 120_000}, async (t) => {
  const backend = await createIsolatedBackend(t, {replayMode: 'plugin-only'});
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, serviceWorkers: 'block'});
  const pageErrors = [];
  try {
    const tab = await context.newPage();
    tab.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));

    await tab.goto(`${backend.origin}/chat?session=${encodeURIComponent(PARENT)}`);
    await tab.addStyleTag({path:injPath('laolao-metre-skin.css')});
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

    {const {attachNativeBoardData,metreBoardCss}=await import('./helpers/native-metre-board.mjs');
      await tab.waitForFunction(()=>!!window.__pinkieMetreBoard&&!!customElements.get('openclaw-app-sidebar'));
      await tab.addStyleTag({content:await metreBoardCss()});
      await attachNativeBoardData(tab);}

    assert.equal(await tab.locator('script[src*="laolao-thread-events.js"]').count(), 0);
    assert.equal(await tab.evaluate(() => typeof window.Pinkie?.threadEvents?.dispose), 'function', 'only the native thread-events bridge implements dispose');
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

test('K8-1 same-pack native browser: prefers native replay RPC, then evicted cursor snapshot with every retained notice', {timeout:120_000}, async (t) => {
  const backend = await createIsolatedBackend(t, {maxItems:4,replayMode:'native-cle'});
  const context = await browser.newContext({serviceWorkers:'block'});
  const page = await context.newPage();
  t.after(() => context.close());
  const errors = [];
  page.on('pageerror', error => errors.push(String(error?.message || error)));
  await page.addInitScript(({parent}) => {
    window.__conn = {online:true};
    window.__pinkieRunStatus = {get state() {return {key:parent,status:{active:false},conn:{...window.__conn}}}};
    window.__laolaoSidebar = {gwRequest:async (method,params)=>{
      const response=await fetch('/rpc',{method:'POST', headers:{'content-type':'application/json'},body:JSON.stringify({method,params})});
      const data=await response.json();
      if(!response.ok||!data.ok) throw new Error(data?.error?.message ?? ('rpc '+method));
      return data.payload;
    }};
  }, {parent:PARENT});
  await page.goto(`${backend.origin}/chat?session=${encodeURIComponent(PARENT)}`);
  assert.equal(await page.locator('script[src*="laolao-thread-events.js"]').count(), 0);
  assert.equal(await page.evaluate(() => typeof window.Pinkie?.threadEvents?.dispose), 'function');
  backend.setLiveListener(frame=>void page.evaluate(detail=>window.dispatchEvent(new CustomEvent('pinkie:gateway-event',{detail})),frame).catch(()=>{}));
  await page.waitForFunction(k=>window.Pinkie.threadEvents.getState(k).synchronized===true,PARENT,{timeout:15_000});
  backend.fire('after_compaction',{previousSessionId:'ev-0',sessionId:'ev-1'},{sessionKey:PARENT,sessionId:'ev-1'});
  await page.waitForFunction(k=>window.Pinkie.threadEvents.getState(k).cursor===1,PARENT,{timeout:15_000});
  backend.disconnect();
  await page.evaluate(()=>{window.__conn.online=false;window.dispatchEvent(new Event('pinkie:sidebar-gateway-lost'));});
  backend.fire('session_end',{reason:'daily',sessionId:'ev-1',nextSessionId:'ev-2',sessionKey:PARENT},{sessionKey:PARENT});
  backend.fire('session_end',{reason:'new',sessionId:'ev-2',nextSessionId:'ev-3',sessionKey:PARENT},{sessionKey:PARENT});
  backend.fire('after_compaction',{previousSessionId:'ev-3',sessionId:'ev-4'},{sessionKey:PARENT,sessionId:'ev-4'});
  backend.fire('session_end',{reason:'daily',sessionId:'ev-4',nextSessionId:'ev-5',sessionKey:PARENT},{sessionKey:PARENT});
  backend.fire('session_end',{reason:'new',sessionId:'ev-5',nextSessionId:'ev-6',sessionKey:PARENT},{sessionKey:PARENT});
  backend.reconnect();
  await page.evaluate(()=>{window.__conn.online=true;window.dispatchEvent(new Event('pinkie:sidebar-gateway-ready'));});
  const retained=backend.events.replayAfter(PARENT,undefined).events;
  assert.equal(retained.length,4);
  await page.waitForFunction(([key,cursor])=>{const s=window.Pinkie.threadEvents.getState(key);return s.synchronized===true&&s.cursor===cursor;},[PARENT,retained.at(-1).sequence],{timeout:15_000});
  const state=await page.evaluate(k=>window.Pinkie.threadEvents.getState(k),PARENT);
  assert.equal(state.lastMode,'snapshot');
  assertContiguousMatch(state.events,retained,'native-evicted-snapshot');
  assert.ok(backend.rpcCalls.some(c=>!c.down&&c.method==='thread.events.replay'));
  assert.equal(backend.rpcCalls.filter(c=>c.method==='pinkie.thread.events').length,0);
  const notices=await page.evaluate(()=>[...document.querySelectorAll('.pk-thread-notice[data-replace-reason]')].map(n=>({seq:n.dataset.threadSeq,reason:n.dataset.replaceReason,prevSession:n.dataset.prevSession,newSession:n.dataset.newSession,text:n.textContent})));
  assertReplacementNoticesMatch(notices,retained,'native-evicted-snapshot-notices');
  assert.deepEqual(errors,[]);
});

test('K8-1 full native browser: >=30s disconnect & reconnect preserves contiguous sequences, replays all offline events, and matches all 3 session_replaced notices 1-to-1', {timeout: 90_000}, async (t) => {
  const backend = await createIsolatedBackend(t, {replayMode: 'plugin-only'});
  const context = await browser.newContext({serviceWorkers:'block'});
  t.after(() => context.close());
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err=>pageErrors.push(String(err?.message||err)));
  await page.addInitScript(({parent})=>{
    window.__conn={online:true};
    window.__pinkieRunStatus={get state(){return {key:parent,status:{active:false},conn:{...window.__conn}};}};
    window.__laolaoSidebar={navigateSession(){},toast(){},gwRequest:async(method,params)=>{
      const resp=await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({method,params})});
      const data=await resp.json();
      if(!resp.ok||!data.ok) throw new Error(data?.error?.message||('rpc '+method));
      return data.payload;
    }};
  },{parent:PARENT});
  await page.goto(`${backend.origin}/chat?session=${encodeURIComponent(PARENT)}`);
  await page.addStyleTag({path:injPath('laolao-metre-skin.css')});
  {const {attachNativeBoardData,metreBoardCss}=await import('./helpers/native-metre-board.mjs');
    await page.waitForFunction(()=>!!window.__pinkieMetreBoard&&!!customElements.get('openclaw-app-sidebar'));
    await page.addStyleTag({content:await metreBoardCss()});
    await attachNativeBoardData(page);}
  assert.equal(await page.locator('script[src*="laolao-thread-events.js"]').count(),0);
  assert.equal(await page.evaluate(()=>typeof window.Pinkie?.threadEvents?.dispose),'function');
  backend.setLiveListener(frame=>void page.evaluate(detail=>window.dispatchEvent(new CustomEvent('pinkie:gateway-event',{detail})),frame).catch(()=>{}));
  const state = () => page.evaluate(k=>window.Pinkie.threadEvents.getState(k),PARENT);
  const stale = () => page.evaluate(()=>window.__pinkieMetreBoardData?.stale);
  const noticeRows = selector => page.evaluate(sel=>[...document.querySelectorAll(sel)].map(node=>({
    seq:node.dataset.threadSeq,reason:node.dataset.replaceReason,prevSession:node.dataset.prevSession,
    newSession:node.dataset.newSession,text:node.textContent,
  })),selector);
  const setOnline=online=>page.evaluate(value=>{
    window.__conn.online=value;
    window.dispatchEvent(new Event(value?'pinkie:sidebar-gateway-ready':'pinkie:sidebar-gateway-lost'));
    window.dispatchEvent(new CustomEvent('pinkie:run-view',{detail:{}}));
  },online);
  await page.evaluate(()=>window.__pinkieMetreBoard.open());
  await page.waitForFunction(k=>document.getElementById('pk-metre-board-pending')?.dataset.metreState==='live'&&window.Pinkie.threadEvents.getState(k).synchronized===true,PARENT,{timeout:15_000});

  // Phase 1 (Online): emit real backend lifecycle + pending_request events before disconnect.
  backend.fire('before_agent_run', {}, {sessionKey: PARENT});
  backend.fire('after_tool_call', {toolName: 'ask_user', toolCallId: 'q-pre', params: {question: '断线前确认？'}}, {sessionKey: PARENT});
  backend.fire('message_received', {content: '好的'}, {sessionKey: PARENT});

  const preBackend = backend.events.replayAfter(PARENT, undefined).events;
  assert.equal(preBackend.length, 3, 'pre-disconnect should have 3 events (ask pending, waiting, ask resolved)');
  await waitFor(
    async () => (await state()).events.length === preBackend.length,
    {label: 'pre-disconnect live events delivered to frontend'},
  );
  const cursorBeforeDisconnect = (await state()).cursor;
  assert.equal(cursorBeforeDisconnect, preBackend.at(-1).sequence);
  assertContiguousMatch((await state()).events, preBackend, 'pre-disconnect');

  // Phase 2: Disconnect for a REAL >= 30 seconds wall-clock duration!
  const offlineStart = performance.now();
  backend.disconnect();
  await setOnline(false);

  await waitFor(async () => (await stale()) === true, {label: 'board enters stale state'});
  const offlineNotice = await page.locator('#pk-metre-board .pk-metre-board__notice').textContent() || '';
  assert.match(offlineNotice, /断线/, 'board notice must indicate disconnected state');
  const offlineBoardText = await page.locator('#pk-metre-board').textContent() || '';
  assert.match(offlineBoardText, /断线前在奏/, 'running worker row must render as 断线前在奏 while offline');
  assert.equal((await backend.callRegistered('pinkie.thread.events', {threadId: PARENT})).ok, false, 'backend must fail closed while disconnected');

  // Emit backend events across the 30-second offline window (live frames are dropped while gateway is down!).
  // t + 4s: past frontend's 3s retry probe
  await sleep(4_000);
  assert.equal((await stale()), true, 'must remain stale after 3s retry probe while offline');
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
  assert.equal((await stale()), true, 'must remain stale after 20s watchdog retry while offline');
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
  assert.equal((await state()).cursor, cursorBeforeDisconnect, 'frontend cursor must not advance while offline');

  // Hold disconnect until a FULL 30 seconds have genuinely elapsed.
  const remainingMs = DISCONNECT_MS + 100 - (performance.now() - offlineStart);
  if (remainingMs > 0) await sleep(remainingMs);
  const offlineElapsedMs = performance.now() - offlineStart;
  assert.ok(offlineElapsedMs >= DISCONNECT_MS, `disconnect duration must be >= 30000ms, got ${Math.round(offlineElapsedMs)}ms`);

  // Phase 3: Reconnect after >= 30s and verify full replay + 1-to-1 consistency.
  const callsBeforeReconnect = backend.rpcCalls.length;
  backend.reconnect();
  await setOnline(true);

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

  await waitFor(async () => {
    const st = (await state());
    return st.synchronized === true
      && st.events.length === backendAfterOffline.length
      && (await stale()) === false
      && (await page.locator('#pk-metre-board-timeline li[data-event-kind="session_replaced"]').count()) === backendReplacements.length;
  }, {timeoutMs: 10_000, label: 'reconnect replay & board recovery'});

  // Verify reconnect replay used the exact pre-disconnect afterSequence cursor (delta mode).
  const reconnectReplayCalls = backend.rpcCalls
    .slice(callsBeforeReconnect)
    .filter((c) => !c.down && (c.method === 'pinkie.thread.events' || c.method === 'thread.events.replay'));
  assert.ok(
    reconnectReplayCalls.some((c) => c.params?.threadId === PARENT && c.params?.afterSequence === cursorBeforeDisconnect),
    `expected reconnect replay with afterSequence=${cursorBeforeDisconnect}, got ${JSON.stringify(reconnectReplayCalls)}`,
  );
  const frontendState = (await state());
  assert.equal(frontendState.lastMode, 'delta', 'in-window 30s reconnect must replay delta events');
  assert.equal(frontendState.cursor, backendAfterOffline.at(-1).sequence);
  assertContiguousMatch(frontendState.events, backendAfterOffline, 'post-30s-reconnect');

  // Verify chat notices match backend session_replaced events 1-to-1.
  const chatNotices = await noticeRows('.pk-thread-notice[data-replace-reason]');
  assertReplacementNoticesMatch(chatNotices, backendReplacements, 'chat-notices');

  // Verify Metre board timeline rows match backend session_replaced events 1-to-1.
  const boardNotices = await noticeRows('#pk-metre-board-timeline li[data-event-kind="session_replaced"]');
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
    async () => (await state()).events.length === backendFinal.length,
    {label: 'post-reconnect live event'},
  );
  assertContiguousMatch((await state()).events, backendFinal, 'post-reconnect-live');
  const finalChatNotices = await noticeRows('.pk-thread-notice[data-replace-reason]');
  assertReplacementNoticesMatch(
    finalChatNotices,
    backendFinal.filter((e) => e.kind === 'session_replaced'),
    'post-reconnect-chat-notices',
  );
  assert.deepEqual(pageErrors,[]);
});


test('K8-1 installed Product boots native thread-events before Metre board opens', {timeout: 120_000}, async () => {
  const server = await startRealUiServer({...installed, ports: [0]});
  try {
    const {context, page, pageErrors, failedRequests} = await openRealScenePage(browser, server.origin, 'metre-board', 'day');
    try {
      assert.equal(await page.locator('script[src*="laolao-thread-events.js"]').count(), 0);
      const state = await page.evaluate(() => ({
        owner: typeof window.Pinkie?.threadEvents?.dispose,
        table: typeof window.Pinkie?.threadEvents?.timelineEntries,
        board: typeof window.__pinkieMetreBoard?.open,
        data: typeof window.__pinkieMetreBoardData,
      }));
      assert.deepEqual(state, {owner: 'function', table: 'function', board: 'function', data: 'object'});
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(failedRequests, []);
    } finally {
      await context.close();
    }
  } finally {
    await server.close();
  }
});
