// 慢网：大块数据没传完时，心跳会排在后面。只要数据还在走，连接服务就不能当成断线。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {createRequire} from 'node:module';
import {createLinkServer, createRelay, openStore} from '../services/cloud-link/server.mjs';
import {startPhoneLink} from '../services/mode-architecture/phone-link.mjs';

const {WebSocketServer, WebSocket} = createRequire(import.meta.url)('ws');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (check, label, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await check(); if (v) return v; await sleep(10); } throw new Error(`timeout: ${label}`); };
const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const PING = 300, RATE = 2 * 1024 * 1024, BLOB = Buffer.alloc(5 * 1024 * 1024, 7);

// 限速转发：每个方向单独定速度，0 = 不限，stalled 时一个字节也不走。
async function slowProxy(t, target, {up = 0, down = 0}) {
  const state = {stalled: false}, sockets = new Set();
  const pipe = (from, to, rate) => {
    from.on('data', async chunk => {
      from.pause();
      if (rate) await sleep(chunk.length / rate * 1000);
      while (state.stalled && !to.destroyed) await sleep(20);
      if (to.destroyed) return;
      if (to.write(chunk)) from.resume(); else to.once('drain', () => from.resume());
    });
    from.on('close', () => to.destroy()); from.on('error', () => {});
  };
  const server = net.createServer(client => { const far = net.connect(target, '127.0.0.1'); sockets.add(client).add(far); pipe(client, far, up); pipe(far, client, down); });
  const port = await listen(server);
  t.after(() => { for (const s of sockets) s.destroy(); server.close(); });
  return {port, state};
}

async function rig(t, {pcUp = 0, phoneDown = 0}) {
  const store = openStore(':memory:');
  let tokens = 0;
  const relay = createRelay({base: 'http://relay', fetchImpl: async (url, init) => {
    const at = `${init.method} ${new URL(url).pathname}`, reply = data => ({ok: true, status: 200, text: async () => JSON.stringify({success: true, data})});
    if (at === 'GET /api/user/self') return reply({id: 1, username: 'u', status: 1});
    if (at === 'POST /api/token/') { tokens++; relay.name = JSON.parse(init.body).name; return reply(null); }
    if (at === 'GET /api/token/') return reply({items: [{id: tokens, userId: 1, name: relay.name}]});
    if (at.endsWith('/key')) return reply({key: `key${tokens}`});
    return reply([]);
  }});
  const link = createLinkServer({store, WebSocketServer, relay, log: () => {}, pingMs: PING, slowest: RATE / 2}), port = await listen(link.server);
  const gatewayHttp = http.createServer(), gateway = new WebSocketServer({server: gatewayHttp});
  gateway.on('connection', ws => ws.on('message', data => ws.send(String(data) === 'big' ? BLOB : data, {binary: String(data) === 'big'})));
  const gatewayPort = await listen(gatewayHttp);
  const device = async platform => (await (await fetch(`http://127.0.0.1:${port}/pinkie/v1/devices`, {method: 'POST', headers: {Authorization: 'Bearer some-access-token-0123456789', 'Content-Type': 'application/json'}, body: JSON.stringify({name: platform, platform, version: '1'})})).json());
  const pc = await device('windows'), ph = await device('android');
  const pcSide = await slowProxy(t, port, {up: pcUp}), phoneSide = await slowProxy(t, port, {down: phoneDown});
  const states = [];
  const computer = startPhoneLink({url: `ws://127.0.0.1:${pcSide.port}/pinkie/v1/link/host`, linkToken: pc.link_token, gatewayUrl: `ws://127.0.0.1:${gatewayPort}`, onState: s => states.push(s), minDelayMs: 20, maxDelayMs: 50, admit: () => true, pingMs: PING});
  t.after(async () => { computer.stop(); for (const ws of gateway.clients) ws.terminate(); gatewayHttp.close(); await link.close(); store.close(); });
  await until(() => states.includes('online'), 'computer online');
  const phone = new WebSocket(`ws://127.0.0.1:${phoneSide.port}/pinkie/v1/link/to/${pc.device.id}`, {headers: {'X-Pinkie-Link': ph.link_token}});
  const got = []; let closed = null;
  phone.on('message', data => got.push(data)); phone.on('error', () => {}); phone.on('close', code => { closed = code; });
  await until(() => phone.readyState === 1, 'phone open');
  return {phone, got, states, pcSide, phoneSide, closed: () => closed};
}

for (const [name, speed] of [['the computer uploads slowly', {pcUp: RATE}], ['the phone downloads slowly', {phoneDown: RATE}]]) {
  test(`a big answer survives when ${name}`, async t => {
    const r = await rig(t, speed);
    r.phone.send('big');
    await until(() => r.got.length || r.closed() !== null, 'big answer or a drop');
    assert.equal(r.closed(), null, 'the phone was cut off while data was still flowing');
    assert.equal(r.got[0].length, BLOB.length);
    assert.deepEqual(r.states, ['connecting', 'online'], 'the computer never dropped');
    r.phone.send('still here');
    await until(() => String(r.got.at(-1)) === 'still here', 'the line still works');
  });
}

for (const side of ['pcSide', 'phoneSide']) {
  test(`a dead line is still noticed: ${side}`, async t => {
    const r = await rig(t, {});
    r[side].state.stalled = true;
    if (side === 'pcSide') await until(() => r.closed() !== null, 'phone told the computer is gone', PING * 12);
    else {
      // 手机断网：连接服务收掉它，电脑那边也跟着关。
      await sleep(PING * 5); r.phoneSide.state.stalled = false;
      await until(() => r.closed() !== null, 'dead phone dropped', PING * 12);
    }
  });
}
