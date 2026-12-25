// 社区账号格式解析与多格式导出：纯内存处理，绝不落盘、不进日志、不回显凭证。
// 支持 CSV/TSV、JSONL/NDJSON、分隔令牌行、Base64 JSON，以及 7 种社区导出格式。
import {bad} from './relay.mjs';

export const BUNDLE = 'cle-console.account-transfer';
export const WB_FORMAT = 'cle-workbuddy-accounts';

export const EXPORT_FORMATS = Object.freeze([
  {id: 'portable', name: '通用迁移包', ext: 'json', mime: 'application/json', desc: 'C.le. 桌面控制台与中控台互通'},
  {id: 'cpa', name: 'CLIProxyAPI 原始', ext: 'json', mime: 'application/json', desc: 'CLIProxyAPI / CPAMC 通用账号 JSON'},
  {id: 'sub2api', name: 'Sub2API 数据包', ext: 'json', mime: 'application/json', desc: 'sub2api-data v1，可直接导入 sub2api'},
  {id: 'client', name: '本机客户端 / 工具', ext: 'json', mime: 'application/json', desc: 'Codex auth.json / Claude / Copilot / kiro.rs 等原生格式'},
  {id: 'jsonl', name: 'JSONL（每行一条）', ext: 'jsonl', mime: 'application/x-ndjson; charset=utf-8', desc: '每行一个账号 JSON，适合脚本处理'},
  {id: 'csv', name: 'CSV 表格', ext: 'csv', mime: 'text/csv; charset=utf-8', desc: 'Excel / 批量注册机通用表格'},
  {id: 'tokens', name: '纯令牌文本', ext: 'txt', mime: 'text/plain; charset=utf-8', desc: '一行一个令牌，直接粘贴使用'},
]);
const FORMAT_MAP = new Map(EXPORT_FORMATS.map(item => [item.id, item]));
export function exportFormat(id = 'portable') {
  const key = id == null || id === '' ? 'portable' : String(id).trim().toLowerCase();
  const found = FORMAT_MAP.get(key);
  if (!found) throw bad('不支持这个导出格式。');
  return found;
}

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const str = value => (typeof value === 'string' && value.trim() ? value.trim() : '');
const tidy = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ''));

// 敏感隐私字段（如邮箱密码、2FA 密钥、浏览器 Cookie 等），导入导出均丢弃
export const SENSITIVE_PRIVATE = [
  'account_password', 'accountPassword', 'password', 'passwd', 'pass',
  'two_factor_secret', 'twoFactorSecret', 'totp_secret', 'totpSecret', 'totp', 'mfa_secret',
  'phone_number', 'phoneNumber', 'mail_url', 'mailUrl', 'mail_password', 'mailPassword',
  'account_note', 'cookies', 'cookie', 'session_token', 'sessionToken', 'email_service',
];

export const jwtClaims = token => {
  try {
    const parts = String(token ?? '').split('.');
    if (parts.length < 2) return {};
    const body = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return isObject(body) ? body : {};
  } catch { return {}; }
};

export const openaiClaims = token => {
  const body = jwtClaims(token);
  const auth = body['https://api.openai.com/auth'];
  if (isObject(auth)) return auth;
  if (typeof body.iss === 'string' && /auth\.openai\.com|openai\.com/i.test(body.iss)) return body;
  return null;
};

export const cursorClaims = token => {
  const body = jwtClaims(token);
  const sub = typeof body.sub === 'string' ? body.sub : '';
  const iss = typeof body.iss === 'string' ? body.iss : '';
  const aud = Array.isArray(body.aud) ? body.aud.join(' ') : String(body.aud ?? '');
  if (/cursor/i.test(iss) || /cursor/i.test(aud) || (/^auth0\|user_/.test(sub) && body.type === 'session')) return body;
  return null;
};

