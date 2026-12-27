// Google Flow（labs.google / flow.google.com）原生协议池：
// - 网页登录（粘贴 __Secure-next-auth.session-token Cookie / flow2api JSON / Access Token ya29...），自动经 /fx/api/auth/session 换取与刷新 AT
// - 实时查询 Flow / VideoFX 积分与订阅档位（GET https://aisandbox-pa.googleapis.com/v1/credits -> credits / userPaygateTier）
// - 可选图片与视频模型：flow-imagen-4 / flow-nano-banana / flow-nano-banana-pro / flow-veo-3.1-lite / flow-veo-3.1-fast / flow-veo-3.1-quality / flow-omni-1.2-flash
// - 支持 /flow/v1/models、/flow/v1/chat/completions（含 stream: true SSE）、/flow/v1/images/generations、/flow/v1/videos/generations
// - 支持按平台或全局导入导出（兼容 flow2api tokens.json、浏览器 Cookie、桌面迁移包、CSV/JSONL/纯令牌），所有凭据经 AES-256-GCM 加密存库。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';
import {maskName} from './pools.mjs';
import {parseDomainCookies} from './muse-dot.mjs';

const LOGIN_TTL = 10 * 60_000;
const FLOW_WEB_ORIGIN = 'https://flow.google.com';
const FLOW_ENTRY_URL = 'https://flow.google.com/';
const FLOW_LEGACY_ORIGIN = 'https://labs.google';
const FLOW_SESSION_URL = 'https://labs.google/fx/api/auth/session';
const FLOW_PROJECT_URL = 'https://labs.google/fx/api/trpc/project.createProject';
const FLOW_API_ORIGIN = 'https://aisandbox-pa.googleapis.com';
const FLOW_DOMAINS = ['flow.google.com', 'labs.google', 'flow.google', 'google.com', 'accounts.google.com'];
const FLOW_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const GOOGLE_AUTH_COOKIES = ['sid', 'hsid', 'ssid', 'apisid', 'sapisid', '__secure-1psid', '__secure-3psid', '__secure-1papisid', '__secure-3papisid', '__secure-1psidts', '__secure-3psidts'];
const hasGoogleSessionCookie = header => Boolean(cookieValue(header, GOOGLE_AUTH_COOKIES));

export const FLOW_MODEL_CATALOG = Object.freeze([
  {id: 'flow-imagen-4', kind: 'image', upstream: 'IMAGEN_3_5', name: 'Imagen 4（画质均衡）'},
  {id: 'flow-nano-banana', kind: 'image', upstream: 'NARWHAL', name: 'Nano Banana（极速生图）'},
  {id: 'flow-nano-banana-pro', kind: 'image', upstream: 'GEM_PIX_2', name: 'Nano Banana Pro（高清精绘）'},
  {id: 'flow-veo-3.1-lite', kind: 'video', upstream: 'veo_3_1_t2v_lite', name: 'Veo 3.1 Lite（轻量视频）'},
  {id: 'flow-veo-3.1-fast', kind: 'video', upstream: 'veo_3_1_t2v_fast', name: 'Veo 3.1 Fast（快速视频）'},
  {id: 'flow-veo-3.1-quality', kind: 'video', upstream: 'veo_3_1_t2v', name: 'Veo 3.1 Quality（高画质视频）'},
  {id: 'flow-omni-1.2-flash', kind: 'video', upstream: 'omni_1_2_flash', name: 'Omni 1.2 Flash（音画视频）'},
]);
export const FLOW_MODELS = Object.freeze(FLOW_MODEL_CATALOG.map(m => m.id));
const MODEL_BY_ID = new Map(FLOW_MODEL_CATALOG.map(m => [m.id, m]));

function makeCrypto(secret) {
  const key = crypto.createHash('sha256').update(String(secret || 'flow-secret')).digest();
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

function cookieValue(header, targets) {
  for (const part of String(header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    const k = part.slice(0, at).trim().toLowerCase();
    if (targets.includes(k)) {
      const v = part.slice(at + 1).trim().replace(/^"|"$/g, '').trim();
      if (v) return v;
    }
  }
  return null;
}

export function extractFlowSessionToken(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const fromHdr = cookieValue(s, ['__secure-next-auth.session-token', 'next-auth.session-token', '__secure-authjs.session-token']);
  if (fromHdr) return fromHdr;
  if (s.startsWith('{') || s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) {
        const hit = parsed.find(c => c && typeof c === 'object' && ['__secure-next-auth.session-token', 'next-auth.session-token'].includes(String(c.name ?? '').toLowerCase()) && (!c.domain || /(?:^|\.)(labs\.google|flow\.google(\.com)?|google\.com)$/i.test(String(c.domain).replace(/^\.+/, ''))));
        if (hit?.value) return String(hit.value).trim();
      } else if (parsed && typeof parsed === 'object') {
        for (const k of ['st', 'session_token', 'sessionToken', 'cookie', 'cookie_header']) {
          if (typeof parsed[k] === 'string' && parsed[k].trim()) {
            const inner = k.includes('cookie') ? extractFlowSessionToken(parsed[k]) : parsed[k].trim();
            if (inner) return inner;
          }
        }
      }
    } catch {}
  }
  if (!s.startsWith('ya29.') && !/[\s;=]/.test(s) && s.length >= 24) return s;
  return null;
}

