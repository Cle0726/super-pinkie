// 碧琪连接服务：让手机在外面也能连回自己的电脑。跑在中转站旁边，账号和积分仍归中转站（new-api）。
//
//   GET    /me, /devices            账号；我的设备（电脑带在线状态）。/devices 也接受 link_token，手机不用留着登录令牌
//   POST   /devices                 登记这台设备 → 它专用的模型密钥 key 和连接凭证 link_token（都只返回这一次）
//   DELETE /devices/{id}            下线：停用密钥、注销登录、断开连接
//   DELETE /self                    这台设备自己退出登录（用 link_token）
//   POST   /events                  电脑发一条提醒（任务完成、等你确认）        ┐ 用 link_token
//   GET    /events?after=0          手机按序号取提醒                              ┘
//   GET    /support                官网公开收款码（仅名称和图片，无需登录）
//   GET    /membership             会员档位和这周用量；POST /membership/redeem 用兑换码（见 membership.mjs；都也接受 link_token）
//   /signup、/password              注册和找回密码，不用登录（见 signup.mjs）；GET /user/reset 是邮件里那条链接的页面
//   WS     /link/host               电脑常驻连接                                  ┐ 请求头 X-Pinkie-Link: <link_token>
//   WS     /link/to/{电脑编号}       手机连这台电脑，数据原样转给电脑上的网关      ┘
//   WS     /  + 请求头 X-Pinkie-Host  同上；手机 App 的网关地址只认域名、不带路径，用请求头指路
//
// 这里只负责「是不是同一个人的设备」。手机能不能操作电脑，仍由电脑上的网关配对决定。
// 转发内容不落盘、不写日志；身份只看中转站对登录令牌的回答，不采信客户端报的用户编号。
import http from 'node:http';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {createMembership} from './membership.mjs';
import {createSignup} from './signup.mjs';
import {createMemberMemory} from './member-memory.mjs';
import {createTrafficRecorder} from './traffic.mjs';
import {OPEN, TEXT, BINARY, CLOSE, MAX_FRAME, encode, decode, safeCode, safeReason} from '../mode-architecture/phone-link-protocol.mjs';

const MAX_BODY = 64 * 1024;
const MAX_MEMORY_BODY = 2 * 1024 * 1024;
const MAX_DEVICES = 20;
const MAX_PHONES_PER_HOST = 8;
const MAX_BUFFER = 32 * 1024 * 1024;
const KEEP_EVENTS = 200;
const EVENT_TTL_MS = 7 * 24 * 3600_000;
const AUTH_CACHE_MS = 60_000;
const HOSTS = new Set(['windows', 'macos', 'linux']), PHONES = new Set(['android', 'ios']);