// ── CSV / TSV 解析（支持 RFC-4180 引号、中英文/驼峰/下划线表头）──
const HEADER_ALIASES = {
  platform: 'type', provider: 'type', type: 'type', channel: 'type', site: 'site',
  email: 'email', mail: 'email', account: 'email', username: 'username', user: 'username', login: 'username',
  access_token: 'access_token', accesstoken: 'access_token', token: 'token',
  refresh_token: 'refresh_token', refreshtoken: 'refresh_token', rt: 'refresh_token',
  id_token: 'id_token', idtoken: 'id_token',
  api_key: 'api_key', apikey: 'api_key', key: 'api_key',
  account_id: 'account_id', accountid: 'account_id', chatgpt_account_id: 'account_id', userid: 'uid', user_id: 'uid', uid: 'uid',
  client_id: 'client_id', clientid: 'client_id', client_secret: 'client_secret', clientsecret: 'client_secret',
  project_id: 'project_id', projectid: 'project_id',
  profile_arn: 'profile_arn', profilearn: 'profile_arn',
  auth_method: 'auth_method', authmethod: 'auth_method',
  region: 'region', idc_region: 'idc_region', idcregion: 'idc_region', auth_region: 'auth_region', api_region: 'api_region',
  domain: 'domain', realm: 'realm', nickname: 'nickname', enterprise_id: 'enterprise_id', enterpriseid: 'enterprise_id',
  expires_at: 'expired', expiresat: 'expired', expired: 'expired', expiry_timestamp: 'expired',
  dca_token: 'dca_token', dcatoken: 'dca_token',
  github_access_token: 'github_access_token', github_login: 'github_login', copilot_token: 'copilot_token',
  base_url: 'base_url', baseurl: 'base_url', token_endpoint: 'token_endpoint',
};
const CSV_TOKEN_COLUMNS = new Set(['access_token', 'refresh_token', 'id_token', 'token', 'api_key', 'dca_token', 'github_access_token']);

function parseDelimitedLine(line, sep) {
  const cells = []; let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur === '') {
      quoted = true;
    } else if (ch === sep) {
      cells.push(cur.trim()); cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function tryParseTable(raw) {
  const lines = raw.split(/\r?\n/).filter(line => line.trim() !== '');
  if (lines.length < 2) return null;
  const first = lines[0];
  const sep = first.includes('\t') ? '\t' : first.includes(',') ? ',' : '';
  if (!sep) return null;
  const rawHeaders = parseDelimitedLine(first, sep);
  if (rawHeaders.length < 2) return null;
  const cols = rawHeaders.map(head => HEADER_ALIASES[head.toLowerCase().replace(/[\s-]+/g, '_')] ?? null);
  if (!cols.some(col => col && CSV_TOKEN_COLUMNS.has(col))) return null;
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = parseDelimitedLine(lines[i], sep);
    if (cells.every(cell => !cell)) continue;
    const obj = {};
    for (let j = 0; j < cols.length; j++) {
      const key = cols[j], val = cells[j];
      if (!key || !val) continue;
      if (key === 'expired' && /^\d+$/.test(val)) obj[key] = Number(val);
      else obj[key] = val;
    }
    if (Object.keys(obj).length) rows.push(obj);
  }
  return rows.length ? {format: sep === '\t' ? 'TSV' : 'CSV', items: rows} : null;
}

// 尝试把单段 Base64 编码的 JSON 还原（不干扰 JWT 的三段式 a.b.c）
export function tryDecodeBase64Json(raw) {
  if (!/^[A-Za-z0-9+/_-]{16,}={0,2}$/.test(raw) || raw.includes('.')) return undefined;
  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
    if (!decoded.startsWith('{') && !decoded.startsWith('[')) return undefined;
    const parsed = JSON.parse(decoded);
    return isObject(parsed) || Array.isArray(parsed) ? parsed : undefined;
  } catch { return undefined; }
}

