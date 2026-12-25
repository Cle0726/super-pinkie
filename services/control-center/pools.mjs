// 号池：GPT（CLIProxyAPI 的登录文件）、WorkBuddy（wb-hub 的面板接口）、AWS（桥）。
// 登录凭证只在这里读，绝不出现在返回值和日志里。
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {HttpError, plain} from './relay.mjs';

const GPT_FILE = /^codex-[\w.@-]+\.json$/;
const FRESH = 5 * 60_000;
export const maskName = value => String(value || '').replace(/^([^@]{1,3})[^@]*(@.+)?$/, (_, head, tail) => `${head}***${tail ?? ''}`);
const missing = () => new HttpError(404, 'NOT_FOUND', '没有这个账号。');
const unsupported = () => new HttpError(501, 'NOT_SUPPORTED', '这个号池还不能在这里登录。');
const windowName = seconds => (seconds >= 6 * 86400 ? '每周' : seconds >= 86400 ? `${Math.round(seconds / 86400)} 天` : `${Math.max(1, Math.round((seconds || 18_000) / 3600))} 小时`);

export function gptPool({dir, fetchImpl = globalThis.fetch, now = Date.now}) {
  const cache = new Map();
  const read = async id => {
    const file = `${id}.json`;
    if (!GPT_FILE.test(file)) throw missing();
    try { return JSON.parse(await fs.readFile(path.join(dir, file), 'utf8')); } catch { throw missing(); }
  };
  async function look(id, auth) {
    const base = {checkedAt: now(), plan: null, quota: [], message: '', state: 'ready', resumesAt: null};
    let response, body = null;
    try {
      response = await fetchImpl('https://chatgpt.com/backend-api/wham/usage', {redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: {Authorization: `Bearer ${auth.access_token}`, Accept: 'application/json', ...(auth.account_id ? {'ChatGPT-Account-Id': auth.account_id} : {})}});
      body = await response.json().catch(() => null);
    } catch { return {...base, message: '额度没查到。'}; }
    if (response.status === 401 || response.status === 403) return {...base, state: 'expired', message: '登录已失效，需要重新登录。'};
    if (!response.ok || !body) return {...base, message: '额度没查到。'};
    const limit = body.rate_limit ?? {}, quota = [limit.primary_window, limit.secondary_window].filter(Boolean).map(item => ({
      name: windowName(item.limit_window_seconds), usedPercent: Math.min(100, Math.max(0, Math.round(Number(item.used_percent) || 0))),
      resetsAt: item.reset_at ? item.reset_at * 1000 : item.reset_after_seconds ? now() + item.reset_after_seconds * 1000 : null}));
    const full = quota.filter(item => item.usedPercent >= 100), cooling = limit.limit_reached === true || full.length > 0;
    return {...base, plan: body.plan_type ?? null, quota, ...(cooling ? {state: 'cooling', resumesAt: Math.max(0, ...(full.length ? full : quota).map(item => item.resetsAt ?? 0)) || null} : {})};
  }
  async function one(id, force) {
    const auth = await read(id);
    let seen = cache.get(id);
    if (!auth.disabled && (force || !seen || now() - seen.checkedAt > FRESH)) cache.set(id, seen = await look(id, auth));
    const {plan = null, quota = [], message = '', state = 'ready', resumesAt = null, checkedAt = null} = seen ?? {};
    return {id, name: maskName(auth.email || id), plan, enabled: !auth.disabled, state: auth.disabled ? 'off' : state, quota, resumesAt, checkedAt, message};
  }
  return {
    id: 'gpt', name: 'GPT',
    async list() {
      const files = (await fs.readdir(dir).catch(() => [])).filter(file => GPT_FILE.test(file)).sort();
      return Promise.all(files.map(file => one(file.slice(0, -5))));
    },
    async setEnabled(id, enabled) {
      const auth = await read(id), file = path.join(dir, `${id}.json`), tmp = path.join(dir, `.${id}.${crypto.randomUUID()}.tmp`);
      const {mode} = await fs.stat(file);
      await fs.writeFile(tmp, JSON.stringify({...auth, disabled: !enabled}), {mode: mode & 0o777});
      await fs.rename(tmp, file);
      return one(id);
    },
    refresh: id => one(id, true),
  };
}

