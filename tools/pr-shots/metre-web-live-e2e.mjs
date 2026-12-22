import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const FORBIDDEN_PORT = 18789;
export const T1_REPORT_SCHEMA = 'metre-web-live-e2e/1';
export const T1_SCENARIOS = Object.freeze([
  'reconnect-30s-catchup',
  'dual-window-sync',
  'child-approval-bubble',
  'lock-gate-block',
  'fake-external-engine-dispatch',
]);

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export function assertSafeLivePort(port) {
  if (port === FORBIDDEN_PORT) {
    throw new Error(`禁止绑定端口 ${FORBIDDEN_PORT}：该端口保留给正式网关，测试工具不得占用。`);
  }
}

export function assertSafeLiveBaseUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`无效的 base URL：${url}`);
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error(`禁止连接非本机地址：${parsed.hostname}，仅允许 127.0.0.1 / localhost / ::1。`);
  }
  const defaultPort = parsed.protocol === 'https:' || parsed.protocol === 'wss:' ? 443 : 80;
  const portNum = parsed.port ? Number(parsed.port) : defaultPort;
  if (portNum === FORBIDDEN_PORT) {
    throw new Error(`禁止连接端口 ${FORBIDDEN_PORT}：该端口保留给正式网关。`);
  }
}

export function parseLiveE2eArgs(argv) {
  const out = { outDir: null, distDir: null, browser: 'chromium', disconnectMs: 30000, dryRun: false, baseUrl: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') out.outDir = argv[(i += 1)];
    else if (arg === '--dist') out.distDir = argv[(i += 1)];
    else if (arg === '--browser') out.browser = argv[(i += 1)];
    else if (arg === '--disconnect-ms') out.disconnectMs = Number(argv[(i += 1)]);
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg === '--base-url') out.baseUrl = argv[(i += 1)];
  }
  if (out.baseUrl) assertSafeLiveBaseUrl(out.baseUrl);
  return out;
}

function tryParseFrame(buf) {
  if (buf.length < 2) return null;
  const b0 = buf[0];
  const b1 = buf[1];
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  let len = b1 & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < offset + 2) return null;
    len = buf.readUInt16BE(offset);
    offset += 2;
  } else if (len === 127) {
    if (buf.length < offset + 8) return null;
    const hi = buf.readUInt32BE(offset);
    const lo = buf.readUInt32BE(offset + 4);
    len = hi * 2 ** 32 + lo;
    offset += 8;
  }
  let maskKey = null;
  if (masked) {
    if (buf.length < offset + 4) return null;
    maskKey = buf.subarray(offset, offset + 4);
    offset += 4;
  }
  if (buf.length < offset + len) return null;
  let payload = buf.subarray(offset, offset + len);
  if (masked) {
    const unmasked = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i += 1) unmasked[i] = payload[i] ^ maskKey[i % 4];
    payload = unmasked;
  }
  return { opcode, payload, bytesUsed: offset + len };
}

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeUInt32BE(Math.floor(len / 2 ** 32), 2);
    header.writeUInt32BE(len % 2 ** 32, 6);
  }
  return Buffer.concat([header, payload]);
}

function sendText(socket, text) {
  try {
    socket.write(encodeFrame(0x1, Buffer.from(text, 'utf8')));
  } catch {
    /* socket already closed; ignore */
  }
}

