// 平台和账号：和桌面 C.le.控制台 用同一套代理内核（CLIProxyAPI）的管理接口，不直接碰登录文件。
// 登录凭证、钥匙、管理口令都不出这个进程：不进返回值，不进日志。
import crypto from 'node:crypto';
import {HttpError, bad, plain} from './relay.mjs';
import {maskName} from './pools.mjs';
import {createTransfer} from './transfer.mjs';

const FRESH = 5 * 60_000, LOGIN_MS = 15 * 60_000, WIDE = 6;
const hash = (value, size = 16) => crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, size);
const time = value => { const at = typeof value === 'number' ? value * 1000 : Date.parse(value ?? ''); return Number.isFinite(at) && at > 0 ? at : null; };
const missing = what => new HttpError(404, 'NOT_FOUND', `没有这个${what}。`);
const unsupported = () => new HttpError(501, 'NOT_SUPPORTED', '这个平台不支持这个操作。');
const clean = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const percent = value => Math.min(100, Math.max(0, Math.round(Number(value) || 0)));
const windowName = seconds => (seconds >= 27 * 86400 ? '每月' : seconds >= 6 * 86400 ? '每周' : seconds >= 86400 ? `${Math.round(seconds / 86400)} 天` : `${Math.max(1, Math.round((seconds || 18_000) / 3600))} 小时`);

// 能查额度的平台：怎么问、怎么读。令牌由内核代填（$TOKEN$），这里看不到。
const CODEX_QUOTA = {
  ask: row => ({url: 'https://chatgpt.com/backend-api/wham/usage', header: {Authorization: 'Bearer $TOKEN$', Accept: 'application/json', ...(row.id_token?.chatgpt_account_id ? {'ChatGPT-Account-Id': row.id_token.chatgpt_account_id} : {})}}),
  read: (body, now) => {
    const limit = body.rate_limit ?? {};
    return {plan: body.plan_type ?? null, blocked: limit.limit_reached === true, quota: [limit.primary_window, limit.secondary_window].filter(Boolean).map(item => ({
      name: windowName(item.limit_window_seconds), usedPercent: percent(item.used_percent), resetsAt: item.reset_at ? item.reset_at * 1000 : item.reset_after_seconds ? now + item.reset_after_seconds * 1000 : null}))};
  },
};
const CLAUDE_QUOTA = {
  ask: () => ({url: 'https://api.anthropic.com/api/oauth/usage', header: {Authorization: 'Bearer $TOKEN$', Accept: 'application/json', 'anthropic-beta': 'oauth-2025-04-20'}}),
  read: body => ({plan: null, blocked: false, quota: [['5 小时', body.five_hour], ['每周', body.seven_day]].filter(([, item]) => item).map(([name, item]) => ({name, usedPercent: percent(item.utilization), resetsAt: time(item.resets_at)}))}),
};

// Kimi：每个窗口给用量和上限；没有每周上限的套餐另给一个本月比例。国际版账号在另一个域名。
const KIMI_UNIT = {SECOND: 1, MINUTE: 60, HOUR: 3600, DAY: 86400, WEEK: 604800};
const kimiSeconds = item => Number(item.window?.duration ?? item.duration) * (KIMI_UNIT[String(item.window?.timeUnit ?? item.timeUnit ?? 'MINUTE').toUpperCase().replace(/^TIME_UNIT_|S$/g, '')] ?? 60);
const KIMI_QUOTA = {
  dead: [401],
  ask: row => ({url: `https://api.kimi.${/kimi-ai|kimi\.ai/i.test(`${row.provider} ${row.name}`) ? 'ai' : 'com'}/coding/v1/usages`, header: {Authorization: 'Bearer $TOKEN$', Accept: 'application/json'}}),
  read: (body, now) => {
    const row = (name, item) => {
      const limit = Number(item?.limit), used = item?.used != null ? Number(item.used) : limit - Number(item?.remaining), left = Number(item?.reset_in ?? item?.resetIn ?? item?.ttl);
      return limit > 0 && Number.isFinite(used) ? {name, usedPercent: percent(used / limit * 100), resetsAt: time(item.reset_at ?? item.resetAt ?? item.reset_time ?? item.resetTime) ?? (left > 0 ? now + left * 1000 : null)} : null;
    };
    const month = body.usages?.limit_month_total, limits = Array.isArray(body.limits) ? body.limits : [];
    return {plan: null, blocked: false, quota: [...limits.map(item => row(windowName(kimiSeconds(item)), item.detail ?? item)), row('每周', body.usage),
      month?.used_ratio != null ? row('每月', {used: Number(month.used_ratio) * 100, limit: 100, reset_time: month.reset_time}) : null].filter(Boolean)};
  },
};
// Grok：每周用量和每月额度是两个接口。没给用量就不写，不当成 0。
const GROK_HEADER = {Authorization: 'Bearer $TOKEN$', Accept: '*/*', 'x-xai-token-auth': 'xai-grok-cli', 'x-grok-client-version': '1.0.70'};
const cents = value => (value == null ? NaN : Number(typeof value === 'object' ? value.val : value));
const GROK_QUOTA = {
  dead: [401],
  ask: () => ['?format=credits', ''].map(query => ({url: `https://cli-chat-proxy.grok.com/v1/billing${query}`, header: GROK_HEADER})),
  read: body => {
    const c = body.config ?? {}, period = c.currentPeriod ?? c.current_period, used = c.creditUsagePercent ?? c.credit_usage_percent, end = c.billingPeriodEnd ?? c.billing_period_end;
    const limit = cents(c.monthlyLimit ?? c.monthly_limit), spent = cents(c.used), quota = [];
    if (used != null && Number.isFinite(Number(used))) quota.push({name: /monthly/i.test(period?.type ?? '') ? '每月' : '每周', usedPercent: percent(used), resetsAt: time(period?.end ?? end)});
    if (limit > 0 && Number.isFinite(spent)) quota.push({name: '每月', usedPercent: percent(spent / limit * 100), resetsAt: time(end)});
    return {plan: null, blocked: false, quota};
  },
};