// 号池的面板口令放在服务器上（环境变量或文件），由中控台自己登录，掉线自动重登；页面上不再问。
export function workbuddyPool({base, password = async () => '', fetchImpl = globalThis.fetch, now = Date.now}) {
  let session = '', signing = null, refused = {password: '', until: 0};
  async function send(method, route, body) {
    try {
      const response = await fetchImpl(base + route, {method, redirect: 'error', signal: AbortSignal.timeout(30_000), headers: {'X-Panel-Token': session, ...(body ? {'Content-Type': 'application/json'} : {})}, body: body && JSON.stringify(body)});
      return {ok: response.ok, status: response.status, json: await response.json().catch(() => null)};
    } catch { throw new HttpError(503, 'POOL_DOWN', 'WorkBuddy 号池没有回应。'); }
  }
  const stale = () => new HttpError(501, 'NOT_SUPPORTED', '号池还没更新。');
  const wrongKey = () => new HttpError(502, 'POOL_KEY', 'WorkBuddy 号池口令不对。');
  async function signIn() {
    const secret = String(await Promise.resolve(password()).catch(() => '') ?? '').trim();
    if (!secret) throw new HttpError(503, 'POOL_NO_KEY', 'WorkBuddy 号池口令还没放好。');
    // 号池对登录限速；同一个错口令不连着试，换了口令马上试。
    if (secret === refused.password && now() < refused.until) throw wrongKey();
    const {ok, status, json} = await send('POST', '/panel/login', {password: secret});
    if (!ok || !json?.token) { refused = {password: secret, until: now() + (status === 429 ? 60_000 : 5 * 60_000)}; throw wrongKey(); }
    session = json.token;
  }
  const sign = () => (signing ??= signIn().finally(() => { signing = null; }));
  async function call(method, route, body) {
    if (!session) await sign();
    const used = session;
    let reply = await send(method, route, body);
    if (reply.status === 401) {
      if (session === used) session = '';
      if (!session) await sign();
      reply = await send(method, route, body);
      if (reply.status === 401) throw wrongKey();
    }
    return reply;
  }
  // 号池没打补丁时只有一个“上次签到”的时间（容器时区是东八区），成没成不知道。
  const checkinOf = row => {
    const seen = row.checkin, text = typeof row.lastCheckin === 'string' ? Date.parse(`${row.lastCheckin.replace(' ', 'T')}+08:00`) : NaN;
    return {
      auto: typeof row.autoCheckin === 'boolean' ? row.autoCheckin : null,
      at: seen?.at ? Math.round(seen.at * 1000) : Number.isFinite(text) ? text : null,
      ok: seen ? Boolean(seen.ok) : null,
      message: seen && !seen.ok ? plain(seen.msg) : '',
    };
  };
  // 号池给的时间是东八区的字符串
  const stampOf = text => { const at = typeof text === 'string' ? Date.parse(`${text.replace(' ', 'T')}+08:00`) : NaN; return Number.isFinite(at) ? at : null; };
  // 按周期重置的套餐和一次性的积分包分开写
  function windowsOf(credits) {
    if (!(credits?.size > 0)) return [];
    const packs = Array.isArray(credits.packages) ? credits.packages.filter(item => item.size > 0) : [];
    const one = (name, list, extra) => {
      const total = list.reduce((sum, item) => sum + item.size, 0), left = list.reduce((sum, item) => sum + Math.max(0, item.remain), 0);
      return {name, usedPercent: Math.min(100, Math.max(0, Math.round((total - left) / total * 100))), left: Math.round(left), total: Math.round(total), resetsAt: null, ...extra};
    };
    const earliest = (list, key) => { const all = list.map(item => stampOf(item[key])).filter(at => at && at > now()); return all.length ? Math.min(...all) : null; };
    const cyclic = packs.filter(item => item.cycleEnd), other = packs.filter(item => !item.cycleEnd);
    if (!packs.length) return [one('积分', [{size: credits.size, remain: credits.remain ?? credits.size - credits.used}])];
    return [...(cyclic.length ? [one('套餐', cyclic, {resetsAt: earliest(cyclic, 'cycleEnd')})] : []), ...(other.length ? [one(cyclic.length ? '积分包' : '积分', other, {endsAt: earliest(other, 'endsAt')})] : [])];
  }
  // 号池不会自己查额度：超过半小时的在后面一个个补，失败的十分钟后再试。
  const asked = new Map();
  let filling = false;
  function fill(rows) {
    const stale = rows.filter(row => row.enabled && !(now() - (row.credits?.updated_at ?? 0) * 1000 < 30 * 60_000) && !(now() - (asked.get(row.uid) ?? 0) < 10 * 60_000));
    if (filling || !stale.length) return new Set();
    filling = true;
    for (const row of stale) asked.set(row.uid, now());
    void (async () => { for (const row of stale) await call('POST', '/accounts/credits', {uid: row.uid}).catch(() => {}); })().finally(() => { filling = false; });
    return new Set(stale.map(row => row.uid));
  }
  const view = (row, pending) => {
    const credits = row.credits, until = row.cooldownFor ? now() + row.cooldownFor * 1000 : null, dead = row.expiresAt && row.expiresAt * 1000 < now() && !row.hasRefreshToken;
    const quota = windowsOf(credits), empty = quota.length > 0 && quota.every(item => item.usedPercent >= 100);
    return {
      id: row.uid, name: maskName(row.nickname), plan: row.realm === 'cn' ? '国内版' : '国际版', enabled: row.enabled, state: !row.enabled ? 'off' : dead ? 'expired' : row.inCooldown || empty ? 'cooling' : 'ready',
      quota, checking: Boolean(pending?.has(row.uid)),
      resumesAt: empty ? quota.map(item => item.resetsAt).filter(Boolean).sort((a, b) => a - b)[0] ?? null : until, checkedAt: credits?.updated_at ? Math.round(credits.updated_at * 1000) : null, message: row.lastError ? plain(row.lastError) : '', checkin: checkinOf(row),
    };
  };
  async function list() {
    const replies = await Promise.all(['intl', 'cn'].map(realm => call('GET', `/accounts?realm=${realm}`)));
    if (replies.some(reply => !reply.ok || !Array.isArray(reply.json?.accounts))) throw new HttpError(502, 'POOL_DOWN', 'WorkBuddy 号池没有回应。');
    const rows = new Map(replies.flatMap(reply => reply.json.accounts).map(row => [row.uid, row]));
    const all = [...rows.values()], pending = fill(all);
    return all.map(row => view(row, pending));
  }
  const after = async id => (await list()).find(row => row.id === id) ?? Promise.reject(missing());
  return {
    id: 'workbuddy', name: 'WorkBuddy', list,
    async setEnabled(id, enabled) { await after(id); await call('POST', '/accounts/set', {uid: id, enabled}); return after(id); },
    async setAutoCheckin(id, on) {
      // 没打补丁的号池收到这个请求会把账号停用，所以先看它认不认识这个开关。
      if ((await after(id)).checkin.auto === null) throw new HttpError(501, 'NOT_SUPPORTED', '号池还没更新，开关用不了。');
      await call('POST', '/accounts/set', {uid: id, autoCheckin: on});
      return after(id);
    },
    async checkin(id) {
      const {ok, json} = await call('POST', '/accounts/checkin', {uid: id}), result = json?.results?.[0];
      if (ok && Array.isArray(json?.results) && !result) throw missing();
      if (!ok || !result?.ok) throw new HttpError(502, 'CHECKIN_FAILED', `没签成：${plain(result?.error || result?.msg)}`);
    },
    async refresh(id) { await after(id); await call('POST', '/accounts/refresh', {uid: id}); await call('GET', '/accounts/credits'); return after(id); },
    realms: [['cn', '国内版'], ['intl', '国际版']],
    async importRecords(records, overwrite) {
      const {ok, status, json} = await call('POST', '/accounts/import', {accounts: records, overwrite});
      if (status === 404) throw stale();
      if (!ok || !Array.isArray(json?.results)) throw new HttpError(502, 'IMPORT_FAILED', '号池没收下。');
      return json.results;
    },
    async exportRecords(ids) {
      const {ok, status, json} = await call('POST', '/accounts/export', ids ? {uids: ids} : {});
      if (status === 404) throw stale();
      if (!ok || !Array.isArray(json?.accounts)) throw new HttpError(502, 'EXPORT_FAILED', '号池没给出账号。');
      return json.accounts;
    },
    async login(realm) {
      if (realm !== undefined && !['cn', 'intl'].includes(realm)) throw new HttpError(400, 'BAD_REQUEST', 'realm 不对。');
      const {ok, json} = await call('POST', '/accounts/login/start', realm ? {realm} : {}), url = json?.url ?? json?.authUrl ?? json?.auth_url ?? json?.login_url;
      if (!ok || !json?.state || !/^https:\/\//.test(url ?? '')) throw new HttpError(502, 'LOGIN_FAILED', '没能开始登录，请再试一次。');
      return {url, loginId: json.state};
    },
    async loginState(id) {
      const {json} = await call('GET', `/accounts/login/poll?state=${encodeURIComponent(id)}`);
      if (json?.status === 'ok') return {state: 'done', message: ''};
      if (json?.status === 'pending') return {state: 'waiting', message: ''};
      return {state: 'failed', message: json?.status === 'expired' || json?.status === 'unknown' ? '登录超时，请重新开始。' : '登录没有成功，请再试一次。'};
    },
  };
}

// AWS 桥没有管理接口：拿它在中转站里的那条线路试一句话，就知道登录还在不在。
export function awsPool({relay, now = Date.now}) {
  let seen = null;
  const line = async () => (await relay.channels()).find(row => row.models.includes('aws-smart'));
  async function check() {
    const row = await line();
    if (!row) return null;
    const {ok, message} = await relay.testChannel(row.id, 'aws-smart');
    return (seen = {checkedAt: now(), state: ok ? 'ready' : /登录/.test(message) ? 'expired' : 'cooling', message, enabled: row.enabled});
  }
  const view = item => ({id: 'aws', name: 'Amazon Quick', plan: null, enabled: item?.enabled ?? true, state: item?.state ?? 'ready', quota: [], resumesAt: null, checkedAt: item?.checkedAt ?? null, message: item?.message ?? ''});
  return {id: 'aws', name: 'AWS', async list() { if (!seen) await check(); return (await line()) ? [view(seen)] : []; }, async refresh(id) { if (id !== 'aws') throw missing(); return view(await check()); }};
}

export function createPools(list) {
  const get = id => { const pool = list.find(item => item.id === id); if (!pool) throw new HttpError(404, 'NOT_FOUND', '没有这个号池。'); return pool; };
  const ability = (id, name) => { const pool = get(id); if (!pool[name]) throw unsupported(); return pool; };
  return {
    all: () => Promise.all(list.map(async pool => {
      const base = {id: pool.id, name: pool.name, canLogin: Boolean(pool.login), canToggle: Boolean(pool.setEnabled)};
      try { return {...base, accounts: await pool.list()}; }
      catch (error) { return {...base, accounts: [], message: error instanceof HttpError ? error.message : '号池没有回应。'}; }
    })),
    setEnabled: (id, account, enabled) => ability(id, 'setEnabled').setEnabled(account, enabled),
    refresh: (id, account) => get(id).refresh(account),
    login: id => ability(id, 'login').login(),
    loginState: (id, login) => ability(id, 'loginState').loginState(login),
  };
}
