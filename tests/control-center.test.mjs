// 中控台：假中转站 + 真 HTTP。看登录、会员、兑换码、线路、号池、记录，以及不该漏出去的东西。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {PLANS, clean} from '../services/cloud-link/membership.mjs';
import {createRelay, plain, USD} from '../services/control-center/relay.mjs';
import {createPools, gptPool, maskName, workbuddyPool} from '../services/control-center/pools.mjs';
import {createConsole} from '../services/control-center/server.mjs';

const ADMIN = 'admin-token-never-shown', NOW = Date.UTC(2027, 2, 3, 4), S = NOW / 1000;
const titles = PLANS.flatMap(plan => (plan.id === 'free' ? [plan.title] : [plan.title, `${plan.title}-long`]));

function fakeRelay(clock) {
  const users = [{id: 1, username: 'boss', display_name: 'Boss', role: 100, status: 1, group: 'default', quota: 5}, {id: 2, username: 'ann', display_name: '安安', role: 1, status: 1, group: 'default', quota: 7, request_count: 3, last_login_at: S - 9e5}];
  const subs = [], seen = [], channels = [{id: 23, name: '免费', status: 1, group: 'free,plus,pro,max', models: 'hy4-flash,glm', response_time: 900, test_time: S - 60, used_quota: USD, key: 'sk-secret'}, {id: 9, name: '旧线', status: 2, group: 'default', models: 'x', key: 'sk-secret'}];
  const logs = Array.from({length: 130}, (_, i) => ({id: 130 - i, created_at: S - i, type: i === 1 ? 5 : 2, username: 'ann', model_name: 'glm', prompt_tokens: 10, completion_tokens: 5, quota: USD / 100, use_time: 2, content: i === 1 ? 'status 429 {"error":"usage_limit_reached"} http://10.0.0.1/x' : '', ip: '1.2.3.4', other: 'internal'}));
  const trouble = {};
  const paged = (rows, q) => { const size = Number(q.get('page_size')), p = Number(q.get('p')); return {page: p, total: rows.length, items: rows.slice((p - 1) * size, p * size)}; };
  const fetchImpl = async (target, init) => {
    const url = new URL(target), at = `${init.method} ${url.pathname}`, q = url.searchParams, body = init.body ? JSON.parse(init.body) : null;
    const reply = (data, ok = true, message = '') => ({ok: true, status: 200, text: async () => JSON.stringify({success: ok, data, message})});
    if (at === 'POST /api/user/login') { const user = users.find(row => row.username === body.username); return body.password === 'right' && user ? reply({access_token: 'login-token', user}) : reply(null, false); }
    if (at === 'POST /api/user/auth/logout') { seen.push(['logout', init.headers.Authorization]); return reply(null); }
    if (init.headers.Authorization !== `Bearer ${ADMIN}`) return {ok: false, status: 401, text: async () => '{}'};
    if (init.method !== 'GET') seen.push([at, body]);
    let m;
    if (at === 'GET /api/user/') return reply(paged(users, q));
    if (at === 'POST /api/user/') { users.push({id: users.length + 1, status: 1, group: 'default', quota: 0, ...body}); return reply(null); }
    if (at === 'PUT /api/user/') { Object.assign(users.find(row => row.id === body.id), body); return reply(null); }
    if ((m = /^GET \/api\/user\/(\d+)$/.exec(at))) { const user = users.find(row => row.id === +m[1]); return user ? reply(user) : reply(null, false); }
    if (at === 'GET /api/subscription/admin/plans') return reply(titles.map((title, i) => ({plan: {id: i + 1, title}})));
    if ((m = /^(\w+) \/api\/subscription\/admin\/users\/(\d+)\/subscriptions$/.exec(at))) {
      if (m[1] === 'GET') return reply(subs.filter(row => row.user_id === +m[2]).map(subscription => ({subscription})));
      const title = titles[body.plan_id - 1], plan = PLANS.find(item => title.startsWith(item.title));
      const nowSec = Math.floor(clock.now / 1000);
      subs.push({id: subs.length + 1, user_id: +m[2], plan_id: body.plan_id, status: 'active', amount_total: plan.weekly * USD, amount_used: 0, end_time: nowSec + (title.endsWith('-long') || plan.id === 'free' ? 3650 : 30) * 86400, next_reset_time: nowSec + 86400});
      return reply(null);
    }
    if ((m = /^POST \/api\/subscription\/admin\/user_subscriptions\/(\d+)\/invalidate$/.exec(at))) { if (trouble.invalidate) return reply(null, false, 'busy'); subs[m[1] - 1].status = 'cancelled'; users.find(row => row.id === subs[m[1] - 1].user_id).group = 'default'; return reply(null); }
    if ((m = /^POST \/api\/subscription\/admin\/users\/(\d+)\/subscriptions\/reset$/.exec(at))) { if (!body.plan_id) return reply(null, false, 'Invalid parameters'); for (const row of subs) if (row.user_id === +m[1] && row.plan_id === body.plan_id) row.amount_used = 0; return reply(null); }
    if (at === 'GET /api/data/') return reply([{user_id: 2, model_name: 'glm', created_at: S - 3600, count: 4, token_used: 100, quota: USD / 2}, {user_id: 1, model_name: 'gpt', created_at: S - 86400, count: 1, token_used: 9, quota: USD}]);
    if (at === 'GET /api/channel/') return reply(paged(channels, q));
    if (at === 'PUT /api/channel/') {
      const ch = channels.find(row => row.id === body.id);
      if (body.status) ch.status = body.status;
      if (body.group) ch.group = body.group;
      if (body.models) ch.models = body.models;
      return reply(null);
    }
    if (at.startsWith('GET /api/channel/test/')) return trouble.test ? reply(null, false, trouble.test) : reply(null);
    if (at === 'GET /api/log/') return reply(paged(q.get('username') ? logs.filter(row => row.username === q.get('username')) : logs, q));
    return {ok: false, status: 404, text: async () => '{}'};
  };
  return {fetchImpl, users, subs, seen, channels, trouble};
}

