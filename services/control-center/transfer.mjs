// 账号的导入和导出：认出桌面 C.le.控制台、本机客户端、sub2api、内核自己的各种文件，写成内核认的账号文件；导出的文件两边都能再导回来。
// 文件里全是登录信息：只在内存里过一遍，不落盘、不进日志、不进报错；返回给页面的只有平台、打码的名字和结果。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';
import {maskName} from './pools.mjs';

const MAX_FILES = 300, MAX_ACCOUNTS = 500, WIDE = 6;
const BUNDLE = 'cle-console.account-transfer';
// 内核收得下的账号类型
const ACCEPTED = new Set(['codex', 'claude', 'antigravity', 'xai', 'kimi', 'kimi-ai', 'meta', 'devin', 'copilot', 'vertex']);
// 桌面版「账号迁移包」里的平台名 → 这边的
const FROM_DESKTOP = {claude_manager: 'claude', antigravity_ide: 'antigravity', 'github-copilot': 'copilot'};
const TO_DESKTOP = {claude: 'claude_manager', copilot: 'github-copilot'};
const NOT_HERE = '服务器上没有这个平台，请继续在桌面控制台里用。';
const REASONS = {
  gemini: '服务器内核已经不支持 Gemini 登录账号，可以用「添加钥匙」里的 Gemini 官方。',
  workbuddy: 'WorkBuddy 号池不能导入，请在平台里用网页登录。',
};
const NAMES = {gemini: 'Gemini', workbuddy: 'WorkBuddy', cursor: 'Cursor', windsurf: 'Windsurf', kiro: 'Kiro', qoder: 'Qoder', zed: 'Zed', trae: 'Trae', trae_solo: 'Trae SOLO', trae_cn: 'Trae 国内版', trae_solo_cn: 'Trae SOLO 国内版', codebuddy: 'CodeBuddy', codebuddy_cn: 'CodeBuddy 国内版'};
const UNKNOWN = '认不出是哪个平台的账号。';
const PRIVATE = ['account_password', 'accountPassword', 'password', 'two_factor_secret', 'twoFactorSecret', 'phone_number', 'phoneNumber', 'mail_url', 'mailUrl', 'account_note'];
const DESKTOP_ONLY = ['claude_credentials_raw', 'claude_config_raw', 'github_access_token', 'copilot_token', 'copilot_expires_at', 'github_login', 'github_id', 'id', 'created_at', 'last_used'];
const SECRETS = ['access_token', 'refresh_token', 'private_key', 'token', 'api_key'];
const EXPIRED = '1970-01-01T00:00:00Z';
// 账号文件可能是别人给的：里面的代理一律不要，接口地址只认官方的，免得对话和令牌被转去别处。
const URL_FIELDS = ['base_url', 'token_endpoint', 'token_uri', 'auth_uri', 'api_base_url'];
const OFFICIAL = {cursor: ['cursor.com', 'cursor.sh'], codex: ['openai.com', 'chatgpt.com'], claude: ['anthropic.com', 'claude.ai', 'claude.com'], antigravity: ['googleapis.com', 'google.com'], xai: ['x.ai', 'grok.com'], copilot: ['github.com', 'githubcopilot.com'], vertex: ['googleapis.com', 'google.com'], kimi: ['kimi.com', 'moonshot.cn', 'moonshot.ai'], 'kimi-ai': ['kimi.com', 'kimi.ai', 'moonshot.cn', 'moonshot.ai'], meta: ['meta.ai', 'meta.com', 'facebook.com'], devin: ['devin.ai', 'cognition.ai', 'windsurf.com', 'codeium.com']};
const official = (platform, value) => { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.port && OFFICIAL[platform].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`)); } catch { return false; } };
export const foreign = (platform, object, depth = 0) => depth < 4 && Object.entries(object).some(([key, value]) => (isObject(value) ? foreign(platform, value, depth + 1) : URL_FIELDS.includes(key) && value !== '' && value != null && !official(platform, value)));

const hash = (value, size = 16) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, size);
const text = (value, max = 200) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const secret = value => (typeof value === 'string' && value.length > 0 ? value : undefined);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const iso = value => { const at = typeof value === 'number' ? (value > 1e12 ? value : value * 1000) : Date.parse(value ?? ''); return Number.isFinite(at) && at > 0 && at < 1e14 ? new Date(at).toISOString() : undefined; };
const claims = token => { try { const body = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')); return isObject(body) ? body : {}; } catch { return {}; } };
const openai = token => claims(token)['https://api.openai.com/auth'];
const tidy = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ''));
const without = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));

const refuse = (platform, message = REASONS[platform] ?? NOT_HERE) => ({platform, error: message});

// 一份账号整理成内核的账号文件。
function record(platform, source) {
  const data = {...without(source, [...PRIVATE, ...DESKTOP_ONLY, 'proxy_url']), type: platform};
  if (foreign(platform, data)) return {platform, error: '文件里的接口地址不是官方的，没有收。'};
  for (const key of [...SECRETS, 'id_token']) if (data[key] !== undefined && !secret(data[key])) delete data[key];
  if (!SECRETS.some(key => data[key]) && !isObject(data.service_account)) return {platform, error: '文件里没有登录信息。'};
  if (platform === 'codex') {
    const auth = openai(data.id_token) ?? openai(data.access_token) ?? {};
    data.account_id = text(data.account_id) || text(auth.chatgpt_account_id) || undefined;
    data.email = text(data.email) || text(claims(data.id_token).email) || undefined;
  }
  // 只给了长期令牌的：标成已过期，让内核马上换新的
  const stale = ['codex', 'claude', 'antigravity', 'copilot', 'xai'].includes(platform) && data.refresh_token && (!data.access_token || (platform === 'copilot' && !data.base_url));
  if (stale) data.expired = EXPIRED;
  if (platform === 'copilot') data.auth_kind = 'oauth';
  const email = text(data.email), login = platform === 'copilot' ? text(data.username) : '';
  return {platform, data: tidy(data), email: email || undefined, login: login || undefined, owner: email || login, refresh: Boolean(stale)};
}

function claudeKey(source) {
  const base = text(source.api_base_url || source.base_url, 300);
  if (base && !/^https:\/\/api\.anthropic\.com(\/v1)?\/?$/.test(base)) return refuse('custom-claude', '第三方地址的钥匙请用「添加钥匙 → 兼容接口」。');
  const key = text(source.api_key, 500);
  return key ? {platform: 'custom-claude', key, owner: text(source.email).includes('@') ? text(source.email) : ''} : refuse('custom-claude', '文件里没有钥匙。');
}

function claudeSnapshot(value) {
  const oauth = (value.claude_credentials_raw ?? value).claudeAiOauth ?? {}, profile = (value.claude_config_raw ?? value).oauthAccount ?? {};
  return record('claude', tidy({
    access_token: oauth.accessToken, refresh_token: oauth.refreshToken, expired: iso(oauth.expiresAt),
    email: text(value.email).includes('@') ? value.email : profile.emailAddress,
    account_uuid: value.account_uuid ?? profile.accountUuid, organization_uuid: value.organization_uuid ?? profile.organizationUuid, organization_name: value.organization_name ?? profile.organizationName,
  }));
}

function sub2api(value) {
  return (Array.isArray(value.accounts) ? value.accounts : []).map(item => {
    const platform = {openai: 'codex', anthropic: 'claude', antigravity: 'antigravity', xai: 'xai', grok: 'xai'}[item?.platform], keys = item?.credentials;
    if (!platform) return refuse(text(item?.platform, 30) || null);
    if (!isObject(keys)) return refuse(platform, '文件里没有登录信息。');
    if (keys.auth_mode === 'agentIdentity') return refuse(platform, 'Agent Identity 账号服务器内核用不了。');
    if (keys.api_key && !keys.access_token && !keys.refresh_token) return platform === 'claude' ? claudeKey(keys) : refuse(platform, 'API 钥匙请用「添加钥匙」。');
    return record(platform, tidy({...without(keys, ['expires_at', 'chatgpt_account_id', 'api_key']), account_id: keys.chatgpt_account_id, expired: iso(keys.expires_at), email: keys.email ?? (text(item.name).includes('@') ? item.name : undefined)}));
  });
}

function walk(value, hint, depth = 0) {
  if (depth > 4) return [refuse(null, '文件层数太多。')];
  if (Array.isArray(value)) return value.length > MAX_ACCOUNTS ? Array(MAX_ACCOUNTS + 1).fill(refuse(null, UNKNOWN)) : value.flatMap(item => walk(item, hint, depth + 1));
  if (!isObject(value)) return [refuse(hint ?? null, UNKNOWN)];
  if (hint && !ACCEPTED.has(hint)) return [refuse(hint)];
  if (value.schema === BUNDLE) {
    if (value.version !== 1 || !isObject(value.platforms)) return [refuse(null, '账号迁移包的版本不对。')];
    return Object.entries(value.platforms).flatMap(([id, section]) => {
      const list = isObject(section) && 'exported_data' in section ? section.exported_data : section;
      return list == null || (Array.isArray(list) && !list.length) ? [] : walk(list, FROM_DESKTOP[id] ?? text(id, 30), depth + 1);
    });
  }
  if (value.format === 'cle-workbuddy-accounts') return (Array.isArray(value.accounts) ? value.accounts : [{}]).map(() => refuse('workbuddy'));
  if (value.type === 'sub2api-data') return sub2api(value);
  // ~/.grok/auth.json 和 Copilot 的 apps.json / hosts.json：键是登录来源
  const registry = Object.entries(value).filter(([key, item]) => key.startsWith('https://auth.x.ai') && isObject(item));
  if (registry.length) return registry.map(([, item]) => record('xai', tidy({...without(item, ['key']), access_token: item.access_token ?? item.key, expired: iso(item.expires_at), email: item.email, token_endpoint: item.token_endpoint ?? 'https://auth.x.ai/oauth2/token', auth_kind: 'oauth'})));
  const hosts = Object.entries(value).filter(([key, item]) => key.startsWith('github.com') && secret(item?.oauth_token));
  if (hosts.length) return hosts.map(([, item]) => record('copilot', tidy({refresh_token: item.oauth_token, username: item.user})));
  if (value.type === 'service_account') return [record('vertex', tidy({service_account: value, project_id: value.project_id, email: value.client_email, location: 'us-central1'}))];
  if (value.auth_mode === 'agentIdentity' || value.agent_identity) return [refuse('codex', 'Agent Identity 账号服务器内核用不了。')];
  if (/^desktop_?o?_?auth$/i.test(value.auth_mode ?? '')) return [refuse('claude', '桌面版登录态搬不走，请在这里重新登录。')];
  if (/^desktop_?gateway$/i.test(value.auth_mode ?? '')) return [refuse('claude', '第三方网关请用「添加钥匙 → 兼容接口」。')];

  const type = text(value.type, 30).toLowerCase() === 'github-copilot' ? 'copilot' : text(value.type, 30).toLowerCase();
  if (ACCEPTED.has(type) && !isObject(value.tokens)) return [record(type, value)];
  if (type === 'gemini' || type === 'gemini-cli') return [refuse('gemini')];
  if (value.claude_credentials_raw || value.claudeAiOauth) return [claudeSnapshot(value)];
  if (isObject(value.tokens)) return [record('codex', tidy({...value.tokens, account_id: value.tokens.account_id ?? value.account_id, email: value.email, last_refresh: iso(value.last_refresh ?? value.token_updated_at)}))];
  if (secret(value.OPENAI_API_KEY) || secret(value.openai_api_key)) return [refuse('codex', 'API 钥匙请用「添加钥匙 → 兼容接口」。')];
  if (value.auth_mode === 'api_key' || value.auth_mode === 'apikey') return [hint === 'claude' || secret(value.api_key)?.startsWith('sk-ant-') ? claudeKey(value) : refuse(hint ?? null, 'API 钥匙请用「添加钥匙」。')];
  if (secret(value.github_access_token)) return [record('copilot', tidy({refresh_token: value.github_access_token, access_token: value.copilot_token, username: value.github_login, account_id: value.github_id === undefined ? undefined : String(value.github_id)}))];
  if (value.selected_auth_type || value.gemini_auth_raw || (value.expiry_date && value.scope)) return [refuse('gemini')];
  if (isObject(value.token) && value.token.refresh_token) return [record('antigravity', tidy({refresh_token: value.token.refresh_token, access_token: value.token.access_token, email: value.email, project_id: value.token.project_id, expired: iso(value.token.expiry_timestamp)}))];
  if (Array.isArray(value.accounts)) return walk(value.accounts, hint, depth + 1);
  if (hint) return [record(hint, value)];
  if (openai(value.id_token) || openai(value.access_token)) return [record('codex', value)];
  if (secret(value.refresh_token)?.startsWith('1//')) return [record('antigravity', value)];
  return [refuse(null, type && /^[a-z][a-z0-9_-]*$/.test(type) ? NOT_HERE : UNKNOWN)];
}

// 一行一个令牌
function line(value) {
  if (value.startsWith('{') || value.startsWith('[')) { try { return walk(JSON.parse(value)); } catch { return [refuse(null, '不是 JSON 文件。')]; } }
  if (value.includes('----')) return [refuse(null, '带密码的账号行不收，只贴令牌。')];
  if (/\s/.test(value) || value.length < 8) return [refuse(null, '不是 JSON 文件。')];
  if (value.startsWith('1//')) return [record('antigravity', {refresh_token: value})];
  if (/^(gh[ou]_|github_pat_)/.test(value)) return [record('copilot', {refresh_token: value})];
  if (value.startsWith('sk-ant-oat')) return [record('claude', {access_token: value})];
  if (value.startsWith('sk-ant-')) return [claudeKey({api_key: value})];
  if (/^rt[_.]/.test(value)) return [record('codex', {refresh_token: value})];
  if (openai(value)) return [record('codex', {access_token: value})];
  return [refuse(null, UNKNOWN)];
}

export function recognise(files) {
  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) throw bad(`一次导入 1 到 ${MAX_FILES} 个账号文件。`);
  const out = [];
  for (const file of files) {
    const shown = text(file?.name, 80) || '未命名', raw = String(file?.content ?? '').replace(/^\uFEFF/, '').trim();
    let found;
    try { found = walk(JSON.parse(raw)); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; const lines = raw.split(/\r?\n/).map(item => item.trim()).filter(Boolean); found = lines.length ? lines.slice(0, MAX_ACCOUNTS + 1).flatMap(line) : [refuse(null, '文件是空的。')]; }
    for (const item of found) out.push({...item, file: shown});
    if (out.length > MAX_ACCOUNTS) throw bad(`一次最多导入 ${MAX_ACCOUNTS} 个账号。`);
  }
  if (!out.length) throw bad('文件里没有账号。');
  return out;
}

// 覆盖时，原来在服务器上调过的设置留着
const KEPT = ['priority', 'note', 'proxy_url', 'prefix', 'disabled'];

export function createTransfer({core, files, typeOf, idOf, claudeKeys, addClaudeKeys, nameOf, now}) {
  async function each(items, run) {
    let next = 0;
    await Promise.all(Array.from({length: Math.min(WIDE, items.length)}, async () => { while (next < items.length) await run(items[next++]); }));
  }
  const download = name => core('GET', `auth-files/download?name=${encodeURIComponent(name)}`);
  const lower = value => String(value ?? '').toLowerCase();

  // 认出每一份，并对上已经在里面的账号。
  async function plan(list) {
    const items = recognise(list), rows = await files(), keys = items.some(item => item.key) ? new Set(await claudeKeys()) : new Set(), taken = new Set(), tokens = new Map();
    const tokensOf = platform => {
      if (!tokens.has(platform)) tokens.set(platform, (async () => { const known = new Map(); await each(rows.filter(row => typeOf(row) === platform), async row => { const file = await download(row.name).catch(() => null); if (file?.refresh_token) known.set(file.refresh_token, row); }); return known; })());
      return tokens.get(platform);
    };
    for (const item of items) {
      if (item.error) { item.state = 'bad'; continue; }
      if (item.key) { item.state = keys.has(item.key) || taken.has(item.key) ? 'exists' : 'new'; taken.add(item.key); continue; }
      const identity = item.email || item.login || hash(item.data.refresh_token || item.data.access_token || JSON.stringify(item.data), 12);
      item.name = `${item.platform}-${identity.replace(/[^\w.@+-]/g, '_')}.json`;
      const same = rows.filter(row => typeOf(row) === item.platform);
      item.row = same.find(row => row.name === item.name)
        ?? same.find(row => item.email && lower(row.email) === lower(item.email) && (!item.data.account_id || !row.id_token?.chatgpt_account_id || row.id_token.chatgpt_account_id === item.data.account_id))
        ?? same.find(row => item.login && [row.account, row.label, row.email].some(value => lower(value) === lower(item.login)))
        ?? (!item.email && item.data.refresh_token ? (await tokensOf(item.platform)).get(item.data.refresh_token) : undefined);
      if (item.row) item.name = item.row.name;
      // 同一个邮箱不同工作区：名字撞了就加上工作区
      else if (taken.has(item.name) && item.data.account_id && !taken.has(`${item.platform}:${identity}:${item.data.account_id}`)) item.name = item.name.replace(/\.json$/, `-${hash(item.data.account_id, 6)}.json`);
      item.state = item.row || taken.has(item.name) ? 'exists' : 'new';
      item.repeated = taken.has(item.name);
      taken.add(item.name).add(`${item.platform}:${identity}:${item.data.account_id}`);
    }
    return items;
  }
  const shown = item => (item.error ? maskName(item.file) : item.owner ? maskName(item.owner) : item.key ? 'API 钥匙' : '令牌账号');

  async function preview(list) {
    return {items: (await plan(list)).map(item => ({platform: item.platform ?? null, platformName: item.platform ? NAMES[item.platform] ?? nameOf(item.platform) : '', name: shown(item), file: item.file, state: item.state, message: item.error ?? (item.repeated ? '文件里重复了。' : '')}))};
  }

  async function importFiles(list, {overwrite = false} = {}) {
    const added = [], skipped = [], failed = [], write = [], keys = [];
    for (const item of await plan(list)) {
      const about = {platform: item.platform, name: shown(item)};
      if (item.error) failed.push({name: about.name, file: item.file, message: item.error});
      else if (item.repeated || (item.state === 'exists' && (!overwrite || item.key))) skipped.push(about);
      else (item.key ? keys : write).push({item, about});
    }
    if (keys.length) {
      try { await addClaudeKeys(keys.map(({item}) => item.key)); for (const {about} of keys) added.push({id: null, ...about}); }
      catch (error) { for (const {item, about} of keys) failed.push({name: about.name, file: item.file, message: error instanceof HttpError ? error.message : '没有导入。'}); }
    }
    const fresh = [];
    await each(write, async ({item, about}) => {
      try {
        let data = item.data;
        if (item.row) {
          const old = await download(item.name);
          data = {...tidy(Object.fromEntries(KEPT.map(key => [key, old?.[key]]))), ...data};
        }
        await core('POST', `auth-files?name=${encodeURIComponent(item.name)}`, JSON.stringify(data), {raw: true});
        const done = {id: idOf({name: item.name}), ...about, ...(item.row ? {updated: true} : {})};
        added.push(done);
        if (item.refresh) fresh.push({name: item.name, done});
      } catch (error) { failed.push({name: about.name, file: item.file, message: error instanceof HttpError ? error.message : '没有导入。'}); }
    });
    if (fresh.length) {
      const rows = new Map((await files()).map(row => [row.name, row]));
      await each(fresh, async ({name, done}) => {
        try { await core('POST', 'auth-files/refresh', {name, auth_index: rows.get(name)?.auth_index}, {timeout: 60_000}); }
        catch { done.message = '已导入，但令牌没换成功，请点刷新看看。'; }
      });
    }
    return {added, skipped, failed};
  }

  // 导出的单条记录：内核的字段原样带上，再补上桌面版认的字段。
  function portable(platform, file, row) {
    const data = {...without(file, ['proxy_url']), type: platform === 'copilot' ? 'copilot' : file.type ?? platform};
    if (platform === 'claude') {
      data.claude_credentials_raw = {claudeAiOauth: tidy({accessToken: file.access_token, refreshToken: file.refresh_token, expiresAt: Date.parse(file.expired ?? '') || undefined})};
      data.claude_config_raw = {oauthAccount: tidy({emailAddress: file.email, accountUuid: file.account_uuid, organizationUuid: file.organization_uuid, organizationName: file.organization_name})};
    }
    if (platform === 'copilot') {
      const at = Math.floor((Date.parse(row.created_at ?? '') || now()) / 1000);
      Object.assign(data, {id: idOf(row), github_login: file.username ?? '', github_id: Number(file.account_id) || 0, github_access_token: file.refresh_token ?? '', copilot_token: file.access_token ?? '', created_at: at, last_used: at});
    }
    return data;
  }

  // platform 不给 = 全部；ids 只在给了 platform 时有用。
  async function exportAccounts({platform, ids} = {}) {
    if (ids !== undefined && (!platform || !Array.isArray(ids) || !ids.length || ids.length > MAX_ACCOUNTS || ids.some(id => typeof id !== 'string'))) throw bad('没有选中账号。');
    const rows = (await files()).filter(row => (platform ? typeOf(row) === platform : ACCEPTED.has(typeOf(row))) && (!ids || ids.includes(idOf(row))));
    if (!rows.length) throw new HttpError(404, 'NOT_FOUND', '没有可导出的账号。');
    const out = new Map();
    let failed = 0;
    await each(rows, async row => {
      try { const type = typeOf(row), file = await download(row.name); out.set(row.name, {type, data: portable(type, file, row)}); }
      catch { failed++; }
    });
    const list = rows.flatMap(row => out.get(row.name) ?? []);
    if (!list.length) throw new HttpError(502, 'EXPORT_FAILED', '账号文件没读出来。');
    const stamp = new Date(now()).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
    const name = `pinkie-${platform ?? 'accounts'}-${stamp}.json`;
    if (platform) return {name, count: list.length, failed, data: list.map(item => item.data)};
    const platforms = {};
    for (const {type, data} of list) {
      const section = platforms[TO_DESKTOP[type] ?? type] ??= {account_count: 0, exported_data: []};
      section.account_count++; section.exported_data.push(data);
    }
    return {name, count: list.length, failed, data: {schema: BUNDLE, version: 1, exported_at: new Date(now()).toISOString(), summary: {platform_count: Object.keys(platforms).length, account_count: list.length}, platforms}};
  }

  return {preview, importFiles, exportAccounts};
}