function resolveStaticPath(distDir, pathname) {
  let rel = pathname.startsWith('/metre/') ? pathname.slice('/metre/'.length) : pathname.replace(/^\//, '');
  if (rel === '' || rel === 'metre') rel = 'index.html';
  return path.join(distDir, rel);
}

export async function startIsolatedLiveGateway({ distDir, port = 0 } = {}) {
  assertSafeLivePort(port);
  const state = { locked: false, threads: new Map(), pending: new Map(), bridges: new Map() };
  const sockets = new Set();
  let acceptUpgrades = true;
  let deltaReplayCount = 0;

  const getThread = (threadId) => {
    let t = state.threads.get(threadId);
    if (!t) {
      t = { events: [], lastSequence: 0 };
      state.threads.set(threadId, t);
    }
    return t;
  };

  const appendEvent = (threadId, kind, payload) => {
    const t = getThread(threadId);
    t.lastSequence += 1;
    const env = { threadId, kind, sequence: t.lastSequence, payload, ts: Date.now() };
    t.events.push(env);
    return env;
  };

  const broadcastEvent = (env) => {
    const msg = JSON.stringify({ type: 'event', event: 'thread.event', payload: env });
    for (const client of sockets) sendText(client.socket, msg);
  };

  const pushThreadEvent = (threadId, kind, payload) => {
    const env = appendEvent(threadId, kind, payload);
    broadcastEvent(env);
    return env;
  };

  const addPendingApproval = (record) => {
    const list = state.pending.get(record.threadId) || [];
    list.push(record);
    state.pending.set(record.threadId, list);
    return record;
  };

  const isDescendant = (parentId, threadId) => threadId !== parentId && threadId.startsWith(`${parentId}:subagent:`);

  const execApprovalResolve = (params) => {
    const id = params.id;
    for (const [threadId, list] of state.pending) {
      const idx = list.findIndex((item) => item.id === id);
      if (idx !== -1) {
        const [resolved] = list.splice(idx, 1);
        const env = pushThreadEvent(threadId, 'approval_resolved', { id, decision: params.decision || 'approved', record: resolved });
        return { ok: true, payload: { resolved: env } };
      }
    }
    return { ok: false, error: { code: 'NOT_FOUND', message: `待批准项不存在: ${id}` } };
  };

  const chatSend = (params) => {
    if (state.locked) return { ok: false, error: { code: 'LOCKED', message: 'Metre 已锁定，无法发送消息' } };
    const threadId = params.threadId || 'agent:main:main';
    const text = params.text || '';
    const userEvent = pushThreadEvent(threadId, 'user_message', { text });
    const assistantEvent = pushThreadEvent(threadId, 'assistant_message', { text: `echo: ${text}` });
    return { ok: true, payload: { userEvent, assistantEvent } };
  };

  const bridgeStart = (params) => {
    if (state.locked) return { ok: false, error: { code: 'LOCKED', message: 'Metre 已锁定，无法发送消息' } };
    const bridgeId = params.bridgeId || crypto.randomUUID();
    const threadId = params.threadId || 'agent:main:main';
    state.bridges.set(bridgeId, { threadId, provider: 'fake-engine' });
    pushThreadEvent(threadId, 'lifecycle', { bridgeId, provider: 'fake-engine', phase: 'started' });
    return { ok: true, payload: { bridgeId, provider: 'fake-engine' } };
  };

  const bridgeSendTurn = (params) => {
    if (state.locked) return { ok: false, error: { code: 'LOCKED', message: 'Metre 已锁定，无法发送消息' } };
    const bridge = state.bridges.get(params.bridgeId);
    if (!bridge) return { ok: false, error: { code: 'NOT_FOUND', message: `bridge 不存在: ${params.bridgeId}` } };
    pushThreadEvent(bridge.threadId, 'lifecycle', { bridgeId: params.bridgeId, phase: 'turn_started' });
    pushThreadEvent(bridge.threadId, 'assistant_message', { bridgeId: params.bridgeId, text: `fake-engine echo: ${params.text || ''}` });
    pushThreadEvent(bridge.threadId, 'turn_completed', { bridgeId: params.bridgeId, provider: 'fake-engine' });
    return { ok: true, payload: { bridgeId: params.bridgeId } };
  };

  const bridgeStop = (params) => {
    if (state.locked) return { ok: false, error: { code: 'LOCKED', message: 'Metre 已锁定，无法发送消息' } };
    const bridge = state.bridges.get(params.bridgeId);
    if (bridge) {
      pushThreadEvent(bridge.threadId, 'lifecycle', { bridgeId: params.bridgeId, phase: 'stopped' });
      state.bridges.delete(params.bridgeId);
    }
    return { ok: true, payload: { stopped: true } };
  };

  const bridgeRespondApproval = (params) => {
    if (state.locked) return { ok: false, error: { code: 'LOCKED', message: 'Metre 已锁定，无法发送消息' } };
    return execApprovalResolve(params);
  };

  const dispatchMethod = (method, params) => {
    switch (method) {
      case 'connect':
        return { ok: true, payload: { type: 'hello-ok', protocol: 4, server: { version: 't1-live-harness' } } };
      case 'sessions.list':
        return {
          ok: true,
          payload: {
            sessions: [
              { sessionKey: 'agent:main:main', kind: 'main', label: 'Main Session', key: 'agent:main:main', updatedAt: Date.now() },
              { sessionKey: 'agent:main:main:subagent:child-1', kind: 'subagent', parentSessionKey: 'agent:main:main', label: 'Child Agent', key: 'agent:main:main:subagent:child-1', updatedAt: Date.now() },
            ],
          },
        };
      case 'chat.history':
        return { ok: true, payload: { messages: [] } };
      case 'chat.send':
        return chatSend(params);
      case 'chat.abort':
        return { ok: true, payload: { aborted: true } };
      case 'thread.events.replay': {
        const threadId = params.threadId;
        const afterSequence = params.afterSequence || 0;
        const t = getThread(threadId);
        const mode = afterSequence > 0 ? 'delta' : 'snapshot';
        if (mode === 'delta') deltaReplayCount += 1;
        return {
          ok: true,
          payload: {
            threadId,
            mode,
            events: t.events.filter((e) => e.sequence > afterSequence),
            lastSequence: t.lastSequence,
            synchronized: true,
          },
        };
      }
      case 'thread.pending.list': {
        const threadId = params.threadId;
        const pending = (state.pending.get(threadId) || []).slice();
        const descendants = [];
        if (params.includeDescendants) {
          for (const [tid, list] of state.pending) {
            if (isDescendant(threadId, tid)) descendants.push(...list);
          }
        }
        return { ok: true, payload: { threadId, pending, ...(params.includeDescendants ? { descendants } : {}) } };
      }
      case 'exec.approval.resolve':
        return execApprovalResolve(params);
      case 'thread.background.list':
        return { ok: true, payload: { jobs: [] } };
      case 'metre.board.snapshot': {
        let pendingCount = 0;
        for (const list of state.pending.values()) pendingCount += list.length;
        return {
          ok: true,
          payload: {
            voices: [],
            pending: [],
            counts: { voices: 0, pending: pendingCount },
            phase: state.locked ? 'locked' : 'idle',
            lastSequence: getThread('agent:main:main').lastSequence,
          },
        };
      }
      case 'metre.board.pendingCount': {
        let count = 0;
        for (const list of state.pending.values()) count += list.length;
        return { ok: true, payload: { count } };
      }
      case 'metre.board.externalVoices':
        return { ok: true, payload: { voices: [] } };
      case 'pinkie.guard.metreStatus':
      case 'pinkie.guard.status':
        return { ok: true, payload: { locked: state.locked } };
      case 'pinkie.guard.metreLock':
      case 'pinkie.guard.lock':
        state.locked = true;
        return { ok: true, payload: { locked: true } };
      case 'pinkie.guard.metreUnlock':
      case 'pinkie.guard.unlock':
        state.locked = false;
        return { ok: true, payload: { locked: false } };
      case 'agents.bridge.start':
        return bridgeStart(params);
      case 'agents.bridge.sendTurn':
        return bridgeSendTurn(params);
      case 'agents.bridge.stop':
        return bridgeStop(params);
      case 'agents.bridge.respondApproval':
        return bridgeRespondApproval(params);
      case 'agents.bridge.catalog':
        return { ok: true, payload: { providers: [] } };
      case 'agents.bridge.availability':
        return { ok: true, payload: { available: true } };
      case 'agents.bridge.listSessions':
        return { ok: true, payload: { sessions: [] } };
      case 'agents.bridge.getSession':
        return { ok: true, payload: { session: null } };
      default:
        return { ok: false, error: { code: 'UNKNOWN_METHOD', message: `未知方法: ${method}` } };
    }
  };

  const handleMessage = (client, msg) => {
    if (!msg || msg.type !== 'req') return;
    const { id, method, params } = msg;
    let result;
    try {
      result = dispatchMethod(method, params || {});
    } catch (err) {
      result = { ok: false, error: { code: 'INTERNAL', message: String((err && err.message) || err) } };
    }
    sendText(client.socket, JSON.stringify({ type: 'res', id, ok: result.ok !== false, payload: result.payload, error: result.error }));
  };

  const handleFrame = (client, frame) => {
    if (frame.opcode === 0x8) {
      try {
        client.socket.end(encodeFrame(0x8, Buffer.alloc(0)));
      } catch {
        /* already closed */
      }
      sockets.delete(client);
      return;
    }
    if (frame.opcode === 0x9) {
      try {
        client.socket.write(encodeFrame(0xa, frame.payload));
      } catch {
        /* ignore */
      }
      return;
    }
    if (frame.opcode === 0x1) {
      let msg;
      try {
        msg = JSON.parse(frame.payload.toString('utf8'));
      } catch {
        return;
      }
      handleMessage(client, msg);
    }
  };

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/metre/control-ui-config.json') {
      const boundPort = server.address().port;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ metreWebEnabled: true, basePath: '/metre', wsUrl: `ws://127.0.0.1:${boundPort}/ws` }));
      return;
    }
    if (!distDir) {
      res.writeHead(404);
      res.end('no dist configured');
      return;
    }
    const filePath = path.resolve(resolveStaticPath(distDir, u.pathname));
    if (!filePath.startsWith(path.resolve(distDir))) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME_TYPES[path.extname(filePath)] || 'application/octet-stream' });
      res.end(data);
    });
  });

  server.on('upgrade', (req, socket) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname !== '/' && u.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    if (!acceptUpgrades) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    const accept = crypto.createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const client = { socket, buffer: Buffer.alloc(0) };
    sockets.add(client);
    sendText(socket, JSON.stringify({ type: 'event', event: 'connect.challenge', payload: { nonce: crypto.randomBytes(8).toString('hex') } }));
    socket.on('data', (chunk) => {
      client.buffer = Buffer.concat([client.buffer, chunk]);
      for (;;) {
        const frame = tryParseFrame(client.buffer);
        if (!frame) break;
        client.buffer = client.buffer.subarray(frame.bytesUsed);
        handleFrame(client, frame);
      }
    });
    socket.on('close', () => sockets.delete(client));
    socket.on('error', () => sockets.delete(client));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const actualPort = server.address().port;

  const dropAllSockets = () => {
    for (const client of sockets) {
      try {
        client.socket.destroy();
      } catch {
        /* already gone */
      }
    }
    sockets.clear();
  };

  return {
    port: actualPort,
    baseUrl: `http://127.0.0.1:${actualPort}`,
    wsUrl: `ws://127.0.0.1:${actualPort}/ws`,
    pushThreadEvent,
    addPendingApproval,
    clearPending: (threadId) => {
      state.pending.delete(threadId);
    },
    setLocked: (flag) => {
      state.locked = !!flag;
    },
    setAcceptUpgrades: (v) => {
      acceptUpgrades = !!v;
    },
    getStats: () => ({ connectedClients: sockets.size, deltaReplayCount }),
    dropAllSockets,
    getThreadEvents: (threadId) => getThread(threadId).events.slice(),
    close: () =>
      new Promise((resolve) => {
        dropAllSockets();
        server.close(() => resolve());
      }),
  };
}