// 把一条文本行（纯令牌，或 email----... / email|... / email:token）拆成结构化线索。
// 带密码的分隔行：只取邮箱与能明确认出平台的令牌，密码立刻丢弃；认不出令牌则交由调用方拒收。
export function parseTokenLine(rawLine) {
  const value = String(rawLine ?? '').trim();
  if (!value || value.startsWith('#') || value.startsWith('//')) return null;
  const classifyToken = token => {
    const t = token.trim();
    if (!t || /\s/.test(t) || t.length < 8) return null;
    if (t.startsWith('1//')) return {platform: 'antigravity', data: {refresh_token: t}, source: '令牌行'};
    if (/^(gh[ou]_|github_pat_)/.test(t)) return {platform: 'copilot', data: {refresh_token: t}, source: '令牌行'};
    if (t.startsWith('sk-ant-ort')) return {platform: 'claude', data: {refresh_token: t}, source: '令牌行'};
    if (t.startsWith('sk-ant-oat')) return {platform: 'claude', data: {access_token: t}, source: '令牌行'};
    if (t.startsWith('sk-ant-')) return {platform: 'custom-claude', apiKey: t, source: '钥匙行'};
    if (/^rt[_.]/.test(t)) return {platform: 'codex', data: {refresh_token: t}, source: '令牌行'};
    if (t.startsWith('dca:')) return {platform: 'meta', data: {dca_token: t, access_token: t}, source: '令牌行'};
    if (t.startsWith('aor_')) return {platform: 'kiro', data: {refreshToken: t}, source: '令牌行'};
    // Cursor WorkosCursorSessionToken: user_01...::eyJ... 或 user_01...%3A%3AeyJ...
    const cursorMatch = /^(?:WorkosCursorSessionToken=)?(user_[A-Za-z0-9]+)(?:::|%3A%3A)(eyJ[A-Za-z0-9._-]+)$/i.exec(t);
    if (cursorMatch) return {platform: 'cursor', data: {access_token: cursorMatch[2], account_id: cursorMatch[1]}, source: 'Cursor 会话'};
    // WorkBuddy 客户端 uid+eyJ...
    if (/^[\w-]+\+eyJ[A-Za-z0-9._-]+$/.test(t)) {
      const idx = t.indexOf('+');
      return {platform: 'workbuddy', data: {uid: t.slice(0, idx), access_token: t.slice(idx + 1)}, source: 'WorkBuddy 令牌'};
    }
    if (openaiClaims(t)) return {platform: 'codex', data: {access_token: t}, source: 'JWT 令牌'};
    if (cursorClaims(t)) return {platform: 'cursor', data: {access_token: t}, source: 'Cursor JWT'};
    return null;
  };
  const direct = classifyToken(value);
  if (direct) return direct;
  // 分隔行：支持 ----、|、\t、;、以及 email:token（不切 https:// 和 dca:）
  let parts = null;
  if (value.includes('----')) parts = value.split('----');
  else if (value.includes('|')) parts = value.split('|');
  else if (value.includes('\t')) parts = value.split('\t');
  else if (/^[^\s@]+@[^\s@]+\.[^\s@]+[:;]\S{10,}$/.test(value)) parts = [value.slice(0, value.search(/[:;]/)), value.slice(value.search(/[:;]/) + 1)];
  if (!parts) return undefined;
  const cleaned = parts.map(part => part.trim()).filter(Boolean);
  const email = cleaned.find(part => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(part));
  const hits = cleaned.map(classifyToken).filter(Boolean);
  if (!hits.length) return {rejected: true, hasDashes: value.includes('----')};
  // 同一行可能同时带 access_token + refresh_token（比如 email----pw----eyJ...----rt_...）
  const first = hits[0];
  if (first.apiKey) return {...first, email};
  const merged = {...first.data};
  for (const hit of hits.slice(1)) if (hit.platform === first.platform && hit.data) Object.assign(merged, hit.data);
  if (email && !merged.email) merged.email = email;
  return {platform: first.platform, data: merged, source: '分隔令牌行'};
}

// ── 导出格式转换 ──
export const SUB2API_PLATFORM_TO = {
  codex: 'openai', claude: 'anthropic', antigravity: 'antigravity', 'google-ultra': 'google-ultra',
  xai: 'xai', kimi: 'kimi', 'kimi-ai': 'kimi-ai', copilot: 'copilot', meta: 'meta', devin: 'devin',
  vertex: 'vertex', kiro: 'kiro', cursor: 'cursor', workbuddy: 'workbuddy', codebuddy: 'codebuddy', 'codebuddy-ai': 'codebuddy-ai',
};
export const SUB2API_PLATFORM_FROM = {
  openai: 'codex', chatgpt: 'codex', codex: 'codex',
  anthropic: 'claude', claude: 'claude',
  antigravity: 'antigravity',
  'google-ultra': 'google-ultra', google_ultra: 'google-ultra',
  xai: 'xai', grok: 'xai',
  kimi: 'kimi', 'kimi-ai': 'kimi-ai', kimi_ai: 'kimi-ai',
  copilot: 'copilot', 'github-copilot': 'copilot', github_copilot: 'copilot',
  meta: 'meta', muse: 'meta',
  devin: 'devin',
  vertex: 'vertex',
  kiro: 'kiro',
  cursor: 'cursor',
  workbuddy: 'workbuddy', codebuddy: 'codebuddy', codebuddy_cn: 'codebuddy', 'codebuddy-ai': 'codebuddy-ai', codebuddy_ai: 'codebuddy-ai',
  gemini: 'gemini', 'gemini-cli': 'gemini',
};