class HttpError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
const bad = message => new HttpError(400, 'BAD_REQUEST', message);
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, version TEXT NOT NULL,
      token_id INTEGER NOT NULL, sid TEXT NOT NULL, link_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS devices_user ON devices (user_id, created_at);
    CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, host_id TEXT NOT NULL, kind TEXT NOT NULL,
      title TEXT NOT NULL, body TEXT NOT NULL, session TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS events_user ON events (user_id, seq);
  `);
  const q = sql => db.prepare(sql);
  return {db, close: () => db.close(), s: {
    list: q('SELECT id, name, platform, version, token_id, sid, created_at FROM devices WHERE user_id = ? ORDER BY created_at, id'),
    add: q('INSERT INTO devices (id, user_id, name, platform, version, token_id, sid, link_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    drop: q('DELETE FROM devices WHERE user_id = ? AND id = ?'),
    byLink: q('SELECT id, user_id, name, platform FROM devices WHERE link_hash = ?'),
    addEvent: q('INSERT INTO events (user_id, host_id, kind, title, body, session, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    events: q('SELECT seq, host_id, kind, title, body, session, created_at FROM events WHERE user_id = ? AND seq > ? AND created_at > ? ORDER BY seq LIMIT 100'),
    trim: q('DELETE FROM events WHERE user_id = ? AND (created_at <= ? OR seq NOT IN (SELECT seq FROM events WHERE user_id = ? ORDER BY seq DESC LIMIT ?))'),
    dropEvents: q('DELETE FROM events WHERE user_id = ? AND host_id = ?'),
  }};
}

// 中转站：核对登录令牌，以及用用户自己的令牌开 / 停密钥。
export function createRelay({base, fetchImpl = globalThis.fetch, now = Date.now}) {
  const cache = new Map();
  async function request(token, route, {method = 'GET', body, userId} = {}) {
    const down = () => new HttpError(503, 'RELAY_DOWN', '账号服务暂时不可用，请稍后再试。');
    let response, json = null;
    try {
      response = await fetchImpl(base + route, {method, redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: {Authorization: `Bearer ${token}`, Accept: 'application/json', ...(userId ? {'New-Api-User': String(userId)} : {}), ...(body ? {'Content-Type': 'application/json'} : {})}, body: body ? JSON.stringify(body) : undefined});
      const text = await response.text();
      try { json = JSON.parse(text); } catch {}
    } catch { throw down(); }
    if (response.status >= 500) throw down();
    return {ok: response.ok && json !== null && json.success !== false, data: json?.data};
  }
  async function identify(token) {
    const key = sha256(token), hit = cache.get(key);
    if (hit && hit.until > now()) return hit.user;
    cache.delete(key);
    const {ok, data} = await request(token, '/api/user/self');
    if (!ok || !Number.isSafeInteger(data?.id) || data.id <= 0 || data.status !== 1) throw new HttpError(401, 'UNAUTHORIZED', '登录已失效，请重新登录。');
    const user = {id: data.id, username: String(data.username || '')};
    if (cache.size > 5000) cache.clear();
    cache.set(key, {user, until: now() + AUTH_CACHE_MS});
    return user;
  }
  const forget = userId => { for (const [key, hit] of cache) if (hit.user.id === userId) cache.delete(key); };
  return {request, identify, forget, base, fetchImpl};
}

export function createLinkServer({store, relay, admin = null, WebSocketServer, now = Date.now, perMinute = 120, pingMs = 30_000, log = console.log}) {
  const {s} = store;
  // 没配管理员令牌就没有会员和注册，其他照常。
  const signup = admin && createSignup({db: store.db, base: relay.base, fetchImpl: relay.fetchImpl, admin, HttpError, now, throttle});
  const membership = admin && createMembership({db: store.db, HttpError, now, allowed: signup.allowed, request: (route, init) => relay.request(admin.token, route, {...init, userId: admin.userId})});
  const memberMemory = createMemberMemory(store.db, {HttpError, now});
  const traffic = createTrafficRecorder(store.db, {now});
  const hosts = new Map();   // 电脑编号 → {ws, userId, phones: Map<路号, ws>, next}
  const hits = new Map();
  const wss = new WebSocketServer({noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false});

  function throttle(key, limit) {
    const minute = Math.floor(now() / 60_000), hit = hits.get(key);
    if (hits.size > 10_000) hits.clear();
    if (hit?.minute === minute) { if (++hit.count > limit) throw new HttpError(429, 'RATE_LIMITED', '请求太频繁，请稍后再试。'); }
    else hits.set(key, {minute, count: 1});
  }
  const ipOf = req => String(req.headers['x-real-ip'] || req.socket.remoteAddress || '');
  const text = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
  function linkDevice(req) {
    const token = String(req.headers['x-pinkie-link'] || '');
    const device = /^[\w-]{43}$/.test(token) ? s.byLink.get(sha256(token)) : null;
    if (!device) throw new HttpError(401, 'UNAUTHORIZED', '这台设备已下线，请重新登录。');
    return device;
  }

  function dropHost(id, code, reason) {
    const host = hosts.get(id);
    if (!host) return;
    hosts.delete(id);
    for (const phone of host.phones.values()) phone.close(4004, 'computer offline');
    host.ws.close(code, reason);
  }

  async function registerDevice(user, token, body) {
    if (s.list.all(user.id).length >= MAX_DEVICES) throw new HttpError(409, 'TOO_MANY_DEVICES', `最多登记 ${MAX_DEVICES} 台设备，请先下线不用的。`);
    if (!HOSTS.has(body.platform) && !PHONES.has(body.platform)) throw bad('platform 不对');
    const id = crypto.randomBytes(8).toString('hex'), tokenName = `碧琪·${id}`;
    const failed = () => new HttpError(502, 'KEY_FAILED', '没能开通这台设备的密钥，请稍后再试。');
    const made = await relay.request(token, '/api/token/', {method: 'POST', body: {name: tokenName, unlimited_quota: true, remain_quota: 0, expired_time: -1, model_limits_enabled: false, group: ''}});
    if (!made.ok) throw failed();
    const list = await relay.request(token, '/api/token/?p=1&size=100');
    const items = Array.isArray(list.data?.items) ? list.data.items : [], row = items.find(item => item?.name === tokenName);
    if (!row) throw failed();
    // 设备自己退出时没有账号令牌，停不了密钥；趁现在把没主的一起清掉。
    const known = new Set(s.list.all(user.id).map(item => item.token_id));
    for (const item of items) if (item !== row && /^碧琪·[0-9a-f]{16}$/.test(item?.name) && !known.has(item.id)) await relay.request(token, `/api/token/${item.id}`, {method: 'DELETE'}).catch(() => {});
    try {
      const shown = await relay.request(token, `/api/token/${row.id}/key`, {method: 'POST', body: {}});
      const key = String(shown.data?.key || '');
      if (!key) throw failed();
      const sessions = await relay.request(token, '/api/user/sessions');
      const sid = String((Array.isArray(sessions.data) ? sessions.data : []).find(item => item?.current)?.sid || '');
      const link = crypto.randomBytes(32).toString('base64url');
      const device = {id, name: text(body.name, 60) || '未命名设备', platform: body.platform, version: text(body.version, 32), created_at: now()};
      s.add.run(id, user.id, device.name, device.platform, device.version, row.id, sid, sha256(link), device.created_at);
      return {device, key: key.startsWith('sk-') ? key : `sk-${key}`, link_token: link};
    } catch (error) {
      await relay.request(token, `/api/token/${row.id}`, {method: 'DELETE'}).catch(() => {});
      throw error;
    }
  }

  function forgetDevice(userId, id) {
    s.drop.run(userId, id); s.dropEvents.run(userId, id);
    dropHost(id, 4001, 'device removed');
    for (const host of hosts.values()) for (const phone of host.phones.values()) if (phone.deviceId === id) phone.close(4001, 'device removed');
  }

  async function removeDevice(user, token, id) {
    const device = s.list.all(user.id).find(row => row.id === id);
    if (!device) throw new HttpError(404, 'NOT_FOUND', '没有这台设备。');
    // 先断连接、删登记：就算中转站没应答，这台设备也已经连不进来。
    forgetDevice(user.id, id);
    const gone = await relay.request(token, `/api/token/${device.token_id}`, {method: 'DELETE'}).catch(() => ({ok: false}));
    if (device.sid) await relay.request(token, `/api/user/sessions/${encodeURIComponent(device.sid)}`, {method: 'DELETE'}).catch(() => {});
    relay.forget(user.id);
    return {ok: true, key_disabled: gone.ok};
  }

  async function readBody(req, limit = MAX_BODY) {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'BAD_TYPE', '只接受 JSON。');
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > limit) throw new HttpError(413, 'TOO_LARGE', '内容太大。'); chunks.push(chunk); }
    let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw bad('JSON 格式不对'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('JSON 格式不对');
    return body;
  }

  const pathOf = req => new URL(req.url, 'http://local').pathname.replace(/^\/pinkie\/v1(?=\/)/, '');
  async function route(req) {
    const at = `${req.method} ${pathOf(req)}`;
    // features：中控台靠它知道这里认不认它改的会员设置。
    if (at === 'GET /health') {
      store.db.prepare('SELECT 1').get();
      let phones = 0;
      for (const host of hosts.values()) phones += host.phones.size;
      return {ok: true, hosts: hosts.size, phones, ...(membership ? {features: ['console-settings', 'member-memory', 'remote-traffic']} : {})};
    }
    throttle(`ip:${ipOf(req)}`, perMinute * 4);
    if (at === 'GET /support') return membership ? membership.publicSupport() : {enabled: false, methods: []};
    if (/^(GET|POST) \/(signup|password)(\/|$)/.test(at)) {
      if (!signup) throw new HttpError(503, 'SIGNUP_CLOSED', '现在还不能注册。');
      const ip = ipOf(req);
      if (at === 'GET /signup') return {open: await signup.open()};
      const step = {'POST /signup/code': signup.sendCode, 'POST /signup': signup.register, 'POST /password/code': signup.sendReset, 'POST /password/reset': signup.reset}[at];
      if (step) return step(await readBody(req), ip);
    }
    if (at === 'DELETE /self') { const device = linkDevice(req); forgetDevice(device.user_id, device.id); return {ok: true}; }
    if (at === 'POST /events') {
      const device = linkDevice(req);
      if (!HOSTS.has(device.platform)) throw new HttpError(403, 'NOT_HOST', '只有电脑可以发提醒。');
      throttle(`event:${device.id}`, 30);
      const body = await readBody(req), title = text(body.title, 80);
      if (!title || !['done', 'approval', 'failed'].includes(body.kind)) throw bad('提醒的类型或标题不对');
      const at = now(), {lastInsertRowid} = s.addEvent.run(device.user_id, device.id, body.kind, title, text(body.body, 300), text(body.session, 200), at);
      s.trim.run(device.user_id, at - EVENT_TTL_MS, device.user_id, KEEP_EVENTS);
      return {seq: Number(lastInsertRowid)};
    }
    if (at === 'GET /events') {
      const device = linkDevice(req), after = Number(new URL(req.url, 'http://local').searchParams.get('after') || 0);
      if (!Number.isSafeInteger(after) || after < 0) throw bad('after 不对');
      throttle(`device:${device.id}`, perMinute);
      const events = s.events.all(device.user_id, after, now() - EVENT_TTL_MS);
      return {events, seq: events.at(-1)?.seq ?? after};
    }
    const mine = userId => ({devices: s.list.all(userId).map(({token_id, sid, ...row}) => ({...row, ...(HOSTS.has(row.platform) ? {online: hosts.has(row.id)} : {})}))});
    if (at === 'GET /devices' && req.headers['x-pinkie-link']) {
      const device = linkDevice(req);
      throttle(`device:${device.id}`, perMinute);
      return {...mine(device.user_id), self: device.id};
    }
    const gift = /^POST \/membership\/gifts\/([a-zA-Z0-9_-]{1,80})\/(ack|use)$/.exec(at);
    if (gift || at === 'GET /membership' || at === 'POST /membership/redeem' || at === 'POST /membership/code/preview') {
      if (!membership) throw new HttpError(503, 'MEMBERSHIP_DOWN', '会员服务还没有开通。');
      const userId = req.headers['x-pinkie-link'] ? linkDevice(req).user_id : (await relay.identify(/^Bearer ([\w.~+/=-]{20,4096})$/.exec(req.headers.authorization || '')?.[1] ?? '')).id;
      throttle(`user:${userId}`, perMinute);
      if (at === 'GET /membership') return membership.status(userId);
      if (gift) {
        if (gift[2] === 'ack') return membership.ackGift(userId, gift[1], (await readBody(req)).action);
        throttle(`use-gift:${userId}`, 5);
        return membership.useGift(userId, gift[1]);
      }
      if (at === 'POST /membership/code/preview') {
        throttle(`preview:${userId}`, 5);
        return membership.preview(userId, (await readBody(req)).code);
      }
      // 不让人猜码。
      throttle(`redeem:${userId}`, 5);
      return membership.redeem(userId, (await readBody(req)).code);
    }
    if (/^(GET|POST) \/memory(\/|$)/.test(at)) {
      const dev = req.headers['x-pinkie-link'] ? linkDevice(req) : null;
      const userId = dev ? dev.user_id : (await relay.identify(/^Bearer ([\w.~+/=-]{20,4096})$/.exec(req.headers.authorization || '')?.[1] ?? '')).id;
      const deviceId = dev ? dev.id : '';
      throttle(`memory:${userId}`, 60);
      if (at === 'GET /memory/manifest') return memberMemory.manifestForDevice(userId);
      if (at === 'GET /memory/pull') return memberMemory.pullForDevice(userId, {deviceId});
      if (at === 'POST /memory/push') {
        const body = await readBody(req, MAX_MEMORY_BODY);
        return memberMemory.pushFromDevice(userId, {deviceId, files: body.files, createSnapshot: body.createSnapshot === true, force: body.force === true});
      }
      if (at === 'GET /memory/backups') return {backups: memberMemory.listMember(userId).backups};
      if (at === 'POST /memory/backups') {
        const body = await readBody(req);
        return memberMemory.createBackup(userId, {label: body.label || '客户端手动备份', kind: 'manual', mode: body.mode || 'all', actor: deviceId ? `设备:${deviceId}` : 'member'});
      }
      throw new HttpError(404, 'NOT_FOUND', '没有这个记忆接口。');
    }
    const token = /^Bearer ([\w.~+/=-]{20,4096})$/.exec(req.headers.authorization || '')?.[1];
    if (!token) throw new HttpError(401, 'UNAUTHORIZED', '请先登录。');
    const user = await relay.identify(token);
    throttle(`user:${user.id}`, perMinute);
    if (at === 'GET /me') return user;
    if (at === 'GET /devices') return mine(user.id);
    if (at === 'POST /devices') return registerDevice(user, token, await readBody(req));
    const device = /^DELETE \/devices\/([0-9a-f]{16})$/.exec(at);
    if (device) return removeDevice(user, token, device[1]);
    throw new HttpError(404, 'NOT_FOUND', '没有这个接口。');
  }

  function acceptHost(ws, device) {
    dropHost(device.id, 4002, 'replaced by a newer connection');
    const host = {ws, userId: device.user_id, phones: new Map(), next: 1};
    hosts.set(device.id, host);
    ws.on('message', (data, binary) => {
      // 电脑端的客户端发不了 ping 帧，用一条文字心跳确认线路还通。
      if (!binary) { if (data.length === 4 && String(data) === 'ping') ws.send('pong'); return; }
      const frame = binary ? decode(data) : null;
      const phone = frame && host.phones.get(frame.channel);
      if (!phone) return;
      if (frame.type === CLOSE) {
        let info = {}; try { info = JSON.parse(frame.payload.toString('utf8')); } catch {}
        host.phones.delete(frame.channel);
        return phone.close(safeCode(info.code), safeReason(info.reason));
      }
      if (frame.type !== TEXT && frame.type !== BINARY) return;
      if (phone.bufferedAmount > MAX_BUFFER) return phone.close(1013, 'too slow');
      traffic.recordHostToPhone(device.user_id, frame.payload.length);
      phone.send(frame.payload, {binary: frame.type === BINARY});
    });
    ws.on('close', () => { traffic.flush(); if (hosts.get(device.id) === host) dropHost(device.id, 1000, ''); });
  }

  function acceptPhone(ws, device, host, ip) {
    let channel;
    do { channel = host.next; host.next = host.next % 0xfffffffe + 1; } while (host.phones.has(channel));
    ws.deviceId = device.id;
    host.phones.set(channel, ws);
    traffic.recordSession(device.user_id);
    const send = (type, payload) => { if (host.ws.readyState === 1) host.ws.send(encode(channel, type, payload)); };
    send(OPEN, JSON.stringify({ip, device: device.id}));
    ws.on('message', (data, binary) => {
      if (host.ws.bufferedAmount > MAX_BUFFER) return ws.close(1013, 'too slow');
      traffic.recordPhoneToHost(device.user_id, Buffer.isBuffer(data) ? data.length : Buffer.byteLength(String(data || '')));
      send(binary ? BINARY : TEXT, data);
    });
    ws.on('close', (code, reason) => { traffic.flush(); if (host.phones.delete(channel)) send(CLOSE, JSON.stringify({code: safeCode(code), reason: safeReason(reason)})); });
  }

  const server = http.createServer({requestTimeout: 30_000, headersTimeout: 10_000}, async (req, res) => {
    let status = 200, body;
    if (signup && req.method === 'GET' && pathOf(req) === '/user/reset') {
      const html = await signup.page().catch(() => null);
      res.writeHead(html ? 200 : 500, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"});
      res.end(html ?? ''); return;
    }
    try { body = await route(req); }
    catch (error) {
      const known = error instanceof HttpError;
      status = known ? error.status : 500;
      if (!known) log(`${new Date().toISOString()} ${req.method} ${error?.name}: ${String(error?.message).slice(0, 200)}`);
      body = {error: {code: known ? error.code : 'INTERNAL', message: known ? error.message : '服务出错了，请稍后再试。'}};
    }
    if (!req.complete) res.setHeader('Connection', 'close');
    res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
    res.end(JSON.stringify(body));
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    try {
      throttle(`ip:${ipOf(req)}`, perMinute * 4);
      const path = pathOf(req), device = linkDevice(req), to = /^\/link\/to\/([0-9a-f]{16})$/.exec(path === '/' ? `/link/to/${req.headers['x-pinkie-host'] || ''}` : path);
      throttle(`device:${device.id}`, perMinute);
      let accept;
      if (path === '/link/host') {
        if (!HOSTS.has(device.platform)) throw new HttpError(403, 'NOT_HOST', '只有电脑可以这样连接。');
        accept = ws => acceptHost(ws, device);
      } else if (to) {
        const host = hosts.get(to[1]);
        // 别人的电脑和不在线的电脑回答一样，不透露编号是否存在。
        if (!host || host.userId !== device.user_id) throw new HttpError(404, 'HOST_OFFLINE', '电脑不在线。');
        if (host.phones.size >= MAX_PHONES_PER_HOST) throw new HttpError(429, 'TOO_MANY_PHONES', '连接这台电脑的设备太多了。');
        accept = ws => acceptPhone(ws, device, host, ipOf(req));
      } else throw new HttpError(404, 'NOT_FOUND', '没有这个接口。');
      wss.handleUpgrade(req, socket, head, ws => {
        ws.alive = true;
        ws.on('pong', () => { ws.alive = true; });
        ws.on('error', () => {});
        accept(ws);
      });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const body = JSON.stringify({error: {code: error.code || 'INTERNAL', message: error instanceof HttpError ? error.message : '服务出错了。'}});
      socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
    }
  });

  // Cloudflare 会断开约 100 秒没动静的连接，手机和电脑断网也要及时发现。
  const timer = setInterval(() => {
    for (const ws of wss.clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } }
  }, pingMs);
  timer.unref();
  const close = () => new Promise(resolve => { clearInterval(timer); traffic.close(); for (const ws of wss.clients) ws.terminate(); server.close(resolve); server.closeAllConnections(); });
  return {server, close, signup};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {WebSocketServer} = createRequire(import.meta.url)('ws');
  const store = openStore(process.env.LINK_DB || '/data/link.db'), port = Number(process.env.PORT) || 8790;
  const adminToken = String(process.env.RELAY_ADMIN_TOKEN || '');
  const admin = adminToken ? {token: adminToken, userId: Number(process.env.RELAY_ADMIN_ID) || 1} : null;
  const link = createLinkServer({store, WebSocketServer, admin, relay: createRelay({base: process.env.RELAY_BASE || 'http://10.88.0.1:3000'})});
  // 界线要在开放注册之前记下来。
  void link.signup?.lastOpenUser().catch(error => console.log('signup line not set yet:', error?.message));
  link.server.listen(port, '0.0.0.0', () => console.log(`cloud-link on ${port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => link.close().then(() => { store.close(); process.exit(0); }));
}
