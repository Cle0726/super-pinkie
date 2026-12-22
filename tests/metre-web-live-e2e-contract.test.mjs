import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FORBIDDEN_PORT,
  T1_REPORT_SCHEMA,
  T1_SCENARIOS,
  assertSafeLivePort,
  assertSafeLiveBaseUrl,
  startIsolatedLiveGateway,
  runLiveBrowserE2e,
  runReconnectScenario,
  matchesReplay,
} from '../tools/pr-shots/metre-web-live-e2e.mjs';

function openSocket(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    // 'res' replies are routed directly to their waiting call() by id; 'event'
    // broadcasts go through a separate FIFO so a call() awaiting its response
    // never consumes (and silently drops) an event meant for waitForEvent().
    const eventQueue = [];
    const eventWaiters = [];
    const resWaiters = new Map();
    ws.addEventListener('open', () => resolve({ ws, eventQueue, eventWaiters, resWaiters }));
    ws.addEventListener('error', (err) => reject(err));
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'res' && resWaiters.has(msg.id)) {
        const resolve = resWaiters.get(msg.id);
        resWaiters.delete(msg.id);
        resolve(msg);
        return;
      }
      if (eventWaiters.length > 0) eventWaiters.shift()(msg);
      else eventQueue.push(msg);
    });
  });
}

function nextEvent(client) {
  if (client.eventQueue.length > 0) return Promise.resolve(client.eventQueue.shift());
  return new Promise((resolve) => client.eventWaiters.push(resolve));
}

async function waitForEvent(client, eventName) {
  for (;;) {
    const msg = await nextEvent(client);
    if (msg.type === 'event' && msg.event === eventName) return msg;
  }
}

let reqCounter = 0;
function call(client, method, params) {
  const id = `req-${(reqCounter += 1)}`;
  return new Promise((resolve) => {
    client.resWaiters.set(id, resolve);
    client.ws.send(JSON.stringify({ type: 'req', id, method, params: params || {} }));
  });
}

function closeClient(client) {
  try {
    client.ws.close();
  } catch {
    /* already closed */
  }
}

test('assertSafeLivePort rejects the forbidden production port', () => {
  assert.throws(() => assertSafeLivePort(FORBIDDEN_PORT), /18789/);
  assert.doesNotThrow(() => assertSafeLivePort(0));
});

test('assertSafeLiveBaseUrl rejects forbidden port and non-loopback hosts', () => {
  assert.throws(() => assertSafeLiveBaseUrl(`http://127.0.0.1:${FORBIDDEN_PORT}`), /18789/);
  assert.throws(() => assertSafeLiveBaseUrl('http://example.com:3000'), /非本机地址/);
  assert.doesNotThrow(() => assertSafeLiveBaseUrl('http://127.0.0.1:3000'));
  assert.doesNotThrow(() => assertSafeLiveBaseUrl('http://localhost:3000'));
});

test('--dry-run writes a valid report.json with all 5 scenarios, no browser launch', async () => {
  const fsPromises = await import('node:fs/promises');
  const path = await import('node:path');
  const os = await import('node:os');
  const outDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'metre-dry-'));
  const report = await runLiveBrowserE2e({ dryRun: true, outDir });
  assert.equal(report.schema, T1_REPORT_SCHEMA);
  assert.equal(report.dryRun, true);
  assert.deepEqual(report.scenarios, T1_SCENARIOS);
  assert.equal(report.ok, true);

  const raw = await fsPromises.readFile(path.join(outDir, 'report.json'), 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.schema, T1_REPORT_SCHEMA);
  assert.deepEqual(parsed.scenarios, T1_SCENARIOS);
  await fsPromises.rm(outDir, { recursive: true, force: true });
});

test('live loopback gateway: connect, sessions.list, snapshot replay', async (t) => {
  const gateway = await startIsolatedLiveGateway({ port: 0 });
  const clients = [];
  t.after(async () => {
    for (const c of clients) closeClient(c);
    await gateway.close();
  });

  const client = await openSocket(gateway.wsUrl);
  clients.push(client);
  await waitForEvent(client, 'connect.challenge');

  const connectRes = await call(client, 'connect', { minProtocol: 4, maxProtocol: 4 });
  assert.equal(connectRes.ok, true);
  assert.equal(connectRes.payload.type, 'hello-ok');
  assert.equal(connectRes.payload.protocol, 4);

  const sessionsRes = await call(client, 'sessions.list', {});
  assert.equal(sessionsRes.ok, true);
  const keys = sessionsRes.payload.sessions.map((s) => s.sessionKey);
  assert.ok(keys.includes('agent:main:main'));
  assert.ok(keys.includes('agent:main:main:subagent:child-1'));

  const replayRes = await call(client, 'thread.events.replay', { threadId: 'agent:main:main', afterSequence: 0 });
  assert.equal(replayRes.ok, true);
  assert.equal(replayRes.payload.mode, 'snapshot');
  assert.equal(replayRes.payload.synchronized, true);
});

