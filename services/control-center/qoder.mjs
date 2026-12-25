// Qoder：官方访问令牌 + services/qoder-proxy 那个容器。只有一枚令牌，写进和它共用的文件；不回显、不进日志。
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {HttpError, bad} from './relay.mjs';

const PAGE = 'https://qoder.com/account/integrations', ID = 'qoder', LOGIN_MS = 15 * 60_000;

export function qoderPool({file, base, key, fetchImpl = globalThis.fetch, now = Date.now}) {
  const logins = new Map();
  let last = null;
  const down = () => new HttpError(503, 'QODER_DOWN', 'Qoder 没有回应。');
  const has = () => fs.access(file).then(() => true, () => false);
  const only = id => { if (id !== ID) throw new HttpError(404, 'NOT_FOUND', '没有这个账号。'); };
  const loginOf = id => { const row = logins.get(id); if (!row || row.until < now()) throw new HttpError(410, 'LOGIN_GONE', '登录超时，请重新开始。'); return row; };
  const view = () => ({id: ID, name: 'Qoder 令牌', plan: null, enabled: true, state: last?.state ?? 'ready', quota: [], resumesAt: null, checkedAt: last?.at ?? null, message: last?.message ?? '还没试过'});
  async function ask(route, body, timeout = 10_000) {
    try { return await fetchImpl(`${base}/v1/${route}`, {method: body ? 'POST' : 'GET', headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'}, ...(body ? {body: JSON.stringify(body)} : {}), signal: AbortSignal.timeout(timeout)}); }
    catch { throw down(); }
  }
  return {
    id: ID, name: 'Qoder', flow: 'token', selfUse: true, gateway: base, key,
    async list() { return (await has()) ? [view()] : []; },
    async login() {
      for (const [id, row] of logins) if (row.until < now()) logins.delete(id);
      const loginId = crypto.randomBytes(16).toString('hex');
      logins.set(loginId, {until: now() + LOGIN_MS, done: false});
      return {loginId, url: PAGE, flow: 'token'};
    },
    async loginState(id) { return {state: loginOf(id).done ? 'done' : 'waiting', message: ''}; },
    async loginBack(id, value) {
      const row = loginOf(id), token = String(value ?? '').trim();
      if (!/^[\w.~+/=-]{16,2000}$/.test(token)) throw bad('这不像 Qoder 的访问令牌。');
      await fs.writeFile(`${file}.new`, token, {mode: 0o644});
      await fs.rename(`${file}.new`, file);
      last = null; row.done = true;
      return {ok: true};
    },
    // 真问一句（会用掉一点额度），只在点「刷新」时做。
    async refresh(id) {
      only(id);
      const res = await ask('chat/completions', {model: 'auto', messages: [{role: 'user', content: 'hi'}]}, 90_000);
      const said = res.ok && Boolean((await res.json().catch(() => null))?.choices?.[0]?.message?.content);
      last = {at: now(), state: said ? 'ready' : 'expired', message: said ? '' : '没有回答，令牌可能失效了。'};
      return view();
    },
    async remove(id) { only(id); await fs.rm(file, {force: true}); last = null; },
    async models() {
      const res = await ask('models');
      if (!res.ok) throw down();
      return ((await res.json()).data ?? []).filter(model => !model.qoder?.is_alias).map(model => model.id);
    },
  };
}
