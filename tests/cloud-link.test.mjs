// 手机连接：连接服务 + 电脑端连接器 + 假网关，全程真 WebSocket。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createLinkServer, createRelay, openStore} from '../services/cloud-link/server.mjs';
import {createMemberMemory} from '../services/cloud-link/member-memory.mjs';
import {scanLocalUserMemory, syncMemoryWithCloud} from '../services/mode-architecture/memory-cloud-sync.mjs';
import {isPhoneConnect, JOIN, startPhoneLink} from '../services/mode-architecture/phone-link.mjs';
import {OPEN, TEXT, encode, decode, safeCode, safeReason} from '../services/mode-architecture/phone-link-protocol.mjs';

const {WebSocketServer, WebSocket} = createRequire(import.meta.url)('ws');
const TOKENS = {alice: 'alice-access-token-0123456789', bob: 'bob-access-token-0123456789'};
const until = async (check, label = 'condition') => { for (let i = 0; i < 300; i++) { const value = await check(); if (value) return value; await new Promise(r => setTimeout(r, 10)); } throw new Error(`timeout: ${label}`); };
const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));

function fakeAccounts() {
  const users = {[TOKENS.alice]: 1, [TOKENS.bob]: 2}, tokens = [], revoked = [];
  let next = 1;
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname, userId = users[init.headers.Authorization.slice(7)], at = `${init.method} ${path}`;
    const reply = (data, status = 200) => ({ok: status < 300, status, text: async () => JSON.stringify({success: status < 300, data})});
    if (!userId) return reply(null, 401);
    if (at === 'GET /api/user/self') return reply({id: userId, username: `user${userId}`, status: 1});
    if (at === 'POST /api/token/') { tokens.push({id: next++, userId, name: JSON.parse(init.body).name}); return reply(null); }
    if (at === 'GET /api/token/') return reply({items: tokens.filter(t => t.userId === userId)});
    if (at === 'GET /api/user/sessions') return reply([{sid: `sid-${userId}`, current: true}]);
    const key = /^POST \/api\/token\/(\d+)\/key$/.exec(at); if (key) return reply({key: `key${key[1]}`});
    const drop = /^DELETE \/api\/token\/(\d+)$/.exec(at); if (drop) { tokens.splice(tokens.findIndex(t => t.id === Number(drop[1]) && t.userId === userId), 1); return reply(null); }
    if (init.method === 'DELETE' && path.startsWith('/api/user/sessions/')) { revoked.push(path.split('/').at(-1)); return reply(null); }
    return reply(null, 404);
  };
  return {fetchImpl, tokens, revoked, users};
}