export function parseFlowCredentialInput(raw) {
  const s = String(raw ?? '').trim();
  if (!s) throw bad('请粘贴 flow.google.com 登录后的 Cookie（Header / Cookie-Editor JSON / Netscape）、flow2api JSON 或 Access Token。');
  if (s.startsWith('{')) {
    try {
      const obj = JSON.parse(s);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const rawGoogle = typeof obj.google_cookies === 'string' ? obj.google_cookies.trim()
          : typeof obj.googleCookies === 'string' ? obj.googleCookies.trim()
            : typeof obj.cookie === 'string' ? obj.cookie.trim()
              : typeof obj.cookie_header === 'string' ? obj.cookie_header.trim() : '';
        const googleCookies = rawGoogle ? (() => { try { const c = parseDomainCookies(rawGoogle, FLOW_DOMAINS, 'Google Flow'); return hasGoogleSessionCookie(c) ? c : null; } catch { return null; } })() : null;
        const st = typeof obj.st === 'string' ? obj.st.trim()
          : typeof obj.session_token === 'string' ? obj.session_token.trim()
            : typeof obj.sessionToken === 'string' ? obj.sessionToken.trim()
              : rawGoogle ? extractFlowSessionToken(rawGoogle) : null;
        const at = typeof obj.at === 'string' ? obj.at.trim()
          : typeof obj.access_token === 'string' ? obj.access_token.trim()
            : typeof obj.accessToken === 'string' ? obj.accessToken.trim() : null;
        const email = typeof obj.email === 'string' && obj.email.includes('@') ? obj.email.trim().toLowerCase() : null;
        const projectId = typeof obj.project_id === 'string' ? obj.project_id.trim()
          : typeof obj.projectId === 'string' ? obj.projectId.trim() : null;
        if (googleCookies || st || at) return {googleCookies: googleCookies || null, st: st || null, at: at || null, email, projectId: projectId || null};
      }
    } catch {}
  }
  const bare = s.replace(/^bearer\s+/i, '').trim();
  if (/^ya29\.[A-Za-z0-9._-]{20,}$/.test(bare)) return {googleCookies: null, st: null, at: bare, email: null, projectId: null};
  if (s.includes('\t') || s.startsWith('[') || s.includes('=')) {
    const cookie = parseDomainCookies(s, FLOW_DOMAINS, 'Google Flow');
    const st = extractFlowSessionToken(cookie);
    if (hasGoogleSessionCookie(cookie)) return {googleCookies: cookie, st: st || null, at: null, email: null, projectId: null};
    if (st) return {googleCookies: null, st, at: null, email: null, projectId: null};
    throw bad('Cookie 里缺少 Google 登录态（SID / __Secure-1PSID / __Secure-3PSID），请先登录 flow.google.com 再复制完整 Cookie。');
  }
  const st = extractFlowSessionToken(s);
  if (st) return {googleCookies: null, st, at: null, email: null, projectId: null};
  throw bad('无法识别 Google Flow 凭据，请粘贴 flow.google.com 完整 Cookie、flow2api JSON 或 ya29... Token。');
}

export function parseFlowCredits(payload) {
  if (!payload || typeof payload !== 'object') return {plan: null, tier: 'PAYGATE_TIER_ZERO', credits: null, quota: [], blocked: false};
  const credits = Number.isFinite(Number(payload.credits)) ? Math.max(0, Math.round(Number(payload.credits))) : null;
  const topUp = Number.isFinite(Number(payload.topUpCredits ?? payload.top_up_credits)) ? Math.max(0, Math.round(Number(payload.topUpCredits ?? payload.top_up_credits))) : 0;
  const subCreds = Number.isFinite(Number(payload.subscriptionCredits ?? payload.subscription_credits)) ? Math.max(0, Math.round(Number(payload.subscriptionCredits ?? payload.subscription_credits))) : null;
  const tier = String(payload.userPaygateTier ?? payload.user_paygate_tier ?? 'PAYGATE_TIER_ZERO').trim() || 'PAYGATE_TIER_ZERO';
  const plan = /TIER_TWO|ULTRA/i.test(tier) ? 'AI Ultra' : /TIER_ONE|PRO|PLUS/i.test(tier) ? 'AI Pro' : 'Free';
  if (credits === null) return {plan, tier, credits: null, quota: [], blocked: false};

  const baseCap = /TIER_TWO|ULTRA/i.test(tier) ? 12500 : /TIER_ONE|PRO|PLUS/i.test(tier) ? 1000 : 100;
  const mainLeft = subCreds !== null && topUp > 0 ? subCreds : credits;
  const mainTotal = Math.max(baseCap, mainLeft || 1);
  const usedPercent = mainLeft <= 0 ? 100 : Math.min(100, Math.max(0, Math.round((mainTotal - mainLeft) / mainTotal * 100)));
  const quota = [{name: '积分', usedPercent, left: mainLeft, total: mainTotal, resetsAt: null}];
  if (topUp > 0) quota.push({name: '加购包', usedPercent: 0, left: topUp, total: topUp, resetsAt: null});
  return {plan, tier, credits, quota, blocked: credits <= 0};
}

function aspectRatioForImage(size) {
  const raw = String(size ?? '').trim().toLowerCase();
  if (!raw || raw.includes('landscape') || raw === '16:9' || raw === '4:3') return 'IMAGE_ASPECT_RATIO_LANDSCAPE';
  if (raw.includes('portrait') || raw === '9:16' || raw === '3:4') return 'IMAGE_ASPECT_RATIO_PORTRAIT';
  if (raw.includes('square') || raw === '1:1') return 'IMAGE_ASPECT_RATIO_SQUARE';
  const m = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(raw);
  if (!m) return 'IMAGE_ASPECT_RATIO_LANDSCAPE';
  const w = Number(m[1]), h = Number(m[2]);
  if (Math.abs(w - h) <= Math.max(w, h) * 0.1) return 'IMAGE_ASPECT_RATIO_SQUARE';
  return w > h ? 'IMAGE_ASPECT_RATIO_LANDSCAPE' : 'IMAGE_ASPECT_RATIO_PORTRAIT';
}

