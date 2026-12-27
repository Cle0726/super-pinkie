// 叠号（multi-agent-account-manager）里的 Cue · Manus 与 Hark 原生协议池：
// - Cue · Manus（protocol_cue.rs）：桌面回调/Token/Cookie 登录 + Connect-RPC 验活与积分额度（UserInfo / GetAvailableCredits / GetFreeQuota）+ Socket.IO v4 原生对话桥
// - Hark（protocol_hark.rs）：Cookie 登录校验（/api/auth/get-session）+ /api/billing/summary 每日/每月额度 + /api/messages/send & /api/sync/poll 原生对话桥
// 所有 Cookie 与会话令牌均经 AES-256-GCM 加密存 SQLite，明文不出进程、不进日志、不回传接口。
import crypto from 'node:crypto';
import tls from 'node:tls';
import {HttpError, bad} from './relay.mjs';
import {maskName} from './pools.mjs';
import {parseDomainCookies} from './muse-dot.mjs';

const LOGIN_TTL = 10 * 60_000;
const CUE_WEB_ORIGIN = 'https://cue.im';
const CUE_API_ORIGIN = 'https://api.manus.im';
const CUE_WS_URL = 'wss://api.manus.im/socket.io/';
const CUE_DOMAINS = ['cue.im', 'manus.im', 'api.manus.im'];
const CUE_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HARK_ORIGIN = 'https://app.hark.com';
const HARK_API_BASE = 'https://app.hark.com/api';
const HARK_DOMAINS = ['app.hark.com', 'hark.com'];

export const CUE_MODELS = Object.freeze(['cue-manus', 'cue-agent', 'cue-image', 'cue-video']);
export const HARK_MODELS = Object.freeze(['hark-agent']);