async function rig(t, options = {}) {
  const accounts = fakeAccounts(), store = openStore(':memory:');
  const link = createLinkServer({store, WebSocketServer, relay: createRelay({base: 'http://relay', fetchImpl: accounts.fetchImpl}), log: () => {}, ...options});
  const port = await listen(link.server);
  // 假网关：回显，并记下握手头。
  const seen = [], gatewayHttp = http.createServer(), gateway = new WebSocketServer({server: gatewayHttp});
  gateway.on('connection', (ws, req) => {
    seen.push(req.headers);
    ws.send('hello');
    ws.on('message', (data, binary) => { if (String(data) === 'bye') ws.close(4321, 'gateway says bye'); else ws.send(data, {binary}); });
  });
  const gatewayPort = await listen(gatewayHttp), links = [];
  t.after(async () => { for (const l of links) l.stop(); for (const ws of gateway.clients) ws.terminate(); gatewayHttp.close(); await link.close(); store.close(); });
  const api = async (method, path, {user = 'alice', link: linkToken, body} = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/pinkie/v1${path}`, {method, headers: {...(linkToken ? {'X-Pinkie-Link': linkToken} : {Authorization: `Bearer ${TOKENS[user] || user}`}), ...(body ? {'Content-Type': 'application/json'} : {})}, body: body && JSON.stringify(body)});
    return {status: res.status, body: await res.json()};
  };
  const device = async (platform, user = 'alice') => { const r = await api('POST', '/devices', {user, body: {name: `${user} ${platform}`, platform, version: '1'}}); assert.equal(r.status, 200, JSON.stringify(r.body)); return {id: r.body.device.id, ...r.body}; };
  const computer = async (dev, extra = {}) => {
    const states = [];
    const l = startPhoneLink({url: `ws://127.0.0.1:${port}/pinkie/v1/link/host`, linkToken: dev.link_token, gatewayUrl: `ws://127.0.0.1:${gatewayPort}`, onState: s => states.push(s), minDelayMs: 20, maxDelayMs: 50, admit: () => true, ...extra});
    links.push(l); await until(() => states.includes('online'), 'computer online');
    return Object.assign(l, {states});
  };
  const phone = (dev, hostId, byHeader = false) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${byHeader ? '/' : `/pinkie/v1/link/to/${hostId}`}`, {headers: {'X-Pinkie-Link': dev.link_token, 'X-Real-IP': '203.0.113.9', ...(byHeader ? {'X-Pinkie-Host': hostId} : {})}});
    ws.inbox = []; ws.closed = new Promise(r => ws.on('close', (code, reason) => r({code, reason: String(reason)})));
    ws.on('message', (data, binary) => ws.inbox.push(binary ? data : String(data)));
    ws.on('unexpected-response', (_req, res) => { res.resume(); reject(Object.assign(new Error('refused'), {status: res.statusCode})); });
    ws.on('open', () => resolve(ws)); ws.on('error', reject);
  });
  return {api, device, computer, phone, accounts, seen, link, port, store};
}

test('phone reaches the gateway through the computer: text, binary, order and close codes survive', async t => {
  const r = await rig(t), pc = await r.device('windows'), ph = await r.device('android');
  await r.computer(pc);
  const a = await r.phone(ph, pc.id), b = await r.phone(ph, pc.id);
  await until(() => a.inbox[0] === 'hello' && b.inbox[0] === 'hello');
  for (let i = 0; i < 50; i++) a.send(`a${i} 你好`);
  const blob = Buffer.alloc(3 * 1024 * 1024, 7); b.send(blob);
  await until(() => a.inbox.length === 51 && b.inbox.length === 2, 'echo');
  assert.deepEqual(a.inbox.slice(1), Array.from({length: 50}, (_, i) => `a${i} 你好`));
  assert.ok(Buffer.isBuffer(b.inbox[1]) && b.inbox[1].equals(blob));
  a.send('bye');
  assert.deepEqual(await a.closed, {code: 4321, reason: 'gateway says bye'});
  b.send('still here'); await until(() => b.inbox.at(-1) === 'still here');
});

test('the gateway always sees a forwarded client, never a local one', async t => {
  const r = await rig(t), pc = await r.device('macos'), ph = await r.device('ios');
  await r.computer(pc); await r.phone(ph, pc.id);
  await until(() => r.seen.length);
  assert.equal(r.seen[0]['x-forwarded-for'], '203.0.113.9');
  assert.equal(r.seen[0]['x-pinkie-link'], undefined);
});

test('only the phone app gets through: nothing can pose as the local console to skip pairing', async t => {
  const r = await rig(t), pc = await r.device('windows'), ph = await r.device('android');
  await r.computer(pc, {admit: isPhoneConnect});
  const connect = (id, device = {id: 'd', publicKey: 'k'}) => JSON.stringify({type: 'req', id: '1', method: 'connect', params: {client: {id}, device}});
  const app = await r.phone(ph, pc.id);
  app.send(connect('openclaw-android')); app.send('later frames are not inspected');
  await until(() => app.inbox.length === 3, 'phone app admitted');
  const apple = await r.phone(ph, pc.id); apple.send(Buffer.from(connect('openclaw-ios'))); await until(() => apple.inbox.length === 2, 'the iOS app sends its JSON as binary frames');
  for (const first of [connect('openclaw-control-ui'), connect('gateway-client'), connect('cli'), connect('openclaw-android', null), '{"type":"req","method":"health"}', 'nonsense', Buffer.from(connect('openclaw-control-ui')), Buffer.from('nonsense')]) {
    const ws = await r.phone(ph, pc.id);
    ws.send(first);
    assert.equal((await ws.closed).code, 4005);
    assert.ok(ws.inbox.length <= 1, 'the gateway never answered it');
  }
});

test('another account can neither see, reach nor remove my computer', async t => {
  const r = await rig(t), pc = await r.device('windows'), evil = await r.device('android', 'bob');
  await r.computer(pc);
  await assert.rejects(r.phone(evil, pc.id), e => e.status === 404);
  assert.deepEqual((await r.api('GET', '/devices', {user: 'bob'})).body.devices.map(d => d.id), [evil.id]);
  assert.equal((await r.api('DELETE', `/devices/${pc.id}`, {user: 'bob'})).status, 404);
  await r.api('POST', '/events', {link: pc.link_token, body: {kind: 'done', title: '私事'}});
  assert.deepEqual((await r.api('GET', '/events', {link: evil.link_token})).body.events, []);
  assert.equal((await r.api('GET', '/devices')).body.devices[0].online, true);
});

test('a phone lists its own computers with nothing but its device credential', async t => {
  const r = await rig(t), pc = await r.device('windows'), ph = await r.device('android'), stranger = await r.device('android', 'bob');
  await r.computer(pc);
  const mine = await r.api('GET', '/devices', {link: ph.link_token});
  assert.equal(mine.body.self, ph.id);
  assert.deepEqual(mine.body.devices.map(d => [d.id, d.online]).sort(), [[pc.id, true], [ph.id, undefined]].sort());
  assert.deepEqual((await r.api('GET', '/devices', {link: stranger.link_token})).body.devices.map(d => d.id), [stranger.id]);
  assert.equal((await r.api('GET', '/devices', {link: 'x'.repeat(43)})).status, 401);
  assert.ok(!/token|sid/.test(JSON.stringify(mine.body)));
});

test('bad or missing credentials are refused everywhere', async t => {
  const r = await rig(t), pc = await r.device('windows'), ph = await r.device('android');
  assert.equal((await r.api('GET', '/devices', {user: 'unknown-access-token-000000'})).status, 401);
  assert.equal((await r.api('GET', '/events', {link: 'x'.repeat(43)})).status, 401);
  await assert.rejects(r.phone({link_token: 'x'.repeat(43)}, pc.id), e => e.status === 401);
  await assert.rejects(r.phone(ph, pc.id), e => e.status === 404);
  assert.equal((await r.api('POST', '/events', {link: ph.link_token, body: {kind: 'done', title: 'x'}})).status, 403);
  assert.equal((await r.api('POST', '/devices', {body: {platform: 'toaster'}})).status, 400);
});

test('secrets are returned once and only their hash is stored', async t => {
  const r = await rig(t), pc = await r.device('windows');
  assert.match(pc.key, /^sk-key\d+$/); assert.match(pc.link_token, /^[\w-]{43}$/);
  const rows = JSON.stringify(r.store.db.prepare('SELECT * FROM devices').all()), listed = JSON.stringify((await r.api('GET', '/devices')).body);
  for (const text of [rows, listed]) assert.ok(!text.includes(pc.link_token) && !text.includes(pc.key));
  assert.ok(!/token_id|sid/.test(listed));
});

test('removing a phone cuts it off at once, others keep working', async t => {
  const r = await rig(t), pc = await r.device('windows'), lost = await r.device('android'), kept = await r.device('ios');
  await r.computer(pc);
  const a = await r.phone(lost, pc.id), b = await r.phone(kept, pc.id);
  const before = r.accounts.tokens.length;
  assert.deepEqual((await r.api('DELETE', `/devices/${lost.id}`)).body, {ok: true, key_disabled: true});
  assert.equal((await a.closed).code, 4001);
  assert.equal(r.accounts.tokens.length, before - 1); assert.deepEqual(r.accounts.revoked, ['sid-1']);
  await assert.rejects(r.phone(lost, pc.id), e => e.status === 401);
  b.send('ok'); await until(() => b.inbox.at(-1) === 'ok');
});

test('removing the computer stops its connector for good, also when it was offline at the time', async t => {
  const r = await rig(t), pc = await r.device('windows'), ph = await r.device('android'), l = await r.computer(pc), a = await r.phone(ph, pc.id);
  await r.api('DELETE', `/devices/${pc.id}`);
  await until(() => l.states.at(-1) === 'removed');
  assert.ok([4001, 4004].includes((await a.closed).code));
  const states = [], gone = startPhoneLink({url: `ws://127.0.0.1:${r.port}/pinkie/v1/link/host`, linkToken: pc.link_token, gatewayUrl: 'ws://127.0.0.1:9', onState: s => states.push(s), minDelayMs: 10,
    isRevoked: async () => (await r.api('GET', '/events', {link: pc.link_token})).status === 401});
  t.after(() => gone.stop());
  await until(() => states.at(-1) === 'removed');
});