async function getDeepText(page) {
  return page.evaluate(() => {
    function walk(node) {
      let text = '';
      if (node.shadowRoot) text += walk(node.shadowRoot);
      const children = node.childNodes || [];
      for (const child of children) {
        if (child.nodeType === Node.TEXT_NODE) {
          text += child.textContent || '';
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          text += walk(child);
        }
      }
      return text;
    }
    return walk(document.body);
  });
}

async function waitForDeepText(page, needle, timeoutMs = 10000) {
  const start = Date.now();
  for (;;) {
    const text = await getDeepText(page);
    if (text.includes(needle)) return text;
    if (Date.now() - start > timeoutMs) {
      throw new Error(`等待深层文本超时（${timeoutMs}ms）：未找到 "${needle}"`);
    }
    await page.waitForTimeout(200);
  }
}

async function withPage(browser, gateway, run) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  try {
    await page.goto(`${gateway.baseUrl}/metre/?session=agent:main:main`);
    return await run(page, context, pageErrors);
  } finally {
    await context.close();
  }
}

export function matchesReplay(text, expected) {
  const markers = text.match(/初始会话已连接|offline-catchup-\d+/g) ?? [];
  return markers.length === expected.length && markers.every((value, i) => value === expected[i]);
}

export async function runReconnectScenario(browser, gateway, outDir, disconnectMs) {
  return withPage(browser, gateway, (pageA, _contextA, errorsA) =>
    withPage(browser, gateway, async (pageB, _contextB, errorsB) => {
      const pages = [pageA, pageB];
      const thread = 'agent:main:main';
      await Promise.all(pages.map(page => waitForDeepText(page, '初始会话已连接')));
      gateway.setAcceptUpgrades(false);
      try {
        gateway.dropAllSockets();
        for (let i = 0; i < 5; i += 1) {
          gateway.pushThreadEvent(thread, 'assistant_message', { text: `offline-catchup-${i}` });
        }
        await pageA.waitForTimeout(disconnectMs);
      } finally {
        gateway.setAcceptUpgrades(true);
      }

      const expected = gateway.getThreadEvents(thread).map(event => event.payload.text);
      const deadline = Date.now() + 20000;
      let windows;
      for (;;) {
        const texts = await Promise.all(pages.map(getDeepText));
        windows = texts.map(text => matchesReplay(text, expected));
        if (windows.every(Boolean) || Date.now() >= deadline) break;
        await pageA.waitForTimeout(200);
      }
      await Promise.all([
        pageA.screenshot({ path: path.join(outDir, 'reconnect.png') }),
        pageB.screenshot({ path: path.join(outDir, 'reconnect-peer.png') }),
      ]);
      const pageErrors = [...errorsA, ...errorsB];
      const ok = windows.every(Boolean) && pageErrors.length === 0;
      return { scenario: 'reconnect-30s-catchup', ok, windows, pageErrors, deltaReplayCount: gateway.getStats().deltaReplayCount };
    }),
  );
}