const unixSec = value => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
  const ms = Date.parse(value ?? '');
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : undefined;
};
const unixMs = value => {
  const sec = unixSec(value);
  return sec ? sec * 1000 : undefined;
};

// 单条记录 → CLIProxyAPI 原生账号 JSON
export function toCpaRecord(platform, raw) {
  const clean = {...raw};
  for (const key of ['proxy_url', 'claude_credentials_raw', 'claude_config_raw', 'github_access_token', 'copilot_token', 'copilot_expires_at', 'github_login', 'github_id', 'created_at', 'last_used', 'id']) {
    if (platform !== 'kiro' && platform !== 'workbuddy' && platform !== 'codebuddy' && platform !== 'codebuddy-ai') delete clean[key];
  }
  delete clean.proxy_url;
  if (platform === 'workbuddy' || platform === 'codebuddy' || platform === 'codebuddy-ai') {
    return tidy({
      type: 'workbuddy',
      site: platform === 'codebuddy-ai' || raw.realm === 'intl' ? 'workbuddy-ai' : 'workbuddy',
      uid: raw.uid, display_name: raw.nickname || raw.display_name, email: raw.email,
      access_token: raw.access_token ?? raw.accessToken, refresh_token: raw.refresh_token ?? raw.refreshToken,
      domain: raw.domain, expires_at: raw.expires_at ?? raw.expiresAt, enterprise_id: raw.enterprise_id ?? raw.enterpriseId,
    });
  }
  return tidy({...clean, type: platform});
}

// 单条记录 → sub2api DataAccount
export function toSub2apiAccount(platform, raw) {
  const name = str(raw.email) || str(raw.username) || str(raw.nickname) || str(raw.display_name) || str(raw.uid) || str(raw.account_id) || `${platform}-account`;
  const access = raw.access_token ?? raw.accessToken;
  const refresh = raw.refresh_token ?? raw.refreshToken;
  const exp = unixSec(raw.expired ?? raw.expires_at ?? raw.expiresAt);
  let credentials;
  if (platform === 'codex') {
    credentials = tidy({access_token: access, refresh_token: refresh, id_token: raw.id_token, chatgpt_account_id: raw.account_id, client_id: raw.client_id, email: raw.email, expires_at: exp});
  } else if (platform === 'kiro') {
    credentials = tidy({accessToken: access, refreshToken: refresh, clientId: raw.clientId ?? raw.client_id, clientSecret: raw.clientSecret ?? raw.client_secret, authMethod: raw.authMethod ?? raw.auth_method, region: raw.region, idcRegion: raw.idcRegion ?? raw.idc_region, profileArn: raw.profileArn ?? raw.profile_arn, email: raw.email, expires_at: exp});
  } else if (platform === 'workbuddy' || platform === 'codebuddy' || platform === 'codebuddy-ai') {
    credentials = tidy({access_token: access, refresh_token: refresh, uid: raw.uid, nickname: raw.nickname || raw.display_name, domain: raw.domain, realm: raw.realm, enterprise_id: raw.enterprise_id ?? raw.enterpriseId, expires_at: exp});
  } else if (platform === 'vertex' && isObject(raw.service_account)) {
    credentials = tidy({service_account: raw.service_account, project_id: raw.project_id, location: raw.location, email: raw.email});
  } else {
    credentials = tidy({access_token: access, refresh_token: refresh, email: raw.email, username: raw.username, account_id: raw.account_id, project_id: raw.project_id, dca_token: raw.dca_token, api_key: raw.api_key, expires_at: exp});
  }
  return {
    name,
    platform: SUB2API_PLATFORM_TO[platform] ?? platform,
    type: platform === 'vertex' ? 'service_account' : 'oauth',
    credentials,
    extra: {},
    concurrency: 10,
    priority: 1,
    rate_multiplier: 1,
    auto_pause_on_expired: true,
  };
}