test('the computer reconnects by itself and a newer connection replaces the old one', async t => {
  const r = await rig(t), pc = await r.device('windows'), ph = await r.device('android'), first = await r.computer(pc);
  const second = await r.computer(pc);
  await until(() => first.states.at(-1) === 'replaced');
  assert.equal(second.states.at(-1), 'online');
  const a = await r.phone(ph, pc.id); await until(() => a.inbox[0] === 'hello');
  second.stop();
  assert.equal((await a.closed).code, 4004);
  await until(async () => !(await r.api('GET', '/devices')).body.devices[0].online);
});

test('a silent dead line is noticed and reconnected', async t => {
  const silent = new WebSocketServer({port: 0, host: '127.0.0.1'}); let connections = 0;
  silent.on('connection', () => { connections++; });
  await new Promise(r => silent.once('listening', r));
  const l = startPhoneLink({url: `ws://127.0.0.1:${silent.address().port}`, linkToken: 'x', gatewayUrl: 'ws://127.0.0.1:9', minDelayMs: 5, maxDelayMs: 5, pingMs: 20});
  t.after(() => { l.stop(); for (const ws of silent.clients) ws.terminate(); silent.close(); });
  await until(() => connections >= 2, 'reconnect');
});

test('an app that only knows a host name picks the computer with a header', async t => {
  const r = await rig(t), pc = await r.device('windows'), ph = await r.device('android'), evil = await r.device('android', 'bob');
  await r.computer(pc);
  const a = await r.phone(ph, pc.id, true); await until(() => a.inbox[0] === 'hello');
  await assert.rejects(r.phone(evil, pc.id, true), e => e.status === 404);
  await assert.rejects(r.phone(ph, '../../x', true), e => e.status === 404);
});