async function runDualWindowScenario(browser, gateway, outDir) {
  const viewport = { width: 1440, height: 900 };
  const contextA = await browser.newContext({ viewport });
  const contextB = await browser.newContext({ viewport });
  const pageErrors = [];
  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    pageA.on('pageerror', (e) => pageErrors.push(String(e)));
    pageB.on('pageerror', (e) => pageErrors.push(String(e)));
    await pageA.goto(`${gateway.baseUrl}/metre/?session=agent:main:main`);
    await pageB.goto(`${gateway.baseUrl}/metre/?session=agent:main:main`);
    await waitForDeepText(pageA, '初始会话已连接', 10000);
    await waitForDeepText(pageB, '初始会话已连接', 10000);
    gateway.pushThreadEvent('agent:main:main', 'assistant_message', { text: 'dual-sync-live-marker' });
    await waitForDeepText(pageA, 'dual-sync-live-marker', 10000);
    await waitForDeepText(pageB, 'dual-sync-live-marker', 10000);
    await pageA.screenshot({ path: path.join(outDir, 'dual-window.png') });
    const ok = pageErrors.length === 0;
    return { scenario: 'dual-window-sync', ok, pageErrors };
  } finally {
    await contextA.close();
    await contextB.close();
  }
}

async function runChildApprovalScenario(browser, gateway, outDir) {
  // Seed before navigation so the first pending.list snapshot sees the child.
  const threadId = 'agent:main:main:subagent:child-1';
  gateway.addPendingApproval({
    id: 'appr-child-1',
    threadId,
    source: 'exec_approval',
    state: 'pending',
    createdAt: Date.now(),
    payload: { command: 'echo child-approval-e2e' },
  });
  try {
    return await withPage(browser, gateway, async (page, _context, pageErrors) => {
      await waitForDeepText(page, 'echo child-approval-e2e');
      await page.screenshot({ path: path.join(outDir, 'approval-bubble.png') });
      return { scenario: 'child-approval-bubble', ok: pageErrors.length === 0, pageErrors };
    });
  } finally {
    gateway.clearPending(threadId);
  }
}