// Copilot 的额度要拿 GitHub 令牌问；内核代填的是它自己的短令牌，所以从账号文件取来用一次。
// 令牌只发给 GitHub，不进返回值和日志。免费版没有这种额度，读不到就不写。
const COPILOT_WINDOWS = [['premium_interactions', '高级请求'], ['chat', '对话'], ['completions', '补全']];
const COPILOT_QUOTA = {
  dead: [401],
  secret: file => file?.refresh_token,
  ask: (row, token) => ({url: 'https://api.github.com/copilot_internal/user', header: {Authorization: `token ${token}`, Accept: 'application/json'}}),
  read: body => ({plan: typeof body.copilot_plan === 'string' ? body.copilot_plan : null, blocked: false, quota: COPILOT_WINDOWS.flatMap(([key, name]) => {
    const item = body.quota_snapshots?.[key];
    if (!item || item.unlimited === true || !(Number(item.entitlement) > 0) || !Number.isFinite(Number(item.percent_remaining))) return [];
    return [{name, usedPercent: percent(100 - Number(item.percent_remaining)), resetsAt: time(body.quota_reset_date)}];
  })}),
};

export const PLATFORMS = [
  {id: 'codex', name: 'GPT', login: 'codex-auth-url', flow: 'web', quota: CODEX_QUOTA},
  {id: 'claude', name: 'Claude', login: 'anthropic-auth-url', flow: 'web', quota: CLAUDE_QUOTA},
  {id: 'antigravity', name: 'Antigravity', login: 'antigravity-auth-url', flow: 'web'},
  {id: 'xai', name: 'Grok', login: 'xai-auth-url', flow: 'device', quota: GROK_QUOTA},
  {id: 'kimi', name: 'Kimi', login: 'kimi-auth-url', flow: 'device', quota: KIMI_QUOTA},
  {id: 'meta', name: 'Meta', login: 'meta-auth-url', flow: 'device'},
  {id: 'devin', name: 'Devin', login: 'devin-auth-url', flow: 'web'},
  // Copilot 只在内核的 v8 接口上。
  {id: 'copilot', name: 'Copilot', login: 'oauth/auth-url?provider=copilot', flow: 'device', version: 'v8', quota: COPILOT_QUOTA},
  {id: 'gemini', name: 'Gemini', login: null},
  {id: 'vertex', name: 'Vertex', login: null},
];