test('a device can sign itself out; its leftover key goes at the next sign-in', async t => {
  const r = await rig(t), pc = await r.device('windows'), kept = await r.device('macos'), l = await r.computer(pc);
  r.accounts.tokens.push({id: 900, userId: 1, name: '我自己建的'});
  assert.equal((await r.api('DELETE', '/self', {link: pc.link_token})).status, 200);
  await until(() => l.states.at(-1) === 'removed');
  assert.equal((await r.api('GET', '/events', {link: pc.link_token})).status, 401);
  const again = await r.device('windows');
  assert.deepEqual(r.accounts.tokens.map(t => t.name), [`碧琪·${kept.id}`, '我自己建的', `碧琪·${again.id}`]);
});

test('events are ordered, limited to the kinds the phone knows and expire', async t => {
  let clock = 1_800_000_000_000; const r = await rig(t, {now: () => clock}), pc = await r.device('windows'), ph = await r.device('android');
  const post = body => r.api('POST', '/events', {link: pc.link_token, body});
  await post({kind: 'approval', title: '要发邮件，等你确认', session: 's1'}); await post({kind: 'done', title: '报告写好了'});
  assert.equal((await post({kind: 'spam', title: 'x'})).status, 400);
  const got = (await r.api('GET', '/events', {link: ph.link_token})).body;
  assert.deepEqual(got.events.map(e => e.title), ['要发邮件，等你确认', '报告写好了']);
  assert.deepEqual((await r.api('GET', `/events?after=${got.seq}`, {link: ph.link_token})).body, {events: [], seq: got.seq});
  clock += 8 * 24 * 3600_000;
  assert.deepEqual((await r.api('GET', '/events', {link: ph.link_token})).body.events, []);
});

