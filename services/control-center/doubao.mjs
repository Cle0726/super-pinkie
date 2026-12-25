// 豆包（小豆）原生协议池：移植自 C.le.控制台 protocol_xiaodou.rs。
// - 支持 3 种原生免浏览器登录：手机扫码（抖音/豆包/小豆 App）、手机短信验证码、Cookie 导入（Header / Netscape / JSON）
// - Cookie 使用 AES-256-GCM 加密存在 SQLite，明文绝不出进程、不进日志、不回传接口
// - 实时查账户信息与套餐/赠送额度（/alice/commerce/sale/subscription/quota/summary/）
// - 内置轻量 OpenAI 兼容桥（doubao-xiaodou / doubao-xiaodou-think / doubao-image / doubao-video）：支持对话、生图（/v1/images/generations）与生视频（/v1/videos/generations）。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';
import {maskName} from './pools.mjs';

const AID = '1068172';
const WEB_AID = '497858';
const VERSION_CODE = '16000040';
const DEFAULT_BOT_ID = '7234781073513644036';
const LOCAL_CONV_ID = 'gateway_source_conversation:xiaodou_chat';
const XIAODOU_UA = 'com.larus.doubaom/16000040 (Linux; U; Android 14; zh_CN)';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const API_ORIGIN = 'https://api-normal.doubao.com';
const WEB_ORIGIN = 'https://www.doubao.com';
const ACCOUNTS_ORIGIN = 'https://accounts.doubao.com';
const PASSPORT_APP_KEY = '2094abfcccefaeaffd24c622475fba10';
const LOGIN_TTL = 10 * 60_000;

export const DOUBAO_MODELS = Object.freeze(['doubao-xiaodou', 'doubao-xiaodou-think', 'doubao-image', 'doubao-video']);

const allowedHost = host => {
  const h = String(host ?? '').trim().toLowerCase().replace(/^\.+/, '');
  return h === 'doubao.com' || h.endsWith('.doubao.com')
    || h === 'bytedance.com' || h.endsWith('.bytedance.com')
    || h === 'snssdk.com' || h.endsWith('.snssdk.com');
};

export function xorMixEncode(raw) {
  let out = '';
  for (const byte of Buffer.from(String(raw ?? ''), 'utf8')) out += (byte ^ 0x05).toString(16).padStart(2, '0');
  return out;
}

export function normalizeSmsMobile(raw) {
  const cleaned = String(raw ?? '').trim().replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+')) {
    const rest = cleaned.slice(1);
    if (rest.length < 6 || rest.length > 18 || !/^\d+$/.test(rest)) throw bad('请输入有效的手机号（11 位大陆手机号或带 +区号）。');
    if (rest.startsWith('86') && rest.length === 13) return `+86 ${rest.slice(2)}`;
    return `+${rest}`;
  }
  if (/^1\d{10}$/.test(cleaned)) return `+86 ${cleaned}`;
  throw bad('请输入有效的手机号（11 位大陆手机号或带 +区号）。');
}

export function extractDoubaoSession(cookieHeader) {
  for (const key of ['sessionid', 'sid_tt', 'sessionid_ss']) {
    for (const part of String(cookieHeader ?? '').split(';')) {
      const at = part.indexOf('=');
      if (at < 0) continue;
      if (part.slice(0, at).trim().toLowerCase() === key) {
        const val = part.slice(at + 1).trim().replace(/^"|"$/g, '').trim();
        if (val) return val;
      }
    }
  }
  return null;
}

// 解析 Header 字符串、JSON Cookie 数组或 Netscape cookies.txt，仅保留豆包/字节官方域名 Cookie。
export function parseCookieInput(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw bad('请粘贴包含 sessionid 或 sid_tt 的 Cookie。');
  const map = new Map();
  const put = (name, value, domain = '.doubao.com') => {
    const k = String(name ?? '').trim(), v = String(value ?? '').trim();
    if (!k || !v || /[\r\n\0]/.test(k) || /[\r\n\0]/.test(v)) return;
    if (domain && !allowedHost(domain)) return;
    map.set(k, v);
  };
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cookies) ? parsed.cookies : null;
      if (list) {
        for (const c of list) if (c && typeof c === 'object') put(c.name, c.value, c.domain || '.doubao.com');
      } else if (parsed && typeof parsed === 'object') {
        if (typeof parsed.cookie === 'string') return parseCookieInput(parsed.cookie);
        if (typeof parsed.cookie_header === 'string') return parseCookieInput(parsed.cookie_header);
        for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string') put(k, v, '.doubao.com');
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
    const stripped = text.replace(/^cookie\s*:\s*/i, '');
    for (const part of stripped.split(';')) {
      const at = part.indexOf('=');
      if (at < 0) continue;
      put(part.slice(0, at), part.slice(at + 1), '.doubao.com');
    }
  }
  const header = [...map].map(([k, v]) => `${k}=${v}`).join('; ');
  if (!extractDoubaoSession(header)) throw bad('Cookie 里缺少 sessionid / sid_tt，请重新复制豆包登录后的 Cookie。');
  return header;
}

function collectSetCookies(headers, defaultHost, map) {
  const list = typeof headers?.getSetCookie === 'function' ? headers.getSetCookie()
    : headers?.get?.('set-cookie') ? [headers.get('set-cookie')] : [];
  for (const raw of list) {
    const parts = String(raw).split(';');
    const first = parts.shift()?.trim() ?? '';
    const at = first.indexOf('=');
    if (at < 0) continue;
    const name = first.slice(0, at).trim(), value = first.slice(at + 1).trim();
    if (!name) continue;
    let domain = defaultHost, deleted = false;
    for (const attr of parts) {
      const a = attr.trim(), eq = a.indexOf('=');
      if (eq < 0) continue;
      const k = a.slice(0, eq).trim().toLowerCase(), v = a.slice(eq + 1).trim();
      if (k === 'domain' && v) domain = v;
      if (k === 'max-age' && Number(v) <= 0) deleted = true;
    }
    if (!deleted && value && allowedHost(domain)) map.set(name, value);
  }
}

const mapToHeader = map => [...map].map(([k, v]) => `${k}=${v}`).join('; ');

