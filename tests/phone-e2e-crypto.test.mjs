// 端到端加密：X25519 + Ed25519 身份钉扎 + HKDF-SHA256 + AES-256-GCM，经真实 cloud-link 中转验证中转层不可见明文。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createLinkServer, createRelay, openStore} from '../services/cloud-link/server.mjs';
import {isPhoneConnect, JOIN, startPhoneLink} from '../services/mode-architecture/phone-link.mjs';
import {
  acceptE2EHello,
  beginE2EHandshake,
  loadOrCreateIdentity,
} from '../services/mode-architecture/phone-e2e-crypto.mjs';

const {WebSocketServer, WebSocket} = createRequire(import.meta.url)('ws');
const TOKENS = {alice: 'alice-e2e-token-0123456789'};
const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const until = async (check, label = 'condition') => {
  for (let i = 0; i < 300; i++) {
    const value = await check();
    if (value) return value;
    await new Promise(r => setTimeout(r, 10));
  }
  throw new Error(`timeout: ${label}`);
};

test('e2e identity persists across restarts and verifies signatures and MITM pinning', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-e2e-id-'));
  try {
    const first = loadOrCreateIdentity(dir);
    const second = loadOrCreateIdentity(dir);
    assert.equal(second.idPk, first.idPk);
    assert.ok(fs.existsSync(path.join(dir, 'phone-e2e-identity.json')));

    const client = beginE2EHandshake();
    const {ack, session: host} = acceptE2EHello(client.hello, first);
    const {idPk, session: phone} = client.finish(ack);
    assert.equal(idPk, first.idPk);

    // Bidirectional text & binary frames round-trip with strict monotonic counters.
    const c1 = phone.seal('你好碧琪', false);
    assert.ok(!c1.toString('utf8').includes('你好碧琪'));
    assert.deepEqual(host.open(c1), {isBinary: false, data: '你好碧琪'});

    const rawBin = Buffer.from([1, 2, 3, 4, 255, 0, 42]);
    const c2 = host.seal(rawBin, true);
    const opened = host.open;
    const dec = phone.open(c2);
    assert.equal(dec.isBinary, true);
    assert.ok(Buffer.isBuffer(dec.data) && dec.data.equals(rawBin));
    assert.equal(typeof opened, 'function');

    // Replay, tampering, and wrong-direction frames all fail.
    assert.throws(() => host.open(c1), /sequence mismatch/);
    const tampered = Buffer.from(phone.seal('secret', false));
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(() => host.open(tampered));
    const headerTampered = Buffer.from(phone.seal('secret2', false));
    headerTampered[2] ^= 1;
    assert.throws(() => host.open(headerTampered));

    // Active MITM with a different host identity is blocked by pinnedIdPk.
    const impostor = loadOrCreateIdentity();
    const cMitm = beginE2EHandshake();
    const forgedAck = acceptE2EHello(cMitm.hello, impostor).ack;
    assert.throws(() => cMitm.finish(forgedAck, {pinnedIdPk: first.idPk}), err => err.code === 'IDENTITY_MISMATCH');

    // Forged signature claiming the real idPk is rejected.
    const badSigAck = {...forgedAck, idPk: first.idPk};
    assert.throws(() => cMitm.finish(badSigAck, {pinnedIdPk: first.idPk}), err => err.code === 'BAD_SIGNATURE');
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('e2e tunnel over cloud-link hides join tokens, chat text, and binary payloads from the relay', async t => {
  const tokens = [];
  let next = 1;
  const fetchImpl = async (url, init) => {
    const p = new URL(url).pathname;
    const reply = (data, status = 200) => ({ok: status < 300, status, text: async () => JSON.stringify({success: status < 300, data})});
    if (init.headers.Authorization !== `Bearer ${TOKENS.alice}`) return reply(null, 401);
    if (`${init.method} ${p}` === 'GET /api/user/self') return reply({id: 1, username: 'alice', status: 1});
    if (`${init.method} ${p}` === 'POST /api/token/') { tokens.push({id: next++, name: JSON.parse(init.body).name}); return reply(null); }
    if (`${init.method} ${p}` === 'GET /api/token/') return reply({items: tokens});
    const key = /^POST \/api\/token\/(\d+)\/key$/.exec(`${init.method} ${p}`);
    if (key) return reply({key: `k${key[1]}`});
    return reply(null, 404);
  };
  const store = openStore(':memory:');
  const link = createLinkServer({store, WebSocketServer, relay: createRelay({base: 'http://relay', fetchImpl}), log: () => {}});
  const port = await listen(link.server);

  const gatewayHttp = http.createServer();
  const gateway = new WebSocketServer({server: gatewayHttp});
  gateway.on('connection', ws => {
    ws.send('gateway-hello-secret-challenge');
    ws.on('message', (data, binary) => {
      if (String(data) === 'bye') ws.close(4321, 'e2e bye');
      else ws.send(data, {binary});
    });
  });
  const gatewayPort = await listen(gatewayHttp);
  const identity = loadOrCreateIdentity();
  const links = [];
  t.after(async () => {
    for (const l of links) l.stop();
    for (const ws of gateway.clients) ws.terminate();
    gatewayHttp.close();
    await link.close();
    store.close();
  });

  const api = async (method, p, body) => {
    const res = await fetch(`http://127.0.0.1:${port}/pinkie/v1${p}`, {
      method,
      headers: {Authorization: `Bearer ${TOKENS.alice}`, 'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    });
    return res.json();
  };
  const pc = await api('POST', '/devices', {name: 'pc', platform: 'windows', version: '1'});
  const ph = await api('POST', '/devices', {name: 'ph', platform: 'android', version: '1'});

  // Tap ONLY frames sent on the cloud-link relay socket (not the local loopback gateway socket).
  const relayFrames = [];
  class SpyWebSocket extends WebSocket {
    constructor(address, ...rest) {
      super(address, ...rest);
      this._isRelay = String(address).includes('/pinkie/v1/link/host');
    }
    send(data, ...rest) {
      if (this._isRelay) relayFrames.push(Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(String(data)));
      return super.send(data, ...rest);
    }
  }

  const states = [];
  const hostLink = startPhoneLink({
    url: `ws://127.0.0.1:${port}/pinkie/v1/link/host`,
    linkToken: pc.link_token,
    gatewayUrl: `ws://127.0.0.1:${gatewayPort}`,
    WebSocketImpl: SpyWebSocket,
    onState: s => states.push(s),
    admit: isPhoneConnect,
    join: async () => ({token: 'super-secret-bootstrap-token-999'}),
    identity,
  });
  links.push(hostLink);
  await until(() => states.includes('online'), 'host online');

  const openPhoneWs = () => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/pinkie/v1/link/to/${pc.device.id}`, {
      headers: {'X-Pinkie-Link': ph.link_token},
    });
    ws.inbox = [];
    ws.closed = new Promise(r => ws.on('close', (code, reason) => r({code, reason: String(reason)})));
    ws.on('message', (data, binary) => ws.inbox.push({binary, data: binary ? Buffer.from(data) : String(data)}));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });

  // 1) Encrypted pinkie.join: bootstrapToken never appears in plaintext on the relay wire.
  const wsJoin = await openPhoneWs();
  const hJoin = beginE2EHandshake();
  wsJoin.send(JSON.stringify(hJoin.hello));
  const ackMsg = await until(() => wsJoin.inbox.find(m => !m.binary && m.data.includes('"pinkie.e2e.ack"')), 'join ack');
  const {idPk, session: sJoin} = hJoin.finish(JSON.parse(ackMsg.data));
  assert.equal(idPk, identity.idPk);
  wsJoin.send(sJoin.seal(JOIN, false));
  const encReplies = await until(() => {
    const bins = wsJoin.inbox.filter(m => m.binary);
    return bins.length >= 1 ? bins : null;
  }, 'encrypted join reply');
  const decryptedJoin = encReplies.map(m => sJoin.open(m.data).data);
  assert.ok(decryptedJoin.some(d => typeof d === 'string' && d.includes('super-secret-bootstrap-token-999')));
  assert.equal((await wsJoin.closed).code, 1000);

  // 2) Encrypted connect + chat + large binary frame + close code survival.
  const wsChat = await openPhoneWs();
  const hChat = beginE2EHandshake();
  wsChat.send(JSON.stringify(hChat.hello));
  const chatAck = await until(() => wsChat.inbox.find(m => !m.binary && m.data.includes('"pinkie.e2e.ack"')), 'chat ack');
  const {session: sChat} = hChat.finish(JSON.parse(chatAck.data), {pinnedIdPk: idPk});

  const connectReq = JSON.stringify({type: 'req', id: '1', method: 'connect', params: {client: {id: 'openclaw-android'}, device: {id: 'd1', publicKey: 'k1'}}});
  wsChat.send(sChat.seal(connectReq, false));
  wsChat.send(sChat.seal('机密对话内容-PRIVATE-MESSAGE-42', false));
  const img = Buffer.from('PRIVATE-SCREENSHOT-BYTES-9876543210'.repeat(1000));
  wsChat.send(sChat.seal(img, true));

  await until(() => wsChat.inbox.filter(m => m.binary).length >= 4, 'encrypted echoes');
  const decoded = wsChat.inbox.filter(m => m.binary).map(m => sChat.open(m.data));
  assert.equal(decoded[0].data, 'gateway-hello-secret-challenge');
  assert.equal(decoded[1].data, connectReq);
  assert.equal(decoded[2].data, '机密对话内容-PRIVATE-MESSAGE-42');
  assert.equal(decoded[3].isBinary, true);
  assert.ok(decoded[3].data.equals(img));

  // Verify the relay wire NEVER saw any plaintext payload or bootstrap token.
  assert.ok(relayFrames.length >= 4);
  const allWire = Buffer.concat(relayFrames);
  assert.equal(allWire.includes(Buffer.from('super-secret-bootstrap-token-999')), false);
  assert.equal(allWire.includes(Buffer.from('机密对话内容-PRIVATE-MESSAGE-42')), false);
  assert.equal(allWire.includes(Buffer.from('PRIVATE-SCREENSHOT-BYTES-9876543210')), false);

  // Close code propagates cleanly.
  wsChat.send(sChat.seal('bye', false));
  assert.deepEqual(await wsChat.closed, {code: 4321, reason: 'e2e bye'});

  // 3) Tampered or plaintext frame after E2E handshake closes with 4009.
  const wsBad = await openPhoneWs();
  const hBad = beginE2EHandshake();
  wsBad.send(JSON.stringify(hBad.hello));
  await until(() => wsBad.inbox.find(m => !m.binary && m.data.includes('"pinkie.e2e.ack"')), 'bad ack');
  wsBad.send('plaintext-after-e2e');
  assert.equal((await wsBad.closed).code, 4009);
});