async function runLockGateScenario(browser, gateway, outDir) {
  return withPage(browser, gateway, async (page, _context, pageErrors) => {
    gateway.setLocked(true);
    const needles = ['锁定', '解锁'];
    const start = Date.now();
    let found = false;
    for (;;) {
      const text = await getDeepText(page);
      if (needles.some((n) => text.includes(n))) {
        found = true;
        break;
      }
      if (Date.now() - start > 5000) break;
      await page.waitForTimeout(200);
    }
    await page.screenshot({ path: path.join(outDir, 'lock-curtain.png') });
    gateway.setLocked(false);
    const ok = found && pageErrors.length === 0;
    return { scenario: 'lock-gate-block', ok, pageErrors };
  });
}

async function runFakeEngineScenario(browser, gateway) {
  return withPage(browser, gateway, async (page, _context, pageErrors) => {
    await waitForDeepText(page, '初始会话已连接', 10000);
    gateway.pushThreadEvent('agent:main:main', 'lifecycle', { provider: 'fake-engine', phase: 'started' });
    gateway.pushThreadEvent('agent:main:main', 'assistant_message', { text: 'fake-engine-dispatch-ok' });
    gateway.pushThreadEvent('agent:main:main', 'turn_completed', { provider: 'fake-engine' });
    await waitForDeepText(page, 'fake-engine-dispatch-ok', 10000);
    const ok = pageErrors.length === 0;
    return { scenario: 'fake-external-engine-dispatch', ok, pageErrors };
  });
}