test('reconnect-30s-catchup: disconnect, buffer 5 events, reconnect delta replay with no duplicates', async (t) => {
  const gateway = await startIsolatedLiveGateway({ port: 0 });
  const clients = [];
  t.after(async () => {
    for (const c of clients) closeClient(c);
    await gateway.close();
  });

  const client = await openSocket(gateway.wsUrl);
  clients.push(client);
  await waitForEvent(client, 'connect.challenge');
  await call(client, 'connect', {});

  // Seed one event first so the baseline sequence is > 0: replaying with
  // afterSequence === 0 is defined as a 'snapshot' request, not 'delta'.
  gateway.pushThreadEvent('agent:main:main', 'assistant_message', { text: 'seed' });
  const baseline = await call(client, 'thread.events.replay', { threadId: 'agent:main:main', afterSequence: 0 });
  const lastSeqBefore = baseline.payload.lastSequence;
  assert.ok(lastSeqBefore > 0);

  gateway.dropAllSockets();
  for (let i = 0; i < 5; i += 1) {
    gateway.pushThreadEvent('agent:main:main', 'assistant_message', { text: `offline-${i}` });
  }

  const reconnected = await openSocket(gateway.wsUrl);
  clients.push(reconnected);
  await waitForEvent(reconnected, 'connect.challenge');
  await call(reconnected, 'connect', {});

  const delta = await call(reconnected, 'thread.events.replay', { threadId: 'agent:main:main', afterSequence: lastSeqBefore });
  assert.equal(delta.ok, true);
  assert.equal(delta.payload.mode, 'delta');
  assert.equal(delta.payload.events.length, 5);

  const seqs = delta.payload.events.map((e) => e.sequence);
  for (let i = 1; i < seqs.length; i += 1) assert.ok(seqs[i] > seqs[i - 1]);
  const uniqueSeqs = new Set(seqs);
  assert.equal(uniqueSeqs.size, seqs.length);
});

test('dual-window-sync: two concurrent clients receive identical broadcast events', async (t) => {
  const gateway = await startIsolatedLiveGateway({ port: 0 });
  const clients = [];
  t.after(async () => {
    for (const c of clients) closeClient(c);
    await gateway.close();
  });

  const clientA = await openSocket(gateway.wsUrl);
  const clientB = await openSocket(gateway.wsUrl);
  clients.push(clientA, clientB);
  await waitForEvent(clientA, 'connect.challenge');
  await waitForEvent(clientB, 'connect.challenge');
  await call(clientA, 'connect', {});
  await call(clientB, 'connect', {});

  const sendRes = await call(clientA, 'chat.send', { threadId: 'agent:main:main', text: 'hello-dual' });
  assert.equal(sendRes.ok, true);

  const eventA1 = await waitForEvent(clientA, 'thread.event');
  const eventA2 = await waitForEvent(clientA, 'thread.event');
  const eventB1 = await waitForEvent(clientB, 'thread.event');
  const eventB2 = await waitForEvent(clientB, 'thread.event');

  assert.deepEqual(eventA1.payload, eventB1.payload);
  assert.deepEqual(eventA2.payload, eventB2.payload);
  assert.equal(eventA1.payload.payload.text, 'hello-dual');
});

test('child-approval-bubble: pending surfaces via includeDescendants and clears on resolve', async (t) => {
  const gateway = await startIsolatedLiveGateway({ port: 0 });
  const clients = [];
  t.after(async () => {
    for (const c of clients) closeClient(c);
    await gateway.close();
  });

  const client = await openSocket(gateway.wsUrl);
  clients.push(client);
  await waitForEvent(client, 'connect.challenge');
  await call(client, 'connect', {});

  const record = { id: 'appr-1', threadId: 'agent:main:main:subagent:child-1', source: 'exec_approval', state: 'pending', createdAt: Date.now(), payload: { command: 'echo child-approval-e2e' } };
  gateway.addPendingApproval(record);

  const pendingRes = await call(client, 'thread.pending.list', { threadId: 'agent:main:main', includeDescendants: true });
  assert.equal(pendingRes.ok, true);
  assert.deepEqual(pendingRes.payload, { threadId: 'agent:main:main', pending: [], descendants: [record] });
  const own = await call(client, 'thread.pending.list', { threadId: record.threadId });
  assert.deepEqual(own.payload, { threadId: record.threadId, pending: [record] });

  const resolveRes = await call(client, 'exec.approval.resolve', { id: 'appr-1', decision: 'approved' });
  assert.equal(resolveRes.ok, true);

  const afterRes = await call(client, 'thread.pending.list', { threadId: 'agent:main:main', includeDescendants: true });
  assert.deepEqual(afterRes.payload.descendants, []);
});

