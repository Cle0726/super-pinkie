// 中控台背后的中转站：会员、模型线路、用量都从它的管理接口拿。管理员令牌只在这里用，不进日志，不出这个进程。
import {PLANS, planOfTitle} from '../cloud-link/membership.mjs';
import {isSelfUse, keepOut} from './self-use.mjs';

export const USD = 500_000;   // 中转站的记账单位
const DAY = 86400_000, CN = 8 * 3600_000;
const MEMBER = 1, ON = 1, OFF = 2;
// 停用 = 移到一个没有任何模型的分组。中转站自己的停用要管理员当场再验证一次身份，后台做不了。
const PAUSED = 'paused', UNASSIGNED = 'none';
const PLAN_IDS = PLANS.map(plan => plan.id);

export class HttpError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
export const bad = message => new HttpError(400, 'BAD_REQUEST', message);
const missing = what => new HttpError(404, 'NOT_FOUND', `没有这个${what}。`);

// 线路上归中控台管的两样：回复长度上限和预设提示词。写在中转站的参数覆盖里，用 description 认出是我们的，别人写的原样留着。
const CAP = 'pinkie:cap', PROMPT = 'pinkie:prompt';
const object = value => { try { const out = JSON.parse(value || '{}'); return out && typeof out === 'object' && !Array.isArray(out) ? out : null; } catch { return null; } };
const absent = path => ({path, mode: 'prefix', value: '', invert: true, pass_missing_key: true});
const onPath = value => ({path: 'request_path', mode: 'prefix', value});
const capOps = limit => [
  ...['max_tokens', 'max_completion_tokens', 'max_output_tokens'].map(path => ({path, mode: 'set', value: limit, description: CAP, conditions: [{path, mode: 'gt', value: limit}]})),
  {path: 'max_tokens', mode: 'set', value: limit, description: CAP, logic: 'AND', conditions: [onPath('/v1/chat/'), absent('max_tokens'), absent('max_completion_tokens')]},
  {path: 'max_output_tokens', mode: 'set', value: limit, description: CAP, logic: 'AND', conditions: [onPath('/v1/responses'), absent('max_output_tokens')]},
];
// 聊天接口的提示词由中转站的 system_prompt 加；Responses 接口它不加，这里补上。
const promptOps = text => [
  {path: 'instructions', mode: 'prepend', value: `${text}\n`, description: PROMPT, logic: 'AND', conditions: [onPath('/v1/responses'), {path: 'instructions', mode: 'prefix', value: ''}]},
  {path: 'instructions', mode: 'set', value: text, description: PROMPT, logic: 'AND', conditions: [onPath('/v1/responses'), absent('instructions')]},
];
export function capOf(row) {
  const ops = object(row.param_override)?.operations;
  return (Array.isArray(ops) ? ops.find(op => op?.description === CAP) : null)?.value ?? null;
}
// maxOutput / prompt 不给 = 不动；null / '' = 去掉。
export function linePatch(row, {maxOutput, prompt}) {
  const patch = {};
  if (maxOutput === undefined && prompt === undefined) return patch;
  const override = object(row.param_override), setting = object(row.setting);
  if (!override || !setting) throw new HttpError(409, 'UNREADABLE', '这条线路有手写的高级设置，读不懂，没有改。');
  let ops = Array.isArray(override.operations) ? override.operations : [];
  if (maxOutput !== undefined) ops = [...ops.filter(op => op?.description !== CAP), ...(maxOutput ? capOps(maxOutput) : [])];
  if (prompt !== undefined) {
    ops = [...ops.filter(op => op?.description !== PROMPT), ...(prompt && row.type === 1 ? promptOps(prompt) : [])];
    delete setting.system_prompt; delete setting.system_prompt_override;
    if (prompt) Object.assign(setting, {system_prompt: prompt, system_prompt_override: true});
    patch.setting = Object.keys(setting).length ? JSON.stringify(setting) : '';
  }
  if (ops.length) override.operations = ops; else delete override.operations;
  patch.param_override = Object.keys(override).length ? JSON.stringify(override) : '';
  return patch;
}

