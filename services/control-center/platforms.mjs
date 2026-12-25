// 平台和账号：和桌面 C.le.控制台 用同一套代理内核（CLIProxyAPI）的管理接口，不直接碰登录文件。
// 支持全部原生平台、动态发现已装插件、官方插件商店一键装、最新上游额度查询与全流程登录修复。
// 登录凭证、钥匙、管理口令都不出这个进程：不进返回值，不进日志。
import crypto from 'node:crypto';
import {HttpError, bad, plain} from './relay.mjs';
import {maskName} from './pools.mjs';
import {createTransfer, EXPORT_FORMATS} from './transfer.mjs';
import {QUOTA_FETCHERS, fetchGenericPluginQuota} from './quota.mjs';

const FRESH = 5 * 60_000, LOGIN_MS = 15 * 60_000, PLUGIN_TTL = 30_000, WIDE = 6;
const hash = (value, size = 16) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, size);
const time = value => { const at = typeof value === 'number' ? (value > 1e12 ? value : value * 1000) : Date.parse(value ?? ''); return Number.isFinite(at) && at > 0 ? at : null; };
const missing = what => new HttpError(404, 'NOT_FOUND', `没有这个${what}。`);
const unsupported = () => new HttpError(501, 'NOT_SUPPORTED', '这个平台不支持这个操作。');
const clean = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

const XAI_CALLBACK_URL = 'http://127.0.0.1:56121/callback';
const WEBUI_PROVIDERS = new Set(['codex', 'claude', 'anthropic', 'antigravity', 'google-ultra', 'xai', 'devin']);
const PROXY_RE = /^(https?|socks5h?):\/\/[^\s]+$/i;

export const PLATFORMS = [
  {id: 'codex', name: 'GPT', login: 'codex-auth-url', oauthProvider: 'codex', flow: 'web'},
  {id: 'claude', name: 'Claude', login: 'anthropic-auth-url', oauthProvider: 'anthropic', flow: 'web'},
  {id: 'antigravity', name: 'Antigravity', login: 'antigravity-auth-url', oauthProvider: 'antigravity', flow: 'web'},
  {id: 'google-ultra', name: 'Google Ultra', login: 'oauth/auth-url?provider=google-ultra&is_webui=true', oauthProvider: 'google-ultra', flow: 'web', version: 'v8'},
  {id: 'xai', name: 'Grok', login: 'xai-auth-url', oauthProvider: 'xai', flow: 'device'},
  {id: 'kimi', name: 'Kimi', login: 'kimi-auth-url', oauthProvider: 'kimi', flow: 'device', realms: [['cn', '国内版 (kimi.com)'], ['intl', '国际版 (kimi.ai)']]},
  {id: 'meta', name: 'Meta', login: 'meta-auth-url', oauthProvider: 'meta', flow: 'device'},
  {id: 'devin', name: 'Devin', login: 'devin-auth-url', oauthProvider: 'devin', flow: 'web'},
  // Copilot 只在内核的 v8 接口上。
  {id: 'copilot', name: 'Copilot', login: 'oauth/auth-url?provider=copilot', oauthProvider: 'copilot', flow: 'device', version: 'v8'},
  {id: 'gemini', name: 'Gemini', login: null},
  {id: 'vertex', name: 'Vertex', login: null},
];

// 官方钥匙：内核里每家一张表，一行一把钥匙；没有地址，模型不填就是全部。整家停用 = 每把都排除 *。
export const MAKERS = [
  {maker: 'claude', id: 'custom-claude', name: 'Claude 官方', route: 'claude-api-key'},
  {maker: 'gemini', id: 'custom-gemini', name: 'Gemini 官方', route: 'gemini-api-key'},
  {maker: 'codex', id: 'custom-codex', name: 'OpenAI 官方', route: 'codex-api-key'},
  {maker: 'xai', id: 'custom-xai', name: 'xAI 官方', route: 'xai-api-key'},
  {maker: 'vertex', id: 'custom-vertex', name: 'Vertex 官方', route: 'vertex-api-key'},
];

async function each(items, run) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({length: Math.min(WIDE, items.length)}, async () => { while (next < items.length) { const i = next++; out[i] = await run(items[i]); } }));
  return out;
}

export function createCore({base, password, fetchImpl = globalThis.fetch}) {
  return async function call(method, route, body, {raw = false, timeout = 30_000, version = 'v0'} = {}) {
    if (!password) throw new HttpError(503, 'CORE_OFF', '平台内核的管理接口没有打开。');
    let response, json = null;
    try {
      response = await fetchImpl(`${base}/${version}/management/${route}`, {method, redirect: 'error', signal: AbortSignal.timeout(timeout),
        headers: {Authorization: `Bearer ${password}`, ...(body !== undefined ? {'Content-Type': 'application/json'} : {})}, body: body === undefined ? undefined : raw ? body : JSON.stringify(body)});
      json = await response.json().catch(() => null);
    } catch { throw new HttpError(503, 'CORE_DOWN', '平台内核没有回应。'); }
    if (response.status === 401 || response.status === 403) throw new HttpError(503, 'CORE_REFUSED', '平台内核拒绝了管理口令。');
    if (!response.ok) throw new HttpError(response.status === 404 ? 404 : response.status < 500 ? 400 : 502, 'CORE_ERROR', response.status === 404 ? '没有找到，刷新后再试。' : plain(json?.error ?? json?.message));
    return json ?? {};
  };
}

