// 叠号（multi-agent-account-manager）里的 Muse · Meta 与 ChatGPT · Dot 原生协议池：
// - Muse（protocol_muse.rs）：Cookie 登录校验（/api/auth/check）+ Next-Action 实时额度（自动发现 fetchSubscriptionAction）
// - Dot（protocol_dot.rs）：OpenAI OAuth PKCE S256 登录 / Access Token / ChatGPT Cookie 导入 + /backend-api/wham/usage 真实额度 + /tbo 房间对话桥
// 所有 Cookie 与 OAuth 令牌均经 AES-256-GCM 加密存 SQLite，明文不出进程、不进日志、不回传接口。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';
import {maskName} from './pools.mjs';

const LOGIN_TTL = 10 * 60_000;
const MUSE_ORIGIN = 'https://muse.ai';
const DEFAULT_MUSE_ACTION = '40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63';
const DOT_OAUTH_ISSUER = 'https://auth.openai.com';
const DOT_OAUTH_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const DOT_REDIRECT_URI = 'http://localhost:1455/auth/callback';
const DOT_OAUTH_SCOPE = 'openid profile email offline_access';
const DOT_BACKEND_API = 'https://chatgpt.com/backend-api';
const DOT_SESSION_URL = 'https://chatgpt.com/api/auth/session';
const DOT_WHAM_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage';
const DOT_DESKTOP_UA = 'Codex Desktop/26.1123.101703 (Mac OS; arm64)';

export const DOT_MODELS = Object.freeze(['dot-agent']);

function makeCrypto(secret) {
  const key = crypto.createHash('sha256').update(String(secret || 'muse-dot-secret')).digest();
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

function hostMatches(host, domains) {
  const h = String(host ?? '').trim().toLowerCase().replace(/^\.+/, '');
  return domains.some(d => h === d || h.endsWith(`.${d}`));
}

export function parseDomainCookies(raw, allowedDomains, label) {
  const text = String(raw ?? '').trim();
  if (!text) throw bad(`请粘贴 ${label} 登录后的 Cookie。`);
  const map = new Map();
  const put = (name, value, domain = allowedDomains[0]) => {
    const k = String(name ?? '').trim(), v = String(value ?? '').trim();
    if (!k || !v || /[\r\n\0]/.test(k) || /[\r\n\0]/.test(v)) return;
    if (domain && !hostMatches(domain, allowedDomains)) return;
    map.set(k, v);
  };
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cookies) ? parsed.cookies : null;
      if (list) {
        for (const c of list) if (c && typeof c === 'object') put(c.name, c.value, c.domain || allowedDomains[0]);
      } else if (parsed && typeof parsed === 'object') {
        if (typeof parsed.cookie === 'string') return parseDomainCookies(parsed.cookie, allowedDomains, label);
        if (typeof parsed.cookie_header === 'string') return parseDomainCookies(parsed.cookie_header, allowedDomains, label);
        for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string') put(k, v, allowedDomains[0]);
      }
    } catch {}
  }
  if (!map.size && text.includes('\t')) {
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith('#')) continue;
      const cols = s.split('\t');
      if (cols.length >= 7) put(cols[5], cols[6], cols[0]);
    }
  }
  if (!map.size) {
    for (const part of text.replace(/^cookie\s*:\s*/i, '').split(';')) {
      const at = part.indexOf('=');
      if (at >= 0) put(part.slice(0, at), part.slice(at + 1), allowedDomains[0]);
    }
  }
  if (!map.size) throw bad(`${label} Cookie 格式不对，请复制完整 Cookie。`);
  return [...map].map(([k, v]) => `${k}=${v}`).join('; ');
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. Muse · Meta（https://muse.ai）
// ═══════════════════════════════════════════════════════════════════════════
const MUSE_DOMAINS = ['muse.ai', 'metaaivm.com', 'meta.ai', 'meta.com', 'facebook.com', 'fb.com'];

const museHeaders = (cookie, extra = {}) => ({
  Cookie: cookie, Origin: MUSE_ORIGIN, Referer: `${MUSE_ORIGIN}/`, Accept: 'application/json',
  'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty',
  ...extra,
});

export function extractMuseActionId(jsText) {
  const pos = String(jsText ?? '').indexOf('fetchSubscriptionAction');
  if (pos < 0) return null;
  const slice = jsText.slice(Math.max(0, pos - 220), pos);
  const start = slice.lastIndexOf('createServerReference');
  const parts = slice.slice(Math.max(0, start)).split('"').reverse();
  return parts.find(p => p.length >= 32 && p.length <= 64 && /^[0-9a-fA-F]+$/.test(p)) ?? null;
}