const commaInt = v => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  const n = Number(String(v ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) ? Math.round(n) : null;
};

export function parseDoubaoQuota(payload) {
  const data = payload?.data;
  if (!data || typeof data !== 'object') return {plan: null, quota: [], blocked: false};
  const plan = String(data.current_subscription?.display?.short_name || data.current_subscription?.display?.name || '').trim() || null;
  const usage = Array.isArray(data.quota_blance_usage) ? data.quota_blance_usage
    : Array.isArray(data.quota_balance_usage) ? data.quota_balance_usage : [];
  const winEnd = (() => {
    for (const sec of [data.window_limit_section, data.incentive_quota_section]) {
      for (const g of sec?.window_limit_groups ?? []) {
        for (const lim of g?.window_limits ?? []) if (Number(lim?.end_time) > 0) return Number(lim.end_time);
      }
    }
    return null;
  })();
  const quota = [];
  for (const item of usage) {
    const total = commaInt(item?.total_amount), used = commaInt(item?.used_amount);
    const pct = Number.isFinite(Number(item?.used_percent)) ? Math.min(100, Math.max(0, Math.round(Number(item.used_percent))))
      : total > 0 && used !== null ? Math.min(100, Math.max(0, Math.round(used / total * 100))) : null;
    if (pct === null) continue;
    const title = String(item?.title || (item?.category === 1 ? '套餐' : '赠送')).trim().slice(0, 8) || '额度';
    quota.push({
      name: title, usedPercent: pct,
      ...(total > 0 && used !== null ? {left: Math.max(0, total - used), total} : {}),
      resetsAt: item?.category === 1 ? winEnd : null,
      ...(item?.category !== 1 && winEnd ? {endsAt: winEnd} : {}),
    });
  }
  const remaining = commaInt(data.quota_remaining_amount);
  const exhausted = remaining === 0 && Boolean(data.window_limit_section?.usage_exhausted || data.incentive_quota_section?.usage_exhausted);
  if (!quota.length && exhausted) quota.push({name: '额度', usedPercent: 100, resetsAt: winEnd});
  return {plan, quota, blocked: exhausted};
}

function passportSign(queryObj, bodyObj) {
  const qKeys = Object.keys(queryObj).sort().slice(0, 10);
  const n = qKeys.map(k => `${k}=${queryObj[k]}`).join('&');
  const o = Object.keys(bodyObj).sort().map(k => `${k}=${bodyObj[k]}`).join('&');
  const sign = crypto.createHash('sha256').update(`${n}&${o}&app_key=${PASSPORT_APP_KEY}`).digest('hex');
  return {sign, qs: xorMixEncode(qKeys.join(','))};
}

function smsErrorMessage(data, rawText, fallback) {
  const code = Number(data?.error_code ?? -1);
  if ([1104, 1105, 1402, 4037, 4038].includes(code) || data?.captcha || String(rawText).includes('verify_decision')) {
    return '触发了豆包安全校验（图形滑块），请切换到「扫码登录」或「Cookie 导入」。';
  }
  if (code === 2156) return '豆包短信触发安全校验 (2156)，请切换到「扫码登录」或「Cookie 导入」。';
  if (code === 2191) return '该账号需要扫码验证，请切换到「扫码登录」或「Cookie 导入」。';
  if (code === 1454) return '该手机号关联多个豆包账号，请使用「扫码登录」或「Cookie 导入」。';
  const desc = String(data?.description || '').trim();
  return desc ? `${desc}${code >= 0 ? ` (${code})` : ''}` : fallback;
}