export async function runLiveBrowserE2e(options = {}) {
  const outDir = options.outDir || path.join(os.tmpdir(), 'metre-web-live-e2e', `run-${Date.now()}`);
  fs.mkdirSync(outDir, { recursive: true });

  if (options.dryRun) {
    const report = { schema: T1_REPORT_SCHEMA, dryRun: true, scenarios: T1_SCENARIOS, ok: true, generatedAt: new Date().toISOString() };
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
    return report;
  }

  let gateway;
  let browser;
  try {
    gateway = await startIsolatedLiveGateway({ distDir: options.distDir, port: 0 });
    gateway.pushThreadEvent('agent:main:main', 'assistant_message', { text: '初始会话已连接' });
    const { playwright } = await import('../study-desk/harness.mjs');
    const pw = playwright();
    const browserType = options.browser === 'webkit' ? pw.webkit : pw.chromium;
    browser = await browserType.launch({ headless: true });

    const results = [
      await runReconnectScenario(browser, gateway, outDir, options.disconnectMs ?? 30000),
      await runDualWindowScenario(browser, gateway, outDir),
      await runChildApprovalScenario(browser, gateway, outDir),
      await runLockGateScenario(browser, gateway, outDir),
      await runFakeEngineScenario(browser, gateway),
    ];

    const report = {
      schema: T1_REPORT_SCHEMA,
      dryRun: false,
      scenarios: T1_SCENARIOS,
      results,
      ok: results.every((r) => r.ok),
      generatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
    return report;
  } finally {
    if (browser) await browser.close();
    if (gateway) await gateway.close();
  }
}

async function main() {
  const options = parseLiveE2eArgs(process.argv.slice(2));
  const report = await runLiveBrowserE2e(options);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(`${(err && err.stack) || err}\n`);
    process.exitCode = 1;
  });
}