function makeCrypto(secret, fallback) {
  const key = crypto.createHash('sha256').update(String(secret || fallback)).digest();
  return {
    encrypt(plain) {
      const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
      return `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
    },
    decrypt(packed) {
      const [a, b, c] = String(packed ?? '').split('.');
      if (!a || !b || !c) return null;
      try {
        const dec = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(a, 'base64url'));
        dec.setAuthTag(Buffer.from(b, 'base64url'));
        return Buffer.concat([dec.update(Buffer.from(c, 'base64url')), dec.final()]).toString('utf8');
      } catch { return null; }
    },
  };
}

function genId22() {
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const bytes = crypto.randomBytes(22);
  let out = '';
  for (let i = 0; i < 22; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function parseIsoMs(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const ms = Date.parse(raw.trim());
  return Number.isFinite(ms) && ms > 1e11 ? Math.round(ms) : null;
}

function jsonNum(obj, keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim()) {
      const n = Number(v.trim());
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function flattenMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) throw bad('messages 不能为空。');
  const lines = [];
  for (const m of messages) {
    const role = String(m?.role || 'user');
    const content = typeof m?.content === 'string' ? m.content
      : Array.isArray(m?.content) ? m.content.filter(p => p?.type === 'text').map(p => p.text).join('\n') : '';
    if (content.trim()) lines.push(messages.length === 1 && role === 'user' ? content : `${role}: ${content}`);
  }
  const prompt = lines.join('\n\n').trim();
  if (!prompt) throw bad('消息内容不能为空。');
  return prompt;
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. Cue · Manus（https://cue.im · https://api.manus.im）
// ═══════════════════════════════════════════════════════════════════════════
function cookieValue(header, name) {
  for (const part of String(header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    if (part.slice(0, at).trim().toLowerCase() === name.toLowerCase()) {
      const v = part.slice(at + 1).trim().replace(/^"|"$/g, '');
      if (!v) continue;
      try { return decodeURIComponent(v); } catch { return v; }
    }
  }
  return null;
}

export function extractCueToken(cookieHeader) {
  return cookieValue(cookieHeader, 'cue_session_id') || cookieValue(cookieHeader, 'session_id');
}

export function extractCueCallbackToken(callbackUrl, expectedNonce = null) {
  let parsed;
  try { parsed = new URL(String(callbackUrl ?? '').trim()); } catch { throw bad('Cue 回调地址格式无效。'); }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== 'cue' && scheme !== 'cuedev' && !(scheme === 'https' && /(?:^|\.)cue\.im$/i.test(parsed.hostname))) {
    throw bad('Cue 回调协议不匹配，请粘贴 cue:// 或 cuedev:// 回调地址。');
  }
  const err = parsed.searchParams.get('error')?.trim();
  if (err) throw bad(`Cue 登录未完成：${err}`);
  if (expectedNonce) {
    const actual = parsed.searchParams.get('nonce')?.trim() || '';
    if (actual && actual !== expectedNonce) throw bad('Cue 登录回调 nonce 校验失败，请重新登录。');
  }
  const tok = (parsed.searchParams.get('token') || parsed.searchParams.get('login_code') || '').trim();
  if (!tok) throw bad('Cue 登录回调缺少 token。');
  return tok;
}

function parseCueCredential(raw, expectedNonce = null) {
  const s = String(raw ?? '').trim();
  if (!s) throw bad('请粘贴 Cue 回调地址、Session Token 或 Cookie。');
  if (/^(?:cuedev|cue):\/\//i.test(s) || /^https?:\/\/(?:www\.)?cue\.im\/login-success\b/i.test(s)) {
    const token = extractCueCallbackToken(s, expectedNonce);
    return {token, cookie: `cue_session_id=${token}; session_id=${token}`};
  }
  if (!s.startsWith('[') && !s.startsWith('{') && !/[\s;=]/.test(s) && s.length >= 16) {
    return {token: s, cookie: `cue_session_id=${s}; session_id=${s}`};
  }
  const cookie = parseDomainCookies(s, CUE_DOMAINS, 'Cue');
  const token = extractCueToken(cookie) || '';
  return {token, cookie};
}

export function parseCueQuota(userInfo, credits, freeQuota) {
  const membership = String(userInfo?.membershipVersion ?? userInfo?.membership_version ?? '').trim();
  const plan = membership ? membership.toUpperCase() : 'Manus';
  if (!credits) {
    const left = jsonNum(freeQuota, ['leftQuota', 'left_quota']);
    if (left === null) return {plan, quota: [], blocked: false};
    const leftI = Math.max(0, Math.round(left));
    return {plan, quota: [{name: '免费额度', usedPercent: leftI <= 0 ? 100 : 0, left: leftI, total: leftI || 1, resetsAt: null}], blocked: leftI <= 0};
  }
  const total = jsonNum(credits, ['totalCredits', 'total_credits']);
  const refresh = jsonNum(credits, ['refreshCredits', 'refresh_credits']);
  const maxRefresh = jsonNum(credits, ['maxRefreshCredits', 'max_refresh_credits']);
  const periodic = jsonNum(credits, ['periodicCredits', 'periodic_credits', 'proMonthlyCredits', 'pro_monthly_credits']);
  const free = jsonNum(credits, ['freeCredits', 'free_credits']);
  const addon = jsonNum(credits, ['addonCredits', 'addon_credits', 'eventCredits', 'event_credits', 'giftCardCredits', 'gift_card_credits']);
  const interval = String(credits.refreshInterval ?? credits.refresh_interval ?? '').trim();
  const capDaily = Math.max(0, maxRefresh ?? 0);
  if (capDaily > 0) {
    const remDaily = Math.max(0, refresh ?? 0);
    const usedPercent = Math.min(100, Math.max(0, Math.round(Math.max(0, capDaily - remDaily) / capDaily * 100)));
    const remI = Math.round(remDaily), capI = Math.round(capDaily);
    const quota = [{name: interval === 'daily' ? '每日积分' : '周期积分', usedPercent, left: remI, total: capI, resetsAt: null}];
    const extraPool = Math.max(0, total !== null ? total - remDaily : (free ?? 0) + (periodic ?? 0) + (addon ?? 0));
    const extraI = Math.round(extraPool);
    if (extraI > 0) quota.push({name: '额外积分', usedPercent: 0, left: extraI, total: extraI, resetsAt: null});
    return {plan, quota, blocked: remI <= 0 && extraI <= 0};
  }
  if (total === null && free === null && periodic === null && addon === null) return {plan, quota: [], blocked: false};
  const remTotal = Math.max(0, Math.round(total ?? ((free ?? 0) + (periodic ?? 0) + (addon ?? 0))));
  return {plan, quota: [{name: '可用积分', usedPercent: remTotal <= 0 ? 100 : 0, left: remTotal, total: remTotal || 1, resetsAt: null}], blocked: remTotal <= 0};
}

function cueRpcHeaders(cookie, token) {
  return {
    ...(cookie ? {Cookie: cookie} : {}),
    ...(token ? {Authorization: `Bearer ${token}`} : {}),
    Origin: CUE_WEB_ORIGIN, Referer: `${CUE_WEB_ORIGIN}/`,
    'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': CUE_UA,
    'connect-protocol-version': '1', 'x-product-name': 'manus-agents',
    'x-client-type': 'web', 'x-client-locale': 'zh-CN', 'x-client-id': crypto.randomUUID(),
  };
}

function extractCueEventText(ev) {
  if (typeof ev?.content === 'string' && ev.content) return ev.content;
  if (Array.isArray(ev?.contents)) {
    const parts = [];
    for (const item of ev.contents) {
      if (item?.noRender) continue;
      const val = String(item?.value ?? item?.text ?? '').trim();
      if (val) parts.push(val);
    }
    return parts.join('\n');
  }
  return '';
}

// 零依赖 RFC 6455 TLS WebSocket 客户端（支持自定义 Cookie / Origin / User-Agent，适配无 npm 依赖的 node:24-alpine 容器）
function openNativeTlsWs(rawUrl, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(rawUrl);
    const port = Number(u.port) || 443;
    const key = crypto.randomBytes(16).toString('base64');
    const socket = tls.connect({host: u.hostname, port, servername: u.hostname});
    const handlers = {message: [], error: [], close: []};
    const emit = (ev, val) => handlers[ev].forEach(fn => fn(val));
    let upgraded = false, closed = false, buf = Buffer.alloc(0), fragBufs = [];

    const writeFrame = (opcode, payloadBuf) => {
      if (closed || socket.destroyed) return;
      const mask = crypto.randomBytes(4), len = payloadBuf.length;
      const head = len < 126 ? Buffer.from([0x80 | opcode, 0x80 | len])
        : len < 65536 ? Buffer.from([0x80 | opcode, 0x80 | 126, len >> 8, len & 0xff])
        : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | opcode; b[1] = 0x80 | 127; b.writeBigUInt64BE(BigInt(len), 2); return b; })();
      const masked = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
      socket.write(Buffer.concat([head, mask, masked]));
    };

    const ws = {
      on: (ev, fn) => { if (handlers[ev]) handlers[ev].push(fn); },
      send: text => writeFrame(0x1, Buffer.from(String(text), 'utf8')),
      close: () => { if (!closed) { closed = true; try { writeFrame(0x8, Buffer.alloc(0)); } catch {} socket.end(); } },
    };

    const drainFrames = () => {
      while (buf.length >= 2) {
        const fin = (buf[0] & 0x80) !== 0, opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f, offset = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); offset = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); offset = 10; }
        const need = offset + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        let payload = buf.subarray(offset + (masked ? 4 : 0), need);
        if (masked) {
          const m = buf.subarray(offset, offset + 4);
          payload = Buffer.from(payload);
          for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3];
        }
        buf = buf.subarray(need);
        if (opcode === 0x9) { writeFrame(0xA, payload); continue; }
        if (opcode === 0x8) { ws.close(); return; }
        if (opcode === 0x1 || opcode === 0x0) {
          fragBufs.push(payload);
          if (fin) { const msg = Buffer.concat(fragBufs).toString('utf8'); fragBufs = []; emit('message', msg); }
        }
      }
    };

    socket.setTimeout(20_000, () => {
      if (!upgraded) { socket.destroy(); reject(new Error('Cue WS 握手超时')); }
    });
    socket.on('secureConnect', () => {
      const reqLines = [
        `GET ${u.pathname}${u.search} HTTP/1.1`,
        `Host: ${u.host}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        ...Object.entries(headers).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
        '', '',
      ];
      socket.write(reqLines.join('\r\n'));
    });
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        const headText = buf.subarray(0, end).toString('latin1');
        buf = buf.subarray(end + 4);
        if (!/^HTTP\/1\.[01]\s+101\b/i.test(headText)) {
          socket.destroy();
          reject(new Error(`Cue WS 握手被拒：${headText.split('\r\n')[0]}`));
          return;
        }
        upgraded = true;
        socket.setTimeout(0);
        resolve(ws);
        if (buf.length) queueMicrotask(drainFrames);
        return;
      }
      drainFrames();
    });
    socket.on('error', err => { if (!upgraded) reject(err); else emit('error', err); });
    socket.on('close', () => { closed = true; if (!upgraded) reject(new Error('Cue WS 连接提前关闭')); else emit('close'); });
  });
}