function aspectRatioForVideo(ratio) {
  const raw = String(ratio ?? '').trim().toLowerCase();
  if (raw.includes('portrait') || raw === '9:16' || raw === '3:4') return 'VIDEO_ASPECT_RATIO_PORTRAIT';
  const m = /^(\d+)\s*[xX×]\s*(\d+)$/.exec(raw);
  if (m && Number(m[2]) > Number(m[1])) return 'VIDEO_ASPECT_RATIO_PORTRAIT';
  return 'VIDEO_ASPECT_RATIO_LANDSCAPE';
}

function extractFlowMediaUrls(payload, kind) {
  const out = [];
  const push = url => {
    const clean = String(url ?? '').trim();
    if (clean && /^(https?:\/\/|data:(image|video)\/)/i.test(clean) && !out.includes(clean)) out.push(clean);
  };
  const walk = (node, depth = 0) => {
    if (depth > 8 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const x of node) walk(x, depth + 1); return; }
    for (const k of ['fifeUrl', 'fife_url', 'videoUrl', 'video_url', 'imageUrl', 'image_url', 'url']) {
      if (typeof node[k] === 'string') push(node[k]);
    }
    if (kind === 'image' && typeof node.encodedImage === 'string' && node.encodedImage.length > 32) {
      push(node.encodedImage.startsWith('data:') ? node.encodedImage : `data:image/png;base64,${node.encodedImage}`);
    }
    for (const v of Object.values(node)) walk(v, depth + 1);
  };
  walk(payload);
  return out;
}