// 官方钥匙：内核里每家一张表，一行一把钥匙；没有地址，模型不填就是全部。整家停用 = 每把都排除 *（内核自己的管理页也这么做）。
const MAKERS = [
  {maker: 'claude', id: 'custom-claude', name: 'Claude 官方', route: 'claude-api-key'},
  {maker: 'gemini', id: 'custom-gemini', name: 'Gemini 官方', route: 'gemini-api-key'},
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

export function createPlatforms({core, db, extra = [], now = Date.now, catalog = PLATFORMS}) {
  db.exec(`CREATE TABLE IF NOT EXISTS account_marks (platform TEXT NOT NULL, account TEXT NOT NULL, grp TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (platform, account));`);
  const seen = new Map(), asking = new Set(), logins = new Map();
  const files = async () => (await core('GET', 'auth-files')).files ?? [];
  const typeOf = row => String(row.provider || row.type || '').toLowerCase();
  const idOf = row => hash(row.name);
  const known = id => catalog.find(item => item.id === id) ?? {id, name: id, login: null};
  const legacy = id => extra.find(pool => pool.id === id);

  // ── 自定义兼容平台：内核配置里的一组地址 + 钥匙 + 模型 ──
  const compat = async () => (await core('GET', 'openai-compatibility'))['openai-compatibility'] ?? [];
  const customId = item => `custom-${hash(item.name, 10)}`;
  const isCustom = id => id.startsWith('custom-');
  async function customOf(id) { const list = await compat(), index = list.findIndex(item => customId(item) === id); if (index < 0) throw missing('平台'); return {list, index, item: list[index]}; }
  const customView = item => ({id: customId(item), name: item.name, kind: 'custom', baseUrl: item['base-url'], enabled: !item.disabled, keys: (item['api-key-entries'] ?? []).length, models: (item.models ?? []).map(model => ({name: model.name, alias: model.alias || model.name}))});

  // ── 官方钥匙 ──
  const madeBy = id => MAKERS.find(item => item.id === id);
  const madeRows = async made => (await core('GET', made.route))[made.route] ?? [];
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
  // 已经有这家就把新钥匙加进去，不顶掉原来的。
  async function madeCreate(body) {
    const made = MAKERS.find(item => item.maker === body.maker); if (!made) throw bad('平台不对。');
    const rows = await madeRows(made), {keys, models} = madeBody({keys: body.keys ?? [], models: body.models});
    return madeSave(made, madeRowsOf(rows, {keys: [...new Set([...rows.map(row => row['api-key']), ...keys])], models: models?.length ? models : undefined}));
  }

  // ── 状态 ──
  const quotaKey = (platform, row) => `${platform}:${row.name}`;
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
    const rule = known(platform).quota, key = quotaKey(platform, row);
    if (!rule || asking.has(key)) return;
    asking.add(key);
    try {
      const secret = rule.secret && rule.secret(await core('GET', `auth-files/download?name=${encodeURIComponent(row.name)}`));
      if (rule.secret && !secret) throw new Error('no token');
      const replies = await Promise.all([rule.ask(row, secret)].flat().map(({url, header}) => core('POST', 'api-call', {auth_index: row.auth_index, method: 'GET', url, header}))), at = now();
      if (replies.every(reply => (rule.dead ?? [401, 403]).includes(reply.status_code))) { seen.set(key, {at, quota: [], dead: true}); return; }
      const read = replies.flatMap(reply => { try { const body = reply.status_code === 200 ? JSON.parse(reply.body) : null; return body ? [rule.read(body, at)] : []; } catch { return []; } });
      if (!read.length) { seen.set(key, {...seen.get(key), at, dead: false, message: '额度没查到。'}); return; }
      // 两个接口给了同一个窗口时，留先问到的那个。
      const quota = read.flatMap(item => item.quota).filter((item, i, all) => all.findIndex(other => other.name === item.name) === i);
      seen.set(key, {at, dead: false, message: '', ...read[0], quota});
    } catch { seen.set(key, {...seen.get(key), at: now(), message: '额度没查到。'}); }
    finally { asking.delete(key); }
  }
  // 几百个号不等额度：先把手上的给出去，过期的在后面慢慢补。
  const lookLater = (platform, rows) => { const stale = rows.filter(row => !row.disabled && !(now() - (seen.get(quotaKey(platform, row))?.at ?? 0) < FRESH)); if (known(platform).quota && stale.length) void each(stale, row => look(platform, row)); };
  const marksOf = platform => new Map(db.prepare('SELECT account, grp, tags FROM account_marks WHERE platform = ?').all(platform).map(row => [row.account, row]));
  // 平台额度：还能登录的账号，每个窗口平均用了多少、最早什么时候重置。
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
      try { return {...row, ...tally(await legacyRows(pool))}; }
      catch (error) { return {...row, ...tally([]), message: error instanceof HttpError ? error.message : '没有回应。'}; }
    }));
    let core_ = [], message = '';
    try {
      const [rows, custom, made] = await Promise.all([files(), compat(), madeAll()]), groups = Map.groupBy(rows, typeOf), ids = [...new Set([...catalog.map(item => item.id), ...groups.keys()])];
      core_ = ids.map(id => { const mine = groups.get(id) ?? [], marks = marksOf(id); lookLater(id, mine); return {id, name: known(id).name, kind: 'account', flow: known(id).login ? known(id).flow : null, can: can(id), message: '', ...tally(mine.map(row => account(id, row, marks)))}; });
      core_.push(...[...made, ...custom.map(customView)].map(item => ({...item, flow: null, can: {toggle: true, refresh: false, remove: true, edit: true, models: true}, message: '', ready: item.enabled ? 1 : 0, cooling: 0, expired: 0, off: item.enabled ? 0 : 1, total: 1, windows: []})));
    } catch (error) { message = error instanceof HttpError ? error.message : '平台内核没有回应。'; }
    return {platforms: [...core_, ...await old], message};
  }
  async function accounts(platform) {
    if (legacy(platform)) return legacyRows(legacy(platform));
    const rows = (await files()).filter(row => typeOf(row) === platform), marks = marksOf(platform);
    if (!rows.length && !catalog.some(item => item.id === platform)) throw missing('平台');
    lookLater(platform, rows);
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
    if (body.proxyUrl !== undefined) { const url = clean(body.proxyUrl, 300); if (url && !/^(https?|socks5h?):\/\/[^\s]+$/i.test(url)) throw bad('代理地址不对。'); fields.proxy_url = url; }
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
      if (known(platform).quota) { await look(platform, row); if (seen.get(quotaKey(platform, row))?.dead === false) return; }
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

  // ── 加账号 ──
  async function login(platform, realm) {
    const pool = legacy(platform);
    if (pool) { if (!pool.login) throw unsupported(); const made = await pool.login(realm); return {flow: 'web', userCode: null, ...made}; }
    const item = known(platform);
    if (!item.login) throw unsupported();
    const reply = await core('GET', item.login, undefined, item.version ? {version: item.version} : undefined), url = String(reply.url ?? '');
    if (!/^https:\/\//.test(url) || !reply.state) throw new HttpError(502, 'LOGIN_FAILED', '没能开始登录，请再试一次。');
    for (const [id, row] of logins) if (row.until < now()) logins.delete(id);
    const id = hash(`${reply.state}:${crypto.randomUUID()}`, 32);
    logins.set(id, {platform, state: reply.state, until: now() + LOGIN_MS});
    return {loginId: id, url, userCode: reply.user_code ?? reply.userCode ?? null, flow: item.flow};
  }
  const loginOf = (platform, id) => { const row = logins.get(id); if (!row || row.platform !== platform || row.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。'); return row; };
  async function loginState(platform, id) {
    if (legacy(platform)) { if (!legacy(platform).loginState) throw unsupported(); return legacy(platform).loginState(id); }
    const reply = await core('GET', `get-auth-status?state=${encodeURIComponent(loginOf(platform, id).state)}`);
    if (reply.status === 'wait') return {state: 'waiting', message: ''};
    logins.delete(id);
    return reply.status === 'ok' ? {state: 'done', message: ''} : {state: 'failed', message: /expired|unknown/i.test(reply.error ?? '') ? '登录超时，请重新开始。' : '登录没有成功，请再试一次。'};
  }
  // 登录完浏览器会跳到打不开的 localhost 页面，把那条地址贴回来就行。
  async function loginBack(platform, id, address) {
    if (legacy(platform)) { if (!legacy(platform).loginBack) throw unsupported(); return legacy(platform).loginBack(id, address); }
    const row = loginOf(platform, id); let url; try { url = new URL(String(address).trim()); } catch { throw bad('把登录后浏览器地址栏里的整条地址贴进来。'); }
    if (url.searchParams.get('state') !== row.state || !(url.searchParams.get('code') || url.searchParams.get('error'))) throw bad('这条地址不是这次登录的。');
    await core('POST', 'oauth-callback', {redirect_url: url.href, state: row.state});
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
  // 只给建线路用，绝不返回给页面。
  async function gatewayKey() { const key = (await core('GET', 'api-keys'))['api-keys']?.[0]; if (!key) throw new HttpError(503, 'NO_KEY', '平台内核还没有给中转站的钥匙。'); return key; }
  const nameOf = async id => madeBy(id)?.name ?? (isCustom(id) ? (await customOf(id)).item.name : legacy(id)?.name ?? known(id).name);

  const transfer = createTransfer({core, files, typeOf, idOf, now, nameOf: id => madeBy(id)?.name ?? known(id).name,
    claudeKeys: async () => (await madeRows(MAKERS[0])).map(row => row['api-key']), addClaudeKeys: keys => madeCreate({maker: 'claude', keys})});
  // 老号池和自定义平台没有账号文件可导出
  const exportAccounts = body => { const platform = body.platform === undefined ? undefined : String(body.platform); if (platform && (legacy(platform) || isCustom(platform))) throw unsupported(); return transfer.exportAccounts({platform, ids: body.ids}); };

  return {all, accounts, edit, checkin, refresh, remove, models, login, loginState, loginBack, previewImport: transfer.preview, importFiles: transfer.importFiles, exportAccounts, customCreate, customEdit, customRemove, settings, setSettings, aliases, setAliases, gatewayKey, nameOf, legacy};
}