async function defaultCueWsFactory(url, headers) {
  try {
    const {WebSocket: WsImpl} = await import('ws');
    return new WsImpl(url, {headers});
  } catch {
    return openNativeTlsWs(url, headers);
  }
}

export function createCuePool({db, secret = 'cue-secret', fetchImpl = globalThis.fetch, wsFactory = defaultCueWsFactory, now = Date.now, gateway = null, proxyKey = null}) {
  const crypt = makeCrypto(secret, 'cue-secret');
  const logins = new Map();
  let rr = 0;
  db.exec(`CREATE TABLE IF NOT EXISTS cue_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    cred_cipher TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'ready',
    plan TEXT NOT NULL DEFAULT '',
    quota_json TEXT NOT NULL DEFAULT '[]',
    message TEXT NOT NULL DEFAULT '',
    checked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );`);

  async function rpc(cred, serviceMethod, body = {}) {
    const res = await fetchImpl(`${CUE_API_ORIGIN}/${serviceMethod}`, {
      method: 'POST', headers: cueRpcHeaders(cred.cookie, cred.token),
      body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text().catch(() => '');
    let json = null; try { json = JSON.parse(text); } catch {}
    if (res.status === 401 || res.status === 403 || json?.code === 'unauthenticated' || json?.code === 'permission_denied') {
      return {expired: true, message: 'Cue 登录已失效，请重新登录。'};
    }
    if (!res.ok) return {error: json?.message || `Cue 接口返回 HTTP ${res.status}`};
    return {ok: true, data: json || {}};
  }

  async function inspect(cred) {
    const info = await rpc(cred, 'user.v1.UserService/UserInfo', {});
    if (info.expired) return {expired: true, message: info.message};
    if (!info.ok) return {expired: true, message: info.error || 'Cue 会话检查失败。'};
    const data = info.data;
    const uid = String(data.userId || data.user_id || '').trim();
    if (!uid) return {expired: true, message: 'Cue 用户登录态无效，请重新登录。'};
    const label = String(data.email || data.displayname || data.nickname || data.firstname || '').trim();
    const creditsRes = await rpc(cred, 'user.v1.UserService/GetAvailableCredits', {}).catch(() => null);
    const credits = creditsRes?.ok ? creditsRes.data : null;
    const freeRes = !credits ? await rpc(cred, 'user.v1.UserService/GetFreeQuota', {}).catch(() => null) : null;
    const {plan, quota, blocked} = parseCueQuota(data, credits, freeRes?.ok ? freeRes.data : null);
    return {expired: false, id: uid, name: label || `Cue-${uid.slice(-4)}`, plan, quota, blocked};
  }

  const rowView = r => {
    let quota = []; try { quota = JSON.parse(r.quota_json || '[]'); } catch {}
    return {
      id: r.id, name: maskName(r.name || `Cue-${r.id.slice(-4)}`), plan: r.plan || null, enabled: r.enabled === 1,
      state: r.enabled !== 1 ? 'off' : r.state || 'ready', quota, resumesAt: null, checkedAt: r.checked_at || null,
      message: r.message || '', addedAt: r.created_at || null,
    };
  };

  async function list() { return db.prepare('SELECT * FROM cue_accounts ORDER BY created_at DESC').all().map(rowView); }
  async function setEnabled(id, enabled) {
    if (!db.prepare('SELECT id FROM cue_accounts WHERE id = ?').get(id)) throw new HttpError(404, 'NOT_FOUND', '没有这个 Cue 账号。');
    db.prepare('UPDATE cue_accounts SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    return rowView(db.prepare('SELECT * FROM cue_accounts WHERE id = ?').get(id));
  }
  async function refresh(id) {
    const row = db.prepare('SELECT * FROM cue_accounts WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '没有这个 Cue 账号。');
    const cred = JSON.parse(crypt.decrypt(row.cred_cipher) || '{}');
    const info = await inspect(cred);
    const at = now();
    if (info.expired) db.prepare("UPDATE cue_accounts SET state = 'expired', message = ?, checked_at = ? WHERE id = ?").run(info.message, at, id);
    else db.prepare("UPDATE cue_accounts SET name = ?, state = ?, plan = ?, quota_json = ?, message = '', checked_at = ? WHERE id = ?").run(info.name || row.name, info.blocked ? 'cooling' : 'ready', info.plan || '', JSON.stringify(info.quota), at, id);
    return rowView(db.prepare('SELECT * FROM cue_accounts WHERE id = ?').get(id));
  }
  async function remove(id) {
    if (db.prepare('DELETE FROM cue_accounts WHERE id = ?').run(id).changes !== 1) throw new HttpError(404, 'NOT_FOUND', '没有这个 Cue 账号。');
  }
  async function login(realm) {
    for (const [k, v] of logins) if (v.until < now()) logins.delete(k);
    const loginId = crypto.randomBytes(16).toString('hex');
    const mode = realm === 'token' ? 'token' : 'web';
    const nonce = mode === 'web' ? crypto.randomBytes(12).toString('hex') : null;
    logins.set(loginId, {mode, nonce, done: false, until: now() + LOGIN_TTL});
    if (mode === 'token') return {loginId, flow: 'token', url: `${CUE_WEB_ORIGIN}/`, userCode: null};
    const redirect = `https://cue.im/login-success?desktopAgents=1&agentsScheme=cuedev&nonce=${nonce}`;
    const url = `${CUE_WEB_ORIGIN}/login?from=desktop&type=signIn&desktopAgents=1&nonce=${nonce}&redirectUrl=${encodeURIComponent(redirect)}`;
    return {loginId, flow: 'web', url, userCode: null};
  }
  async function loginState(loginId) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    if (sess.done) { logins.delete(loginId); return {state: 'done', message: sess.message || '已添加 Cue 账号。'}; }
    return {state: 'waiting', message: ''};
  }
  async function loginBack(loginId, raw) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    const cred = parseCueCredential(raw, sess.nonce);
    const info = await inspect(cred);
    if (info.expired) throw bad(info.message);
    const at = now();
    db.prepare(`INSERT INTO cue_accounts (id, name, cred_cipher, enabled, state, plan, quota_json, message, checked_at, created_at)
      VALUES (?, ?, ?, 1, ?, ?, ?, '', ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, cred_cipher = excluded.cred_cipher, state = excluded.state, plan = excluded.plan, quota_json = excluded.quota_json, message = '', checked_at = excluded.checked_at`)
      .run(info.id, info.name, crypt.encrypt(JSON.stringify(cred)), info.blocked ? 'cooling' : 'ready', info.plan || '', JSON.stringify(info.quota), at, at);
    sess.done = true; sess.message = `已添加 Cue 账号（${maskName(info.name)}）。`;
    return {ok: true};
  }
  async function loginCancel(loginId) { logins.delete(loginId); return {ok: true}; }

  async function resolveSessionUid(cred) {
    const listRes = await rpc(cred, 'agents.v1.AgentsService/ListAgentsV2', {agentsOffset: 0, agentsLimit: 100, channelsOffset: 0, channelsLimit: 1});
    if (listRes.expired) throw new HttpError(401, 'UNAUTHORIZED', listRes.message);
    const agents = Array.isArray(listRes.data?.agents) ? listRes.data.agents : [];
    const pick = agents.find(a => (a.isManus || a.is_manus) && (a.sessionUid || a.session_uid))
      || agents.find(a => a.sessionUid || a.session_uid);
    if (pick) return String(pick.sessionUid || pick.session_uid).trim();
    const initRes = await rpc(cred, 'agents.v1.AgentsService/InitManusAgent', {});
    const uid = String(initRes.data?.agent?.sessionUid || initRes.data?.agent?.session_uid || '').trim();
    if (!uid) throw new HttpError(502, 'UPSTREAM_ERROR', 'Cue 未找到可用 Agent 会话。');
    return uid;
  }

  async function runCueTurn(prompt, {expectMedia = null} = {}) {
    const rows = db.prepare("SELECT * FROM cue_accounts WHERE enabled = 1 AND state != 'expired' ORDER BY created_at DESC").all();
    if (!rows.length) throw new HttpError(503, 'NO_ACCOUNT', '没有可用的 Cue 账号。');
    const row = rows[rr++ % rows.length];
    const cred = JSON.parse(crypt.decrypt(row.cred_cipher) || '{}');
    const sessionUid = await resolveSessionUid(cred);
    const qs = new URLSearchParams({EIO: '4', transport: 'websocket', locale: 'zh-CN', tz: 'Asia/Shanghai', clientType: 'web', 'x-product-name': 'manus-agents', branch: '', maxSessionSubscriptions: '16', sessionViewUpdates: '1'});
    const ws = await wsFactory(`${CUE_WS_URL}?${qs}`, {Cookie: cred.cookie, Origin: CUE_WEB_ORIGIN, 'User-Agent': CUE_UA});

    return await new Promise((resolve, reject) => {
      const msgId = genId22(), sendAt = now();
      const streams = new Map(), order = [], seenDeltas = new Set(), media = [], seenMedia = new Set();
      let phase = 'open', userAcked = false, seenRunning = false, settled = false, done = false;
      const timer = setTimeout(() => finish(new HttpError(504, 'UPSTREAM_TIMEOUT', 'Cue 等待回复超时。')), expectMedia === 'video' ? 240_000 : 180_000);
      const finish = (err, out) => {
        if (done) return;
        done = true; clearTimeout(timer);
        try { ws.close?.(); } catch {}
        err ? reject(err) : resolve(out);
      };
      const send = txt => { try { ws.send(txt); } catch (e) { finish(new HttpError(502, 'UPSTREAM_ERROR', `Cue 发送失败：${e.message}`)); } };
      const combined = () => order.map(id => (streams.get(id) || '').trim()).filter(Boolean).join('\n\n');
      const collectAtts = ev => {
        if (!Array.isArray(ev?.attachments)) return;
        for (const a of ev.attachments) {
          const url = String(a?.url || a?.downloadUrl || a?.download_url || a?.fileUrl || a?.file_url || '').trim();
          if (!/^https?:\/\//i.test(url) || seenMedia.has(url)) continue;
          seenMedia.add(url);
          const mime = String(a?.mimeType || a?.mime_type || a?.contentType || '').toLowerCase();
          const name = String(a?.filename || a?.name || '').toLowerCase();
          const kind = mime.startsWith('video/') || /\.(?:mp4|webm|mov|m4v)(?:$|\?)/i.test(url + name) ? 'video' : 'image';
          media.push({kind, url});
        }
      };
      const handleEvent = ev => {
        if (!ev || typeof ev !== 'object') return;
        const t = ev.type;
        if (t === 'eventsNotifyEventsAfter' && Array.isArray(ev.events || ev.items)) {
          for (const it of (ev.events || ev.items)) handleEvent(it?.event || it);
          return;
        }
        if (t === 'chat' && ev.sender === 'user') {
          if (ev.id === msgId) userAcked = true;
          return;
        }
        if (!userAcked) return;
        collectAtts(ev);
        if (t === 'chatDelta' && (ev.sender || 'assistant') === 'assistant') {
          if (ev.id && seenDeltas.has(ev.id)) return;
          if (ev.id) seenDeltas.add(ev.id);
          const chunk = String(ev.delta?.content ?? '');
          if (!chunk) return;
          seenRunning = true; settled = false;
          const tid = String(ev.targetEventId || '_default');
          if (!streams.has(tid)) order.push(tid);
          streams.set(tid, (streams.get(tid) || '') + chunk);
        } else if (t === 'chat' && ev.sender === 'assistant' && !ev.noRender && !ev.userCanceled && !ev.fromSnapshot) {
          const content = extractCueEventText(ev);
          if (!content && !media.length) return;
          seenRunning = true; settled = false;
          if (content) {
            const id = String(ev.id || '_default');
            if (!streams.has(id)) order.push(id);
            streams.set(id, content);
          }
        } else if (t === 'statusUpdate' && !ev.fromSnapshot) {
          const st = String(ev.agentStatus || '');
          if (['running', 'thinking', 'working', 'pending'].includes(st)) { seenRunning = true; settled = false; }
          else if (st === 'error') finish(new HttpError(502, 'UPSTREAM_ERROR', String(ev.description || 'Cue 任务运行出错。')));
          else if (st === 'stopped' && (seenRunning || userAcked || streams.size || media.length)) {
            settled = true;
            const text = combined();
            if (text || media.length) finish(null, {text, media});
          }
        }
      };
      const onMsg = rawData => {
        const txt = typeof rawData === 'string' ? rawData : rawData?.data ? String(rawData.data) : Buffer.isBuffer(rawData) ? rawData.toString('utf8') : String(rawData);
        if (txt === '2') { send('3'); return; }
        if (phase === 'open' && txt.startsWith('0')) {
          phase = 'connect';
          send(cred.token ? `40${JSON.stringify({token: cred.token})}` : '40');
          return;
        }
        if (phase === 'connect') {
          if (txt.startsWith('44')) { finish(new HttpError(401, 'UNAUTHORIZED', 'Cue Socket.IO 鉴权失败。')); return; }
          if (txt.startsWith('40')) {
            phase = 'ready';
            send(`42${JSON.stringify(['message', {id: genId22(), type: 'join_session', sessionId: sessionUid, lastMessageId: 'new_session', version: 2, timestamp: now()}])}`);
            send(`42${JSON.stringify(['message', {id: msgId, type: 'user_message', sessionId: sessionUid, timestamp: sendAt, agentVersion: 'agent', messageType: 'text', content: prompt}])}`);
          }
          return;
        }
        if (txt.startsWith('42')) {
          const start = txt.indexOf('[');
          if (start < 0) return;
          let arr; try { arr = JSON.parse(txt.slice(start)); } catch { return; }
          if (!Array.isArray(arr) || arr[0] !== 'message' || !arr[1]) return;
          const payload = arr[1];
          if (payload.sessionId && payload.sessionId !== sessionUid) return;
          if (payload.type === 'agent_error') { finish(new HttpError(502, 'UPSTREAM_ERROR', String(payload.message || 'Cue Agent 返回错误。'))); return; }
          if (payload.type === 'event') handleEvent(payload.event);
        }
      };
      const onClose = () => {
        const text = combined();
        text || media.length ? finish(null, {text, media}) : finish(new HttpError(502, 'UPSTREAM_ERROR', settled ? 'Cue 未返回有效回复。' : 'Cue 连接提前关闭。'));
      };
      if (typeof ws.on === 'function') {
        ws.on('message', onMsg);
        ws.on('error', e => finish(new HttpError(502, 'UPSTREAM_ERROR', `Cue WS 错误：${e?.message || e}`)));
        ws.on('close', onClose);
      } else {
        ws.addEventListener('message', onMsg);
        ws.addEventListener('error', () => finish(new HttpError(502, 'UPSTREAM_ERROR', 'Cue WS 连接失败。')));
        ws.addEventListener('close', onClose);
      }
    });
  }

  async function chatOpenAI(body) {
    const prompt = flattenMessages(body?.messages);
    const model = String(body?.model || 'cue-manus');
    const expectMedia = model === 'cue-video' ? 'video' : model === 'cue-image' ? 'image' : null;
    const finalPrompt = model === 'cue-video' ? `请直接生成一段视频：${prompt}` : model === 'cue-image' ? `请直接生成一张图片：${prompt}` : prompt;
    const {text, media} = await runCueTurn(finalPrompt, {expectMedia});
    const mediaMd = media.map((m, i) => m.kind === 'video' ? `[Cue 视频${media.length > 1 ? ` ${i + 1}` : ''}](${m.url})` : `![Cue 图片${media.length > 1 ? ` ${i + 1}` : ''}](${m.url})`).join('\n\n');
    const reply = [text, mediaMd].filter(Boolean).join('\n\n');
    return {
      id: `chatcmpl-cue-${crypto.randomBytes(8).toString('hex')}`,
      object: 'chat.completion',
      created: Math.floor(now() / 1000),
      model,
      choices: [{index: 0, message: {role: 'assistant', content: reply}, finish_reason: 'stop'}],
      ...(media.length ? {media} : {}),
      usage: {prompt_tokens: prompt.length, completion_tokens: reply.length, total_tokens: prompt.length + reply.length},
    };
  }

  async function generateImageOpenAI(body) {
    const prompt = String(body?.prompt ?? '').trim();
    if (!prompt) throw bad('prompt 不能为空。');
    const {text, media} = await runCueTurn(`请直接生成一张图片：${prompt}`, {expectMedia: 'image'});
    const imgs = media.filter(m => m.kind !== 'video');
    if (!imgs.length) throw new HttpError(502, 'CUE_NO_IMAGE', text ? `Cue 未返回图片：${text.slice(0, 120)}` : 'Cue 未返回图片。');
    return {created: Math.floor(now() / 1000), data: imgs.map(m => ({url: m.url, revised_prompt: prompt}))};
  }

  async function generateVideoOpenAI(body) {
    const prompt = String(body?.prompt ?? '').trim();
    if (!prompt) throw bad('prompt 不能为空。');
    const {text, media} = await runCueTurn(`请直接生成一段视频：${prompt}`, {expectMedia: 'video'});
    const vids = media.filter(m => m.kind === 'video');
    if (!vids.length) throw new HttpError(502, 'CUE_NO_VIDEO', text ? `Cue 未返回视频：${text.slice(0, 120)}` : 'Cue 未返回视频。');
    return {id: `vid-cue-${crypto.randomBytes(8).toString('hex')}`, object: 'video.generation', created: Math.floor(now() / 1000), model: String(body?.model || 'cue-video'), status: 'completed', url: vids[0].url, data: vids.map(v => ({url: v.url, revised_prompt: prompt}))};
  }

  return {
    id: 'cue', name: 'Cue · Manus', flow: 'web',
    realms: [['web', '网页登录'], ['token', 'Token / Cookie']],
    list, setEnabled, refresh, remove, login, loginState, loginBack, loginCancel,
    chatOpenAI, generateImageOpenAI, generateVideoOpenAI,
    ...(gateway && proxyKey ? {models: async () => [...CUE_MODELS], gateway, key: proxyKey} : {}),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. Hark（https://app.hark.com）
// ═══════════════════════════════════════════════════════════════════════════
const harkHeaders = (cookie, extra = {}) => ({
  Cookie: cookie, Origin: HARK_ORIGIN, Referer: `${HARK_ORIGIN}/`, Accept: 'application/json', ...extra,
});

export function parseHarkBillingSummary(node) {
  if (!node || typeof node !== 'object') return null;
  const meters = node.meters?.harkTokens || node.meters || node.harkTokens
    || (('dailyLimit' in node || 'poolLimit' in node) ? node : null);
  if (meters && typeof meters === 'object') {
    const dailyLim = jsonNum(meters, ['dailyLimit']), dailyUsed = jsonNum(meters, ['dailyUsed']);
    const poolLim = jsonNum(meters, ['poolLimit']), poolUsed = jsonNum(meters, ['poolUsed']);
    if ((dailyLim > 0 && dailyUsed !== null) || (poolLim > 0 && poolUsed !== null)) {
      const rawPlan = String(node.plan?.name ?? node.planName ?? (typeof node.plan === 'string' ? node.plan : '')).trim();
      const plan = rawPlan.replace(/^hark\s+/i, '').trim() || 'Hark';
      const quota = [];
      if (dailyLim > 0 && dailyUsed !== null) {
        quota.push({
          name: '每日上限',
          usedPercent: Math.min(100, Math.max(0, Math.round(dailyUsed / dailyLim * 100))),
          resetsAt: parseIsoMs(meters.dailyResetsAt),
        });
      }
      if (poolLim > 0 && poolUsed !== null) {
        quota.push({
          name: '每月上限',
          usedPercent: Math.min(100, Math.max(0, Math.round(poolUsed / poolLim * 100))),
          resetsAt: parseIsoMs(meters.poolResetsAt),
        });
      }
      return {plan, quota, blocked: quota.length > 0 && quota.every(q => q.usedPercent >= 100)};
    }
  }
  const u = node.usage || node.billing || node.credits || node.subscription || node;
  const rem = jsonNum(u, ['remaining', 'remaining_credits', 'remainingCredits', 'credits_remaining', 'creditsRemaining', 'balance', 'creditBalance', 'left']);
  const tot = jsonNum(u, ['total', 'limit', 'total_credits', 'totalCredits', 'max', 'allowance']);
  const used = jsonNum(u, ['used', 'used_credits', 'usedCredits', 'consumed']);
  if (rem === null && used === null) return null;
  const plan = String(u.plan_name || u.planName || (typeof u.plan === 'string' ? u.plan : '') || node.plan_name || node.planName || node.tier || 'Hark').trim();
  const resetsAt = parseIsoMs(u.resets_at || u.resetsAt);
  if (tot > 0) {
    const actualUsed = used ?? Math.max(0, tot - (rem ?? 0));
    const usedPercent = Math.min(100, Math.max(0, Math.round(actualUsed / tot * 100)));
    return {plan, quota: [{name: '套餐', usedPercent, left: Math.max(0, Math.round(tot - actualUsed)), total: Math.round(tot), resetsAt}], blocked: usedPercent >= 100};
  }
  const left = Math.max(0, Math.round(rem ?? 0));
  return {plan, quota: [{name: '积分', usedPercent: left <= 0 ? 100 : 0, left, resetsAt}], blocked: left <= 0};
}

export function applyHarkFrame(rawFrame, messages) {
  let frame = rawFrame;
  if (typeof frame === 'string') { try { frame = JSON.parse(frame); } catch { return; } }
  if (!frame || typeof frame !== 'object') return;
  const upsert = (fallbackId, m) => {
    if (!m || typeof m !== 'object') return;
    const id = String(m.id || fallbackId || '').trim();
    if (!id) return;
    messages.set(id, {
      id,
      role: String(m.role || ''),
      content: String(m.content ?? m.text ?? m.message ?? ''),
      isStreaming: Boolean(m.isStreaming),
      jobStatus: String(m.jobStatus || ''),
      error: m.error ? String(m.error) : null,
    });
  };
  if (frame.type === 'snapshot') {
    const data = frame.data || frame;
    if (Array.isArray(data.messages)) for (const m of data.messages) upsert(null, m);
    else if (data.messages && typeof data.messages === 'object') for (const [id, m] of Object.entries(data.messages)) upsert(id, m);
    return;
  }
  if (frame.type === 'patches') {
    const patches = Array.isArray(frame.data) ? frame.data : Array.isArray(frame.patches) ? frame.patches : [];
    for (const p of patches) {
      const op = String(p?.op || '');
      if (op === 'entry_add' || op === 'message_add') {
        const entryKind = String(p.entry || 'message');
        if (entryKind !== 'message') continue;
        upsert(p.id || p.messageId, p.value || p.message);
      } else if (op === 'message_update') {
        const id = String(p.id || p.messageId || '');
        const cur = messages.get(id);
        if (!cur) continue;
        const fields = p.fields || p;
        const full = fields.content ?? fields.text ?? fields.message;
        if (typeof full === 'string') cur.content = full;
        if (typeof fields.delta === 'string') cur.content += fields.delta;
        if (typeof fields.isStreaming === 'boolean') cur.isStreaming = fields.isStreaming;
        if (typeof fields.jobStatus === 'string') cur.jobStatus = fields.jobStatus;
        if (typeof fields.error === 'string') cur.error = fields.error;
      }
    }
  }
}

export function createHarkPool({db, secret = 'hark-secret', fetchImpl = globalThis.fetch, now = Date.now, gateway = null, proxyKey = null, pollDelayMs = 400}) {
  const crypt = makeCrypto(secret, 'hark-secret');
  const logins = new Map();
  let rr = 0;
  db.exec(`CREATE TABLE IF NOT EXISTS hark_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    cookie_cipher TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'ready',
    plan TEXT NOT NULL DEFAULT '',
    quota_json TEXT NOT NULL DEFAULT '[]',
    message TEXT NOT NULL DEFAULT '',
    checked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );`);

  async function inspectCookie(cookie) {
    const sessRes = await fetchImpl(`${HARK_API_BASE}/auth/get-session`, {
      method: 'GET', headers: harkHeaders(cookie), signal: AbortSignal.timeout(12_000),
    });
    if (sessRes.status === 401 || sessRes.status === 403) return {expired: true, message: 'Hark 登录已过期，请重新导入 Cookie。'};
    const text = (await sessRes.text().catch(() => '')).trim();
    if (!text || text === 'null') return {expired: true, message: 'Hark 未登录，请重新导入 Cookie。'};
    let sess = null; try { sess = JSON.parse(text); } catch {}
    if (!sess?.user && !sess?.session) return {expired: true, message: 'Hark 会话无效，请重新导入 Cookie。'};
    let email = String(sess.user?.email || '').trim().toLowerCase();
    let name = String(sess.user?.name || '').trim();
    const uid = String(sess.user?.id || sess.session?.userId || email || crypto.createHash('sha256').update(cookie).digest('hex').slice(0, 12));
    if (!email.includes('@')) {
      const profRes = await fetchImpl(`${HARK_API_BASE}/profile`, {method: 'GET', headers: harkHeaders(cookie), signal: AbortSignal.timeout(8000)}).catch(() => null);
      if (profRes?.ok) {
        const prof = await profRes.json().catch(() => null);
        if (typeof prof?.email === 'string' && prof.email.includes('@')) email = prof.email.trim().toLowerCase();
        if (!name && typeof prof?.name === 'string') name = prof.name.trim();
      }
    }
    let bill = null;
    const billRes = await fetchImpl(`${HARK_API_BASE}/billing/summary`, {method: 'GET', headers: harkHeaders(cookie), signal: AbortSignal.timeout(10_000)}).catch(() => null);
    if (billRes?.status === 401 || billRes?.status === 403) return {expired: true, message: 'Hark 登录已过期，请重新导入 Cookie。'};
    if (billRes?.ok) bill = parseHarkBillingSummary(await billRes.json().catch(() => null));
    const label = email.includes('@') ? email : (name || `Hark-${uid.slice(-4)}`);
    return {expired: false, id: uid, name: label, plan: bill?.plan || null, quota: bill?.quota || [], blocked: Boolean(bill?.blocked)};
  }

  const rowView = r => {
    let quota = []; try { quota = JSON.parse(r.quota_json || '[]'); } catch {}
    return {
      id: r.id, name: maskName(r.name || `Hark-${r.id.slice(-4)}`), plan: r.plan || null, enabled: r.enabled === 1,
      state: r.enabled !== 1 ? 'off' : r.state || 'ready', quota, resumesAt: null, checkedAt: r.checked_at || null,
      message: r.message || '', addedAt: r.created_at || null,
    };
  };

  async function list() { return db.prepare('SELECT * FROM hark_accounts ORDER BY created_at DESC').all().map(rowView); }
  async function setEnabled(id, enabled) {
    if (!db.prepare('SELECT id FROM hark_accounts WHERE id = ?').get(id)) throw new HttpError(404, 'NOT_FOUND', '没有这个 Hark 账号。');
    db.prepare('UPDATE hark_accounts SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    return rowView(db.prepare('SELECT * FROM hark_accounts WHERE id = ?').get(id));
  }
  async function refresh(id) {
    const row = db.prepare('SELECT * FROM hark_accounts WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '没有这个 Hark 账号。');
    const info = await inspectCookie(crypt.decrypt(row.cookie_cipher));
    const at = now();
    if (info.expired) db.prepare("UPDATE hark_accounts SET state = 'expired', message = ?, checked_at = ? WHERE id = ?").run(info.message, at, id);
    else db.prepare("UPDATE hark_accounts SET name = ?, state = ?, plan = ?, quota_json = ?, message = '', checked_at = ? WHERE id = ?").run(info.name || row.name, info.blocked ? 'cooling' : 'ready', info.plan || '', JSON.stringify(info.quota), at, id);
    return rowView(db.prepare('SELECT * FROM hark_accounts WHERE id = ?').get(id));
  }
  async function remove(id) {
    if (db.prepare('DELETE FROM hark_accounts WHERE id = ?').run(id).changes !== 1) throw new HttpError(404, 'NOT_FOUND', '没有这个 Hark 账号。');
  }
  async function login() {
    for (const [k, v] of logins) if (v.until < now()) logins.delete(k);
    const loginId = crypto.randomBytes(16).toString('hex');
    logins.set(loginId, {done: false, until: now() + LOGIN_TTL});
    return {loginId, flow: 'token', url: `${HARK_ORIGIN}/login`, userCode: null};
  }
  async function loginState(loginId) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    if (sess.done) { logins.delete(loginId); return {state: 'done', message: sess.message || '已添加 Hark 账号。'}; }
    return {state: 'waiting', message: ''};
  }
  async function loginBack(loginId, rawCookie) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    const cookie = parseDomainCookies(rawCookie, HARK_DOMAINS, 'Hark');
    const info = await inspectCookie(cookie);
    if (info.expired) throw bad(info.message);
    const at = now();
    db.prepare(`INSERT INTO hark_accounts (id, name, cookie_cipher, enabled, state, plan, quota_json, message, checked_at, created_at)
      VALUES (?, ?, ?, 1, ?, ?, ?, '', ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, cookie_cipher = excluded.cookie_cipher, state = excluded.state, plan = excluded.plan, quota_json = excluded.quota_json, message = '', checked_at = excluded.checked_at`)
      .run(info.id, info.name, crypt.encrypt(cookie), info.blocked ? 'cooling' : 'ready', info.plan || '', JSON.stringify(info.quota), at, at);
    sess.done = true; sess.message = `已添加 Hark 账号（${maskName(info.name)}）。`;
    return {ok: true};
  }
  async function loginCancel(loginId) { logins.delete(loginId); return {ok: true}; }

  async function chatOpenAI(body) {
    const rows = db.prepare("SELECT * FROM hark_accounts WHERE enabled = 1 AND state != 'expired' ORDER BY created_at DESC").all();
    if (!rows.length) throw new HttpError(503, 'NO_ACCOUNT', '没有可用的 Hark 账号。');
    const row = rows[rr++ % rows.length];
    const cookie = crypt.decrypt(row.cookie_cipher);
    const prompt = flattenMessages(body?.messages);
    const model = String(body?.model || 'hark-agent');
    const tz = 'Asia/Shanghai', managerId = crypto.randomUUID();

    const mainRes = await fetchImpl(`${HARK_API_BASE}/conversations/main?timezone=${encodeURIComponent(tz)}`, {
      method: 'GET', headers: harkHeaders(cookie), signal: AbortSignal.timeout(15_000),
    });
    if (mainRes.status === 401 || mainRes.status === 403) {
      db.prepare("UPDATE hark_accounts SET state = 'expired', message = 'Hark 登录已过期，请重新导入 Cookie。' WHERE id = ?").run(row.id);
      throw new HttpError(401, 'UNAUTHORIZED', 'Hark 登录已过期。');
    }
    const mainJson = await mainRes.json().catch(() => null);
    const cid = String(mainJson?.conversationId || mainJson?.id || '').trim();
    if (!cid) throw new HttpError(502, 'UPSTREAM_ERROR', 'Hark 未返回主会话 ID。');

    const messages = new Map(), beforeIds = new Set();
    const pollOnce = async () => {
      const qs = new URLSearchParams({conversationId: cid, manager: managerId, v: '2', mode: 'in_tab', dial: 'initial', first: '1'});
      const res = await fetchImpl(`${HARK_API_BASE}/sync/poll?${qs}`, {method: 'GET', headers: harkHeaders(cookie), signal: AbortSignal.timeout(15_000)}).catch(() => null);
      if (!res?.ok) return;
      const json = await res.json().catch(() => null);
      if (Array.isArray(json?.frames)) for (const fr of json.frames) applyHarkFrame(fr, messages);
    };
    await pollOnce();
    for (const id of messages.keys()) beforeIds.add(id);

    const sendRes = await fetchImpl(`${HARK_API_BASE}/messages/send?cid=${encodeURIComponent(cid)}`, {
      method: 'POST', headers: harkHeaders(cookie, {'Content-Type': 'application/json'}),
      body: JSON.stringify({timezone: tz, conversationId: cid, message: prompt, idempotencyKey: crypto.randomUUID(), responseMessageId: crypto.randomUUID()}),
      signal: AbortSignal.timeout(20_000),
    });
    if (sendRes.status === 401 || sendRes.status === 403) throw new HttpError(401, 'UNAUTHORIZED', 'Hark 登录已过期。');
    if (!sendRes.ok) throw new HttpError(502, 'UPSTREAM_ERROR', `Hark 发送消息失败（HTTP ${sendRes.status}）。`);

    const activeStatuses = new Set(['running', 'pending', 'queued', 'generating', 'searching', 'processing']);
    let reply = '';
    for (let i = 0; i < 120; i++) {
      await pollOnce();
      const cand = [...messages.values()].filter(m => m.role.toLowerCase() === 'assistant' && !beforeIds.has(m.id));
      const errMsg = cand.find(m => m.error);
      if (errMsg) throw new HttpError(502, 'UPSTREAM_ERROR', errMsg.error);
      const doneMsg = cand.find(m => m.content.trim() && !m.isStreaming && !activeStatuses.has(m.jobStatus.toLowerCase()));
      if (doneMsg) { reply = doneMsg.content.trim(); break; }
      if (pollDelayMs > 0) await new Promise(r => setTimeout(r, pollDelayMs));
    }
    if (!reply) throw new HttpError(504, 'UPSTREAM_TIMEOUT', 'Hark 等待回复超时。');
    return {
      id: `chatcmpl-hark-${crypto.randomBytes(8).toString('hex')}`,
      object: 'chat.completion',
      created: Math.floor(now() / 1000),
      model,
      choices: [{index: 0, message: {role: 'assistant', content: reply}, finish_reason: 'stop'}],
      usage: {prompt_tokens: prompt.length, completion_tokens: reply.length, total_tokens: prompt.length + reply.length},
    };
  }

  return {
    id: 'hark', name: 'Hark', flow: 'token',
    realms: [['web', '网页登录']],
    list, setEnabled, refresh, remove, login, loginState, loginBack, loginCancel, chatOpenAI,
    ...(gateway && proxyKey ? {models: async () => [...HARK_MODELS], gateway, key: proxyKey} : {}),
  };
}