async function rig(t, {pools = []} = {}) {
  const clock = {now: NOW}, fake = fakeRelay(clock), logged = [], now = () => clock.now, root = fs.mkdtempSync(path.join(os.tmpdir(), 'console-'));
  fs.writeFileSync(path.join(root, 'index.html'), '<title>x</title>'); fs.writeFileSync(path.join(root, '.env'), 'no'); fs.writeFileSync(path.join(root, 'key.pem'), 'no');
  const relay = createRelay({base: 'http://relay', token: ADMIN, fetchImpl: fake.fetchImpl, now});
  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
  const app = createConsole({db, links, relay, pools: createPools(pools), root, now, log: (...line) => logged.push(line)});
  const port = await new Promise(done => app.server.listen(0, '127.0.0.1', () => done(app.server.address().port)));
  t.after(async () => { await app.close(); db.close(); links.close(); fs.rmSync(root, {recursive: true, force: true}); });
  let jar = '';
  const raw = (method, route, body, headers = {}) => fetch(`http://127.0.0.1:${port}/console/${route}`, {method, redirect: 'manual', headers: {'X-Pinkie-Console': '1', Cookie: jar, ...(body ? {'Content-Type': 'application/json'} : {}), ...headers}, body: body && JSON.stringify(body)});
  const call = async (method, route, body, headers) => { const res = await raw(method, `api/${route}`, body, headers), text = await res.text(); assert.doesNotMatch(text, /admin-token|sk-secret|login-token/); return {status: res.status, body: JSON.parse(text), res}; };
  const enter = async () => { const {res, status} = await call('POST', 'session', {username: 'boss', password: 'right'}); assert.equal(status, 200); const set = res.headers.get('set-cookie'); jar = set.split(';')[0]; return set; };
  return {...fake, call, raw, enter, clock, links, logged};
}

test('only an administrator gets in, and the session is the console\'s own', async t => {
  const r = await rig(t);
  assert.equal((await r.call('GET', 'members')).status, 401);
  assert.equal((await r.call('POST', 'session', {username: 'boss', password: 'wrong'})).body.error.message, '账号或密码不对。');
  assert.equal((await r.call('POST', 'session', {username: 'ann', password: 'right'})).status, 403);
  const cookie = await r.enter();
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict/);
  assert.deepEqual(r.seen.filter(row => row[0] === 'logout').at(-1), ['logout', 'Bearer login-token']);
  assert.equal((await r.call('GET', 'session')).body.user.name, 'Boss');
  assert.equal((await r.call('POST', 'members/2/reset', {}, {'X-Pinkie-Console': ''})).status, 403);
  r.clock.now += 13 * 3600_000;
  assert.equal((await r.call('GET', 'session')).status, 401);
});

