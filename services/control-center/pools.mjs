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

export function workbuddyPool({base, fetchImpl = globalThis.fetch, now = Date.now}) {
  let session = '';
  async function call(method, route, body) {
    let response, json = null;
    try {
      response = await fetchImpl(base + route, {method, redirect: 'error', signal: AbortSignal.timeout(30_000), headers: {'X-Panel-Token': session, ...(body ? {'Content-Type': 'application/json'} : {})}, body: body && JSON.stringify(body)});
      json = await response.json().catch(() => null);
    } catch { throw new HttpError(503, 'POOL_DOWN', 'WorkBuddy 号池没有回应。'); }
    if (response.status === 401 && route !== '/panel/login') { session = ''; throw new HttpError(409, 'POOL_LOCKED', '先输入 WorkBuddy 号池的面板密码。'); }
    return {ok: response.ok, status: response.status, json};
  }
  const view = row => {
    const credits = row.credits, until = row.cooldownFor ? now() + row.cooldownFor * 1000 : null, dead = row.expiresAt && row.expiresAt * 1000 < now() && !row.hasRefreshToken;
    return {
      id: row.uid, name: maskName(row.nickname), plan: row.realm === 'cn' ? '国内版' : '国际版', enabled: row.enabled, state: !row.enabled ? 'off' : dead ? 'expired' : row.inCooldown ? 'cooling' : 'ready',
      quota: credits?.size > 0 ? [{name: '积分', usedPercent: Math.min(100, Math.round(credits.used / credits.size * 100)), resetsAt: null}] : [],
      resumesAt: until, checkedAt: credits?.updated_at ? Math.round(credits.updated_at * 1000) : null, message: row.lastError ? plain(row.lastError) : '',
    };
  };
  async function list() {
    const [intl, cn] = await Promise.all(['intl', 'cn'].map(realm => call('GET', `/accounts?realm=${realm}`)));
    const rows = new Map([...(intl.json?.accounts ?? []), ...(cn.json?.accounts ?? [])].map(row => [row.uid, row]));
    return [...rows.values()].map(view);
  }
  const after = async id => (await list()).find(row => row.id === id) ?? Promise.reject(missing());
  return {
    id: 'workbuddy', name: 'WorkBuddy', list,
    async unlock(password) {
      const {ok, status, json} = await call('POST', '/panel/login', {password});
      if (!ok || !json?.token) throw new HttpError(status === 429 ? 429 : 403, 'BAD_PASSWORD', status === 429 ? '尝试太频繁，请稍后再试。' : '面板密码不对。');
      session = json.token;
    },
    async setEnabled(id, enabled) { await after(id); await call('POST', '/accounts/set', {uid: id, enabled}); return after(id); },
    async refresh(id) { await after(id); await call('POST', '/accounts/refresh', {uid: id}); await call('GET', '/accounts/credits'); return after(id); },
    async login() {
      const {ok, json} = await call('POST', '/accounts/login/start', {}), url = json?.url ?? json?.authUrl ?? json?.auth_url ?? json?.login_url;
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
      try { return {...base, locked: false, accounts: await pool.list()}; }
      catch (error) { return {...base, locked: error.code === 'POOL_LOCKED', accounts: [], message: error instanceof HttpError ? error.message : '号池没有回应。'}; }
    })),
    unlock: (id, password) => ability(id, 'unlock').unlock(password),
    setEnabled: (id, account, enabled) => ability(id, 'setEnabled').setEnabled(account, enabled),
    refresh: (id, account) => get(id).refresh(account),
    login: id => ability(id, 'login').login(),
    loginState: (id, login) => ability(id, 'loginState').loginState(login),
  };
}