// 单条记录 → 本机客户端 / 社区工具原生格式
export function toClientRecord(platform, raw) {
  const access = raw.access_token ?? raw.accessToken;
  const refresh = raw.refresh_token ?? raw.refreshToken;
  if (platform === 'codex') {
    return tidy({
      auth_mode: 'chatgpt',
      OPENAI_API_KEY: null,
      email: raw.email,
      tokens: tidy({id_token: raw.id_token, access_token: access, refresh_token: refresh, account_id: raw.account_id}),
      last_refresh: raw.last_refresh ?? new Date().toISOString(),
    });
  }
  if (platform === 'claude') {
    return tidy({
      claudeAiOauth: tidy({accessToken: access, refreshToken: refresh, expiresAt: unixMs(raw.expired ?? raw.expires_at)}),
      oauthAccount: tidy({emailAddress: raw.email, accountUuid: raw.account_uuid, organizationUuid: raw.organization_uuid, organizationName: raw.organization_name}),
    });
  }
  if (platform === 'copilot') {
    return {'github.com': tidy({user: raw.username ?? raw.github_login ?? '', oauth_token: refresh ?? raw.github_access_token ?? access})};
  }
  if (platform === 'xai') {
    return {'https://auth.x.ai': tidy({key: access, access_token: access, refresh_token: refresh, email: raw.email, expires_at: raw.expired ?? raw.expires_at, token_endpoint: raw.token_endpoint ?? 'https://auth.x.ai/oauth2/token'})};
  }
  if (platform === 'antigravity') {
    return tidy({email: raw.email, refresh_token: refresh, access_token: access, project_id: raw.project_id, expired: raw.expired});
  }
  if (platform === 'kiro') {
    return tidy({
      email: raw.email, accessToken: access, refreshToken: refresh,
      expiresAt: raw.expiresAt ?? raw.expires_at,
      authMethod: raw.authMethod ?? raw.auth_method ?? (raw.clientId || raw.client_id ? 'builder-id' : 'social'),
      clientId: raw.clientId ?? raw.client_id, clientSecret: raw.clientSecret ?? raw.client_secret,
      region: raw.region ?? 'us-east-1', authRegion: raw.idcRegion ?? raw.idc_region ?? raw.region,
      profileArn: raw.profileArn ?? raw.profile_arn,
    });
  }
  if (platform === 'cursor') {
    return tidy({email: raw.email, accountId: raw.account_id, accessToken: access, refreshToken: refresh, expiresAt: raw.expires_at ?? raw.expired});
  }
  if (platform === 'workbuddy' || platform === 'codebuddy' || platform === 'codebuddy-ai') {
    return {
      auth: tidy({accessToken: access, refreshToken: refresh, domain: raw.domain, expiresAt: unixSec(raw.expires_at ?? raw.expiresAt)}),
      account: tidy({uid: raw.uid, nickname: raw.nickname || raw.display_name, enterpriseId: raw.enterprise_id ?? raw.enterpriseId}),
    };
  }
  if (platform === 'flow') {
    return tidy({st: raw.st, access_token: access, email: raw.email, project_id: raw.project_id, remark: raw.plan});
  }
  if (platform === 'vertex' && isObject(raw.service_account)) return raw.service_account;
  return toCpaRecord(platform, raw);
}

// 单条记录 → 最核心的一行令牌（用于 tokens 导出）
export function toTokenLine(platform, raw) {
  const access = str(raw.access_token ?? raw.accessToken);
  const refresh = str(raw.refresh_token ?? raw.refreshToken);
  if (platform === 'flow') return str(raw.st ?? raw.session_token) || access;
  if (platform === 'workbuddy' || platform === 'codebuddy' || platform === 'codebuddy-ai') {
    const uid = str(raw.uid);
    return access ? (uid ? `${uid}+${access}` : access) : '';
  }
  if (platform === 'copilot') return refresh || str(raw.github_access_token) || access;
  if (platform === 'antigravity' || platform === 'kiro') return refresh || access;
  if (platform === 'meta') return str(raw.dca_token) || access;
  if (platform === 'codex') return refresh || access;
  if (platform === 'claude') return refresh || access;
  return refresh || access || str(raw.api_key) || str(raw.token);
}