test('guessing passwords is slowed down', async t => {
  const r = await rig(t);
  let last; for (let i = 0; i < 9; i++) last = await r.call('POST', 'session', {username: 'boss', password: `no${i}`});
  assert.equal(last.status, 429);
});

test('signing out ends the session on the server too', async t => {
  const r = await rig(t); await r.enter();
  assert.equal((await r.call('DELETE', 'session')).status, 200);
  assert.equal((await r.call('GET', 'session')).status, 401);
});

test('a member moves between plans, stays a member throughout, and administrators are out of reach', async t => {
  const r = await rig(t); await r.enter();
  assert.deepEqual((await r.call('GET', 'members')).body.map(row => [row.username, row.plan]), [['ann', null]]);
  let {body} = await r.call('PATCH', 'members/2', {plan: 'plus'});
  assert.equal(body.plan, 'plus'); assert.equal(body.weekly, 8); assert.ok(body.expiresAt > NOW); assert.equal(r.users[1].group, 'plus');
  const firstExpiry = body.expiresAt;
  r.clock.now += 3600_000;
  ({body} = await r.call('PATCH', 'members/2', {term: 'month'}));
  assert.equal(body.plan, 'plus'); assert.ok(body.expiresAt > firstExpiry, 'renewing the same plan and term opens a fresh period');
  assert.equal(r.subs.filter(row => row.status === 'active').length, 1);
  assert.equal((await r.call('PATCH', 'members/2', {term: 'year'})).status, 400);
  ({body} = await r.call('PATCH', 'members/2', {plan: 'max', term: 'forever'}));
  assert.equal(body.plan, 'max'); assert.equal(body.expiresAt, null);
  assert.equal(r.subs.filter(row => row.status === 'active').length, 1); assert.equal(r.users[1].group, 'max'); assert.equal(r.users[1].quota, 7);
  r.subs.at(-1).amount_used = 50.2 * USD;
  assert.equal((await r.call('GET', 'members')).body[0].usedPercent, 51);
  assert.equal((await r.call('POST', 'members/2/reset', {})).body.usedPercent, 0);
  assert.equal((await r.call('PATCH', 'members/2', {plan: 'gold'})).status, 400);
  assert.equal((await r.call('PATCH', 'members/1', {enabled: false})).status, 404);
  assert.equal((await r.call('PATCH', 'members/2', {enabled: false})).body.enabled, false); assert.equal(r.users[1].group, 'paused');
  ({body} = await r.call('PATCH', 'members/2', {plan: 'plus'}));
  assert.deepEqual([body.plan, body.enabled, r.users[1].group], ['plus', false, 'paused'], 'a new plan does not wake a paused member');
  assert.equal((await r.call('PATCH', 'members/2', {enabled: true})).body.enabled, true); assert.equal(r.users[1].group, 'plus');
  r.trouble.invalidate = true;
  assert.equal((await r.call('PATCH', 'members/2', {plan: 'pro'})).status, 502);
  assert.ok((await r.call('GET', 'members/2')).body.plan, 'still a member after a failed change');
});

test('a new member gets a password that is shown once and never written down', async t => {
  const r = await rig(t); await r.enter();
  const {body} = await r.call('POST', 'members', {username: 'bob', displayName: '小波', plan: 'pro'});
  assert.equal(body.member.plan, 'pro'); assert.match(body.password, /^\w{14}$/);
  assert.equal((await r.call('POST', 'members', {username: 'BOB'})).status, 409);
  assert.equal((await r.call('POST', 'members', {username: 'a b'})).status, 400);
  const acts = JSON.stringify((await r.call('GET', 'logs?kind=admin')).body);
  assert.match(acts, /新建会员 bob/); assert.ok(!acts.includes(body.password));
});