export const dayOf = ms => new Date(ms + CN).toISOString().slice(5, 10);
const cost = quota => Math.round((Number(quota) || 0) / USD * 10_000) / 10_000;
const ms = seconds => (Number(seconds) > 0 ? Number(seconds) * 1000 : null);

export function createRelay({base, token, adminId = 1, fetchImpl = globalThis.fetch, now = Date.now, own = []}) {
  function parseCookies(response) {
    const raw = typeof response?.headers?.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : (response?.headers?.get?.('set-cookie') ? [response.headers.get('set-cookie')] : []);
    return raw.map(item => String(item || '').split(';')[0].trim()).filter(Boolean).join('; ');
  }
  async function call(method, route, body, {auth = token, userId = adminId, timeout = 15_000, headers: extra = null} = {}) {
    let response, json = null;
    try {
      response = await fetchImpl(base + route, {method, redirect: 'error', signal: AbortSignal.timeout(timeout),
        headers: {Accept: 'application/json', ...(auth ? {Authorization: `Bearer ${auth}`, 'New-Api-User': String(userId)} : {}), ...(body ? {'Content-Type': 'application/json'} : {}), ...(extra || {})}, body: body ? JSON.stringify(body) : undefined});
      try { json = JSON.parse(await response.text()); } catch {}
    } catch { throw new HttpError(503, 'RELAY_DOWN', '中转站没有回应，请稍后再试。'); }
    return {status: response.status, ok: response.ok && json !== null && json.success !== false, data: json?.data, message: String(json?.message ?? ''), code: String(json?.code ?? ''), cookies: parseCookies(response)};
  }
  async function need(method, route, body, options) {
    const result = await call(method, route, body, options);
    if (!result.ok) throw new HttpError(502, 'RELAY_REFUSED', result.message.slice(0, 200) || '中转站没有接受这次操作。');
    return result.data;
  }
  async function pages(route) {
    const all = [];
    for (let page = 1; page <= 50; page++) {
      const data = await need('GET', `${route}?p=${page}&page_size=100`), items = data?.items ?? [];
      all.push(...items);
      if (!items.length || all.length >= data.total) break;
    }
    return all;
  }

  // 只有管理员能进。登录成功后马上退掉中转站那边的登录，中控台用自己的会话。
  async function signIn(username, password) {
    const {ok, status, data, message} = await call('POST', '/api/user/login', {username, password}, {auth: null});
    if (status === 429) throw new HttpError(429, 'RATE_LIMITED', '尝试太频繁，请稍后再试。');
    if (status === 409) throw new HttpError(409, 'SESSION_LIMIT', '这个账号的活跃登录会话已达上限，请先清理旧会话后再试。');
    if (status >= 500) throw new HttpError(502, 'RELAY_ERROR', message.slice(0, 200) || '中转站暂时出错，请稍后再试。');
    if (!ok) throw new HttpError(401, 'BAD_LOGIN', '账号或密码不对。');
    if (data?.require_2fa) throw new HttpError(403, 'TWO_FACTOR', '这个账号开了两步验证，暂时不能在这里登录。');
    const user = data?.user ?? {};
    if (data?.access_token && user.id) await call('POST', '/api/user/auth/logout', {}, {auth: data.access_token, userId: user.id, timeout: 5000}).catch(() => {});
    if (!Number.isSafeInteger(user.id) || !(user.role >= 10) || user.status !== ON) throw new HttpError(403, 'NOT_ADMIN', '这个账号不是管理员。');
    return {id: user.id, username: String(user.username || username), name: String(user.display_name || user.username || username)};
  }

  async function resolveAdminUsername(displayName = '') {
    try {
      const all = (await pages('/api/user/')).filter(user => user.role >= 10 && !user.DeletedAt && user.status === ON);
      if (displayName) {
        const hit = all.find(user => user.username === displayName || user.display_name === displayName);
        if (hit?.username) return hit.username;
      }
      const root = all.find(user => user.id === adminId) ?? all[0];
      if (root?.username) return root.username;
    } catch {}
    const {ok, data} = await call('GET', `/api/user/${adminId}`);
    if (ok && data?.username) return String(data.username);
    throw new HttpError(502, 'ADMIN_NOT_FOUND', '查不到当前管理员账号名，请重新登录后再试。');
  }

  async function plans() {
    const rows = (await need('GET', '/api/subscription/admin/plans') ?? []).map(row => row?.plan ?? row);
    const by = new Map(rows.map(row => [row.title, row]));
    return {
      tiers: new Map(rows.map(row => [row.id, planOfTitle(row.title)]).filter(([, plan]) => plan)), idOf: (plan, long) => by.get(`pinkie-${plan}${long && plan !== 'free' ? '-long' : ''}`)?.id,
      weekly: Object.fromEntries(PLANS.map(plan => [plan.id, Number(by.get(plan.title)?.total_amount) > 0 ? cost(by.get(plan.title).total_amount) : plan.weekly])),
    };
  }
  // 改一档的周额度（长期版一起改）。已经开通的订阅不受影响，要重开一期才换成新额度。
  async function setWeekly(tier, usd) {
    const rows = (await need('GET', '/api/subscription/admin/plans') ?? []).map(row => row?.plan ?? row);
    const mine = rows.filter(row => planOfTitle(row.title)?.id === tier);
    if (!mine.length) throw new HttpError(503, 'PLANS_MISSING', tier === 'dev' ? '开发者档套餐还没有建好（需在中转站新建 pinkie-dev 套餐）。' : '会员套餐还没有建好。');
    for (const plan of mine) await need('PUT', `/api/subscription/admin/plans/${plan.id}`, {plan: {...plan, total_amount: Math.round(usd * USD)}});
  }
  async function subscription(userId, tiers) {
    const rows = (await need('GET', `/api/subscription/admin/users/${userId}/subscriptions`) ?? []).map(row => row?.subscription ?? row)
      .filter(row => row?.status === 'active' && row.end_time * 1000 > now() && tiers.has(row.plan_id));
    const rank = row => PLANS.indexOf(tiers.get(row.plan_id));
    rows.sort((a, b) => rank(b) - rank(a) || b.end_time - a.end_time);
    return {rows, best: rows[0] ?? null, plan: rows[0] ? tiers.get(rows[0].plan_id) : null};
  }
  function member(user, {best, plan}, seen) {
    const used = best?.amount_used ?? 0, total = best?.amount_total ?? 0, share = total > 0 ? used / total * 100 : 0;
    const ends = ms(best?.end_time);
    return {
      id: user.id, username: user.username, displayName: user.display_name || user.username, plan: plan?.id ?? null,
      email: String(user.email || '').trim(),
      usedPercent: share >= 100 ? 100 : Math.min(99, Math.ceil(share)), used: cost(used), rawUsed: used, weekly: cost(total),
      resetsAt: ms(best?.next_reset_time), expiresAt: plan && plan.id !== 'free' && ends - now() < 3 * 365 * DAY ? ends : null,
      enabled: user.status === ON && user.group !== PAUSED, lastSeenAt: Math.max(ms(user.last_login_at) ?? 0, seen ?? 0) || null, requests: user.request_count ?? 0,
    };
  }

  const usage = async days => await need('GET', `/api/data/?start_timestamp=${Math.floor((now() - days * DAY) / 1000)}&end_timestamp=${Math.floor(now() / 1000) + 3600}`) ?? [];
  function byDay(rows, days = 7) {
    const table = new Map(Array.from({length: days}, (_, i) => [dayOf(now() - (days - 1 - i) * DAY), {requests: 0, tokens: 0, quota: 0}]));
    for (const row of rows) {
      const day = table.get(dayOf(row.created_at * 1000));
      if (day) { day.requests += row.count; day.tokens += row.token_used; day.quota += row.quota; }
    }
    return [...table].map(([day, {quota, ...rest}]) => ({day, ...rest, cost: cost(quota)}));
  }
  function byModel(rows) {
    const table = new Map();
    for (const row of rows) { const item = table.get(row.model_name) ?? {requests: 0, quota: 0}; item.requests += row.count; item.quota += row.quota; table.set(row.model_name, item); }
    return [...table].map(([model, item]) => ({model, requests: item.requests, cost: cost(item.quota)})).sort((a, b) => b.cost - a.cost || b.requests - a.requests);
  }

  const people = async () => (await pages('/api/user/')).filter(user => user.role === MEMBER && !user.DeletedAt);
  async function person(id) {
    const {ok, data} = await call('GET', `/api/user/${id}`);
    // 管理员账号不在中控台里改，免得把自己关在门外。
    if (!ok || data?.role !== MEMBER || data.DeletedAt) throw missing('会员');
    return data;
  }
  const lastUse = rows => { const seen = new Map(); for (const row of rows) seen.set(row.user_id, Math.max(seen.get(row.user_id) ?? 0, row.created_at * 1000)); return seen; };

  async function members() {
    const [users, {tiers}, rows] = await Promise.all([people(), plans(), usage(7)]), seen = lastUse(rows), out = [];
    for (let i = 0; i < users.length; i += 10) out.push(...await Promise.all(users.slice(i, i + 10).map(async user => member(user, await subscription(user.id, tiers), seen.get(user.id)))));
    return out;
  }
  async function one(id) {
    const [user, {tiers}] = await Promise.all([person(id), plans()]);
    return member(user, await subscription(id, tiers));
  }
  async function detail(id) {
    const [base, rows] = await Promise.all([one(id), usage(30)]), mine = rows.filter(row => row.user_id === id);
    return {...base, lastSeenAt: Math.max(base.lastSeenAt ?? 0, lastUse(mine).get(id) ?? 0) || null, usage: byDay(mine, 30).map(({tokens, ...day}) => day), models: byModel(mine)};
  }

  async function planFor(plan, long) {
    if (!PLANS.some(item => item.id === plan)) throw bad('档位不对。');
    const {tiers, idOf} = await plans(), planId = idOf(plan, long);
    if (!planId) throw new HttpError(503, 'PLANS_MISSING', '会员套餐还没有建好。');
    return {tiers, planId};
  }
  async function setPlan(id, plan, long, {renew = false} = {}) {
    const {tiers, planId} = await planFor(plan, long);
    const before = await subscription(id, tiers), paused = (await person(id)).group === PAUSED;
    if (!renew && before.best?.plan_id === planId && before.rows.length === 1) return;
    // 先开新的再停旧的：中途出错时人还是会员。
    await need('POST', `/api/subscription/admin/users/${id}/subscriptions`, {plan_id: planId});
    for (const row of before.rows) await need('POST', `/api/subscription/admin/user_subscriptions/${row.id}/invalidate`, {});
    // 停旧的会把分组退回去，最后把分组定在新档位上。
    await setUser(id, {group: paused ? PAUSED : plan});
  }
  async function setUser(id, change) {
    const user = await person(id);
    await need('PUT', '/api/user/', {id, username: user.username, display_name: user.display_name, group: user.group, quota: user.quota, remark: user.remark ?? '', ...change});
  }
  async function setEnabled(id, enabled) {
    if (!enabled) return setUser(id, {group: PAUSED});
    if ((await person(id)).status !== ON) throw new HttpError(409, 'LOCKED', '这个账号在中转站里被封了，要去那里解封。');
    const {plan} = await subscription(id, (await plans()).tiers);
    await setUser(id, {group: plan?.id ?? 'free'});
  }
  async function reset(id, {advanceResetTime = false, syncPlan = false} = {}) {
    await person(id);
    const {tiers, weekly} = await plans();
    const {rows, best, plan} = await subscription(id, tiers);
    if (!rows.length) throw new HttpError(409, 'NO_PLAN', '这位会员还没有档位。');
    const seenPlanIds = [...new Set(rows.map(row => row.plan_id))];
    for (const planId of seenPlanIds) {
      await need('POST', `/api/subscription/admin/users/${id}/subscriptions/reset`, {
        plan_id: planId,
        advance_reset_time: Boolean(advanceResetTime),
      });
    }
    // 档位周额度更新过时，可选把旧订阅同步成最新周额度（同时保留停用状态与长/短期）。
    if (syncPlan && best && plan && weekly[plan.id] > 0 && Math.abs(cost(best.amount_total) - weekly[plan.id]) > 0.001) {
      const isLong = plan.id !== 'free' && ms(best.end_time) - now() >= 3 * 365 * DAY;
      await setPlan(id, plan.id, isLong, {renew: true});
    }
    // 回读核验：确认中转站已真实清零，不假报成功。
    const after = await subscription(id, tiers);
    if (after.best && (after.best.amount_used ?? 0) > 0) {
      throw new HttpError(502, 'RESET_NOT_APPLIED', '中转站未清零本周已用额度，请稍后重试。');
    }
    return after;
  }

  async function resetTier(tier, {advanceResetTime = false} = {}) {
    if (!PLANS.some(item => item.id === tier)) throw bad('档位不对。');
    const rows = (await need('GET', '/api/subscription/admin/plans') ?? []).map(row => row?.plan ?? row);
    const mine = rows.filter(row => planOfTitle(row.title)?.id === tier);
    if (!mine.length) throw new HttpError(503, 'PLANS_MISSING', '这个档位的套餐还没有建好。');
    let resetCount = 0, userCount = 0;
    for (const plan of mine) {
      const res = await need('POST', `/api/subscription/admin/plans/${plan.id}/subscriptions/reset`, {
        advance_reset_time: Boolean(advanceResetTime),
      });
      resetCount += Number(res?.reset_count) || 0;
      userCount += Number(res?.user_count) || 0;
    }
    return {tier, plans: mine.length, resetCount, userCount};
  }

  async function create({username, displayName, password}) {
    if ((await people()).some(user => user.username.toLowerCase() === username.toLowerCase())) throw new HttpError(409, 'NAME_TAKEN', '这个账号名已经有人用了。');
    await need('POST', '/api/user/', {username, password, display_name: displayName, role: MEMBER});
    const made = (await people()).find(user => user.username === username);
    if (!made) throw new HttpError(502, 'RELAY_REFUSED', '账号没有建成，请再试一次。');
    return made.id;
  }

  // 删除普通会员（严禁删管理员）。新版 new-api 删除用户要求携带单次绑定目标 user_id 的 X-Security-Proof，
  // 通过官方 /api/user/login -> /api/verify(scope=admin.user.delete) -> DELETE /api/user/:id -> /api/user/auth/logout 完成并回读核验。
  async function removeMembers(rawIds, {adminUsername = '', adminName = '', password = ''} = {}) {
    if (!Array.isArray(rawIds) || !rawIds.length || rawIds.length > 100) throw bad('请选择要删除的会员。');
    const ids = [...new Set(rawIds.map(Number))];
    if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw bad('会员编号不对。');
    if (typeof password !== 'string' || !password || password.length > 500) throw bad('请输入管理员密码以确认删除。');

    const targets = [], failed = [];
    for (const id of ids) {
      try {
        const user = await person(id);
        targets.push({id, username: user.username, displayName: user.display_name || user.username});
      } catch (err) {
        failed.push({id, username: '', status: err instanceof HttpError ? err.status : 404, code: err instanceof HttpError ? err.code : 'NOT_FOUND', message: err.message});
      }
    }
    if (!targets.length) return {done: [], failed};

    const loginUser = adminUsername || await resolveAdminUsername(adminName);
    const login = await call('POST', '/api/user/login', {username: loginUser, password}, {auth: null});
    if (login.status === 429) throw new HttpError(429, 'RATE_LIMITED', '尝试太频繁，请稍后再试。');
    if (!login.ok) throw new HttpError(403, 'BAD_PASSWORD', '管理员密码不对，请重新输入。');
    if (login.data?.require_2fa) throw new HttpError(403, 'TWO_FACTOR', '该管理员账号开启了两步验证，暂不支持在此直接删除。');
    const adminUser = login.data?.user ?? {};
    const accessToken = String(login.data?.access_token || '');
    if (!Number.isSafeInteger(adminUser.id) || !(adminUser.role >= 10) || adminUser.status !== ON || !accessToken) {
      throw new HttpError(403, 'NOT_ADMIN', '当前账号不是有效管理员。');
    }
    const cookieHdr = login.cookies ? {Cookie: login.cookies} : {};
    const done = [];
    try {
      const {tiers} = await plans().catch(() => ({tiers: new Map()}));
      for (const target of targets) {
        const verify = await call('POST', '/api/verify', {
          method: 'password',
          password,
          scope: 'admin.user.delete',
          context: {user_id: target.id},
        }, {auth: accessToken, userId: adminUser.id, headers: cookieHdr});
        if (!verify.ok || !verify.data?.proof_token) {
          if (/password|密码|credential|invalid_grant/i.test(verify.message)) {
            throw new HttpError(403, 'BAD_PASSWORD', '管理员密码不对，请重新输入。');
          }
          failed.push({id: target.id, username: target.username, status: 502, code: verify.code || 'VERIFY_FAILED', message: plain(verify.message) || '中转站安全验证没有通过。'});
          continue;
        }
        // 已确认密码与删除权限：先停掉该会员当前有效订阅，避免账单与套餐统计残留孤儿订阅。
        try {
          const {rows} = await subscription(target.id, tiers);
          for (const row of rows) await call('POST', `/api/subscription/admin/user_subscriptions/${row.id}/invalidate`, {});
        } catch {}
        // 注意：new-api 注册的是 /api/user/:id（无尾部斜杠，带斜杠会 307 重定向）。
        const del = await call('DELETE', `/api/user/${target.id}`, null, {
          auth: accessToken,
          userId: adminUser.id,
          headers: {...cookieHdr, 'X-Security-Proof': String(verify.data.proof_token)},
        });
        if (!del.ok) {
          failed.push({id: target.id, username: target.username, status: 502, code: del.code || 'DELETE_FAILED', message: plain(del.message) || '中转站没有完成删除。'});
          continue;
        }
        // 回读核验：确认中转站已真实标记删除，不假报成功。
        const check = await call('GET', `/api/user/${target.id}`);
        if (check.ok && check.data && !check.data.DeletedAt) {
          failed.push({id: target.id, username: target.username, status: 502, code: 'DELETE_NOT_APPLIED', message: '中转站未完成删除，请稍后重试。'});
          continue;
        }
        done.push(target);
      }
    } finally {
      await call('POST', '/api/user/auth/logout', {}, {auth: accessToken, userId: adminUser.id, headers: cookieHdr, timeout: 5000}).catch(() => {});
    }
    return {done, failed};
  }

  const channelView = row => {
    const models = String(row.models || '').split(',').map(item => item.trim()).filter(Boolean);
    const mapping = Object.entries(object(row.model_mapping) ?? {}).map(([from, to]) => ({from, to: String(to)}));
    const selfUse = isSelfUse({models, mapping, base: row.base_url, own});
    return {
      id: row.id, name: row.name, plans: String(row.group || '').split(',').map(group => group.trim()).filter(group => PLAN_IDS.includes(group)), models,
      enabled: row.status === ON, latencyMs: row.response_time || null, testedAt: ms(row.test_time), used: cost(row.used_quota),
      priority: Number(row.priority) || 0, weight: Number(row.weight) || 0, maxOutput: capOf(row), mapping,
      ...(selfUse ? {selfUse: true} : {}),
    };
  };
  const rawChannels = () => pages('/api/channel/');
  const channels = async () => (await rawChannels())
    .map(channelView)
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.priority - a.priority || a.id - b.id);
  async function rawChannel(id) {
    const raw = (await rawChannels()).find(row => row.id === id);
    if (!raw) throw missing('线路');
    return raw;
  }
  async function setChannel(id, {enabled, plans: nextPlans, models, priority, weight, mapping, maxOutput, prompt} = {}) {
    const raw = await rawChannel(id), patch = {id, ...linePatch(raw, {maxOutput, prompt})};
    if (priority !== undefined) patch.priority = priority;
    if (weight !== undefined) patch.weight = weight;
    if (mapping !== undefined) patch.model_mapping = mapping.length ? JSON.stringify(Object.fromEntries(mapping.map(row => [row.from, row.to]))) : '';
    if (nextPlans !== undefined) {
      const keep = String(raw.group || '').split(',').map(group => group.trim()).filter(group => group && group !== UNASSIGNED && !PLAN_IDS.includes(group));
      const merged = [...keep, ...PLAN_IDS.filter(plan => nextPlans.includes(plan))];
      // new-api 的 PUT 会忽略空 group；没有其他分组时写到无人使用的占位分组，确保四个档位都能清空。
      patch.group = merged.length ? merged.join(',') : UNASSIGNED;
    }
    if (models !== undefined) patch.models = models.join(',');
    if (nextPlans !== undefined || models !== undefined || mapping !== undefined || enabled) {
      const was = channelView(raw);
      keepOut({models: models ?? was.models, mapping: mapping ?? was.mapping, base: raw.base_url, plans: nextPlans ?? was.plans, own});
    }
    if (Object.keys(patch).length > 1) await need('PUT', '/api/channel/', patch);
    // 启停是单独的接口：中转站不接受在改线路时带 status。
    if (enabled !== undefined && (raw.status === ON) !== enabled) await need('POST', `/api/channel/${id}/status`, {status: enabled ? ON : OFF});
    return (await channels()).find(row => row.id === id);
  }
  async function bulkChannelPlans({tier, enabled, ids}) {
    if (!PLAN_IDS.includes(tier)) throw bad('档位不对。');
    if (typeof enabled !== 'boolean') throw bad('enabled 不对。');
    let idSet = null;
    if (ids !== undefined) {
      if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw bad('线路列表不对。');
      idSet = new Set(ids);
    }
    const allRaw = await rawChannels(), targets = idSet ? allRaw.filter(row => idSet.has(row.id)) : allRaw;
    const updated = [], skipped = [];
    for (const raw of targets) {
      const was = channelView(raw);
      const nextPlans = PLAN_IDS.filter(plan => (plan === tier ? enabled : was.plans.includes(plan)));
      if (nextPlans.join(',') === was.plans.join(',')) continue;
      if (enabled) {
        try { keepOut({models: was.models, mapping: was.mapping, base: raw.base_url, plans: nextPlans, own}); }
        catch { skipped.push({id: raw.id, name: raw.name, reason: '仅自用'}); continue; }
      }
      const keep = String(raw.group || '').split(',').map(group => group.trim()).filter(group => group && group !== UNASSIGNED && !PLAN_IDS.includes(group));
      const merged = [...keep, ...nextPlans];
      await need('PUT', '/api/channel/', {id: raw.id, group: merged.length ? merged.join(',') : UNASSIGNED});
      updated.push(raw.id);
    }
    return {channels: await channels(), updated, skipped};
  }
  // 中转站把钥匙收下后不会再给出来；这里也只经手一次。
  // selfUse：只给管理员自己（中转站的 default 分组，会员都在自己档位的分组里）。
  async function createChannel({name, models, plans: tiers, base: baseUrl, key, selfUse = false}) {
    keepOut({models, base: baseUrl, plans: tiers, own});
    const before = new Set((await pages('/api/channel/')).map(row => row.id));
    await need('POST', '/api/channel/', {mode: 'single', channel: {type: 1, name, key, base_url: baseUrl, models: models.join(','), group: tiers.length ? tiers.join(',') : selfUse ? 'default' : UNASSIGNED, status: ON, auto_ban: 1}});
    const made = (await channels()).filter(row => !before.has(row.id) && row.name === name).at(-1);
    if (!made) throw new HttpError(502, 'RELAY_REFUSED', '线路没有建成，请再试一次。');
    return made;
  }
  // 注册开关和发信设置都存在中转站里；密码只写不读。
  async function options() { const rows = await need('GET', '/api/option/'); return new Map((Array.isArray(rows) ? rows : []).map(row => [row.key, String(row.value ?? '')])); }
  async function setOptions(entries) { for (const [key, value] of entries) await need('PUT', '/api/option/', {key, value}); }

  // 没定价的模型会员用不了，建完线路要说出来。
  async function unpriced(models) {
    const {ok, data} = await call('GET', '/api/option/');
    if (!ok || !Array.isArray(data)) return [];
    const priced = new Set();
    for (const key of ['ModelRatio', 'ModelPrice']) try { for (const model of Object.keys(JSON.parse(data.find(row => row.key === key)?.value || '{}'))) priced.add(model); } catch {}
    return models.filter(model => !priced.has(model));
  }
  async function testChannel(id, model) {
    const row = (await channels()).find(item => item.id === id);
    if (!row) throw missing('线路');
    if (model && !row.models.includes(model)) throw bad('这条线路没有这个模型。');
    const started = now(), {ok, message} = await call('GET', `/api/channel/test/${id}?stream=true${model ? `&model=${encodeURIComponent(model)}` : ''}`, null, {timeout: 60_000});
    return {ok, latencyMs: now() - started, message: ok ? '' : plain(message)};
  }

  async function logs({before, member: userId}) {
    // 中转站按页翻，页面按编号翻：从最新一页往后找，到比 before 小的为止。
    const name = userId ? (await person(userId)).username : '', items = [];
    for (let page = 1; page <= 40 && items.length <= 50; page++) {
      const data = await need('GET', `/api/log/?p=${page}&page_size=100${name ? `&username=${encodeURIComponent(name)}` : ''}`), rows = data?.items ?? [];
      for (const row of rows) if ((row.type === 2 || row.type === 5) && (!before || row.id < before)) items.push(row);
      if (rows.length < 100) break;
    }
    const some = items.slice(0, 50);
    return {items: some.map(row => ({id: row.id, at: row.created_at * 1000, member: row.username, model: row.model_name, tokensIn: row.prompt_tokens, tokensOut: row.completion_tokens, cost: cost(row.quota), seconds: row.use_time, ok: row.type === 2, message: row.type === 5 ? plain(row.content) : ''})),
      next: items.length > 50 ? some.at(-1).id : null};
  }

  return {call, signIn, resolveAdminUsername, plans, setWeekly, members, one, detail, planFor, setPlan, setUser, setEnabled, reset, resetTier, create, removeMembers, rawChannels, channels, setChannel, bulkChannelPlans, createChannel, unpriced, options, setOptions, testChannel, logs, usage, byDay, byModel, person};
}

// 上游的报错常带整段 JSON 和内部地址，换成人能看懂的一句。
export function plain(message) {
  const text = String(message || '');
  if (/usage.?limit|quota|insufficient|额度/i.test(text)) return '上游额度用完了。';
  if (/cooling down|429|rate.?limit/i.test(text)) return '上游限流，正在冷却。';
  if (/invalid_grant|sign in again|401|unauthori/i.test(text)) return '上游登录已失效，需要重新登录。';
  if (/timeout|deadline|do request failed|connection|refused/i.test(text)) return '连不上上游。';
  return text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 160) || '没有成功。';
}