test('too many requests from one account are slowed down', async t => {
  const r = await rig(t, {perMinute: 5}); let last;
  for (let i = 0; i < 7; i++) last = await r.api('GET', '/me');
  assert.equal(last.status, 429);
});

test('frames and close codes', () => {
  assert.deepEqual({...decode(encode(4_000_000_000, TEXT, '好'))}, {channel: 4_000_000_000, type: TEXT, payload: Buffer.from('好')});
  assert.equal(decode(Buffer.from([0, 0, 0, 1, 9])), null); assert.equal(decode(Buffer.alloc(3)), null); assert.equal(OPEN, 1);
  assert.equal(safeCode(1000), 1000); assert.equal(safeCode(4321), 4321); assert.equal(safeCode(1006), 1011); assert.equal(safeCode(undefined), 1011);
  assert.ok(Buffer.byteLength(safeReason('好'.repeat(100))) <= 123);
});

test('a phone on the same account joins without any code; another account cannot even reach the computer', async t => {
  const r = await rig(t), pc = await r.device('windows'), ph = await r.device('android'), asked = [];
  await r.computer(pc, {admit: isPhoneConnect, join: async device => { asked.push(device); return {token: 'one-time'}; }});
  const a = await r.phone(ph, pc.id, true); a.send(JOIN);
  assert.equal((await a.closed).code, 1000);
  assert.deepEqual(JSON.parse(a.inbox.at(-1)), {type: 'pinkie.join', bootstrapToken: 'one-time'}); assert.deepEqual(asked, [ph.id]);
  const other = await r.device('android', TOKENS.bob);
  await assert.rejects(r.phone(other, pc.id), {status: 404}); assert.equal(asked.length, 1);
  // 说过 join 的那条连接不能接着当网关用；冒充控制台照样被断开。
  const b = await r.phone(ph, pc.id); b.send('{"type":"req","id":"1","method":"connect","params":{"client":{"id":"openclaw-control-ui"}}}');
  assert.equal((await b.closed).code, 4005);
});

test('joining is refused when switched off, broken, or asked for too often', async t => {
  const r = await rig(t), pc = await r.device('windows'), ph = await r.device('android');
  const broken = await r.computer(pc, {admit: isPhoneConnect, join: async () => { throw new Error('x'); }});
  const a = await r.phone(ph, pc.id); a.send(JOIN); assert.equal((await a.closed).code, 4006); broken.stop();
  let given = 0; await r.computer(pc, {admit: isPhoneConnect, join: async () => ({token: `t${given += 1}`})});
  const codes = []; for (let i = 0; i < 11; i += 1) { const ws = await r.phone(ph, pc.id); ws.send(JOIN); codes.push((await ws.closed).code); }
  assert.deepEqual([codes.filter(code => code === 1000).length, codes.at(-1), given], [10, 4029, 10]);
});