const csvEscape = value => {
  const s = value == null ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const CSV_HEADERS = ['platform', 'email', 'account_id', 'access_token', 'refresh_token', 'id_token', 'expired', 'project_id', 'client_id', 'client_secret', 'region', 'domain', 'uid'];

function toCsvRow(platform, raw) {
  const values = [
    platform,
    raw.email || raw.username || raw.nickname || raw.display_name || '',
    raw.account_id || raw.uid || '',
    raw.access_token ?? raw.accessToken ?? '',
    raw.refresh_token ?? raw.refreshToken ?? raw.st ?? raw.session_token ?? raw.github_access_token ?? '',
    raw.id_token ?? '',
    raw.expired ?? raw.expires_at ?? raw.expiresAt ?? '',
    raw.project_id ?? '',
    raw.client_id ?? raw.clientId ?? '',
    raw.client_secret ?? raw.clientSecret ?? '',
    raw.region ?? raw.idcRegion ?? raw.idc_region ?? '',
    raw.domain ?? '',
    raw.uid ?? '',
  ];
  return values.map(csvEscape).join(',');
}

// 把统一的 [{type, raw, portable}] 列表打包成任意目标格式
export function packageExport({entries, format = 'portable', platform, stamp, now, failed = 0, toDesktop = {}}) {
  const spec = exportFormat(format);
  const tag = platform ?? 'accounts';
  const suffix = spec.id === 'portable' ? '' : `-${spec.id}`;
  const name = `pinkie-${tag}${suffix}-${stamp}.${spec.ext}`;
  const count = entries.length;

  if (spec.id === 'portable') {
    if (platform === 'workbuddy') {
      return {name, format: spec.id, mime: spec.mime, count, failed, data: {format: WB_FORMAT, schemaVersion: 1, exportedAt: new Date(now()).toISOString(), accounts: entries.map(e => e.portable)}};
    }
    if (platform) return {name, format: spec.id, mime: spec.mime, count, failed, data: entries.map(e => e.portable)};
    const platforms = {};
    for (const {type, portable} of entries) {
      const key = toDesktop[type] ?? type;
      const section = platforms[key] ??= {account_count: 0, exported_data: []};
      section.account_count++;
      section.exported_data.push(portable);
    }
    return {
      name, format: spec.id, mime: spec.mime, count, failed,
      data: {schema: BUNDLE, version: 1, exported_at: new Date(now()).toISOString(), summary: {platform_count: Object.keys(platforms).length, account_count: count}, platforms},
    };
  }

  if (spec.id === 'cpa') {
    const list = entries.map(({type, raw}) => toCpaRecord(type, raw));
    return {name, format: spec.id, mime: spec.mime, count, failed, data: list.length === 1 && platform ? list[0] : list};
  }

  if (spec.id === 'sub2api') {
    return {
      name, format: spec.id, mime: spec.mime, count, failed,
      data: {type: 'sub2api-data', version: 1, exported_at: new Date(now()).toISOString(), proxies: [], accounts: entries.map(({type, raw}) => toSub2apiAccount(type, raw))},
    };
  }

  if (spec.id === 'client') {
    const list = entries.map(({type, raw}) => toClientRecord(type, raw));
    return {name, format: spec.id, mime: spec.mime, count, failed, data: list.length === 1 ? list[0] : list};
  }

  if (spec.id === 'jsonl') {
    const text = entries.map(({type, raw}) => JSON.stringify(toCpaRecord(type, raw))).join('\n') + '\n';
    return {name, format: spec.id, mime: spec.mime, count, failed, text, data: text};
  }

  if (spec.id === 'csv') {
    const text = [CSV_HEADERS.join(','), ...entries.map(({type, raw}) => toCsvRow(type, raw))].join('\n') + '\n';
    return {name, format: spec.id, mime: spec.mime, count, failed, text, data: text};
  }

  if (spec.id === 'tokens') {
    const lines = entries.map(({type, raw}) => toTokenLine(type, raw)).filter(Boolean);
    const text = lines.join('\n') + (lines.length ? '\n' : '');
    return {name, format: spec.id, mime: spec.mime, count: lines.length, failed: failed + (count - lines.length), text, data: text};
  }

  throw bad('不支持这个导出格式。');
}