function classifyMediaKind(url, mime, name) {
  const m = String(mime ?? '').toLowerCase(), s = `${name ?? ''} ${url ?? ''}`.split(/[?#]/)[0].toLowerCase();
  if (m.startsWith('video/') || /\.(mp4|webm|mov|m3u8)$/i.test(s)) return 'video';
  if (m.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(s)) return 'image';
  return 'file';
}

function pushUniqueMedia(out, url, kind, mime, name) {
  const clean = String(url ?? '').trim(), low = clean.toLowerCase();
  if (!clean || !(low.startsWith('https://') || low.startsWith('http://') || low.startsWith('data:image/') || low.startsWith('data:video/'))) return;
  const hit = out.find(m => m.url === clean);
  if (hit) {
    if (hit.kind === 'file' && kind !== 'file') hit.kind = kind;
    if (!hit.mime && mime) hit.mime = mime;
    if (!hit.name && name) hit.name = name;
    return;
  }
  if (out.length < 16) out.push({kind, url: clean, ...(mime ? {mime} : {}), ...(name ? {name} : {})});
}

// 递归提取豆包 SSE / recent_conv 里的原图与视频（移植自 protocol_xiaodou.rs，优先高清原图与主视频流，跳过头像与缩略图）
export function collectXiaodouMedia(val, out = [], depth = 0) {
  if (depth > 10 || out.length >= 16 || val == null) return out;
  if (typeof val === 'string') {
    const t = val.trim();
    if ((t.startsWith('{') || t.startsWith('[')) && t.length <= 200_000) {
      try { collectXiaodouMedia(JSON.parse(t), out, depth + 1); } catch {}
    }
    return out;
  }
  if (Array.isArray(val)) {
    for (const item of val) collectXiaodouMedia(item, out, depth + 1);
    return out;
  }
  if (typeof val !== 'object') return out;
  const strOf = keys => keys.map(k => (typeof val[k] === 'string' ? val[k].trim() : '')).find(Boolean) || '';
  const label = strOf(['file_name', 'filename', 'title', 'name']);
  const mime = strOf(['mime_type', 'mimeType', 'content_type']);

  for (const vk of ['main_url', 'video_url', 'play_url', 'backup_url']) {
    if (typeof val[vk] === 'string' && val[vk].trim()) pushUniqueMedia(out, val[vk], 'video', mime || 'video/mp4', label);
  }
  let pickedOri = false;
  const rawImg = strOf(['origin_image_url', 'origin_url', 'raw_url', 'image_url']);
  if (rawImg) {
    pushUniqueMedia(out, rawImg, 'image', mime || 'image/png', label);
    pickedOri = true;
  } else {
    for (const sk of ['image_ori_raw', 'image_ori', 'image_raw', 'image_preview']) {
      const subUrl = typeof val[sk]?.url === 'string' ? val[sk].url.trim() : '';
      if (subUrl) {
        pushUniqueMedia(out, subUrl, 'image', mime || 'image/png', label);
        pickedOri = sk !== 'image_preview';
        break;
      }
    }
  }
  for (const fk of ['download_url', 'file_url']) {
    if (typeof val[fk] === 'string' && val[fk].trim()) pushUniqueMedia(out, val[fk], classifyMediaKind(val[fk], mime, label), mime, label);
  }
  if (typeof val.url === 'string' && val.url.trim()) {
    const lowU = val.url.trim().toLowerCase();
    const kind = classifyMediaKind(val.url, mime, label);
    const hasMeta = Boolean(strOf(['file_name', 'filename']) || mime || 'file_size' in val || 'size' in val);
    if ((hasMeta || kind !== 'file') && !lowU.includes('avatar') && !lowU.includes('headimg')) {
      pushUniqueMedia(out, val.url, kind, mime, label);
    }
  }
  for (const [k, v] of Object.entries(val)) {
    const kl = k.toLowerCase();
    if (kl.includes('avatar') || kl.includes('icon') || kl.includes('logo')) continue;
    if (pickedOri && ['image_preview', 'image_thumb', 'thumb_url', 'preview_url'].includes(kl)) continue;
    collectXiaodouMedia(v, out, depth + 1);
  }
  return out;
}

function sizeToRatioHint(size) {
  const m = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(String(size ?? '').trim());
  if (!m) return String(size ?? '').trim();
  const w = Number(m[1]), h = Number(m[2]);
  if (!w || !h) return '';
  const r = w / h;
  if (Math.abs(r - 1) < 0.1) return '1:1';
  if (r > 1.55) return '16:9';
  if (r > 1.2) return '4:3';
  if (r < 0.65) return '9:16';
  return '3:4';
}

export function createDoubaoPool({db, secret = 'doubao-pool-secret', fetchImpl = globalThis.fetch, now = Date.now, gateway = null, proxyKey = null, mediaPollDelayMs = 2000, mediaPollMax = 30}) {
  const aesKey = crypto.createHash('sha256').update(String(secret)).digest();
  db.exec(`CREATE TABLE IF NOT EXISTS doubao_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    mobile TEXT NOT NULL DEFAULT '',
    bot_id TEXT NOT NULL DEFAULT '${DEFAULT_BOT_ID}',
    cookie_cipher TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'ready',
    plan TEXT NOT NULL DEFAULT '',
    quota_json TEXT NOT NULL DEFAULT '[]',
    message TEXT NOT NULL DEFAULT '',
    checked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );`);

  const encrypt = plain => {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
    return `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
  };
  const decrypt = packed => {
    const [a, b, c] = String(packed ?? '').split('.');
    if (!a || !b || !c) return null;
    try {
      const dec = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(a, 'base64url'));
      dec.setAuthTag(Buffer.from(b, 'base64url'));
      return Buffer.concat([dec.update(Buffer.from(c, 'base64url')), dec.final()]).toString('utf8');
    } catch { return null; }
  };

  const logins = new Map();
  let rr = 0;

  async function followRedirects(initialUrl, cookieMap) {
    let next = String(initialUrl ?? '').trim();
    for (let i = 0; i < 6 && next; i++) {
      let u; try { u = new URL(next); } catch { break; }
      if (u.protocol !== 'https:' || !allowedHost(u.hostname)) break;
      const hdr = mapToHeader(cookieMap);
      const res = await fetchImpl(u.href, {
        method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(12_000),
        headers: {'User-Agent': CHROME_UA, Referer: `${WEB_ORIGIN}/`, ...(hdr ? {Cookie: hdr} : {})},
      }).catch(() => null);
      if (!res) break;
      collectSetCookies(res.headers, u.hostname, cookieMap);
      const loc = res.headers.get('location');
      next = res.status >= 300 && res.status < 400 && loc ? new URL(loc, u).href : '';
    }
  }

  async function fetchAccountInfo(cookieHeader) {
    if (!extractDoubaoSession(cookieHeader)) return {expired: true, message: '缺少豆包登录 Cookie。'};
    const common = {Cookie: cookieHeader, Accept: 'application/json', 'Content-Type': 'application/json', 'agw-js-conv': 'str'};
    const infoRes = await fetchImpl(`${WEB_ORIGIN}/passport/account/info/v2/?aid=${AID}`, {
      method: 'GET', headers: {...common, 'User-Agent': CHROME_UA}, signal: AbortSignal.timeout(12_000),
    });
    if (infoRes.status === 401 || infoRes.status === 403) return {expired: true, message: '豆包登录态已失效，请重新登录。'};
    const info = await infoRes.json().catch(() => null);
    const data = info?.data ?? {}, uid = String(data.user_id_str || data.user_id || '').trim();
    if (String(info?.message || '').toLowerCase() !== 'success' || !uid) {
      return {expired: true, message: '豆包登录态已失效，请重新登录。'};
    }
    const [botRes, quotaRes] = await Promise.all([
      fetchImpl(`${API_ORIGIN}/alice/user/launch/core?aid=${AID}`, {
        method: 'POST', headers: {...common, 'User-Agent': XIAODOU_UA}, body: '{}', signal: AbortSignal.timeout(10_000),
      }).then(r => r.json()).catch(() => null),
      fetchImpl(`${API_ORIGIN}/alice/commerce/sale/subscription/quota/summary/?aid=${AID}`, {
        method: 'POST', headers: {...common, 'User-Agent': XIAODOU_UA}, body: '{}', signal: AbortSignal.timeout(10_000),
      }).then(r => r.json()).catch(() => null),
    ]);
    if (Number(quotaRes?.code) === 710012001) return {expired: true, message: '豆包会话已过期，请重新登录。'};
    const parsedQuota = Number(quotaRes?.code) === 0 ? parseDoubaoQuota(quotaRes) : {plan: null, quota: [], blocked: false};
    return {
      expired: false,
      id: uid,
      name: String(data.screen_name || data.name || '').trim(),
      mobile: String(data.mobile || '').trim(),
      botId: String(botRes?.data?.assistant_bot_id || '').trim() || DEFAULT_BOT_ID,
      ...parsedQuota,
    };
  }

  async function saveVerifiedCookie(cookieHeader) {
    const info = await fetchAccountInfo(cookieHeader);
    if (info.expired) throw bad(info.message);
    const at = now();
    const state = info.blocked ? 'cooling' : 'ready';
    db.prepare(`INSERT INTO doubao_accounts (id, name, mobile, bot_id, cookie_cipher, enabled, state, plan, quota_json, message, checked_at, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, '', ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, mobile=excluded.mobile, bot_id=excluded.bot_id,
        cookie_cipher=excluded.cookie_cipher, state=excluded.state, plan=excluded.plan, quota_json=excluded.quota_json,
        message='', checked_at=excluded.checked_at`)
      .run(info.id, info.name, info.mobile, info.botId, encrypt(cookieHeader), state, info.plan ?? '', JSON.stringify(info.quota), at, at);
    return info;
  }

  function rowView(r) {
    let quota = []; try { quota = JSON.parse(r.quota_json || '[]'); } catch {}
    const label = r.name || r.mobile || `豆包-${r.id.slice(-4)}`;
    return {
      id: r.id, name: maskName(label), plan: r.plan || null, enabled: r.enabled === 1,
      state: r.enabled !== 1 ? 'off' : r.state || 'ready',
      quota, resumesAt: null, checkedAt: r.checked_at || null, message: r.message || '', addedAt: r.created_at || null,
    };
  }

  async function list() {
    return db.prepare('SELECT * FROM doubao_accounts ORDER BY created_at DESC').all().map(rowView);
  }

  async function setEnabled(id, enabled) {
    const row = db.prepare('SELECT * FROM doubao_accounts WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '没有这个豆包账号。');
    db.prepare('UPDATE doubao_accounts SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    return rowView(db.prepare('SELECT * FROM doubao_accounts WHERE id = ?').get(id));
  }

  async function refresh(id) {
    const row = db.prepare('SELECT * FROM doubao_accounts WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '没有这个豆包账号。');
    const cookie = decrypt(row.cookie_cipher);
    const info = await fetchAccountInfo(cookie);
    const at = now();
    if (info.expired) {
      db.prepare("UPDATE doubao_accounts SET state = 'expired', message = ?, checked_at = ? WHERE id = ?").run(info.message, at, id);
    } else {
      db.prepare("UPDATE doubao_accounts SET name = ?, mobile = ?, bot_id = ?, state = ?, plan = ?, quota_json = ?, message = '', checked_at = ? WHERE id = ?")
        .run(info.name || row.name, info.mobile || row.mobile, info.botId || row.bot_id, info.blocked ? 'cooling' : 'ready', info.plan ?? '', JSON.stringify(info.quota), at, id);
    }
    return rowView(db.prepare('SELECT * FROM doubao_accounts WHERE id = ?').get(id));
  }

  async function remove(id) {
    if (db.prepare('DELETE FROM doubao_accounts WHERE id = ?').run(id).changes !== 1) throw new HttpError(404, 'NOT_FOUND', '没有这个豆包账号。');
  }

  // ── 登录流程：web（网页登录/Cookie）/ qr（扫码）/ sms（手机验证码）──
  const purgeLogins = () => { for (const [k, v] of logins) if (v.until < now()) logins.delete(k); };

  async function login(realm = 'web') {
    purgeLogins();
    const mode = realm === 'cookie' ? 'web' : ['web', 'qr', 'sms'].includes(realm) ? realm : 'web';
    const loginId = crypto.randomBytes(16).toString('hex');

    if (mode === 'web') {
      logins.set(loginId, {mode: 'web', done: false, until: now() + LOGIN_TTL});
      return {loginId, flow: 'token', url: `${WEB_ORIGIN}/chat/`, userCode: null};
    }

    if (mode === 'sms') {
      logins.set(loginId, {mode: 'sms', stage: 'need_mobile', cookies: new Map(), mobile: '', done: false, until: now() + LOGIN_TTL});
      return {loginId, flow: 'sms', url: '', userCode: null};
    }

    // 扫码：先访问 www.doubao.com 拿 ttwid，优先用网页端 aid=497858（与 check_qrconnect 完全一致），再兜底移动端
    const cookieMap = new Map();
    const home = await fetchImpl(`${WEB_ORIGIN}/`, {method: 'GET', headers: {'User-Agent': CHROME_UA, Accept: 'text/html'}, signal: AbortSignal.timeout(8_000)}).catch(() => null);
    if (home) collectSetCookies(home.headers, '.doubao.com', cookieMap);
    const seedCookie = mapToHeader(cookieMap);
    const endpoints = [
      [`${WEB_ORIGIN}/passport/web/get_qrcode/?aid=${WEB_AID}&service=https%3A%2F%2Fwww.doubao.com&next=https%3A%2F%2Fwww.doubao.com&account_sdk_source=web`, CHROME_UA],
      [`${API_ORIGIN}/passport/mobile/get_qrcode/?aid=${AID}&service=https%3A%2F%2Fwww.doubao.com&next=https%3A%2F%2Fwww.doubao.com`, XIAODOU_UA],
    ];
    let lastErr = '获取豆包登录二维码失败。';
    for (const [url, ua] of endpoints) {
      try {
        const res = await fetchImpl(url, {
          method: 'GET',
          headers: {'User-Agent': ua, Accept: 'application/json', Origin: WEB_ORIGIN, Referer: `${WEB_ORIGIN}/`, ...(seedCookie ? {Cookie: seedCookie} : {})},
          signal: AbortSignal.timeout(12_000),
        });
        collectSetCookies(res.headers, '.doubao.com', cookieMap);
        const json = await res.json().catch(() => null);
        const data = json?.data ?? {};
        const token = String(data.token ?? '').trim(), qr = String(data.qrcode ?? '').trim();
        if (Number(data.error_code) === 0 && token && qr) {
          const qrDataUrl = qr.startsWith('data:image/') ? qr : `data:image/png;base64,${qr}`;
          logins.set(loginId, {mode: 'qr', token, cookies: cookieMap, done: false, until: now() + LOGIN_TTL});
          return {loginId, flow: 'qr', url: '', qrDataUrl, userCode: null};
        }
        if (data.description) lastErr = `${data.description} (${data.error_code})${Number(data.error_code) === 2156 ? '——服务器 IP 触发风控，请切到「网页登录」打开官网后粘贴 Cookie' : ''}`;
      } catch (e) { lastErr = `请求豆包二维码失败：${e.message}`; }
    }
    throw new HttpError(502, 'LOGIN_FAILED', lastErr);
  }

  async function loginState(loginId) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    if (sess.done) { logins.delete(loginId); return {state: 'done', message: sess.message || '已添加豆包账号。'}; }
    if (sess.mode !== 'qr') return {state: 'waiting', message: ''};

    const url = `${WEB_ORIGIN}/passport/web/check_qrconnect/?aid=${WEB_AID}&token=${encodeURIComponent(sess.token)}&service=https%3A%2F%2Fwww.doubao.com&next=https%3A%2F%2Fwww.doubao.com&account_sdk_source=web`;
    const cookieMap = new Map(sess.cookies || []);
    const seedCookie = mapToHeader(cookieMap);
    const res = await fetchImpl(url, {
      method: 'GET', redirect: 'manual',
      headers: {'User-Agent': CHROME_UA, Accept: 'application/json', Origin: WEB_ORIGIN, Referer: `${WEB_ORIGIN}/`, ...(seedCookie ? {Cookie: seedCookie} : {})},
      signal: AbortSignal.timeout(12_000),
    });
    collectSetCookies(res.headers, '.doubao.com', cookieMap);
    const json = await res.json().catch(() => null);
    const data = json?.data ?? {};
    if (Number(data.error_code ?? 0) !== 0) {
      logins.delete(loginId);
      const hint = Number(data.error_code) === 2156 ? '（服务器 IP 触发风控，请改用「网页登录」）' : '';
      return {state: 'failed', message: `${data.description || '扫码验证失败'} (${data.error_code})${hint}`};
    }
    const raw = String(data.status ?? '').trim().toLowerCase();
    if (raw === '1' || raw === 'new') return {state: 'waiting', message: '请使用手机抖音 / 豆包 / 小豆 App 扫码'};
    if (raw === '2' || raw === 'scanned') return {state: 'waiting', message: '已扫码，请在手机端确认登录'};
    if (raw === '4' || raw === 'refused' || raw === 'cancel') { logins.delete(loginId); return {state: 'failed', message: '手机端已取消登录。'}; }
    if (raw === '5' || raw === 'expired') { logins.delete(loginId); return {state: 'failed', message: '二维码已过期，请刷新重试。'}; }
    if (raw === '3' || raw === 'confirmed') {
      await followRedirects(data.redirect_url, cookieMap);
      const header = mapToHeader(cookieMap);
      if (!extractDoubaoSession(header)) { logins.delete(loginId); return {state: 'failed', message: '扫码已确认，但未收到登录 Cookie，请重试或改用 Cookie 导入。'}; }
      const info = await saveVerifiedCookie(header);
      logins.delete(loginId);
      return {state: 'done', message: `已添加豆包账号 ${maskName(info.name || info.mobile || info.id)}`};
    }
    return {state: 'waiting', message: ''};
  }

  async function bootstrapCsrf(cookieMap) {
    for (const k of ['passport_csrf_token', 'passport_csrf_token_default']) if (cookieMap.get(k)) return cookieMap.get(k);
    const res = await fetchImpl(`${ACCOUNTS_ORIGIN}/passport/safe/csrf_token/?aid=${WEB_AID}&account_sdk_source=web`, {
      method: 'GET', headers: {'User-Agent': CHROME_UA, Accept: 'application/json', Referer: `${ACCOUNTS_ORIGIN}/`}, signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (res) {
      collectSetCookies(res.headers, '.doubao.com', cookieMap);
      const j = await res.json().catch(() => null);
      if (j?.data?.passport_csrf_token) return String(j.data.passport_csrf_token).trim();
    }
    return cookieMap.get('passport_csrf_token') || cookieMap.get('passport_csrf_token_default') || '';
  }

  async function loginBack(loginId, input) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');

    if (sess.mode === 'web' || sess.mode === 'cookie') {
      const header = parseCookieInput(input);
      const info = await saveVerifiedCookie(header);
      sess.done = true;
      sess.message = `已添加豆包账号 ${maskName(info.name || info.mobile || info.id)}`;
      return {ok: true};
    }

    if (sess.mode === 'sms') {
      // 前端先交 {action:'send', mobile}（或字符串 "send:138..."），再交 {action:'verify', mobile, code}（或 "verify:138...:123456"）
      const payload = typeof input === 'object' && input ? input : (() => {
        const s = String(input ?? '').trim();
        if (s.startsWith('send:')) return {action: 'send', mobile: s.slice(5)};
        if (s.startsWith('verify:')) { const [, mobile, code] = s.split(':'); return {action: 'verify', mobile, code}; }
        return sess.mobile ? {action: 'verify', mobile: sess.mobile, code: s} : {action: 'send', mobile: s};
      })();
      const mobile = normalizeSmsMobile(payload.mobile || sess.mobile);
      const csrf = await bootstrapCsrf(sess.cookies);
      const baseQuery = {
        account_app_language: 'zh-CN', account_sdk_source: 'web', aid: WEB_AID,
        is_from_ttaccountsdk: '1', language: 'zh', passport_jssdk_type: 'lite', passport_jssdk_version: '5.1.4',
      };
      if (payload.action === 'send') {
        const bodyParams = {fixed_mix_mode: '1', is6Digits: '1', mix_mode: '1', mobile: xorMixEncode(mobile), type: xorMixEncode('24')};
        const {sign, qs} = passportSign(baseQuery, bodyParams);
        const q = new URLSearchParams({...baseQuery, qs, sign});
        const hdr = mapToHeader(sess.cookies);
        const res = await fetchImpl(`${ACCOUNTS_ORIGIN}/passport/web/send_code/?${q}`, {
          method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(12_000),
          headers: {'User-Agent': CHROME_UA, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', Origin: ACCOUNTS_ORIGIN, Referer: `${ACCOUNTS_ORIGIN}/`, ...(hdr ? {Cookie: hdr} : {}), ...(csrf ? {'x-tt-passport-csrf-token': csrf} : {})},
          body: new URLSearchParams(bodyParams).toString(),
        });
        collectSetCookies(res.headers, '.doubao.com', sess.cookies);
        const rawText = await res.text();
        let json = {}; try { json = JSON.parse(rawText); } catch {}
        const data = json?.data ?? {};
        if (String(json?.message || '').toLowerCase() === 'success' || Number(data.error_code) === 0) {
          sess.mobile = mobile;
          return {ok: true, sent: true, retryAfter: Math.min(180, Math.max(30, Number(data.retry_time) || 60))};
        }
        throw bad(smsErrorMessage(data, rawText, '发送验证码失败。'));
      }
      const code = String(payload.code ?? '').replace(/\s+/g, '');
      if (!/^\d{4,8}$/.test(code)) throw bad('请输入 4 到 8 位短信验证码。');
      const bodyParams = {code: xorMixEncode(code), fixed_mix_mode: '1', login_only: 'false', mix_mode: '1', mobile: xorMixEncode(mobile)};
      const {sign, qs} = passportSign(baseQuery, bodyParams);
      const q = new URLSearchParams({...baseQuery, qs, sign});
      const hdr = mapToHeader(sess.cookies);
      const res = await fetchImpl(`${ACCOUNTS_ORIGIN}/passport/web/sms_login/?${q}`, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(12_000),
        headers: {'User-Agent': CHROME_UA, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', Origin: ACCOUNTS_ORIGIN, Referer: `${ACCOUNTS_ORIGIN}/`, ...(hdr ? {Cookie: hdr} : {}), ...(csrf ? {'x-tt-passport-csrf-token': csrf} : {})},
        body: new URLSearchParams(bodyParams).toString(),
      });
      collectSetCookies(res.headers, '.doubao.com', sess.cookies);
      const rawText = await res.text();
      let json = {}; try { json = JSON.parse(rawText); } catch {}
      const data = json?.data ?? {};
      if (!(String(json?.message || '').toLowerCase() === 'success' || Number(data.error_code) === 0)) {
        throw bad(smsErrorMessage(data, rawText, '短信验证码登录失败。'));
      }
      await followRedirects(data.redirect_url, sess.cookies);
      const finalCookie = mapToHeader(sess.cookies);
      if (!extractDoubaoSession(finalCookie)) throw bad('短信验证通过，但未收到会话 Cookie，请切换到「扫码登录」或「Cookie 导入」。');
      const info = await saveVerifiedCookie(finalCookie);
      sess.done = true;
      sess.message = `已添加豆包账号 ${maskName(info.name || info.mobile || info.id)}`;
      return {ok: true};
    }

    throw bad('扫码登录无需手动提交，请直接在手机确认。');
  }
  async function loginCancel(loginId) { logins.delete(loginId); return {ok: true}; }

  const extractBlockText = b => {
    if (!b || typeof b !== 'object') return '';
    const c = b.content;
    if (typeof c === 'string' && c.trim().startsWith('{')) {
      try {
        const j = JSON.parse(c);
        if (typeof j.code === 'string') return `\n\`\`\`${j.language || ''}\n${j.code}\n\`\`\`\n`;
        if (typeof j.text === 'string') return j.text;
      } catch {}
    }
    const cb = c?.code_block || b.code_block;
    if (cb && typeof cb.code === 'string') return `\n\`\`\`${cb.language || ''}\n${cb.code}\n\`\`\`\n`;
    return String(c?.text_block?.text || b.text_block?.text || '');
  };

  const extractMsgText = msg => {
    if (!msg || typeof msg !== 'object') return '';
    if (Array.isArray(msg.content_block)) {
      const t = msg.content_block.map(extractBlockText).join('');
      if (t.trim()) return t;
    }
    if (typeof msg.content === 'string') {
      const s = msg.content.trim();
      if (s.startsWith('{')) {
        try { const j = JSON.parse(s); return String(j.text || (j.code ? `\n\`\`\`${j.language || ''}\n${j.code}\n\`\`\`\n` : '')); } catch {}
      }
      return s;
    }
    return String(msg.content?.text || '');
  };

  async function pullRecentConv(cookie, limit = 8) {
    const res = await fetchImpl(`${API_ORIGIN}/im/chain/recent_conv?aid=${AID}&device_platform=android&version_code=${VERSION_CODE}`, {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: {Cookie: cookie, 'Content-Type': 'application/json; encoding=utf-8', Accept: 'application/json', 'User-Agent': XIAODOU_UA, 'agw-js-conv': 'str'},
      body: JSON.stringify({cmd: 3200, sequence_id: crypto.randomUUID(), version: '1', channel: 1, uplink_body: {pull_recent_conv_chain_uplink_body: {limit}}}),
    }).catch(() => null);
    if (!res?.ok) return null;
    const val = await res.json().catch(() => null);
    const code = Number(val?.status_code ?? val?.code ?? 0);
    if (code === 710012001 || code === 710012002) return {expired: true};
    const messages = val?.downlink_body?.pull_recent_conv_chain_downlink_body?.messages;
    return {expired: false, messages: Array.isArray(messages) ? messages : []};
  }

  function findRecentReply(messages, questionId, startedSec) {
    for (const msg of messages) {
      if (Number(msg?.user_type) !== 2) continue;
      const rid = String(msg.reply_id ?? ''), ts = Number(msg.create_time ?? 0);
      if ((questionId && rid === questionId) || ts >= startedSec - 2) {
        const text = extractMsgText(msg).trim();
        const media = collectXiaodouMedia(msg, []);
        if (text || media.length) return {text, media};
      }
    }
    return null;
  }

  // 底层执行一次豆包发送（支持普通聊天 / 深度思考 / 文生图 / 文生视频，自动提取原图与视频并在异步生成时轮询 recent_conv）
  async function runDoubaoTurn({prompt, deepThink = 0, expectMedia = null}) {
    const accounts = db.prepare("SELECT * FROM doubao_accounts WHERE enabled = 1 AND state != 'expired'").all();
    if (!accounts.length) throw new HttpError(503, 'NO_DOUBAO', '没有可用的豆包账号。');
    if (!String(prompt ?? '').trim()) throw bad('消息内容不能为空。');

    for (let i = 0; i < accounts.length; i++) {
      const acc = accounts[(rr++) % accounts.length];
      const cookie = decrypt(acc.cookie_cipher);
      if (!cookie) continue;
      const nowMs = now(), startedSec = Math.floor(nowMs / 1000), localMsgId = crypto.randomUUID().toUpperCase(), blockId = crypto.randomUUID();
      const payload = {
        client_meta: {local_conversation_id: LOCAL_CONV_ID, bot_id: acc.bot_id || DEFAULT_BOT_ID},
        messages: [{local_message_id: localMsgId, content_block: [{block_type: 10000, content: {text_block: {text: prompt}}, block_id: blockId, parent_id: '', meta_info: [], append_fields: []}], message_status: 0}],
        option: {
          send_message_scene: 'keyboard', create_time_ms: nowMs, is_audio: false, answer_with_suggest: false,
          agent_mode: 1, tts_switch: false, need_deep_think: deepThink, click_clear_context: true,
          from_suggest: false, is_regen: false, is_replace: false, disable_sse_cache: false,
          resend_for_regen: false, scene_type: 0, unique_key: localMsgId, need_create_conversation: true, conversation_init_option: {},
        },
        ext: {client_report_scene: 'gui'},
      };
      const res = await fetchImpl(`${API_ORIGIN}/chat/completion?aid=${AID}&device_platform=android&version_code=${VERSION_CODE}`, {
        method: 'POST',
        headers: {Cookie: cookie, 'Content-Type': 'application/json', Accept: 'text/event-stream', 'User-Agent': XIAODOU_UA, 'agw-js-conv': 'str'},
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(120_000),
      }).catch(() => null);
      if (!res) continue;
      if (res.status === 401 || res.status === 403) {
        db.prepare("UPDATE doubao_accounts SET state = 'expired', message = '登录已过期，请重新登录。' WHERE id = ?").run(acc.id);
        continue;
      }
      if (!res.ok) continue;
      const rawSse = await res.text();
      if (rawSse.includes('710012001') || rawSse.includes('710012002')) {
        db.prepare("UPDATE doubao_accounts SET state = 'expired', message = '会话已过期 (710012001)。' WHERE id = ?").run(acc.id);
        continue;
      }
      const chunks = [], media = [];
      let full = '', questionId = '';
      for (const frame of rawSse.split(/\r?\n\r?\n/)) {
        let ev = '', data = '';
        for (const line of frame.split(/\r?\n/)) {
          if (line.startsWith('event:')) ev = line.slice(6).trim();
          else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).trimStart();
        }
        if (!data || ev === 'SSE_HEARTBEAT' || ev === 'SSE_LOADING_STATE') continue;
        let obj; try { obj = JSON.parse(data); } catch { continue; }
        if (ev === 'SSE_ACK') {
          questionId = String(obj?.query_list?.[0]?.question_id || questionId);
          continue;
        }
        if (ev === 'STREAM_ERROR' || ev === 'gateway-error') continue;
        if ((obj?.message?.user_type ?? obj?.user_type) === 1) continue;
        collectXiaodouMedia(obj, media);
        if (ev === 'FULL_MSG_NOTIFY' && Array.isArray(obj?.message?.content_block)) {
          const t = obj.message.content_block.map(extractBlockText).join('');
          if (t) full = t;
        }
        for (const p of obj?.patch_op ?? []) {
          const pv = p?.patch_value;
          for (const b of pv?.content_block ?? []) { const t = extractBlockText(b); if (t) chunks.push(t); }
          if (pv?.text_block?.text) chunks.push(pv.text_block.text);
          if (pv?.code_block?.code) chunks.push(`\n\`\`\`${pv.code_block.language || ''}\n${pv.code_block.code}\n\`\`\`\n`);
          if (typeof pv?.content === 'string' && pv.content.trim().startsWith('{')) {
            try { const j = JSON.parse(pv.content); if (j.text) chunks.push(j.text); else if (j.code) chunks.push(`\n\`\`\`${j.language || ''}\n${j.code}\n\`\`\`\n`); } catch {}
          } else if (typeof pv?.content === 'string' && pv.content) chunks.push(pv.content);
        }
      }
      let text = (full || chunks.join('')).trim();

      // 异步生图 / 生视频（或空文本）：轮询 recent_conv 等 Seedream / Seedance 渲染完成
      const hasExpected = () => !expectMedia || media.some(m => m.kind === expectMedia);
      if ((!text && !media.length) || !hasExpected()) {
        const rounds = expectMedia === 'video' ? mediaPollMax : expectMedia === 'image' ? Math.min(mediaPollMax, 12) : 3;
        for (let step = 0; step < rounds; step++) {
          if (mediaPollDelayMs > 0) await new Promise(r => setTimeout(r, mediaPollDelayMs));
          const recent = await pullRecentConv(cookie, 8);
          if (!recent) break;
          if (recent.expired) {
            db.prepare("UPDATE doubao_accounts SET state = 'expired', message = '会话已过期。' WHERE id = ?").run(acc.id);
            break;
          }
          const found = findRecentReply(recent.messages, questionId, startedSec);
          if (found) {
            if (found.text && !text) text = found.text;
            for (const m of found.media) pushUniqueMedia(media, m.url, m.kind, m.mime, m.name);
            if (hasExpected() && (text || media.length)) break;
          }
        }
      }
      if (!text && !media.length) continue;
      return {text, media, cookie};
    }
    throw new HttpError(502, 'DOUBAO_FAILED', '所有豆包账号均请求失败，请检查账号状态。');
  }

  function formatMediaMarkdown(text, media) {
    const blocks = [];
    if (text) blocks.push(text);
    const videos = media.filter(m => m.kind === 'video');
    const images = media.filter(m => m.kind === 'image');
    for (const v of videos) {
      if (!text.includes(v.url)) blocks.push(`[观看生成的视频](${v.url})`);
    }
    for (const img of images) {
      if (!text.includes(img.url)) blocks.push(`![${videos.length ? '视频封面' : '豆包生图'}](${img.url})`);
    }
    return blocks.join('\n\n').trim();
  }

  // ── 1. 原生 OpenAI 兼容对话转发（自动兼容文本、深度思考、生图与生视频模型）──
  async function chatOpenAI(body) {
    const model = String(body?.model || DOUBAO_MODELS[0]);
    const isImageModel = /image|seedream|draw|paint/i.test(model);
    const isVideoModel = /video|seedance/i.test(model);
    const deepThink = /think|reason/i.test(model) ? 1 : 0;
    const rawPrompt = (Array.isArray(body?.messages) ? body.messages : []).map(m => {
      const content = typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.filter(p => p?.type === 'text').map(p => p.text).join('\n') : '';
      return m?.role === 'system' ? `[系统指令]\n${content}` : m?.role === 'assistant' ? `[助手]\n${content}` : content;
    }).filter(Boolean).join('\n\n').trim();
    if (!rawPrompt) throw bad('消息内容不能为空。');

    const prompt = isVideoModel && !/视频|video/i.test(rawPrompt) ? `请直接生成一段视频：${rawPrompt}`
      : isImageModel && !/画|图|image|draw/i.test(rawPrompt) ? `请直接生成图片：${rawPrompt}`
        : rawPrompt;
    const expectMedia = isVideoModel ? 'video' : isImageModel ? 'image' : null;
    const {text, media} = await runDoubaoTurn({prompt, deepThink, expectMedia});
    const content = formatMediaMarkdown(text, media) || text;
    return {
      id: `chatcmpl-doubao-${crypto.randomBytes(8).toString('hex')}`,
      object: 'chat.completion', created: Math.floor(now() / 1000), model,
      choices: [{index: 0, message: {role: 'assistant', content}, finish_reason: 'stop'}],
      ...(media.length ? {media} : {}),
      usage: {prompt_tokens: prompt.length, completion_tokens: content.length, total_tokens: prompt.length + content.length},
    };
  }

  // ── 2. 标准 OpenAI 生图接口（POST /doubao/v1/images/generations）──
  async function generateImageOpenAI(body) {
    const raw = String(body?.prompt ?? '').trim();
    if (!raw) throw bad('prompt 不能为空。');
    const n = Math.min(4, Math.max(1, Number(body?.n) || 1));
    const ratio = sizeToRatioHint(body?.size);
    const wantB64 = String(body?.response_format || 'url').toLowerCase() === 'b64_json';
    const prompt = `请直接生成图片${ratio ? `（比例 ${ratio}）` : ''}：${raw}`;
    const {text, media, cookie} = await runDoubaoTurn({prompt, deepThink: 0, expectMedia: 'image'});
    const images = media.filter(m => m.kind === 'image').slice(0, n);
    if (!images.length) throw new HttpError(502, 'DOUBAO_NO_IMAGE', text ? `豆包未生成图片：${text.slice(0, 120)}` : '豆包未返回图片。');
    const data = [];
    for (const img of images) {
      if (wantB64) {
        const dl = await fetchImpl(img.url, {method: 'GET', headers: {Cookie: cookie, 'User-Agent': XIAODOU_UA}, signal: AbortSignal.timeout(20_000)}).catch(() => null);
        if (dl?.ok) {
          const b64 = Buffer.from(await dl.arrayBuffer()).toString('base64');
          data.push({b64_json: b64, url: img.url, revised_prompt: raw});
          continue;
        }
      }
      data.push({url: img.url, revised_prompt: raw});
    }
    return {created: Math.floor(now() / 1000), data};
  }

  // ── 3. 豆包生视频接口（POST /doubao/v1/videos/generations & /doubao/v1/video/generations）──
  async function generateVideoOpenAI(body) {
    const raw = String(body?.prompt ?? '').trim();
    if (!raw) throw bad('prompt 不能为空。');
    const model = String(body?.model || 'doubao-video');
    const sec = Number(body?.seconds ?? body?.duration);
    const ratio = sizeToRatioHint(body?.aspect_ratio ?? body?.ratio ?? body?.size);
    const hints = [sec > 0 ? `时长约 ${Math.min(15, Math.max(3, Math.round(sec)))} 秒` : '', ratio ? `画幅 ${ratio}` : ''].filter(Boolean).join('，');
    const prompt = `请直接生成一段视频${hints ? `（${hints}）` : ''}：${raw}`;
    const {text, media} = await runDoubaoTurn({prompt, deepThink: 0, expectMedia: 'video'});
    const videos = media.filter(m => m.kind === 'video');
    const cover = media.find(m => m.kind === 'image')?.url ?? null;
    if (!videos.length) throw new HttpError(502, 'DOUBAO_NO_VIDEO', text ? `豆包未生成视频：${text.slice(0, 120)}` : '豆包未返回视频。');
    const data = videos.map(v => ({url: v.url, ...(cover ? {cover_url: cover} : {}), revised_prompt: raw}));
    return {
      id: `vid-doubao-${crypto.randomBytes(8).toString('hex')}`,
      object: 'video.generation',
      created: Math.floor(now() / 1000),
      model,
      status: 'completed',
      url: videos[0].url,
      ...(cover ? {cover_url: cover} : {}),
      data,
    };
  }

  return {
    id: 'doubao', name: '豆包（小豆）',
    realms: [['web', '网页登录'], ['qr', '扫码登录'], ['sms', '手机验证码']],
    flow: 'token',
    list, setEnabled, refresh, remove, login, loginState, loginBack, loginCancel, chatOpenAI, generateImageOpenAI, generateVideoOpenAI,
    ...(gateway && proxyKey ? {models: async () => [...DOUBAO_MODELS], gateway, key: proxyKey} : {}),
  };
}