function mapMuseSubNode(node) {
  if (!node || typeof node !== 'object') return null;
  const s = node.subscription?.usage ? node.subscription : node;
  const u = s?.usage;
  if (!u || typeof u !== 'object') return null;
  if (!['state', 'percentUsed', 'percent_used', 'quotaStatus', 'quota_status'].some(k => k in u)) return null;
  const subType = String(s.subscriptionType ?? s.subscription_type ?? '');
  const plan = String(s.tier?.name || s.usageRowLabel || s.usage_row_label || '').trim()
    || (subType === 'PAID' ? '订阅版' : subType === 'COMPLIMENTARY' ? '赠送版' : subType === 'FREE' ? '免费版' : '基础额度');
  const stateStr = String(u.state ?? '');
  const qStatus = String(u.quotaStatus ?? u.quota_status ?? '');
  const rawPct = Number(u.percentUsed ?? u.percent_used);
  const usedPercent = stateStr === 'UNLIMITED' ? 0
    : Number.isFinite(rawPct) ? Math.min(100, Math.max(0, Math.round(rawPct)))
    : qStatus === 'DEPLETED' ? 100 : null;
  const rawReset = Number(u.resetsAt ?? u.resets_at);
  const resetsAt = Number.isFinite(rawReset) && rawReset > 1e9 ? (rawReset > 1e11 ? Math.round(rawReset) : Math.round(rawReset * 1000)) : null;
  const quota = [];
  if (usedPercent !== null) quota.push({name: stateStr === 'UNLIMITED' ? '无限' : '套餐', usedPercent, resetsAt});
  const topTot = Number(s.topupTotal ?? s.topup_total), topBal = Number(s.topupBalance ?? s.topup_balance);
  if (Number.isFinite(topTot) && topTot > 0 && Number.isFinite(topBal)) {
    quota.push({name: '额外额度', usedPercent: Math.min(100, Math.max(0, Math.round((topTot - topBal) / topTot * 100))), left: Math.round(topBal), total: Math.round(topTot), resetsAt: null});
  }
  return {plan, quota, blocked: qStatus === 'DEPLETED' || (quota.length > 0 && quota.every(q => q.usedPercent >= 100))};
}

function findMuseSub(val, depth = 0) {
  if (depth > 4 || !val || typeof val !== 'object') return null;
  const hit = mapMuseSubNode(val);
  if (hit) return hit;
  for (const child of Array.isArray(val) ? val : Object.values(val)) {
    const found = findMuseSub(child, depth + 1);
    if (found) return found;
  }
  return null;
}