test('codes: shown once, listed without the code, deleted only while unused', async t => {
  const r = await rig(t); await r.enter();
  const {codes} = (await r.call('POST', 'codes', {plan: 'plus', count: 2, note: '给小林'})).body;
  assert.equal(codes.length, 2);
  let list = (await r.call('GET', 'codes')).body;
  assert.deepEqual(list.map(row => [row.plan, row.note, row.usedAt]), [['plus', '给小林', null], ['plus', '给小林', null]]);
  assert.ok(!JSON.stringify(list).includes(clean(codes[0])));
  r.links.prepare('UPDATE codes SET used_by = 2, used_at = ? WHERE substr(hash, 1, 16) = ?').run(NOW, list[0].id);
  list = (await r.call('GET', 'codes')).body;
  assert.equal(list.find(row => row.usedAt).usedBy, 'ann');
  assert.equal((await r.call('DELETE', `codes/${list.find(row => row.usedAt).id}`)).status, 409);
  assert.equal((await r.call('DELETE', `codes/${list.find(row => !row.usedAt).id}`)).status, 200);
  assert.equal((await r.call('POST', 'codes', {plan: 'free'})).status, 400);
  assert.equal((await r.call('POST', 'codes', {plan: 'pro', count: 999})).status, 400);
});

test('lines, overview and logs carry no keys or addresses', async t => {
  const r = await rig(t); await r.enter();
  const [line, old] = (await r.call('GET', 'channels')).body;
  assert.deepEqual([line.plans.length, line.used, line.enabled, old.plans.length, old.enabled], [4, 1, true, 0, false]);
  assert.equal((await r.call('PATCH', 'channels/23', {enabled: false})).body.enabled, false);
  assert.equal((await r.call('PATCH', 'channels/23', {enabled: 'yes'})).status, 400);
  assert.equal((await r.call('PATCH', 'channels/23', {})).status, 400);
  assert.deepEqual((await r.call('PATCH', 'channels/23', {plans: ['pro', 'plus', 'pro']})).body.plans, ['plus', 'pro']);
  assert.deepEqual((await r.call('PATCH', 'channels/23', {plans: []})).body.plans, []);
  assert.equal(r.channels[0].group, 'none', 'clearing all plans uses a non-empty placeholder so new-api updates it');
  assert.deepEqual((await r.call('PATCH', 'channels/9', {plans: ['max']})).body.plans, ['max']);
  assert.equal(r.channels[1].group, 'default,max', 'non-plan groups on legacy channels are preserved');
  assert.deepEqual((await r.call('PATCH', 'channels/9', {plans: []})).body.plans, []);
  assert.equal(r.channels[1].group, 'default');
  assert.equal((await r.call('PATCH', 'channels/23', {plans: ['gold']})).status, 400);
  assert.deepEqual((await r.call('PATCH', 'channels/23', {models: ['hy4-flash', 'glm', 'hy4-flash']})).body.models, ['hy4-flash', 'glm']);
  assert.equal((await r.call('PATCH', 'channels/23', {models: []})).status, 400);
  assert.equal((await r.call('PATCH', 'channels/23', {models: ['bad,name']})).status, 400);
  r.trouble.test = 'bad response status code 401 http://10.88.0.1:1';
  assert.deepEqual((({ok, message}) => ({ok, message}))((await r.call('POST', 'channels/23/test', {model: 'glm'})).body), {ok: false, message: '上游登录已失效，需要重新登录。'});
  assert.equal((await r.call('POST', 'channels/23/test', {model: 'other'})).status, 400);
  const {body} = await r.call('GET', 'overview');
  assert.equal(body.week.length, 7); assert.deepEqual([body.today.requests, body.today.cost], [4, 0.5]); assert.equal(body.models[0].model, 'gpt');
  assert.deepEqual(body.alerts.map(item => item.page), ['members']);
  const first = (await r.call('GET', 'logs')).body, second = (await r.call('GET', `logs?before=${first.next}`)).body;
  assert.equal(first.items.length, 50); assert.equal(first.items[1].message, '上游额度用完了。'); assert.ok(!('ip' in first.items[0]));
  assert.equal(second.items[0].id, first.items.at(-1).id - 1);
});