test('lock-gate-block: locking blocks chat.send and agents.bridge.start, unlocking restores', async (t) => {
  const gateway = await startIsolatedLiveGateway({ port: 0 });
  const clients = [];
  t.after(async () => {
    for (const c of clients) closeClient(c);
    await gateway.close();
  });

  const client = await openSocket(gateway.wsUrl);
  clients.push(client);
  await waitForEvent(client, 'connect.challenge');
  await call(client, 'connect', {});

  const lockRes = await call(client, 'pinkie.guard.lock', {});
  assert.equal(lockRes.ok, true);

  const blockedSend = await call(client, 'chat.send', { threadId: 'agent:main:main', text: 'should-block' });
  assert.equal(blockedSend.ok, false);
  assert.equal(blockedSend.error.code, 'LOCKED');

  const blockedBridge = await call(client, 'agents.bridge.start', { threadId: 'agent:main:main' });
  assert.equal(blockedBridge.ok, false);

  const unlockRes = await call(client, 'pinkie.guard.unlock', {});
  assert.equal(unlockRes.ok, true);

  const allowedSend = await call(client, 'chat.send', { threadId: 'agent:main:main', text: 'should-work' });
  assert.equal(allowedSend.ok, true);
});

test('fake-external-engine-dispatch: bridge lifecycle reaches turn_completed and stops cleanly', async (t) => {
  const gateway = await startIsolatedLiveGateway({ port: 0 });
  const clients = [];
  t.after(async () => {
    for (const c of clients) closeClient(c);
    await gateway.close();
  });

  const client = await openSocket(gateway.wsUrl);
  clients.push(client);
  await waitForEvent(client, 'connect.challenge');
  await call(client, 'connect', {});

  const startRes = await call(client, 'agents.bridge.start', { threadId: 'agent:main:main' });
  assert.equal(startRes.ok, true);
  const bridgeId = startRes.payload.bridgeId;
  assert.equal(startRes.payload.provider, 'fake-engine');

  await waitForEvent(client, 'thread.event');

  const sendTurnRes = await call(client, 'agents.bridge.sendTurn', { bridgeId, text: 'do-something' });
  assert.equal(sendTurnRes.ok, true);

  const kinds = [];
  for (let i = 0; i < 3; i += 1) {
    const ev = await waitForEvent(client, 'thread.event');
    kinds.push(ev.payload.kind);
  }
  assert.ok(kinds.includes('turn_completed'));

  const stopRes = await call(client, 'agents.bridge.stop', { bridgeId });
  assert.equal(stopRes.ok, true);
});

test('reconnect checks both windows against gateway order, including multiplicity', async (t) => {
  const gateway = await startIsolatedLiveGateway();
  t.after(() => gateway.close());
  const thread = 'agent:main:main';
  gateway.pushThreadEvent(thread, 'assistant_message', { text: '初始会话已连接' });
  t.mock.timers.enable({ apis: ['Date'] });
  let opened = 0;
  const browser = {
    async newContext() {
      const index = opened++;
      return {
        async close() {},
        async newPage() {
          return {
            on() {}, async goto() {}, async screenshot() {}, async waitForTimeout(ms) { t.mock.timers.tick(ms); },
            async evaluate() {
              const messages = gateway.getThreadEvents(thread).map(e => e.payload.text);
              return (index === 0 ? messages : messages.reverse()).join(' ');
            },
          };
        },
      };
    },
  };
  const result = await runReconnectScenario(browser, gateway, '.', 0);
  assert.equal(result.ok, false, 'the second window shows all messages in reverse order');
  assert.equal(opened, 2);
  assert.deepEqual(result.windows, [true, false]);
});

test('reconnect rejects missing, duplicate and unexpected replay markers', () => {
  const expected = ['初始会话已连接', 'offline-catchup-0', 'offline-catchup-1'];
  assert.equal(matchesReplay(expected.join(' '), expected), true);
  assert.equal(matchesReplay(expected.slice(1).join(' '), expected), false);
  assert.equal(matchesReplay([...expected, expected[1]].join(' '), expected), false);
  assert.equal(matchesReplay([...expected, 'offline-catchup-10'].join(' '), expected), false);
});