// 解析用户贴回来的 OAuth 回调：兼容完整 URL、# 片段参数、Claude 的 code#state、以及 Grok 页面显示的短 code。
export function parseCallbackInput(platform, rawInput, expectedState) {
  const input = String(rawInput ?? '').trim();
  if (!input) throw bad('把登录后浏览器地址栏里的整条地址贴进来。');
  // 1. Claude console.anthropic.com/oauth/code/callback 常给 <code>#<state>
  if (!/^https?:\/\//i.test(input) && input.includes('#') && !input.includes('?')) {
    const hashAt = input.indexOf('#');
    const left = input.slice(0, hashAt).trim(), right = input.slice(hashAt + 1).trim();
    if (left && right === expectedState && !/\s/.test(left)) {
      return {code: left, state: right, redirect_url: `http://localhost:54545/callback?code=${encodeURIComponent(left)}&state=${encodeURIComponent(right)}`};
    }
    if (left && right && right !== expectedState && !/\s/.test(left) && !/\s/.test(right)) {
      throw bad('这条地址不是这次登录的。');
    }
  }
  // 2. Grok/xAI 有时只在页面展示 code 或 ?code=...
  if (platform === 'xai' && !/^https?:\/\//i.test(input)) {
    const params = /(^|[&#?])(code|state|error)=/i.test(input) ? new URLSearchParams(input.replace(/^[^?#]*[?#]/, '')) : null;
    if (params) {
      const state = (params.get('state') || expectedState || '').trim();
      const code = (params.get('code') || '').trim();
      const error = (params.get('error') || params.get('error_description') || '').trim();
      if (state !== expectedState || (!code && !error)) throw bad('这条地址不是这次登录的。');
      const u = new URL(XAI_CALLBACK_URL);
      u.searchParams.set('state', state);
      if (code) u.searchParams.set('code', code);
      if (error) u.searchParams.set('error', error);
      return {code: code || undefined, error: error || undefined, state, redirect_url: u.href};
    }
    const matched = /\bcode\s*[:=]\s*([^\s&]+)/i.exec(input)?.[1] ?? input;
    if (matched && !/\s/.test(matched) && matched.length >= 4) {
      const u = new URL(XAI_CALLBACK_URL);
      u.searchParams.set('code', matched);
      u.searchParams.set('state', expectedState);
      return {code: matched, state: expectedState, redirect_url: u.href};
    }
  }
  // 3. 标准 http(s) 回调地址（支持 query 或 hash 里的 code/state，以及 ?code=xxx#state）
  let url;
  try { url = new URL(input); } catch { throw bad('把登录后浏览器地址栏里的整条地址贴进来。'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw bad('把登录后浏览器地址栏里的整条地址贴进来。');
  const q = url.searchParams;
  const hashRaw = url.hash ? url.hash.slice(1) : '';
  const h = hashRaw.includes('=') ? new URLSearchParams(hashRaw) : null;
  const rawCode = q.get('code') ?? h?.get('code') ?? '';
  const code = rawCode.includes('#') ? rawCode.split('#')[0] : rawCode;
  const state = q.get('state') ?? h?.get('state') ?? (rawCode.includes('#') ? rawCode.split('#')[1] : (!h && hashRaw === expectedState ? hashRaw : ''));
  const error = q.get('error') ?? q.get('error_description') ?? h?.get('error') ?? '';
  if (state !== expectedState || (!code && !error)) throw bad('这条地址不是这次登录的。');
  const cleanUrl = new URL(url.href);
  cleanUrl.hash = '';
  if (!cleanUrl.searchParams.get('state')) cleanUrl.searchParams.set('state', state);
  if (code && cleanUrl.searchParams.get('code') !== code) cleanUrl.searchParams.set('code', code);
  return {code: code || undefined, error: error || undefined, state, redirect_url: cleanUrl.href};
}

export function createPlatforms({core, db, extra = [], now = Date.now, catalog = PLATFORMS}) {
  db.exec(`CREATE TABLE IF NOT EXISTS account_marks (platform TEXT NOT NULL, account TEXT NOT NULL, grp TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (platform, account));`);
  const seen = new Map(), asking = new Set(), logins = new Map();
  let pluginCache = {at: 0, list: []};

  const files = async () => (await core('GET', 'auth-files')).files ?? [];
  const download = name => core('GET', `auth-files/download?name=${encodeURIComponent(name)}`);
  const typeOf = row => String(row.provider || row.type || '').toLowerCase();
  const idOf = row => hash(row.name);
  const legacy = id => extra.find(pool => pool.id === id);

  // ── 动态发现已安装的 CLIProxyAPI v8 插件（支持 OAuth 登录与统一额度查询）──
  async function installedPlugins(force = false) {
    if (!force && now() - pluginCache.at < PLUGIN_TTL) return pluginCache.list;
    try {
      const reply = await core('GET', 'plugins', undefined, {version: 'v8', timeout: 8000});
      const list = Array.isArray(reply?.plugins) ? reply.plugins : [];
      pluginCache = {at: now(), list};
      return list;
    } catch {
      pluginCache = {at: now(), list: []};
      return [];
    }
  }
  function dynamicCatalog(plugins) {
    const knownIds = new Set(catalog.map(item => item.id));
    const discovered = [];
    for (const plugin of plugins) {
      if (!plugin?.registered || plugin.effective_enabled === false || plugin.enabled === false) continue;
      const providers = Array.isArray(plugin.oauth_providers) && plugin.oauth_providers.length
        ? plugin.oauth_providers
        : plugin.oauth_provider ? [plugin.oauth_provider] : [];
      for (const rawId of providers) {
        const id = clean(rawId, 40).toLowerCase();
        if (!id || knownIds.has(id) || discovered.some(item => item.id === id)) continue;
        const entry = Array.isArray(plugin.oauth_provider_entries) ? plugin.oauth_provider_entries.find(e => String(e?.identifier ?? '').toLowerCase() === id) : null;
        const label = clean(entry?.name || plugin.metadata?.name || plugin.name || id, 40) || id;
        discovered.push({
          id, name: label, pluginId: plugin.id, supportsQuota: Boolean(plugin.supports_quota),
          login: `oauth/auth-url?provider=${encodeURIComponent(id)}`, oauthProvider: id, flow: 'web', version: 'v8', dynamic: true,
        });
      }
    }
    return discovered;
  }
  const quotaPluginIdOf = (platform, row, plugins) => {
    const direct = clean(row?.quota_plugin_id ?? row?.quotaPluginId ?? '', 80);
    if (direct) return direct;
    const match = plugins.find(p => p?.registered && p.supports_quota && (
      String(p.quota_provider ?? '').toLowerCase() === platform
      || String(p.id ?? '').toLowerCase() === platform
      || String(p.oauth_provider ?? '').toLowerCase() === platform
      || (Array.isArray(p.oauth_providers) && p.oauth_providers.some(id => String(id).toLowerCase() === platform))
    ));
    return match?.id ?? null;
  };
  const catalogEntry = (id, plugins = pluginCache.list) => catalog.find(item => item.id === id) ?? dynamicCatalog(plugins).find(item => item.id === id) ?? {id, name: id, login: null};

  // ── 插件商店（CLIProxyAPI v8 内置官方 GitHub 插件源，247+ 开源插件）──
  async function pluginStore({refresh = false} = {}) {
    const [installed, store] = await Promise.all([
      installedPlugins(true),
      core('GET', `plugins/store${refresh ? '?refresh=true' : ''}`, undefined, {version: 'v8', timeout: 25_000}).catch(error => {
        if (error.status === 404) return null;
        throw error;
      }),
    ]);
    if (!store) throw new HttpError(501, 'NOT_SUPPORTED', '当前内核版本还没有插件商店（需要 CLIProxyAPI v8）。');
    const items = (Array.isArray(store.plugins) ? store.plugins : []).map(item => ({
      id: clean(item.id, 80), storeId: clean(item.store_id || item.id, 120),
      sourceId: clean(item.source_id || '', 60), sourceName: clean(item.source_name || '', 60),
      name: clean(item.name || item.id, 80), description: clean(item.description || '', 260),
      author: clean(item.author || '', 60), version: clean(item.version || '', 40),
      license: clean(item.license || '', 40), repository: /^https:\/\/github\.com\//i.test(item.repository ?? item.homepage ?? '') ? (item.repository ?? item.homepage) : '',
      providers: Array.isArray(item.providers) ? item.providers.map(p => clean(p, 40)).filter(Boolean).slice(0, 8) : [],
      tags: Array.isArray(item.tags) ? item.tags.map(tag => clean(tag, 30)).filter(Boolean).slice(0, 6) : [],
      installed: Boolean(item.installed), installedVersion: clean(item.installed_version || '', 40),
      enabled: Boolean(item.enabled), effectiveEnabled: Boolean(item.effective_enabled),
      updateAvailable: Boolean(item.update_available),
    }));
    return {pluginsEnabled: Boolean(store.plugins_enabled), installedCount: installed.length, plugins: items};
  }
  async function installPlugin({id, sourceId, version} = {}) {
    const pluginId = clean(id, 80);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(pluginId)) throw bad('插件编号不对。');
    const body = {};
    if (sourceId) body.source_id = clean(sourceId, 60);
    if (version) body.version = clean(version, 40);
    const reply = await core('POST', `plugins/store/${encodeURIComponent(pluginId)}/install`, body, {version: 'v8', timeout: 60_000});
    pluginCache.at = 0;
    return {id: pluginId, version: clean(reply?.version || version || '', 40), restartRequired: Boolean(reply?.restart_required)};
  }
  async function removePlugin(id) {
    const pluginId = clean(id, 80);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(pluginId)) throw bad('插件编号不对。');
    const reply = await core('DELETE', `plugins/${encodeURIComponent(pluginId)}`, undefined, {version: 'v8', timeout: 30_000});
    pluginCache.at = 0;
    return {id: pluginId, restartRequired: Boolean(reply?.restart_required)};
  }

  // ── 自定义兼容平台：内核配置里的一组地址 + 钥匙 + 模型 ──
  const compat = async () => (await core('GET', 'openai-compatibility'))['openai-compatibility'] ?? [];
  const customId = item => `custom-${hash(item.name, 10)}`;
  const isCustom = id => id.startsWith('custom-');
  async function customOf(id) { const list = await compat(), index = list.findIndex(item => customId(item) === id); if (index < 0) throw missing('平台'); return {list, index, item: list[index]}; }
  const customView = item => ({id: customId(item), name: item.name, kind: 'custom', baseUrl: item['base-url'], enabled: !item.disabled, keys: (item['api-key-entries'] ?? []).length, models: (item.models ?? []).map(model => ({name: model.name, alias: model.alias || model.name}))});

  // ── 官方钥匙（全部 5 家：Claude / Gemini / OpenAI / xAI / Vertex）──
  const madeBy = id => MAKERS.find(item => item.id === id);
  const madeRows = async made => {
    try { return (await core('GET', made.route))[made.route] ?? []; }
    catch (error) { if (error.status === 404) return []; throw error; }
  };
  const isOff = row => (row['excluded-models'] ?? []).includes('*');
  const madeView = (made, rows) => ({id: made.id, name: made.name, kind: 'custom', maker: made.maker, baseUrl: '', enabled: !rows.every(isOff), keys: rows.length, models: (rows.find(row => row.models?.length)?.models ?? []).map(model => ({name: model.name, alias: model.alias || model.name}))});
  const madeAll = async () => (await Promise.all(MAKERS.map(async made => { const rows = await madeRows(made); return rows.length ? madeView(made, rows) : null; }))).filter(Boolean);
  async function madeOf(id) { const made = madeBy(id), rows = await madeRows(made); if (!rows.length) throw missing('平台'); return {made, rows}; }
  async function madeSave(made, rows) { await core('PUT', made.route, rows.map(({'auth-index': _, ...row}) => row)); return madeView(made, rows); }
  function madeRowsOf(rows, {keys, models, enabled}) {
    const old = new Map(rows.map(row => [row['api-key'], row])), shared = {...(rows[0]?.models?.length ? {models: rows[0].models} : {}), ...(rows.length && rows.every(isOff) ? {'excluded-models': ['*']} : {})};
    return (keys ?? [...old.keys()]).map(key => {
      const row = {...(old.get(key) ?? {'api-key': key, ...shared})};
      if (models) row.models = models;
      if (enabled !== undefined) row['excluded-models'] = [...(row['excluded-models'] ?? []).filter(item => item !== '*'), ...(enabled ? [] : ['*'])];
      return row;
    });
  }
  const madeBody = body => ({keys: body.keys === undefined ? undefined : keysOf(body.keys), models: body.models === undefined ? undefined : modelsOf(body.models, 0), enabled: body.enabled === undefined ? undefined : flag(body.enabled)});
  async function madeCreate(body) {
    const made = MAKERS.find(item => item.maker === body.maker); if (!made) throw bad('平台不对。');
    const rows = await madeRows(made), {keys, models} = madeBody({keys: body.keys ?? [], models: body.models});
    return madeSave(made, madeRowsOf(rows, {keys: [...new Set([...rows.map(row => row['api-key']), ...keys])], models: models?.length ? models : undefined}));
  }

  // ── 状态与最新额度引擎 ──
  const quotaKey = (platform, row) => `${platform}:${row.name}`;
  const hasQuotaEngine = (platform, row) => Boolean(QUOTA_FETCHERS[platform] || quotaPluginIdOf(platform, row, pluginCache.list));
  function account(platform, row, marks) {
    const look = seen.get(quotaKey(platform, row)), mark = marks.get(idOf(row)), retry = time(row.next_retry_after), text = String(row.status_message || row.refresh_error?.message || '');
    const full = (look?.quota ?? []).filter(item => item.usedPercent >= 100 && (!item.resetsAt || item.resetsAt > now()));
    const dead = row.requires_sign_in === true || look?.dead || /invalid_grant|sign.?in again|token.*(revoked|expired|invalidated)|unauthori/i.test(text);
    const cooling = full.length > 0 || look?.blocked || row.unavailable === true || (retry ?? 0) > now();
    const state = row.disabled ? 'off' : dead ? 'expired' : cooling ? 'cooling' : 'ready';
    return {
      id: idOf(row), name: maskName(row.email || row.account || row.label || row.name.replace(/\.json$/, '')), plan: look?.plan ?? row.id_token?.plan_type ?? null, enabled: !row.disabled, state,
      quota: look?.quota ?? [], resumesAt: state === 'cooling' ? Math.max(0, retry ?? 0, ...full.map(item => item.resetsAt ?? 0)) || null : null, checkedAt: look?.at ?? null, checking: asking.has(quotaKey(platform, row)),
      message: dead ? '登录已失效，需要重新登录。' : text ? plain(text) : look?.message ?? '', priority: row.priority ?? 0, note: row.note ?? '', group: mark?.grp ?? '', tags: mark ? JSON.parse(mark.tags) : [],
      success: row.success ?? 0, failed: row.failed ?? 0, addedAt: time(row.created_at),
    };
  }
  async function look(platform, row) {
    const fetcher = QUOTA_FETCHERS[platform];
    const pluginId = !fetcher ? quotaPluginIdOf(platform, row, pluginCache.list) : null;
    const key = quotaKey(platform, row);
    if ((!fetcher && !pluginId) || asking.has(key)) return;
    asking.add(key);
    try {
      const at = now();
      const result = fetcher
        ? await fetcher({core, row, download, now: at})
        : await fetchGenericPluginQuota({core, row, pluginId});
      if (!result) { seen.set(key, {...seen.get(key), at, dead: false, message: '额度没查到。'}); return; }
      if (result.dead) { seen.set(key, {at, quota: [], dead: true}); return; }
      seen.set(key, {at, dead: false, message: '', plan: result.plan ?? null, blocked: Boolean(result.blocked), quota: result.quota ?? []});
    } catch { seen.set(key, {...seen.get(key), at: now(), message: '额度没查到。'}); }
    finally { asking.delete(key); }
  }
  // 几百个号不等额度：总览页先采样抽查前一批快速出额度条，进平台详情页再补齐全部。
  const lookLater = (platform, rows, limit = Infinity) => {
    const stale = rows.filter(row => !row.disabled && hasQuotaEngine(platform, row) && !(now() - (seen.get(quotaKey(platform, row))?.at ?? 0) < FRESH)).slice(0, limit);
    if (!stale.length) return null;
    return each(stale, row => look(platform, row));
  };
  const marksOf = platform => new Map(db.prepare('SELECT account, grp, tags FROM account_marks WHERE platform = ?').all(platform).map(row => [row.account, row]));
  function windowsOf(accounts) {
    const by = new Map();
    for (const item of accounts) if (item.enabled && item.state !== 'expired') for (const {name, usedPercent, resetsAt} of item.quota) {
      const row = by.get(name) ?? {name, sum: 0, count: 0, resetsAt: null};
      row.sum += usedPercent; row.count++;
      if (resetsAt && (!row.resetsAt || resetsAt < row.resetsAt)) row.resetsAt = resetsAt;
      by.set(name, row);
    }
    return [...by.values()].map(({sum, count, ...row}) => ({...row, usedPercent: Math.round(sum / count)}));
  }
  const tally = accounts => { const counts = {ready: 0, cooling: 0, expired: 0, off: 0}; for (const item of accounts) counts[item.state]++; const checkinFailed = accounts.filter(item => item.checkin?.ok === false && item.checkin.at > now() - 86_400_000).length;
    return {...counts, total: accounts.length, windows: windowsOf(accounts), ...(checkinFailed ? {checkinFailed} : {})}; };
  const blank = {group: '', tags: [], priority: 0, note: '', success: null, failed: null, addedAt: null, checking: false};
  const legacyRows = async pool => { const marks = marksOf(pool.id); return (await pool.list()).map(row => ({...blank, ...row, group: marks.get(row.id)?.grp ?? '', tags: JSON.parse(marks.get(row.id)?.tags ?? '[]')})); };
  const can = platform => (legacy(platform) ? {toggle: Boolean(legacy(platform).setEnabled), refresh: Boolean(legacy(platform).refresh), remove: Boolean(legacy(platform).remove), edit: false, models: Boolean(legacy(platform).models), ...(legacy(platform).checkin ? {checkin: true} : {}), ...(legacy(platform).importRecords ? {import: true, export: true} : {})} : {toggle: true, refresh: true, remove: true, edit: true, models: true});

  async function all() {
    const old = Promise.all(extra.map(async pool => {
      const row = {id: pool.id, name: pool.name, kind: 'account', flow: pool.login ? pool.flow ?? 'web' : null, ...(pool.selfUse ? {selfUse: true} : {}), ...(pool.realms ? {realms: pool.realms} : {}), can: can(pool.id), message: ''};
      try {
        const list = await legacyRows(pool);
        return {...row, ...tally(list), ...(list.some(a => a.checking) ? {checking: true} : {})};
      } catch (error) { return {...row, ...tally([]), message: error instanceof HttpError ? error.message : '没有回应。'}; }
    }));
    let core_ = [], message = '';
    try {
      const [rows, custom, made, plugins] = await Promise.all([files(), compat(), madeAll(), installedPlugins()]);
      const dyn = dynamicCatalog(plugins);
      const groups = Map.groupBy(rows, typeOf);
      const ids = [...new Set([...catalog.map(item => item.id), ...dyn.map(item => item.id), ...groups.keys()])];
      // 触发后台额度查询并给快响应一个极短窗口（120ms），本地/快上游首屏就能出额度条，慢的标 checking 由前端自动补刷
      const pending = ids.map(id => lookLater(id, groups.get(id) ?? [], 16)).filter(Boolean);
      if (pending.length) await Promise.race([Promise.allSettled(pending), new Promise(r => setTimeout(r, 120))]);
      core_ = ids.map(id => {
        const mine = groups.get(id) ?? [], marks = marksOf(id), meta = catalogEntry(id, plugins);
        const checking = mine.some(row => asking.has(quotaKey(id, row)));
        return {
          id, name: meta.name, kind: 'account', flow: meta.login ? meta.flow : null,
          ...(meta.realms ? {realms: meta.realms} : {}),
          ...(meta.dynamic ? {plugin: true} : {}),
          ...(checking ? {checking: true} : {}),
          can: can(id), message: '', ...tally(mine.map(row => account(id, row, marks))),
        };
      });
      core_.push(...[...made, ...custom.map(customView)].map(item => ({...item, flow: null, can: {toggle: true, refresh: false, remove: true, edit: true, models: true}, message: '', ready: item.enabled ? 1 : 0, cooling: 0, expired: 0, off: item.enabled ? 0 : 1, total: 1, windows: []})));
    } catch (error) { message = error instanceof HttpError ? error.message : '平台内核没有回应。'; }
    return {platforms: [...core_, ...await old], message};
  }
  async function accounts(platform) {
    if (legacy(platform)) return legacyRows(legacy(platform));
    const [allRows, plugins] = await Promise.all([files(), installedPlugins()]);
    const rows = allRows.filter(row => typeOf(row) === platform), marks = marksOf(platform);
    if (!rows.length && !catalog.some(item => item.id === platform) && !dynamicCatalog(plugins).some(item => item.id === platform)) throw missing('平台');
    const pending = lookLater(platform, rows);
    if (pending) await Promise.race([pending, new Promise(r => setTimeout(r, 120))]);
    return rows.map(row => account(platform, row, marks));
  }

  // ── 批量 ──
  const pick = ids => { if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== 'string' || id.length > 200)) throw bad('没有选中账号。'); return [...new Set(ids)]; };
  async function batch(platform, ids, run) {
    const chosen = pick(ids), rows = new Map((await files()).filter(row => typeOf(row) === platform).map(row => [idOf(row), row])), done = [], failed = [];
    await each(chosen, async id => { try { const row = rows.get(id); if (!row) throw missing('账号'); await run(row, id); done.push(id); } catch (error) { failed.push({id, message: error instanceof HttpError ? error.message : '没有成功。'}); } });
    return {done, failed};
  }
  async function batchLegacy(pool, ids, run) {
    const done = [], failed = [];
    for (const id of pick(ids)) try { await run(id); done.push(id); } catch (error) { if (['POOL_KEY', 'POOL_NO_KEY', 'POOL_DOWN'].includes(error.code)) throw error; failed.push({id, message: error instanceof HttpError ? error.message : '没有成功。'}); }
    return {done, failed};
  }
  function mark(platform, id, {group, tags}) {
    const old = db.prepare('SELECT grp, tags FROM account_marks WHERE platform = ? AND account = ?').get(platform, id);
    db.prepare('INSERT OR REPLACE INTO account_marks (platform, account, grp, tags) VALUES (?, ?, ?, ?)').run(platform, id, group ?? old?.grp ?? '', tags ? JSON.stringify(tags) : old?.tags ?? '[]');
  }
  function changeOf(body) {
    const change = {}, fields = {};
    if (body.enabled !== undefined) { if (typeof body.enabled !== 'boolean') throw bad('enabled 不对。'); change.enabled = body.enabled; }
    if (body.group !== undefined) change.group = clean(body.group, 40);
    if (body.tags !== undefined) { if (!Array.isArray(body.tags) || body.tags.length > 20) throw bad('标签不对。'); change.tags = [...new Set(body.tags.map(tag => clean(tag, 20)).filter(Boolean))]; }
    if (body.priority !== undefined) { if (!Number.isInteger(body.priority) || Math.abs(body.priority) > 1000) throw bad('优先级要是 -1000 到 1000 的整数。'); fields.priority = body.priority; }
    if (body.note !== undefined) fields.note = clean(body.note, 200);
    if (body.proxyUrl !== undefined) { const url = clean(body.proxyUrl, 300); if (url && !PROXY_RE.test(url)) throw bad('代理地址不对。'); fields.proxy_url = url; }
    if (body.autoCheckin !== undefined) { if (typeof body.autoCheckin !== 'boolean') throw bad('autoCheckin 不对。'); change.autoCheckin = body.autoCheckin; }
    if (!Object.keys(change).length && !Object.keys(fields).length) throw bad('没有要改的内容。');
    return {change, fields};
  }
  async function edit(platform, body) {
    const {change, fields} = changeOf(body), marks = change.group !== undefined || change.tags !== undefined, pool = legacy(platform);
    if (pool) {
      if (Object.keys(fields).length || (change.enabled !== undefined && !pool.setEnabled)) throw unsupported();
      return batchLegacy(pool, body.ids, async id => { if (change.enabled !== undefined) await pool.setEnabled(id, change.enabled); if (change.autoCheckin !== undefined) await pool.setAutoCheckin(id, change.autoCheckin); if (marks) mark(platform, id, change); });
    }
    if (change.autoCheckin !== undefined) throw unsupported();
    return batch(platform, body.ids, async (row, id) => {
      if (change.enabled !== undefined) await core('PATCH', 'auth-files/status', {name: row.name, auth_index: row.auth_index, disabled: !change.enabled});
      if (Object.keys(fields).length) await core('PATCH', 'auth-files/fields', {name: row.name, ...fields});
      if (marks) mark(platform, id, change);
    });
  }
  async function checkin(platform, ids) {
    const pool = legacy(platform);
    if (!pool?.checkin) throw unsupported();
    return batchLegacy(pool, ids, id => pool.checkin(id));
  }
  async function refresh(platform, ids) {
    const pool = legacy(platform);
    if (pool) { if (!pool.refresh) throw unsupported(); return batchLegacy(pool, ids, id => pool.refresh(id)); }
    return batch(platform, ids, async row => {
      if (hasQuotaEngine(platform, row)) { await look(platform, row); if (seen.get(quotaKey(platform, row))?.dead === false) return; }
      await core('POST', 'auth-files/refresh', {name: row.name, auth_index: row.auth_index}, {timeout: 60_000});
      await look(platform, row);
    });
  }
  async function remove(platform, ids) {
    const pool = legacy(platform);
    if (pool) { if (!pool.remove) throw unsupported(); const done = []; for (const id of [ids].flat()) { await pool.remove(id); done.push(id); } return {done, failed: []}; }
    return batch(platform, ids, async (row, id) => { await core('DELETE', `auth-files?name=${encodeURIComponent(row.name)}`); db.prepare('DELETE FROM account_marks WHERE platform = ? AND account = ?').run(platform, id); seen.delete(quotaKey(platform, row)); });
  }
  async function models(platform, limit = 12) {
    if (madeBy(platform)) {
      const {made, rows} = await madeOf(platform), own = madeView(made, rows).models.map(model => model.alias);
      return own.length ? own : ((await core('GET', `model-definitions/${made.maker}`)).models ?? []).map(model => model.id).filter(Boolean);
    }
    if (isCustom(platform)) return customView((await customOf(platform)).item).models.map(model => model.alias);
    if (legacy(platform)) { if (!legacy(platform).models) throw unsupported(); return legacy(platform).models(); }
    const rows = (await files()).filter(row => typeOf(row) === platform && !row.disabled).slice(0, limit);
    const lists = await each(rows, async row => (await core('GET', `auth-files/models?name=${encodeURIComponent(row.name)}`)).models ?? []);
    return [...new Set(lists.flat().map(model => model.id).filter(Boolean))].sort();
  }

  // ── 加账号（支持代理登录、Kimi 国内/国际、动态流类型、完整回调解析、错误明细与取消会话）──
  async function login(platform, options) {
    const realm = typeof options === 'string' ? options : options?.realm;
    const proxyUrl = typeof options === 'object' && options?.proxyUrl ? clean(options.proxyUrl, 300) : '';
    if (proxyUrl && !PROXY_RE.test(proxyUrl)) throw bad('代理地址要用 http://、https:// 或 socks5:// 开头。');
    const pool = legacy(platform);
    if (pool) { if (!pool.login) throw unsupported(); const made = await pool.login(realm); return {flow: 'web', userCode: null, ...made}; }
    const plugins = await installedPlugins();
    const item = catalogEntry(platform, plugins);
    if (!item.login) throw unsupported();
    // Kimi 支持国内版 (kimi.com) 与国际版 (kimi.ai)
    let route = item.login, provider = item.oauthProvider ?? platform, version = item.version;
    if (platform === 'kimi' && realm === 'intl') { route = 'kimi-ai-auth-url'; provider = 'kimi-ai'; }
    let reply, usedVersion = version ?? 'v0';
    try {
      if (proxyUrl) {
        // 带登录代理走 v8 POST /oauth/auth-url（内核拒绝把 proxy_url 放 query 里）
        const v8Provider = provider === 'anthropic' ? 'claude' : provider;
        reply = await core('POST', 'oauth/auth-url', {provider: v8Provider, proxy_url: proxyUrl, ...(WEBUI_PROVIDERS.has(v8Provider) ? {is_webui: true} : {})}, {version: 'v8'});
        usedVersion = 'v8';
      } else {
        reply = await core('GET', route, undefined, version ? {version} : undefined);
      }
    } catch (err) {
      if (platform === 'google-ultra' && /provider is disabled|client-id/i.test(String(err?.message || ''))) {
        throw new HttpError(400, 'PROVIDER_DISABLED', '当前代理内核未启用 Google Ultra OAuth；如需用 Google 生图/视频或 Gemini，请直接登录「Google Flow」或「Antigravity」。');
      }
      throw err;
    }
    const url = String(reply.url ?? '');
    if (!/^https:\/\//.test(url) || !reply.state) throw new HttpError(502, 'LOGIN_FAILED', '没能开始登录，请再试一次。');
    for (const [id, row] of logins) if (row.until < now()) logins.delete(id);
    const userCode = reply.user_code ?? reply.userCode ?? null;
    const replyFlow = String(reply.flow ?? '').toLowerCase();
    const flow = replyFlow === 'device' || userCode ? 'device' : replyFlow === 'browser' || replyFlow === 'web' ? 'web' : item.flow;
    const id = hash(`${reply.state}:${crypto.randomUUID()}`, 32);
    logins.set(id, {platform, provider, state: reply.state, version: usedVersion, until: now() + LOGIN_MS});
    return {loginId: id, url, userCode, flow};
  }
  const loginOf = (platform, id) => { const row = logins.get(id); if (!row || row.platform !== platform || row.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。'); return row; };
  async function loginState(platform, id) {
    if (legacy(platform)) { if (!legacy(platform).loginState) throw unsupported(); return legacy(platform).loginState(id); }
    const row = loginOf(platform, id);
    const route = row.version === 'v8' ? `oauth/status?state=${encodeURIComponent(row.state)}` : `get-auth-status?state=${encodeURIComponent(row.state)}`;
    const reply = await core('GET', route, undefined, row.version === 'v8' ? {version: 'v8'} : undefined);
    if (reply.status === 'wait') return {state: 'waiting', message: ''};
    logins.delete(id);
    if (reply.status === 'ok') return {state: 'done', message: ''};
    const err = String(reply.error ?? '');
    return {state: 'failed', message: /expired|unknown/i.test(err) ? '登录超时，请重新开始。' : err ? `登录失败：${plain(err)}` : '登录没有成功，请再试一次。'};
  }
  async function loginBack(platform, id, address) {
    if (legacy(platform)) { if (!legacy(platform).loginBack) throw unsupported(); return legacy(platform).loginBack(id, address); }
    const row = loginOf(platform, id);
    const parsed = parseCallbackInput(platform, address, row.state);
    const payload = {provider: row.provider, redirect_url: parsed.redirect_url, state: row.state, ...(parsed.code ? {code: parsed.code} : {}), ...(parsed.error ? {error: parsed.error} : {})};
    if (row.version === 'v8') await core('POST', 'oauth/callback', payload, {version: 'v8'});
    else await core('POST', 'oauth-callback', payload);
    return {ok: true};
  }
  async function loginCancel(platform, id) {
    const pool = legacy(platform);
    if (pool) return pool.loginCancel ? pool.loginCancel(id) : {ok: true};
    const row = logins.get(id);
    if (!row || row.platform !== platform) return {ok: true};
    logins.delete(id);
    const route = row.version === 'v8' ? `oauth/session?state=${encodeURIComponent(row.state)}` : `oauth-session?state=${encodeURIComponent(row.state)}`;
    await core('DELETE', route, undefined, row.version === 'v8' ? {version: 'v8', timeout: 5000} : {timeout: 5000}).catch(() => {});
    return {ok: true};
  }

  // ── 自定义平台 ──
  const flag = value => { if (typeof value !== 'boolean') throw bad('enabled 不对。'); return value; };
  const keysOf = value => { const keys = Array.isArray(value) ? [...new Set(value.map(key => clean(key, 500)).filter(Boolean))] : []; if (!keys.length || keys.length > 500) throw bad('至少要一把钥匙。'); return keys; };
  const modelsOf = (value, least = 1) => {
    if (!Array.isArray(value) || value.length < least || value.length > 300) throw bad('至少要一个模型。');
    return value.map(model => { const name = clean(typeof model === 'string' ? model : model?.name, 120), alias = clean(model?.alias, 120) || name; if (!name || /,/.test(alias)) throw bad('模型名不对。'); return {name, alias}; });
  };
  function customBody(body, old) {
    const next = {...old};
    if (body.name !== undefined || !old) { next.name = clean(body.name, 40); if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u.test(next.name)) throw bad('平台名不对。'); }
    if (body.baseUrl !== undefined || !old) { let url; try { url = new URL(String(body.baseUrl)); } catch { throw bad('地址不对。'); } if (url.protocol !== 'https:' || url.username || url.password) throw bad('地址要用 https 开头。'); next['base-url'] = url.href.replace(/\/$/, ''); }
    if (body.keys !== undefined || !old) { next['api-key-entries'] = keysOf(body.keys).map(key => ({'api-key': key})); }
    if (body.models !== undefined || !old) next.models = modelsOf(body.models);
    if (body.enabled !== undefined) next.disabled = !flag(body.enabled);
    return next;
  }
  async function customCreate(body) {
    if (body.maker !== undefined) return madeCreate(body);
    const item = customBody(body), list = await compat();
    if (list.some(row => row.name === item.name)) throw new HttpError(409, 'NAME_TAKEN', '已经有同名的平台了。');
    await core('PUT', 'openai-compatibility', [...list, item].map(bare));
    return customView(item);
  }
  const bare = ({'auth-index': _, 'api-key-entries': keys, ...item}) => ({...item, 'api-key-entries': (keys ?? []).map(({'auth-index': __, ...key}) => key)});
  async function customEdit(id, body) {
    if (madeBy(id)) { const {made, rows} = await madeOf(id); return madeSave(made, madeRowsOf(rows, madeBody(body))); }
    const {list, index, item} = await customOf(id), next = customBody(body, item);
    if (list.some((row, i) => i !== index && row.name === next.name)) throw new HttpError(409, 'NAME_TAKEN', '已经有同名的平台了。');
    await core('PUT', 'openai-compatibility', list.map((row, i) => bare(i === index ? next : row)));
    return customView(next);
  }
  async function customRemove(id) { if (madeBy(id)) { const {made} = await madeOf(id); await core('PUT', made.route, []); return {name: made.name}; } const {item} = await customOf(id); await core('DELETE', `openai-compatibility?name=${encodeURIComponent(item.name)}`); return {name: item.name}; }

  // ── 设置 ──
  const STRATEGY = {turns: 'round-robin', first: 'fill-first'};
  async function settings() { const {strategy} = await core('GET', 'routing/strategy'); return {strategy: Object.keys(STRATEGY).find(key => STRATEGY[key] === strategy) ?? 'turns'}; }
  async function setSettings(body) { if (!Object.hasOwn(STRATEGY, body.strategy)) throw bad('调度方式不对。'); await core('PUT', 'routing/strategy', {value: STRATEGY[body.strategy]}); return settings(); }
  async function aliases(platform) { if (legacy(platform) || isCustom(platform)) throw unsupported(); return ((await core('GET', 'oauth-model-alias'))['oauth-model-alias']?.[platform] ?? []).map(({name, alias, fork}) => ({name, alias, keep: Boolean(fork)})); }
  async function setAliases(platform, rows) {
    if (legacy(platform) || isCustom(platform)) throw unsupported();
    if (!Array.isArray(rows) || rows.length > 200) throw bad('模型映射不对。');
    const list = rows.map(row => { const name = clean(row?.name, 120), alias = clean(row?.alias, 120); if (!name || !alias || /,/.test(alias)) throw bad('模型映射不对。'); return {name, alias, fork: row.keep !== false}; });
    if (list.length) await core('PATCH', 'oauth-model-alias', {channel: platform, aliases: list});
    else if ((await aliases(platform)).length) await core('DELETE', `oauth-model-alias?channel=${encodeURIComponent(platform)}`);
    return aliases(platform);
  }
  async function gatewayKey() { const key = (await core('GET', 'api-keys'))['api-keys']?.[0]; if (!key) throw new HttpError(503, 'NO_KEY', '平台内核还没有给中转站的钥匙。'); return key; }
  const nameOf = async id => madeBy(id)?.name ?? (isCustom(id) ? (await customOf(id)).item.name : legacy(id)?.name ?? catalogEntry(id).name);

  const transfer = createTransfer({
    core, files, typeOf, idOf, now,
    nameOf: id => madeBy(id)?.name ?? catalogEntry(id).name,
    extraAccepted: async () => new Set(dynamicCatalog(await installedPlugins()).map(item => item.id)),
    claudeKeys: async () => (await madeRows(MAKERS[0])).map(row => row['api-key']),
    addClaudeKeys: keys => madeCreate({maker: 'claude', keys}),
  });
  const collectExport = body => {
    const platform = body.platform === undefined ? undefined : String(body.platform);
    if (platform && (legacy(platform) || isCustom(platform))) throw unsupported();
    return transfer.collectExport({platform, ids: body.ids});
  };
  const exportAccounts = body => {
    const platform = body.platform === undefined ? undefined : String(body.platform);
    if (platform && (legacy(platform) || isCustom(platform))) throw unsupported();
    return transfer.exportAccounts({platform, ids: body.ids, format: body.format ?? 'portable'});
  };

  return {
    all, accounts, edit, checkin, refresh, remove, models,
    login, loginState, loginBack, loginCancel,
    previewImport: transfer.preview, importFiles: transfer.importFiles, collectExport, exportAccounts, exportFormats: () => EXPORT_FORMATS,
    pluginStore, installPlugin, removePlugin,
    customCreate, customEdit, customRemove, settings, setSettings, aliases, setAliases, gatewayKey, nameOf, legacy,
  };
}