test('GPT pool: quota, states, switching off, and names are masked', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-')); t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const save = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  save('codex-a.json', {email: 'someone@mail.com', access_token: 'tok-a', refresh_token: 'keep', disabled: false}); save('codex-b.json', {email: 'other@mail.com', access_token: 'tok-b'}); save('codex-c.json.lock', {});
  let asked = 0;
  const fetchImpl = async (_, {headers}) => { asked++; return headers.Authorization === 'Bearer tok-b' ? {ok: false, status: 401, json: async () => null} : {ok: true, status: 200, json: async () => ({plan_type: 'plus', rate_limit: {limit_reached: true, primary_window: {used_percent: 100, limit_window_seconds: 18000, reset_at: S + 60}, secondary_window: {used_percent: 40, limit_window_seconds: 604800, reset_at: S + 9000}}})}; };
  const r = await rig(t, {pools: [gptPool({dir, fetchImpl, now: () => NOW})]}); await r.enter();
  const [pool] = (await r.call('GET', 'pools')).body, [a, b] = pool.accounts;
  assert.deepEqual([a.name, a.state, a.resumesAt, a.quota.map(item => item.name)], ['som***@mail.com', 'cooling', NOW + 60_000, ['5 小时', '每周']]);
  assert.equal(b.state, 'expired'); assert.ok(!JSON.stringify(pool).includes('tok-'));
  await r.call('GET', 'pools'); assert.equal(asked, 2, 'cached');
  assert.equal((await r.call('PATCH', 'pools/gpt/accounts/codex-a', {enabled: false})).body.state, 'off');
  const kept = JSON.parse(fs.readFileSync(path.join(dir, 'codex-a.json'), 'utf8'));
  assert.deepEqual([kept.disabled, kept.refresh_token], [true, 'keep']);
  assert.equal((await r.call('PATCH', 'pools/gpt/accounts/..', {enabled: false})).status, 404);
  assert.equal((await r.call('POST', 'pools/gpt/login', {})).status, 501);
  assert.equal((await r.call('GET', 'pools/none/login/x')).status, 404);
});

test('WorkBuddy pool asks for its password once and never repeats it', async t => {
  const rows = [{uid: 'u-1', nickname: '13812345678', realm: 'cn', enabled: true, credits: {used: 30, size: 100, updated_at: S}}];
  const fetchImpl = async (target, init) => {
    const {pathname} = new URL(target), reply = (body, status = 200) => ({ok: status < 300, status, json: async () => body}), body = init.body ? JSON.parse(init.body) : {};
    if (pathname === '/panel/login') return body.password === 'pw' ? reply({token: 'panel-session'}) : reply({}, 401);
    if (init.headers['X-Panel-Token'] !== 'panel-session') return reply({}, 401);
    if (pathname === '/accounts/set') rows[0].enabled = body.enabled;
    if (pathname === '/accounts/login/start') return reply({state: 'st-1', url: 'https://example.com/go'});
    if (pathname === '/accounts/login/poll') return reply({status: 'pending'});
    return reply({accounts: rows});
  };
  const r = await rig(t, {pools: [workbuddyPool({base: 'http://hub', fetchImpl, now: () => NOW})]}); await r.enter();
  assert.equal((await r.call('GET', 'pools')).body[0].locked, true);
  assert.equal((await r.call('POST', 'pools/workbuddy/unlock', {password: 'no'})).status, 403);
  assert.equal((await r.call('POST', 'pools/workbuddy/unlock', {password: 'pw'})).status, 200);
  const [pool] = (await r.call('GET', 'pools')).body;
  assert.deepEqual([pool.locked, pool.accounts[0].name, pool.accounts[0].quota[0].usedPercent], [false, '138***', 30]);
  assert.equal((await r.call('PATCH', 'pools/workbuddy/accounts/u-1', {enabled: false})).body.state, 'off');
  assert.deepEqual((await r.call('POST', 'pools/workbuddy/login', {})).body, {url: 'https://example.com/go', loginId: 'st-1'});
  assert.equal((await r.call('GET', 'pools/workbuddy/login/st-1')).body.state, 'waiting');
});

test('pages: only known file types inside the folder', async t => {
  const r = await rig(t);
  const home = await r.raw('GET', ''); assert.equal(home.status, 200); assert.match(home.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await r.raw('GET', '', null, {'If-None-Match': home.headers.get('etag')})).status, 304);
  for (const bad of ['.env', 'key.pem', '..%2f..%2fpackage.json', '%', 'nothing.js']) assert.equal((await r.raw('GET', bad)).status, 404, bad);
  assert.equal(r.logged.length, 0);
});

test('words for people', () => {
  assert.equal(plain('All credentials are cooling down'), '上游限流，正在冷却。');
  assert.equal(plain('odd http://10.0.0.1/x thing'), 'odd thing');
  assert.equal(maskName('ab@c.d'), 'ab***@c.d');
});