test('member memory sync: desktop push skips secrets, blocks stale overwrite on admin edit, and backs up before pull', async t => {
  const r = await rig(t), pc = await r.device('windows', 'alice'), bobPc = await r.device('windows', 'bob');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-mem-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));

  const chatDir = path.join(home, '.openclaw', 'workspace');
  const projDir = path.join(home, '.openclaw', 'workspace-project');
  fs.mkdirSync(path.join(chatDir, 'memory'), {recursive: true});
  fs.mkdirSync(projDir, {recursive: true});
  fs.writeFileSync(path.join(chatDir, 'USER.md'), '# 用户画像\n喜欢简洁中文\n');
  fs.writeFileSync(path.join(chatDir, 'memory', 'INDEX.md'), '# Index\n- 长期项目\n');
  // 含敏感密钥的文件必须被本地扫描自动忽略，绝不上传
  fs.writeFileSync(path.join(chatDir, 'TOOLS.md'), 'api_key: sk-secret-should-not-upload\n');
  fs.writeFileSync(path.join(projDir, 'MEMORY.md'), '# 项目记忆\n- 架构说明\n');

  const scanned = scanLocalUserMemory({home});
  assert.deepEqual(scanned.map(f => `${f.mode}/${f.path}`).sort(), ['chat/USER.md', 'chat/memory/INDEX.md', 'project/MEMORY.md']);

  const base = `http://127.0.0.1:${r.port}`;
  // 1. 首次推送到云端
  const firstPush = await syncMemoryWithCloud({base, linkToken: pc.link_token, home, createSnapshot: true});
  assert.deepEqual([firstPush.direction, firstPush.uploaded], ['push', 3]);

  // 2. 再次同步无变化返回 noop，且 bob 隔离不可见 alice 记忆
  assert.equal((await syncMemoryWithCloud({base, linkToken: pc.link_token, home})).direction, 'noop');
  assert.deepEqual((await r.api('GET', '/memory/manifest', {link: bobPc.link_token})).body.files, []);

  // 3. 管理员在中控台直接修改了 alice 的 USER.md（设置 pending_pull = 1）
  const mem = createMemberMemory(r.store.db);
  mem.putFile(1, {mode: 'chat', path: 'USER.md', content: '# 用户画像\n管理员修复后的版本\n', actor: 'admin', note: '修复损坏记忆'});

  // 直接强推旧版被云端拒绝（pullRequired=true），防止覆盖管理员修复
  const blocked = await r.api('POST', '/memory/push', {
    link: pc.link_token,
    body: {files: [{mode: 'chat', path: 'USER.md', content: 'stale local'}]},
  });
  assert.equal(blocked.body.pullRequired, true);

  // 4. 正常走 syncMemoryWithCloud：自动先留本机备份，再拉取管理员修复版覆盖本地
  const pulled = await syncMemoryWithCloud({base, linkToken: pc.link_token, home, now: () => 123456789});
  assert.deepEqual([pulled.direction, pulled.written, pulled.backedUp], ['pull', 1, 1]);
  assert.equal(fs.readFileSync(path.join(chatDir, 'USER.md'), 'utf8'), '# 用户画像\n管理员修复后的版本\n');
  assert.equal(fs.readFileSync(path.join(home, '.openclaw', 'backups', 'memory-pull-123456789', 'chat', 'USER.md'), 'utf8'), '# 用户画像\n喜欢简洁中文\n');

  // 5. 拉取后 pendingPull 清除，用户后续修改可正常推上云端
  fs.writeFileSync(path.join(chatDir, 'USER.md'), '# 用户画像\n管理员修复后的版本\n- 新增一条\n');
  const nextPush = await syncMemoryWithCloud({base, linkToken: pc.link_token, home});
  assert.deepEqual([nextPush.direction, nextPush.uploaded], ['push', 1]);
});