export function parseMuseSubscriptionBody(body) {
  for (const line of String(body ?? '').split(/\r?\n/)) {
    const idx = line.search(/[\[{]/);
    if (idx < 0) continue;
    try {
      const found = findMuseSub(JSON.parse(line.slice(idx)));
      if (found) return found;
    } catch {}
  }
  return null;
}

export function createMusePool({db, secret = 'muse-secret', fetchImpl = globalThis.fetch, now = Date.now, gateway = null, proxyKey = null}) {
  const crypt = makeCrypto(secret);
  let cachedActionId = DEFAULT_MUSE_ACTION;
  const logins = new Map();
  db.exec(`CREATE TABLE IF NOT EXISTS muse_accounts (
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

  async function postSubAction(cookie, actionId) {
    const res = await fetchImpl(`${MUSE_ORIGIN}/`, {
      method: 'POST', signal: AbortSignal.timeout(12_000),
      headers: museHeaders(cookie, {Accept: 'text/x-component', 'Content-Type': 'text/plain;charset=UTF-8', 'next-action': actionId}),
      body: '[{"includeAgreement":true}]',
    }).catch(() => null);
    if (!res?.ok) return null;
    return parseMuseSubscriptionBody(await res.text());
  }

  async function discoverActionId(cookie) {
    const html = await fetchImpl(`${MUSE_ORIGIN}/`, {method: 'GET', headers: museHeaders(cookie), signal: AbortSignal.timeout(10_000)}).then(r => r.ok ? r.text() : '').catch(() => '');
    const scripts = [...new Set([...html.matchAll(/\/_next\/static\/[^"'\s]+\.js/g)].map(m => m[0]))].slice(0, 10);
    for (const s of scripts) {
      const js = await fetchImpl(`${MUSE_ORIGIN}${s}`, {method: 'GET', headers: museHeaders(cookie), signal: AbortSignal.timeout(8_000)}).then(r => r.ok ? r.text() : '').catch(() => '');
      const id = extractMuseActionId(js);
      if (id) return id;
    }
    return null;
  }

  async function inspectCookie(cookie) {
    const res = await fetchImpl(`${MUSE_ORIGIN}/api/auth/check`, {
      method: 'POST', headers: museHeaders(cookie, {'Content-Type': 'application/json'}), body: '{}', signal: AbortSignal.timeout(12_000),
    });
    if (res.status === 401 || res.status === 403) return {expired: true, message: 'Muse 登录已过期，请重新导入 Cookie。'};
    const json = await res.json().catch(() => null);
    if (json?.ok !== true) return {expired: true, message: 'Muse 会话未登录，请重新导入 Cookie。'};
    let sub = await postSubAction(cookie, cachedActionId);
    if (!sub) {
      const fresh = await discoverActionId(cookie);
      if (fresh && fresh !== cachedActionId) { cachedActionId = fresh; sub = await postSubAction(cookie, fresh); }
    }
    const label = String(json.email || json.user?.email || json.user?.name || json.name || '').trim();
    const uid = String(json.userId || json.user?.id || label || crypto.createHash('sha256').update(cookie).digest('hex').slice(0, 12));
    return {expired: false, id: uid, name: label || `Muse-${uid.slice(-4)}`, plan: sub?.plan ?? null, quota: sub?.quota ?? [], blocked: Boolean(sub?.blocked)};
  }

  const rowView = r => {
    let quota = []; try { quota = JSON.parse(r.quota_json || '[]'); } catch {}
    return {
      id: r.id, name: maskName(r.name || `Muse-${r.id.slice(-4)}`), plan: r.plan || null, enabled: r.enabled === 1,
      state: r.enabled !== 1 ? 'off' : r.state || 'ready', quota, resumesAt: null, checkedAt: r.checked_at || null,
      message: r.message || '', addedAt: r.created_at || null,
    };
  };

  async function list() { return db.prepare('SELECT * FROM muse_accounts ORDER BY created_at DESC').all().map(rowView); }
  async function setEnabled(id, enabled) {
    if (!db.prepare('SELECT id FROM muse_accounts WHERE id = ?').get(id)) throw new HttpError(404, 'NOT_FOUND', '没有这个 Muse 账号。');
    db.prepare('UPDATE muse_accounts SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    return rowView(db.prepare('SELECT * FROM muse_accounts WHERE id = ?').get(id));
  }
  async function refresh(id) {
    const row = db.prepare('SELECT * FROM muse_accounts WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '没有这个 Muse 账号。');
    const info = await inspectCookie(crypt.decrypt(row.cookie_cipher));
    const at = now();
    if (info.expired) db.prepare("UPDATE muse_accounts SET state = 'expired', message = ?, checked_at = ? WHERE id = ?").run(info.message, at, id);
    else db.prepare("UPDATE muse_accounts SET name = ?, state = ?, plan = ?, quota_json = ?, message = '', checked_at = ? WHERE id = ?").run(info.name || row.name, info.blocked ? 'cooling' : 'ready', info.plan ?? '', JSON.stringify(info.quota), at, id);
    return rowView(db.prepare('SELECT * FROM muse_accounts WHERE id = ?').get(id));
  }
  async function remove(id) {
    if (db.prepare('DELETE FROM muse_accounts WHERE id = ?').run(id).changes !== 1) throw new HttpError(404, 'NOT_FOUND', '没有这个 Muse 账号。');
  }
  async function login() {
    for (const [k, v] of logins) if (v.until < now()) logins.delete(k);
    const loginId = crypto.randomBytes(16).toString('hex');
    logins.set(loginId, {done: false, until: now() + LOGIN_TTL});
    return {loginId, flow: 'token', url: `${MUSE_ORIGIN}/`, userCode: null};
  }
  async function loginState(loginId) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    if (sess.done) { logins.delete(loginId); return {state: 'done', message: sess.message || '已添加 Muse 账号。'}; }
    return {state: 'waiting', message: ''};
  }
  async function loginBack(loginId, rawCookie) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    const cookie = parseDomainCookies(rawCookie, MUSE_DOMAINS, 'Muse');
    const info = await inspectCookie(cookie);
    if (info.expired) throw bad(info.message);
    const at = now();
    db.prepare(`INSERT INTO muse_accounts (id, name, cookie_cipher, enabled, state, plan, quota_json, message, checked_at, created_at)
      VALUES (?, ?, ?, 1, ?, ?, ?, '', ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, cookie_cipher=excluded.cookie_cipher, state=excluded.state, plan=excluded.plan, quota_json=excluded.quota_json, message='', checked_at=excluded.checked_at`)
      .run(info.id, info.name, crypt.encrypt(cookie), info.blocked ? 'cooling' : 'ready', info.plan ?? '', JSON.stringify(info.quota), at, at);
    sess.done = true;
    sess.message = `已添加 Muse 账号 ${maskName(info.name)}`;
    return {ok: true};
  }
  async function loginCancel(loginId) { logins.delete(loginId); return {ok: true}; }

  return {
    id: 'muse', name: 'Muse · Meta', flow: 'token',
    realms: [['cookie', 'Cookie 导入']],
    list, setEnabled, refresh, remove, login, loginState, loginBack, loginCancel,
    ...(gateway && proxyKey ? {models: async () => ['muse-spark'], gateway, key: proxyKey} : {}),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. ChatGPT · Dot（OpenAI OAuth PKCE + /backend-api/wham/usage + /tbo 对话桥）
// ═══════════════════════════════════════════════════════════════════════════
const DOT_DOMAINS = ['chatgpt.com', 'chat.openai.com', 'openai.com'];

function decodeJwtPayload(jwt) {
  const parts = String(jwt ?? '').trim().split('.');
  if (parts.length !== 3 || parts.some(p => !p)) return null;
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return null; }
}

function parseDotClaims(accessToken, idToken) {
  const a = decodeJwtPayload(accessToken) ?? {}, i = decodeJwtPayload(idToken) ?? {};
  const auth = a['https://api.openai.com/auth'] ?? i['https://api.openai.com/auth'] ?? {};
  const profile = a['https://api.openai.com/profile'] ?? i['https://api.openai.com/profile'] ?? {};
  const exp = Number(a.exp);
  return {
    email: String(i.email || profile.email || a.email || '').trim() || null,
    accountId: String(auth.chatgpt_account_id || '').trim() || null,
    planType: String(auth.chatgpt_plan_type || '').trim() || null,
    userId: String(auth.chatgpt_user_id || i.sub || a.sub || '').trim() || null,
    expiresAtMs: Number.isFinite(exp) && exp > 0 ? exp * 1000 : null,
  };
}

export function buildDotAuthorizeUrl(codeChallenge, state, redirectUri = DOT_REDIRECT_URI) {
  const u = new URL(`${DOT_OAUTH_ISSUER}/oauth/authorize`);
  for (const [k, v] of [
    ['response_type', 'code'], ['client_id', DOT_OAUTH_CLIENT_ID], ['redirect_uri', redirectUri],
    ['scope', DOT_OAUTH_SCOPE], ['code_challenge', codeChallenge], ['code_challenge_method', 'S256'],
    ['id_token_add_organizations', 'true'], ['codex_cli_simplified_flow', 'true'],
    ['originator', 'codex_cli_rs'], ['state', state],
  ]) u.searchParams.set(k, v);
  return u.href;
}

export function parseDotWhamUsage(val, fallbackPlan) {
  if (!val || typeof val !== 'object') return {plan: fallbackPlan ?? null, quota: [], blocked: false};
  const plan = String(val.plan_type ?? val.planType ?? fallbackPlan ?? '').trim() || null;
  const rl = val.rate_limit ?? val.rateLimit ?? {};
  const toWin = (w, fallbackName) => {
    if (!w || typeof w !== 'object') return null;
    const pct = Number(w.used_percent ?? w.usedPercent);
    if (!Number.isFinite(pct)) return null;
    const secs = Number(w.limit_window_seconds ?? w.limitWindowSeconds);
    const name = secs >= 5 * 86400 ? '每周' : secs > 0 ? `${Math.max(1, Math.round(secs / 3600))} 小时` : fallbackName;
    const resetRaw = Number(w.reset_at ?? w.resetAt);
    const resetsAt = Number.isFinite(resetRaw) && resetRaw > 0 ? (resetRaw > 1e12 ? resetRaw : resetRaw * 1000) : null;
    return {name, usedPercent: Math.min(100, Math.max(0, Math.round(pct))), resetsAt};
  };
  const quota = [
    toWin(rl.primary_window ?? rl.primaryWindow, '5 小时'),
    toWin(rl.secondary_window ?? rl.secondaryWindow, '每周'),
  ].filter(Boolean);
  const blocked = rl.limit_reached === true || rl.allowed === false || quota.some(q => q.usedPercent >= 100);
  return {plan, quota, blocked};
}

export function createDotPool({db, secret = 'dot-secret', fetchImpl = globalThis.fetch, now = Date.now, gateway = null, proxyKey = null}) {
  const crypt = makeCrypto(secret);
  const deviceId = crypto.randomUUID();
  const logins = new Map();
  let rr = 0;
  db.exec(`CREATE TABLE IF NOT EXISTS dot_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    account_id TEXT NOT NULL DEFAULT '',
    creds_cipher TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'ready',
    plan TEXT NOT NULL DEFAULT '',
    quota_json TEXT NOT NULL DEFAULT '[]',
    message TEXT NOT NULL DEFAULT '',
    checked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );`);

  const dotHeaders = (accessToken, accountId, extra = {}) => ({
    'User-Agent': DOT_DESKTOP_UA, originator: 'Codex Desktop',
    'x-openai-web-frontend': 'codex_webview', 'x-openai-codex-window-type': 'electron',
    'oai-language': 'en', 'oai-did': deviceId, Accept: 'application/json',
    Authorization: `Bearer ${accessToken}`,
    ...(accountId ? {'chatgpt-account-id': accountId} : {}),
    ...extra,
  });

  async function exchangeToken(params) {
    const res = await fetchImpl(`${DOT_OAUTH_ISSUER}/oauth/token`, {
      method: 'POST', signal: AbortSignal.timeout(20_000),
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({client_id: DOT_OAUTH_CLIENT_ID, ...params}).toString(),
    });
    const text = await res.text();
    let json = {}; try { json = JSON.parse(text); } catch {}
    if (!res.ok || !json.access_token) throw bad(String(json.error_description || json.error?.message || json.error || `OpenAI 换取令牌失败 (HTTP ${res.status})`).slice(0, 180));
    const claims = parseDotClaims(json.access_token, json.id_token);
    return {
      accessToken: json.access_token, refreshToken: json.refresh_token || params.refresh_token || null,
      idToken: json.id_token || null, email: claims.email, accountId: claims.accountId,
      planType: claims.planType, userId: claims.userId,
      expiresAtMs: json.expires_in ? now() + Number(json.expires_in) * 1000 : claims.expiresAtMs,
    };
  }

  async function fetchWhamQuota(creds) {
    const res = await fetchImpl(DOT_WHAM_USAGE_URL, {
      method: 'GET', signal: AbortSignal.timeout(15_000),
      headers: dotHeaders(creds.accessToken, creds.accountId, {'oai-app-brand': 'codex', 'x-openai-codex-pricing-chooser': '1'}),
    }).catch(() => null);
    if (!res) return {expired: false, plan: creds.planType, quota: [], blocked: false};
    if (res.status === 401) return {expired: true, message: 'Dot 登录已过期，请重新登录。'};
    if (!res.ok) return {expired: false, plan: creds.planType, quota: [], blocked: false};
    return {expired: false, ...parseDotWhamUsage(await res.json().catch(() => null), creds.planType)};
  }

  async function saveCreds(creds) {
    let cur = creds;
    let q = await fetchWhamQuota(cur);
    if (q.expired && cur.refreshToken) {
      try {
        cur = {...cur, ...(await exchangeToken({grant_type: 'refresh_token', refresh_token: cur.refreshToken}))};
        q = await fetchWhamQuota(cur);
      } catch {}
    }
    if (q.expired) throw bad(q.message);
    const baseId = cur.userId || cur.email || crypto.createHash('sha256').update(cur.accessToken).digest('hex').slice(0, 16);
    const id = cur.accountId ? `${baseId}:${cur.accountId}` : baseId;
    const name = cur.email || `Dot-${id.slice(-4)}`;
    const at = now();
    if (cur.accountId) db.prepare('DELETE FROM dot_accounts WHERE id = ? AND account_id = ?').run(baseId, cur.accountId);
    db.prepare(`INSERT INTO dot_accounts (id, name, account_id, creds_cipher, enabled, state, plan, quota_json, message, checked_at, created_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, '', ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, account_id=excluded.account_id, creds_cipher=excluded.creds_cipher,
        state=excluded.state, plan=excluded.plan, quota_json=excluded.quota_json, message='', checked_at=excluded.checked_at`)
      .run(id, name, cur.accountId || '', crypt.encrypt(JSON.stringify(cur)), q.blocked ? 'cooling' : 'ready', q.plan ?? '', JSON.stringify(q.quota), at, at);
    return {id, name};
  }

  async function ensureFreshCreds(row) {
    let creds = null; try { creds = JSON.parse(crypt.decrypt(row.creds_cipher) || 'null'); } catch {}
    if (!creds?.accessToken) return null;
    if (creds.refreshToken && creds.expiresAtMs && creds.expiresAtMs <= now() + 300_000) {
      try {
        creds = {...creds, ...(await exchangeToken({grant_type: 'refresh_token', refresh_token: creds.refreshToken}))};
        db.prepare('UPDATE dot_accounts SET creds_cipher = ? WHERE id = ?').run(crypt.encrypt(JSON.stringify(creds)), row.id);
      } catch {}
    }
    return creds;
  }

  const rowView = r => {
    let quota = []; try { quota = JSON.parse(r.quota_json || '[]'); } catch {}
    return {
      id: r.id, name: maskName(r.name || `Dot-${r.id.slice(-4)}`), plan: r.plan || null, enabled: r.enabled === 1,
      state: r.enabled !== 1 ? 'off' : r.state || 'ready', quota, resumesAt: null, checkedAt: r.checked_at || null,
      message: r.message || '', addedAt: r.created_at || null,
    };
  };

  async function list() { return db.prepare('SELECT * FROM dot_accounts ORDER BY created_at DESC').all().map(rowView); }
  async function setEnabled(id, enabled) {
    if (!db.prepare('SELECT id FROM dot_accounts WHERE id = ?').get(id)) throw new HttpError(404, 'NOT_FOUND', '没有这个 Dot 账号。');
    db.prepare('UPDATE dot_accounts SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    return rowView(db.prepare('SELECT * FROM dot_accounts WHERE id = ?').get(id));
  }
  async function refresh(id) {
    const row = db.prepare('SELECT * FROM dot_accounts WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '没有这个 Dot 账号。');
    const creds = await ensureFreshCreds(row);
    const at = now();
    if (!creds) { db.prepare("UPDATE dot_accounts SET state = 'expired', message = '凭据损坏，请重新登录。', checked_at = ? WHERE id = ?").run(at, id); return rowView(db.prepare('SELECT * FROM dot_accounts WHERE id = ?').get(id)); }
    const q = await fetchWhamQuota(creds);
    if (q.expired) db.prepare("UPDATE dot_accounts SET state = 'expired', message = ?, checked_at = ? WHERE id = ?").run(q.message, at, id);
    else db.prepare("UPDATE dot_accounts SET state = ?, plan = ?, quota_json = ?, message = '', checked_at = ? WHERE id = ?").run(q.blocked ? 'cooling' : 'ready', q.plan ?? '', JSON.stringify(q.quota), at, id);
    return rowView(db.prepare('SELECT * FROM dot_accounts WHERE id = ?').get(id));
  }
  async function remove(id) {
    if (db.prepare('DELETE FROM dot_accounts WHERE id = ?').run(id).changes !== 1) throw new HttpError(404, 'NOT_FOUND', '没有这个 Dot 账号。');
  }

  async function login(realm = 'oauth') {
    for (const [k, v] of logins) if (v.until < now()) logins.delete(k);
    const loginId = crypto.randomBytes(16).toString('hex');
    if (realm === 'token') {
      logins.set(loginId, {mode: 'token', done: false, until: now() + LOGIN_TTL});
      return {loginId, flow: 'token', url: 'https://chatgpt.com/dots', userCode: null};
    }
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const state = crypto.randomBytes(24).toString('base64url');
    logins.set(loginId, {mode: 'oauth', verifier, state, done: false, until: now() + LOGIN_TTL});
    return {loginId, flow: 'web', url: buildDotAuthorizeUrl(challenge, state), userCode: null};
  }
  async function loginState(loginId) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    if (sess.done) { logins.delete(loginId); return {state: 'done', message: sess.message || '已添加 Dot 账号。'}; }
    return {state: 'waiting', message: ''};
  }
  async function loginBack(loginId, rawInput) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    const input = String(rawInput ?? '').trim();
    if (!input) throw bad('请粘贴回调地址、Access Token 或 Cookie。');
    let creds = null;
    if (/^https?:\/\//i.test(input)) {
      let u; try { u = new URL(input); } catch { throw bad('回调地址格式不对。'); }
      const code = u.searchParams.get('code')?.trim(), state = u.searchParams.get('state')?.trim();
      const err = u.searchParams.get('error_description') || u.searchParams.get('error');
      if (err) throw bad(`OpenAI 授权失败：${err}`);
      if (!code) throw bad('回调地址里缺少 code。');
      if (sess.state && state && state !== sess.state) throw bad('这条地址不是这次登录的。');
      creds = await exchangeToken({grant_type: 'authorization_code', code, redirect_uri: DOT_REDIRECT_URI, code_verifier: sess.verifier});
    } else if (input.startsWith('{')) {
      try {
        const obj = JSON.parse(input), tok = obj?.tokens ?? obj;
        const accessToken = tok?.access_token || tok?.accessToken;
        if (accessToken) {
          const idToken = tok.id_token || tok.idToken || null;
          const claims = parseDotClaims(accessToken, idToken);
          creds = {
            accessToken,
            refreshToken: tok.refresh_token || tok.refreshToken || null,
            idToken,
            email: tok.email || claims.email,
            accountId: tok.account_id || tok.accountId || claims.accountId,
            planType: tok.plan_type || tok.planType || claims.planType,
            userId: tok.user_id || tok.userId || claims.userId,
            expiresAtMs: Number(tok.expires_at_ms || tok.expiresAtMs) || claims.expiresAtMs,
          };
        }
      } catch {}
    }
    if (!creds) {
      const stripped = input.replace(/^bearer\s+/i, '').trim();
      if (decodeJwtPayload(stripped)) {
        const claims = parseDotClaims(stripped, null);
        creds = {accessToken: stripped, refreshToken: null, idToken: null, ...claims};
      } else {
        // ChatGPT Cookie → /api/auth/session 换取 accessToken
        const cookie = parseDomainCookies(input, DOT_DOMAINS, 'ChatGPT Dot');
        const res = await fetchImpl(DOT_SESSION_URL, {method: 'GET', headers: {Cookie: cookie, Accept: 'application/json'}, signal: AbortSignal.timeout(12_000)});
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.accessToken) throw bad('无法通过该 Cookie 获取 ChatGPT 会话，请使用网页 OAuth 登录或粘贴 Access Token。');
        const claims = parseDotClaims(json.accessToken, null);
        creds = {accessToken: json.accessToken, refreshToken: null, idToken: null, email: json.user?.email || claims.email, accountId: json.account?.id || claims.accountId, planType: json.account?.planType || claims.planType, userId: json.user?.id || claims.userId, expiresAtMs: claims.expiresAtMs};
      }
    }
    const saved = await saveCreds(creds);
    sess.done = true;
    sess.message = `已添加 Dot 账号 ${maskName(saved.name)}`;
    return {ok: true};
  }
  async function loginCancel(loginId) { logins.delete(loginId); return {ok: true}; }

  const extractDotMsgText = m => {
    if (!m || typeof m !== 'object') return '';
    if (Array.isArray(m.raw_messages)) {
      const segs = m.raw_messages.map(rm => {
        const c = rm?.content ?? rm;
        if (typeof c === 'string') return c.trim();
        if (typeof c?.text === 'string') return c.text.trim();
        if (Array.isArray(c?.parts)) return c.parts.filter(p => typeof p === 'string').join('').trim();
        return '';
      }).filter(Boolean);
      if (segs.length) return segs.join('\n\n');
    }
    if (typeof m.content?.text === 'string') return m.content.text.trim();
    if (Array.isArray(m.content?.parts)) return m.content.parts.filter(p => typeof p === 'string').join('').trim();
    return '';
  };

  // Dot /tbo + /messaging/rooms 对话桥（与 protocol_dot.rs 对齐：支持自动建/唤醒 profile、raw_messages、generation.status 等待）
  async function chatOpenAI(body) {
    const accounts = db.prepare("SELECT * FROM dot_accounts WHERE enabled = 1 AND state != 'expired'").all();
    if (!accounts.length) throw new HttpError(503, 'NO_DOT', '没有可用的 Dot 账号。');
    const prompt = (Array.isArray(body?.messages) ? body.messages : []).map(m => {
      const content = typeof m?.content === 'string' ? m.content
        : Array.isArray(m?.content) ? m.content.filter(p => p?.type === 'text').map(p => p.text).join('\n') : '';
      return content.trim();
    }).filter(Boolean).join('\n\n');
    if (!prompt) throw bad('消息内容不能为空。');
    const activeGen = new Set(['in_progress', 'queued', 'pending', 'running', 'streaming']);
    for (let i = 0; i < accounts.length; i++) {
      const acc = accounts[(rr++) % accounts.length];
      const creds = await ensureFreshCreds(acc);
      if (!creds) continue;
      const hdr = dotHeaders(creds.accessToken, creds.accountId, {'Content-Type': 'application/json'});
      const profRes = await fetchImpl(`${DOT_BACKEND_API}/tbo?limit=25&include_room_preview=false`, {method: 'GET', headers: hdr, signal: AbortSignal.timeout(15_000)}).catch(() => null);
      if (!profRes) continue;
      if (profRes.status === 401) { db.prepare("UPDATE dot_accounts SET state = 'expired', message = '登录已过期。' WHERE id = ?").run(acc.id); continue; }
      if (!profRes.ok) continue;
      const profJson = await profRes.json().catch(() => null);
      const list = (Array.isArray(profJson?.items) ? profJson.items : Array.isArray(profJson) ? profJson : [profJson].filter(Boolean))
        .map(x => x?.profile && typeof x.profile === 'object' ? x.profile : x)
        .filter(p => p?.id && p.status !== 'deleting' && p.status !== 'disabled');
      let profile = list.find(p => p.is_primary) ?? list.find(p => p.status === 'active') ?? list[0];
      if (!profile) {
        const mkRes = await fetchImpl(`${DOT_BACKEND_API}/tbo`, {method: 'POST', headers: hdr, body: JSON.stringify({display_name: 'Dot', create_thread: true, should_initialize: true}), signal: AbortSignal.timeout(15_000)}).catch(() => null);
        const mk = mkRes?.ok ? await mkRes.json().catch(() => null) : null;
        profile = mk?.profile || mk;
      }
      if (!profile?.id) continue;
      if (profile.is_paused) {
        await fetchImpl(`${DOT_BACKEND_API}/tbo/${encodeURIComponent(profile.id)}/runtime/resume`, {method: 'POST', headers: hdr, body: '{}', signal: AbortSignal.timeout(15_000)}).catch(() => null);
      }
      let roomId = profile.messaging_room_id || profile.messaging_room_preview?.id;
      if (!roomId) {
        const roomRes = await fetchImpl(`${DOT_BACKEND_API}/tbo/${encodeURIComponent(profile.id)}/messaging-room`, {method: 'POST', headers: hdr, body: '{}', signal: AbortSignal.timeout(15_000)}).catch(() => null);
        const rj = roomRes?.ok ? await roomRes.json().catch(() => null) : null;
        roomId = rj?.messaging_room_id || rj?.profile?.messaging_room_id;
      }
      if (!roomId) continue;

      const baselineIds = new Set();
      const preRes = await fetchImpl(`${DOT_BACKEND_API}/messaging/rooms/${encodeURIComponent(roomId)}/messages?limit=20`, {method: 'GET', headers: hdr, signal: AbortSignal.timeout(10_000)}).catch(() => null);
      if (preRes?.ok) {
        const pre = await preRes.json().catch(() => null);
        for (const item of Array.isArray(pre?.items) ? pre.items : []) if (item?.id) baselineIds.add(String(item.id));
      }

      const reqId = crypto.randomUUID();
      const sendRes = await fetchImpl(`${DOT_BACKEND_API}/messaging/rooms/${encodeURIComponent(roomId)}/messages`, {
        method: 'POST', headers: hdr, signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({content: {text: prompt}, request_id: reqId, idempotency_token: reqId, timezone_offset_min: -480}),
      }).catch(() => null);
      if (!sendRes?.ok) continue;
      const sent = await sendRes.json().catch(() => null);
      const sentId = sent?.id ? String(sent.id) : null;
      const after = sentId ? `?after=${encodeURIComponent(sentId)}&limit=30` : '?limit=20';

      let lastText = '';
      for (let step = 0; step < 50; step++) {
        let pollRes = await fetchImpl(`${DOT_BACKEND_API}/messaging/rooms/${encodeURIComponent(roomId)}/messages${after}`, {method: 'GET', headers: hdr, signal: AbortSignal.timeout(15_000)}).catch(() => null);
        let poll = pollRes?.ok ? await pollRes.json().catch(() => null) : null;
        let items = Array.isArray(poll?.items) ? poll.items : [];
        if (!items.length && sentId) {
          pollRes = await fetchImpl(`${DOT_BACKEND_API}/messaging/rooms/${encodeURIComponent(roomId)}/messages?limit=20`, {method: 'GET', headers: hdr, signal: AbortSignal.timeout(15_000)}).catch(() => null);
          poll = pollRes?.ok ? await pollRes.json().catch(() => null) : null;
          items = Array.isArray(poll?.items) ? poll.items : [];
        }
        let inProgress = false;
        const parts = [];
        for (const m of items) {
          if (!m || m.deleted_at) continue;
          const mid = m.id ? String(m.id) : '';
          if ((sentId && mid === sentId) || (mid && baselineIds.has(mid)) || m.request_id === reqId) continue;
          const isReply = Array.isArray(m.raw_messages) || m.role === 'assistant' || m.author?.role === 'assistant' || Boolean(m.sender_aeon_id || m.aeon_id || m.sender_type === 'aeon');
          if (!isReply) continue;
          if (activeGen.has(String(m.generation?.status || '').toLowerCase())) inProgress = true;
          const t = extractDotMsgText(m);
          if (t) parts.push(t);
        }
        const text = parts.join('\n\n').trim();
        if (text) lastText = text;
        if (text && !inProgress) {
          return {
            id: `chatcmpl-dot-${crypto.randomBytes(8).toString('hex')}`,
            object: 'chat.completion', created: Math.floor(now() / 1000),
            model: String(body?.model || DOT_MODELS[0]),
            choices: [{index: 0, message: {role: 'assistant', content: text}, finish_reason: 'stop'}],
            usage: {prompt_tokens: prompt.length, completion_tokens: text.length, total_tokens: prompt.length + text.length},
          };
        }
        await new Promise(r => setTimeout(r, 800));
      }
      if (lastText) {
        return {
          id: `chatcmpl-dot-${crypto.randomBytes(8).toString('hex')}`,
          object: 'chat.completion', created: Math.floor(now() / 1000),
          model: String(body?.model || DOT_MODELS[0]),
          choices: [{index: 0, message: {role: 'assistant', content: lastText}, finish_reason: 'stop'}],
          usage: {prompt_tokens: prompt.length, completion_tokens: lastText.length, total_tokens: prompt.length + lastText.length},
        };
      }
    }
    throw new HttpError(502, 'DOT_FAILED', '所有 Dot 账号均未返回回复。');
  }

  return {
    id: 'dot', name: 'ChatGPT · Dot', flow: 'web',
    realms: [['oauth', '网页登录'], ['token', 'Token / Cookie']],
    list, setEnabled, refresh, remove, login, loginState, loginBack, loginCancel, chatOpenAI,
    ...(gateway && proxyKey ? {models: async () => [...DOT_MODELS], gateway, key: proxyKey} : {}),
  };
}