export function createFlowPool({
  db, secret = 'flow-secret', fetchImpl = globalThis.fetch, now = Date.now,
  gateway = null, proxyKey = null, upstreamBase = null, upstreamKey = null,
  videoPollDelayMs = 3000, videoPollMax = 40,
}) {
  const crypt = makeCrypto(secret);
  const logins = new Map();
  let rr = 0;
  db.exec(`CREATE TABLE IF NOT EXISTS flow_accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    project_id TEXT NOT NULL DEFAULT '',
    tier TEXT NOT NULL DEFAULT 'PAYGATE_TIER_ZERO',
    credits INTEGER,
    creds_cipher TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'ready',
    plan TEXT NOT NULL DEFAULT '',
    quota_json TEXT NOT NULL DEFAULT '[]',
    message TEXT NOT NULL DEFAULT '',
    checked_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );`);

  // ── 2026 新版 flow.google.com batchexecute RPC（对齐 TheSmallHanCat/flow2api）──
  function parseBatchExecutePayload(text, rpcId) {
    for (const line of String(text ?? '').split(/\r?\n/)) {
      const s = line.trim();
      if (!s.startsWith('[')) continue;
      let frame; try { frame = JSON.parse(s); } catch { continue; }
      if (!Array.isArray(frame)) continue;
      for (const item of frame) {
        if (!Array.isArray(item) || item.length < 3) continue;
        if (item[0] === 'wrb.fr' && item[1] === rpcId && typeof item[2] === 'string') {
          try { return JSON.parse(item[2]); } catch { return null; }
        }
      }
    }
    return null;
  }

  async function callFlowFrontendRpc(googleCookies, rpcId, argument, projectId = null) {
    const sourcePath = projectId ? `/project/${projectId}` : '/projects';
    const pageRes = await fetchImpl(`${FLOW_WEB_ORIGIN}${sourcePath}`, {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: {Cookie: googleCookies, Accept: 'text/html,application/xhtml+xml', 'User-Agent': FLOW_UA},
    });
    if (pageRes.status >= 300 && pageRes.status < 400 && /accounts\.google\.com/i.test(pageRes.headers.get('location') || '')) {
      return {expired: true, message: 'Google Flow Cookie 未登录或已失效，请重新登录 flow.google.com 复制完整 Cookie。'};
    }
    const html = await pageRes.text().catch(() => '');
    const bl = /boq_labs-ai-sandbox-frontend_[A-Za-z0-9_.-]+/.exec(html)?.[0];
    const sid = /"FdrFJe"\s*:\s*"(-?[0-9]+)"/.exec(html)?.[1];
    let atTok = '';
    const atM = /"SNlM0e"\s*:\s*"((?:\\.|[^"\\])+)"/.exec(html);
    if (atM) { try { atTok = JSON.parse(`"${atM[1]}"`); } catch { atTok = atM[1]; } }
    const emailM = /"oPEP7c"\s*:\s*"([^"@]+@[^"]+)"/.exec(html);
    const email = emailM?.[1] ? emailM[1].trim().toLowerCase() : null;
    if (!bl || !sid || !atTok) {
      return {expired: true, message: '无法获取 flow.google.com 登录态（缺少 SNlM0e），请确认已登录并复制完整 Google Cookie。'};
    }
    const reqid = crypto.randomInt(10_000, 90_000);
    const url = `${FLOW_WEB_ORIGIN}/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=${encodeURIComponent(rpcId)}&source-path=${encodeURIComponent(sourcePath)}&bl=${encodeURIComponent(bl)}&f.sid=${encodeURIComponent(sid)}&hl=en&_reqid=${reqid}&rt=c`;
    const fReq = JSON.stringify([[[rpcId, JSON.stringify(argument), null, 'generic']]]);
    const doPost = async xsrf => {
      const form = new URLSearchParams({'f.req': fReq, ...(xsrf ? {at: xsrf} : {})});
      const r = await fetchImpl(url, {
        method: 'POST', signal: AbortSignal.timeout(20_000),
        headers: {
          Cookie: googleCookies, Accept: '*/*', 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Origin: FLOW_WEB_ORIGIN, Referer: `${FLOW_WEB_ORIGIN}/`, 'x-same-domain': '1', 'User-Agent': FLOW_UA,
        },
        body: form.toString(),
      });
      return {status: r.status, text: await r.text().catch(() => '')};
    };
    let resp = await doPost(atTok);
    const xsrfM = /\["xsrf"\s*,\s*"((?:\\.|[^"\\])*)"/.exec(resp.text);
    if (xsrfM) {
      let nextAt = xsrfM[1]; try { nextAt = JSON.parse(`"${xsrfM[1]}"`); } catch {}
      resp = await doPost(nextAt);
    }
    if (resp.status === 401 || resp.status === 403) return {expired: true, message: 'Google Flow Cookie 鉴权被拒，请重新登录。'};
    return {expired: false, email, payload: parseBatchExecutePayload(resp.text, rpcId)};
  }

  async function fetchCreditsFrontend(googleCookies) {
    const r = await callFlowFrontendRpc(googleCookies, 'nzlxg', []);
    if (r.expired) return r;
    const vals = Array.isArray(r.payload) ? r.payload : [];
    const credits = vals.find(v => typeof v === 'number' && Number.isFinite(v));
    if (credits === undefined) return {expired: false, email: r.email, plan: 'AI Pro', tier: 'PAYGATE_TIER_ONE', credits: null, quota: [], blocked: false};
    const parsed = parseFlowCredits({credits, userPaygateTier: credits > 0 ? 'PAYGATE_TIER_ONE' : 'PAYGATE_TIER_NOT_PAID'});
    return {expired: false, email: r.email, ...parsed};
  }

  async function exchangeSession(st) {
    const res = await fetchImpl(FLOW_SESSION_URL, {
      method: 'GET', signal: AbortSignal.timeout(15_000),
      headers: {
        Cookie: `__Secure-next-auth.session-token=${st}`,
        Accept: 'application/json', Origin: FLOW_LEGACY_ORIGIN, Referer: `${FLOW_LEGACY_ORIGIN}/fx/tools/flow`, 'User-Agent': FLOW_UA,
      },
    });
    if (res.status === 410) return {expired: true, message: 'Google 已下线旧版 labs.google/fx 会话接口（410），请直接打开 flow.google.com 登录后复制完整 Google Cookie（含 SID / __Secure-1PSID）。'};
    if (res.status === 401 || res.status === 403) return {expired: true, message: 'Google Flow Session Token 已过期，请重新登录复制。'};
    const json = await res.json().catch(() => null);
    const at = String(json?.access_token ?? json?.accessToken ?? '').trim();
    if (!res.ok || !at) return {expired: true, message: 'Google Flow 会话未登录或已失效，请重新获取完整 Cookie。'};
    const exp = Date.parse(String(json?.expires ?? ''));
    return {
      expired: false, at,
      email: String(json?.user?.email ?? '').trim().toLowerCase() || null,
      name: String(json?.user?.name ?? '').trim() || null,
      expiresAtMs: Number.isFinite(exp) && exp > now() ? exp : now() + 50 * 60_000,
    };
  }

  async function fetchCredits(at) {
    const res = await fetchImpl(`${FLOW_API_ORIGIN}/v1/credits`, {
      method: 'GET', signal: AbortSignal.timeout(15_000),
      headers: {Authorization: `Bearer ${at}`, Accept: 'application/json', Origin: FLOW_WEB_ORIGIN, Referer: `${FLOW_WEB_ORIGIN}/`, 'User-Agent': FLOW_UA},
    });
    if (res.status === 401 || res.status === 403) return {expired: true, message: 'Google Flow Access Token 已过期。'};
    if (!res.ok) return {expired: false, plan: null, tier: 'PAYGATE_TIER_ZERO', credits: null, quota: [], blocked: false};
    return {expired: false, ...parseFlowCredits(await res.json().catch(() => null))};
  }

  async function verifyAndBuildCreds(inputCreds) {
    let {googleCookies, st, at, email, projectId} = inputCreds;
    let expiresAtMs = null;
    if (googleCookies && !at) {
      const fr = await fetchCreditsFrontend(googleCookies);
      if (fr.expired) throw bad(fr.message);
      email = email || fr.email;
      const id = email || crypto.createHash('sha256').update(googleCookies).digest('hex').slice(0, 16);
      const name = email || `Flow-${id.slice(-4)}`;
      return {id, name, projectId: projectId || '', creds: {googleCookies, st: st || null, at: 'flow-frontend-cookie', email, projectId: projectId || null, expiresAtMs: null}, ...fr};
    }
    if (st && !at) {
      const ex = await exchangeSession(st);
      if (ex.expired) throw bad(ex.message);
      at = ex.at; email = email || ex.email; expiresAtMs = ex.expiresAtMs;
    }
    let credRes = await fetchCredits(at);
    if (credRes.expired && st) {
      const ex = await exchangeSession(st);
      if (ex.expired) throw bad(ex.message);
      at = ex.at; email = email || ex.email; expiresAtMs = ex.expiresAtMs;
      credRes = await fetchCredits(at);
    }
    if (credRes.expired) throw bad(credRes.message);
    const id = email || crypto.createHash('sha256').update(st || at).digest('hex').slice(0, 16);
    const name = email || `Flow-${id.slice(-4)}`;
    return {id, name, projectId: projectId || '', creds: {googleCookies: googleCookies || null, st: st || null, at, email, projectId: projectId || null, expiresAtMs}, ...credRes};
  }

  function upsertAccount(info) {
    const at = now();
    const state = info.blocked ? 'cooling' : 'ready';
    db.prepare(`INSERT INTO flow_accounts (id, name, project_id, tier, credits, creds_cipher, enabled, state, plan, quota_json, message, checked_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, '', ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,
        project_id=CASE WHEN excluded.project_id != '' THEN excluded.project_id ELSE flow_accounts.project_id END,
        tier=excluded.tier, credits=excluded.credits, creds_cipher=excluded.creds_cipher,
        state=excluded.state, plan=excluded.plan, quota_json=excluded.quota_json, message='', checked_at=excluded.checked_at`)
      .run(info.id, info.name, info.projectId || '', info.tier || 'PAYGATE_TIER_ZERO', info.credits, crypt.encrypt(JSON.stringify(info.creds)), state, info.plan || '', JSON.stringify(info.quota || []), at, at);
  }

  async function ensureFreshToken(row) {
    let creds = null; try { creds = JSON.parse(crypt.decrypt(row.creds_cipher) || 'null'); } catch {}
    if (!creds) return null;
    if (creds.st && (!creds.at || (creds.expiresAtMs && creds.expiresAtMs <= now() + 300_000))) {
      const ex = await exchangeSession(creds.st).catch(() => null);
      if (ex && !ex.expired) {
        creds = {...creds, at: ex.at, email: creds.email || ex.email, expiresAtMs: ex.expiresAtMs};
        db.prepare('UPDATE flow_accounts SET creds_cipher = ? WHERE id = ?').run(crypt.encrypt(JSON.stringify(creds)), row.id);
      } else if (ex?.expired) {
        db.prepare("UPDATE flow_accounts SET state = 'expired', message = ? WHERE id = ?").run(ex.message, row.id);
        return null;
      }
    }
    return creds.at ? creds : null;
  }

  async function ensureProjectId(row, creds) {
    if (row.project_id) return row.project_id;
    if (creds.projectId) {
      db.prepare('UPDATE flow_accounts SET project_id = ? WHERE id = ?').run(creds.projectId, row.id);
      return creds.projectId;
    }
    if (creds.googleCookies) {
      const r = await callFlowFrontendRpc(creds.googleCookies, 'jHPbke', ['projects/*', [null, [`Pinkie-${new Date(now()).toISOString().slice(0, 10)}`]], [null, 22]]).catch(() => null);
      const flat = JSON.stringify(r?.payload ?? '');
      const pid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(flat)?.[0] || '';
      if (pid) { db.prepare('UPDATE flow_accounts SET project_id = ? WHERE id = ?').run(pid, row.id); return pid; }
    }
    if (!creds.st) return crypto.randomUUID();
    const res = await fetchImpl(FLOW_PROJECT_URL, {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: {
        Cookie: `__Secure-next-auth.session-token=${creds.st}`,
        'Content-Type': 'application/json', Accept: 'application/json', Origin: FLOW_LEGACY_ORIGIN, Referer: `${FLOW_LEGACY_ORIGIN}/fx/tools/flow`, 'User-Agent': FLOW_UA,
      },
      body: JSON.stringify({json: {projectTitle: `Pinkie-${new Date(now()).toISOString().slice(0, 10)}`, toolName: 'PINHOLE'}}),
    }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) : null;
    const pid = String(json?.result?.data?.json?.result?.projectId ?? json?.result?.data?.json?.projectId ?? json?.projectId ?? '').trim();
    if (pid) {
      db.prepare('UPDATE flow_accounts SET project_id = ? WHERE id = ?').run(pid, row.id);
      return pid;
    }
    return crypto.randomUUID();
  }

  const rowView = r => {
    let quota = []; try { quota = JSON.parse(r.quota_json || '[]'); } catch {}
    return {
      id: r.id, name: maskName(r.name || `Flow-${r.id.slice(-4)}`), plan: r.plan || null, enabled: r.enabled === 1,
      state: r.enabled !== 1 ? 'off' : r.state || 'ready', quota, resumesAt: null, checkedAt: r.checked_at || null,
      message: r.message || '', addedAt: r.created_at || null,
    };
  };

  async function list() { return db.prepare('SELECT * FROM flow_accounts ORDER BY created_at DESC').all().map(rowView); }
  async function setEnabled(id, enabled) {
    if (!db.prepare('SELECT id FROM flow_accounts WHERE id = ?').get(id)) throw new HttpError(404, 'NOT_FOUND', '没有这个 Flow 账号。');
    db.prepare('UPDATE flow_accounts SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id);
    return rowView(db.prepare('SELECT * FROM flow_accounts WHERE id = ?').get(id));
  }
  async function refresh(id) {
    const row = db.prepare('SELECT * FROM flow_accounts WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'NOT_FOUND', '没有这个 Flow 账号。');
    const creds = await ensureFreshToken(row);
    const at = now();
    if (!creds) {
      db.prepare("UPDATE flow_accounts SET state = 'expired', message = 'Flow 登录已过期，请重新导入 Cookie。', checked_at = ? WHERE id = ?").run(at, id);
      return rowView(db.prepare('SELECT * FROM flow_accounts WHERE id = ?').get(id));
    }
    let q = creds.googleCookies && (!creds.at || creds.at === 'flow-frontend-cookie')
      ? await fetchCreditsFrontend(creds.googleCookies)
      : await fetchCredits(creds.at);
    if (q.expired && creds.st) {
      const ex = await exchangeSession(creds.st).catch(() => null);
      if (ex && !ex.expired) {
        creds.at = ex.at; creds.expiresAtMs = ex.expiresAtMs;
        db.prepare('UPDATE flow_accounts SET creds_cipher = ? WHERE id = ?').run(crypt.encrypt(JSON.stringify(creds)), id);
        q = await fetchCredits(creds.at);
      }
    }
    if (q.expired) db.prepare("UPDATE flow_accounts SET state = 'expired', message = ?, checked_at = ? WHERE id = ?").run(q.message, at, id);
    else db.prepare("UPDATE flow_accounts SET tier = ?, credits = ?, state = ?, plan = ?, quota_json = ?, message = '', checked_at = ? WHERE id = ?").run(q.tier, q.credits, q.blocked ? 'cooling' : 'ready', q.plan || '', JSON.stringify(q.quota), at, id);
    return rowView(db.prepare('SELECT * FROM flow_accounts WHERE id = ?').get(id));
  }
  async function remove(id) {
    if (db.prepare('DELETE FROM flow_accounts WHERE id = ?').run(id).changes !== 1) throw new HttpError(404, 'NOT_FOUND', '没有这个 Flow 账号。');
  }

  async function login(realm = 'web') {
    for (const [k, v] of logins) if (v.until < now()) logins.delete(k);
    const loginId = crypto.randomBytes(16).toString('hex');
    const mode = realm === 'token' ? 'token' : 'web';
    logins.set(loginId, {mode, done: false, until: now() + LOGIN_TTL});
    return {loginId, flow: 'token', url: FLOW_ENTRY_URL, userCode: null};
  }
  async function loginState(loginId) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    if (sess.done) { logins.delete(loginId); return {state: 'done', message: sess.message || '已添加 Flow 账号。'}; }
    return {state: 'waiting', message: ''};
  }
  async function loginBack(loginId, raw) {
    const sess = logins.get(loginId);
    if (!sess || sess.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。');
    const parsed = parseFlowCredentialInput(raw);
    const info = await verifyAndBuildCreds(parsed);
    upsertAccount(info);
    sess.done = true;
    sess.message = `已添加 Flow 账号 ${maskName(info.name)}${info.credits !== null ? `（余 ${info.credits} 积分）` : ''}`;
    return {ok: true};
  }
  async function loginCancel(loginId) { logins.delete(loginId); return {ok: true}; }

  // ── 批量导入 / 导出（供 flow-transfer.mjs 调用，兼容 flow2api 与迁移包）──
  async function importRecords(records, overwrite = false) {
    const results = [];
    for (const rec of records) {
      try {
        const info = await verifyAndBuildCreds(rec);
        const old = db.prepare('SELECT id FROM flow_accounts WHERE id = ?').get(info.id);
        if (old && !overwrite) { results.push({uid: rec.uid || info.id, id: info.id, name: info.name, state: 'skipped'}); continue; }
        upsertAccount(info);
        results.push({uid: rec.uid || info.id, id: info.id, name: info.name, state: old ? 'updated' : 'added'});
      } catch (err) {
        results.push({uid: rec.uid || '', state: 'failed', message: err instanceof HttpError ? err.message : '导入失败。'});
      }
    }
    return results;
  }

  async function exportRecords(ids) {
    const all = db.prepare('SELECT * FROM flow_accounts ORDER BY created_at DESC').all();
    const chosen = Array.isArray(ids) ? all.filter(r => ids.includes(r.id)) : all;
    return chosen.map(r => {
      let creds = {}; try { creds = JSON.parse(crypt.decrypt(r.creds_cipher) || '{}'); } catch {}
      return {
        type: 'flow', id: r.id, email: creds.email || (r.name.includes('@') ? r.name : ''),
        google_cookies: creds.googleCookies || undefined,
        st: creds.st || undefined, access_token: creds.at && creds.at !== 'flow-frontend-cookie' ? creds.at : undefined,
        project_id: r.project_id || creds.projectId || undefined,
        plan: r.plan || undefined, tier: r.tier || undefined, credits: r.credits,
      };
    });
  }

  // ── 可选转发外部 flow2api 兼容上游（如配置了 FLOW_UPSTREAM_BASE）──
  async function forwardUpstream(subPath, body) {
    const res = await fetchImpl(`${upstreamBase.replace(/\/$/, '')}/v1/${subPath}`, {
      method: 'POST', signal: AbortSignal.timeout(240_000),
      headers: {'Content-Type': 'application/json', Accept: 'application/json', ...(upstreamKey ? {Authorization: `Bearer ${upstreamKey}`} : {})},
      body: JSON.stringify({...body, stream: false}),
    });
    const text = await res.text().catch(() => '');
    let json = null; try { json = JSON.parse(text); } catch {}
    if (!res.ok) throw new HttpError(res.status >= 400 && res.status < 500 ? res.status : 502, 'FLOW_UPSTREAM', json?.error?.message || `Flow 上游返回 HTTP ${res.status}`);
    return json;
  }

  function pickAccounts() {
    const rows = db.prepare("SELECT * FROM flow_accounts WHERE enabled = 1 AND state != 'expired' AND (credits IS NULL OR credits > 0) ORDER BY COALESCE(credits, 0) DESC, created_at DESC").all();
    if (!rows.length) throw new HttpError(503, 'NO_FLOW', '没有可用（或有剩余积分）的 Google Flow 账号。');
    return rows;
  }

  const flowApiHeaders = at => ({
    Authorization: `Bearer ${at}`, 'Content-Type': 'application/json', Accept: 'application/json',
    Origin: FLOW_WEB_ORIGIN, Referer: `${FLOW_WEB_ORIGIN}/`, 'User-Agent': FLOW_UA,
  });

  async function runImageDirect({prompt, modelDef, size, n = 1}) {
    const rows = pickAccounts();
    let lastErr = '所有 Flow 账号均生图失败。';
    for (let i = 0; i < rows.length; i++) {
      const row = rows[(rr++) % rows.length];
      const creds = await ensureFreshToken(row);
      if (!creds) continue;
      const projectId = await ensureProjectId(row, creds);
      const count = Math.min(4, Math.max(1, n));
      const requests = Array.from({length: count}, () => ({
        seed: crypto.randomInt(1, 2_147_483_647),
        imageModelName: modelDef.upstream,
        imageAspectRatio: aspectRatioForImage(size),
        prompt,
        imageInputs: [],
      }));
      const res = await fetchImpl(`${FLOW_API_ORIGIN}/v1/projects/${encodeURIComponent(projectId)}/flowMedia:batchGenerateImages`, {
        method: 'POST', signal: AbortSignal.timeout(180_000),
        headers: flowApiHeaders(creds.at),
        body: JSON.stringify({clientContext: {sessionId: `;${now()}`, projectId, tool: 'PINHOLE', userPaygateTier: row.tier || 'PAYGATE_TIER_ZERO'}, requests}),
      }).catch(() => null);
      if (!res) continue;
      if (res.status === 401) { db.prepare("UPDATE flow_accounts SET state = 'expired', message = 'Flow 登录已过期。' WHERE id = ?").run(row.id); continue; }
      const text = await res.text().catch(() => '');
      let json = null; try { json = JSON.parse(text); } catch {}
      if (res.status === 403) {
        lastErr = /recaptcha|captcha|verify/i.test(text)
          ? 'Google Flow 触发了人机校验（reCAPTCHA），请配置已过验的 FLOW_UPSTREAM_BASE 上游或稍后再试。'
          : (json?.error?.message || 'Google Flow 拒绝了请求 (HTTP 403)。');
        continue;
      }
      if (!res.ok) { lastErr = json?.error?.message || `Google Flow 生图返回 HTTP ${res.status}`; continue; }
      const urls = extractFlowMediaUrls(json, 'image');
      if (urls.length) {
        void refresh(row.id).catch(() => {});
        return {urls: urls.slice(0, count), at: creds.at};
      }
    }
    throw new HttpError(502, 'FLOW_IMAGE_FAILED', lastErr);
  }

  async function runVideoDirect({prompt, modelDef, ratio}) {
    const rows = pickAccounts();
    let lastErr = '所有 Flow 账号均生视频失败。';
    for (let i = 0; i < rows.length; i++) {
      const row = rows[(rr++) % rows.length];
      const creds = await ensureFreshToken(row);
      if (!creds) continue;
      const projectId = await ensureProjectId(row, creds);
      const sessionId = `;${now()}`;
      const sceneId = crypto.randomUUID();
      const startRes = await fetchImpl(`${FLOW_API_ORIGIN}/v1/video:batchAsyncGenerateVideoText`, {
        method: 'POST', signal: AbortSignal.timeout(45_000),
        headers: flowApiHeaders(creds.at),
        body: JSON.stringify({
          clientContext: {sessionId, projectId, tool: 'PINHOLE', userPaygateTier: row.tier || 'PAYGATE_TIER_ZERO'},
          requests: [{aspectRatio: aspectRatioForVideo(ratio), seed: crypto.randomInt(1, 2_147_483_647), textInput: {prompt}, videoModelKey: modelDef.upstream, metadata: {sceneId}}],
        }),
      }).catch(() => null);
      if (!startRes) continue;
      if (startRes.status === 401) { db.prepare("UPDATE flow_accounts SET state = 'expired', message = 'Flow 登录已过期。' WHERE id = ?").run(row.id); continue; }
      const startText = await startRes.text().catch(() => '');
      let startJson = null; try { startJson = JSON.parse(startText); } catch {}
      if (startRes.status === 403) {
        lastErr = /recaptcha|captcha|verify/i.test(startText)
          ? 'Google Flow 触发了人机校验（reCAPTCHA），请配置已过验的 FLOW_UPSTREAM_BASE 上游或稍后再试。'
          : (startJson?.error?.message || 'Google Flow 拒绝了视频请求 (HTTP 403)。');
        continue;
      }
      if (!startRes.ok) { lastErr = startJson?.error?.message || `Google Flow 视频任务提交失败 (HTTP ${startRes.status})`; continue; }

      const ops = Array.isArray(startJson?.operations) ? startJson.operations : [];
      const pollOps = ops.map(o => ({operation: o.operation ?? {name: o.name}, sceneId: o.sceneId || sceneId, status: o.status || 'MEDIA_GENERATION_STATUS_PENDING'})).filter(o => o.operation?.name);
      if (!pollOps.length) {
        const directUrls = extractFlowMediaUrls(startJson, 'video');
        if (directUrls.length) { void refresh(row.id).catch(() => {}); return {urls: directUrls}; }
        continue;
      }
      for (let step = 0; step < videoPollMax; step++) {
        if (videoPollDelayMs > 0) await new Promise(r => setTimeout(r, videoPollDelayMs));
        const chk = await fetchImpl(`${FLOW_API_ORIGIN}/v1/video:batchCheckAsyncVideoGenerationStatus`, {
          method: 'POST', signal: AbortSignal.timeout(20_000),
          headers: flowApiHeaders(creds.at),
          body: JSON.stringify({clientContext: {sessionId, projectId}, operations: pollOps}),
        }).catch(() => null);
        const cj = chk?.ok ? await chk.json().catch(() => null) : null;
        if (!cj) continue;
        const list = Array.isArray(cj.operations) ? cj.operations : Array.isArray(cj.data?.videos) ? cj.data.videos : [];
        const failedOp = list.find(o => /FAILED|ERROR/i.test(String(o?.status ?? '')));
        if (failedOp) { lastErr = String(failedOp.error?.message || 'Google Flow 视频生成失败。'); break; }
        const okOp = list.find(o => /SUCCESSFUL|COMPLETED/i.test(String(o?.status ?? '')));
        if (okOp) {
          const urls = extractFlowMediaUrls(okOp, 'video');
          if (urls.length) { void refresh(row.id).catch(() => {}); return {urls}; }
        }
      }
    }
    throw new HttpError(502, 'FLOW_VIDEO_FAILED', lastErr);
  }

  async function generateImageOpenAI(body) {
    if (upstreamBase) return forwardUpstream('images/generations', body);
    const prompt = String(body?.prompt ?? '').trim();
    if (!prompt) throw bad('prompt 不能为空。');
    const modelDef = MODEL_BY_ID.get(String(body?.model || '')) || FLOW_MODEL_CATALOG[0];
    const wantB64 = String(body?.response_format || 'url').toLowerCase() === 'b64_json';
    const {urls, at} = await runImageDirect({prompt, modelDef: modelDef.kind === 'image' ? modelDef : FLOW_MODEL_CATALOG[0], size: body?.size, n: Number(body?.n) || 1});
    const data = [];
    for (const url of urls) {
      if (wantB64 && !url.startsWith('data:')) {
        const dl = await fetchImpl(url, {method: 'GET', headers: {Authorization: `Bearer ${at}`, 'User-Agent': FLOW_UA}, signal: AbortSignal.timeout(20_000)}).catch(() => null);
        if (dl?.ok) { data.push({b64_json: Buffer.from(await dl.arrayBuffer()).toString('base64'), url, revised_prompt: prompt}); continue; }
      }
      data.push(url.startsWith('data:') && wantB64 ? {b64_json: url.split(',')[1] || '', revised_prompt: prompt} : {url, revised_prompt: prompt});
    }
    return {created: Math.floor(now() / 1000), data};
  }

  async function generateVideoOpenAI(body) {
    if (upstreamBase) return forwardUpstream('videos/generations', body);
    const prompt = String(body?.prompt ?? '').trim();
    if (!prompt) throw bad('prompt 不能为空。');
    const requested = String(body?.model || 'flow-veo-3.1-lite');
    const found = MODEL_BY_ID.get(requested);
    const modelDef = found?.kind === 'video' ? found : MODEL_BY_ID.get('flow-veo-3.1-lite');
    const {urls} = await runVideoDirect({prompt, modelDef, ratio: body?.aspect_ratio ?? body?.ratio ?? body?.size});
    return {
      id: `vid-flow-${crypto.randomBytes(8).toString('hex')}`,
      object: 'video.generation',
      created: Math.floor(now() / 1000),
      model: modelDef.id,
      status: 'completed',
      url: urls[0],
      data: urls.map(url => ({url, revised_prompt: prompt})),
    };
  }

  async function chatOpenAI(body) {
    if (upstreamBase) return forwardUpstream('chat/completions', body);
    const requested = String(body?.model || FLOW_MODELS[0]);
    const modelDef = MODEL_BY_ID.get(requested) || (/veo|omni|video/i.test(requested) ? MODEL_BY_ID.get('flow-veo-3.1-lite') : FLOW_MODEL_CATALOG[0]);
    const prompt = (Array.isArray(body?.messages) ? body.messages : []).map(m => {
      const content = typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.filter(p => p?.type === 'text').map(p => p.text).join('\n') : '';
      return content.trim();
    }).filter(Boolean).join('\n\n').trim();
    if (!prompt) throw bad('消息内容不能为空。');

    let media, content;
    if (modelDef.kind === 'video') {
      const {urls} = await runVideoDirect({prompt, modelDef, ratio: body?.aspect_ratio ?? body?.size});
      media = urls.map(url => ({kind: 'video', url}));
      content = urls.map((u, i) => `[Google Flow 视频${urls.length > 1 ? ` ${i + 1}` : ''}](${u})`).join('\n\n');
    } else {
      const {urls} = await runImageDirect({prompt, modelDef, size: body?.size, n: Number(body?.n) || 1});
      media = urls.map(url => ({kind: 'image', url}));
      content = urls.map((u, i) => `![Google Flow 图片${urls.length > 1 ? ` ${i + 1}` : ''}](${u})`).join('\n\n');
    }
    return {
      id: `chatcmpl-flow-${crypto.randomBytes(8).toString('hex')}`,
      object: 'chat.completion',
      created: Math.floor(now() / 1000),
      model: modelDef.id,
      choices: [{index: 0, message: {role: 'assistant', content}, finish_reason: 'stop'}],
      media,
      usage: {prompt_tokens: prompt.length, completion_tokens: content.length, total_tokens: prompt.length + content.length},
    };
  }

  return {
    id: 'flow', name: 'Google Flow', flow: 'token',
    realms: [['web', '网页登录'], ['token', 'Token']],
    list, setEnabled, refresh, remove, login, loginState, loginBack, loginCancel,
    importRecords, exportRecords, chatOpenAI, generateImageOpenAI, generateVideoOpenAI,
    ...(gateway && proxyKey ? {models: async () => [...FLOW_MODELS], gateway, key: proxyKey} : {}),
  };
}
