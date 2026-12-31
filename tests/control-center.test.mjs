// 中控台：假中转站 + 真 HTTP。看登录、会员、兑换码、线路、号池、记录，以及不该漏出去的东西。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {PLANS, clean, createMembership} from '../services/cloud-link/membership.mjs';
import {createRelay, plain, USD} from '../services/control-center/relay.mjs';
import {createPools, gptPool, maskName, workbuddyPool} from '../services/control-center/pools.mjs';
import {withWorkbuddy} from '../services/control-center/workbuddy-transfer.mjs';
import {createCore, createPlatforms} from '../services/control-center/platforms.mjs';
import {normalizePluginQuotaPayload} from '../services/control-center/quota.mjs';
import {MailError, sendTest, renderPinkieMail, classifyNewApiMail, createPinkieMailBridge} from '../services/control-center/mail.mjs';
import {createConsole} from '../services/control-center/server.mjs';
import {testGiftBatches, testGiftMailRender, testGiftMailPreview, testGiftMailOff, testGiftMailBatch, testGiftNoMail, testGiftMailBridge} from './helpers/reset-gift-batches.mjs';

test('gift batches: targeting, receipt counts, audit and safe recall', t => testGiftBatches(t, rig, ADMIN));
test('renderResetGiftMail: safe stationery, line breaks and matching plain text', testGiftMailRender);
test('POST reset-gifts/preview-mail: authenticated, escaped and read-only', t => testGiftMailPreview(t, rig));
test('POST reset-gifts: email requires explicit boolean opt-in', t => testGiftMailOff(t, rig));
test('POST reset-gifts: commit first, isolate mail failures, persist totals and audit', t => testGiftMailBatch(t, rig));
test('POST reset-gifts: missing mail setup returns 409 NO_MAIL before writing cards', t => testGiftNoMail(t, rig));
test('POST reset-gifts: use configured mail bridge and render to a mock transport', t => testGiftMailBridge(t, rig));

const ADMIN = 'admin-token-never-shown', NOW = Date.UTC(2027, 2, 3, 4), S = NOW / 1000;
const titles = PLANS.flatMap(plan => (plan.id === 'free' ? [plan.title] : [plan.title, `${plan.title}-long`]));

function fakeRelay(clock) {
  const users = [{id: 1, username: 'boss', display_name: 'Boss', role: 100, status: 1, group: 'default', quota: 5}, {id: 2, username: 'ann', display_name: '安安', role: 1, status: 1, group: 'default', quota: 7, request_count: 3, last_login_at: S - 9e5}];
  const subs = [], seen = [], channels = [{id: 23, type: 1, name: '免费', status: 1, group: 'free,plus,pro,max', models: 'hy4-flash,glm', response_time: 900, test_time: S - 60, used_quota: USD, key: 'sk-secret'}, {id: 9, type: 1, name: '旧线', status: 2, group: 'default', models: 'x', key: 'sk-secret'}];
  const logs = Array.from({length: 130}, (_, i) => ({id: 130 - i, created_at: S - i, type: i === 1 ? 5 : 2, username: 'ann', model_name: 'glm', prompt_tokens: 10, completion_tokens: 5, quota: USD / 100, use_time: 2, content: i === 1 ? 'status 429 {"error":"usage_limit_reached"} http://10.0.0.1/x' : '', ip: '1.2.3.4', other: 'internal'}));
  const trouble = {}, options = {ModelRatio: '{"gpt-5":1}', RegisterEnabled: 'false', EmailVerificationEnabled: 'false', SMTPPort: '587', RetryTimes: '10', ModelRequestRateLimitGroup: '{}', CompletionRatio: '{}', CompletionRatioMeta: '{}', ModelPrice: '{}'};
  const planRows = titles.map((title, i) => ({id: i + 1, title, sort_order: i, total_amount: PLANS.find(item => title.startsWith(item.title)).weekly * USD}));
  const paged = (rows, q) => { const size = Number(q.get('page_size')), p = Number(q.get('p')); return {page: p, total: rows.length, items: rows.slice((p - 1) * size, p * size)}; };
  const fetchImpl = async (target, init) => {
    const url = new URL(target), at = `${init.method} ${url.pathname}`, q = url.searchParams, body = init.body ? JSON.parse(init.body) : null;
    const reply = (data, ok = true, message = '') => ({ok: true, status: 200, text: async () => JSON.stringify({success: ok, data, message})});
    if (at === 'POST /api/user/login') {
      if (trouble.loginStatus) return {ok: false, status: trouble.loginStatus, text: async () => JSON.stringify({success: false, code: trouble.loginCode || '', message: trouble.loginMessage || ''})};
      const user = users.find(row => row.username === body.username);
      return body.password === 'right' && user ? reply({access_token: 'login-token', user}) : reply(null, false);
    }
    if (at === 'POST /api/user/auth/logout') { seen.push(['logout', init.headers.Authorization]); return reply(null); }
    if (at === 'POST /api/verify') {
      if (init.headers.Authorization !== 'Bearer login-token') return {ok: false, status: 401, text: async () => JSON.stringify({success: false, message: 'The current sign-in method does not support security verification'})};
      if (body.method !== 'password' || body.password !== 'right') return reply(null, false, 'Invalid password');
      if (body.scope !== 'admin.user.delete' || !Number.isSafeInteger(body.context?.user_id)) return reply(null, false, 'Verification does not match this action.');
      seen.push(['verify', body.scope, body.context.user_id]);
      return reply({proof_token: `proof-${body.context.user_id}`, scope: body.scope, method: 'password', expires_at: Math.floor(clock.now / 1000) + 60});
    }
    let m;
    if ((m = /^DELETE \/api\/user\/(\d+)$/.exec(at))) {
      const targetId = +m[1];
      if (init.headers.Authorization !== 'Bearer login-token' || init.headers['X-Security-Proof'] !== `proof-${targetId}`) {
        return {ok: false, status: 403, text: async () => JSON.stringify({success: false, code: 'SECURITY_PROOF_INVALID', message: 'Security verification is no longer valid. Please verify again.'})};
      }
      const user = users.find(row => row.id === targetId);
      if (!user || user.DeletedAt) return reply(null, false, 'record not found');
      seen.push([at, init.headers['X-Security-Proof']]);
      if (!trouble.stuckDelete) user.DeletedAt = new Date(clock.now).toISOString();
      return reply(null);
    }
    if (init.headers.Authorization !== `Bearer ${ADMIN}`) return {ok: false, status: 401, text: async () => '{}'};
    if (init.method !== 'GET') seen.push([at, body]);
    if (at === 'GET /api/user/') return reply(paged(users, q));
    if (at === 'POST /api/user/') { users.push({id: users.length + 1, status: 1, group: 'default', quota: 0, ...body}); return reply(null); }
    if (at === 'PUT /api/user/') { Object.assign(users.find(row => row.id === body.id), body); return reply(null); }
    if ((m = /^GET \/api\/user\/(\d+)$/.exec(at))) { const user = users.find(row => row.id === +m[1]); return user && !user.DeletedAt ? reply(user) : reply(null, false, 'record not found'); }
    if (at === 'GET /api/subscription/admin/plans') return reply(planRows.map(plan => ({plan: {...plan}})));
    if ((m = /^PUT \/api\/subscription\/admin\/plans\/(\d+)$/.exec(at))) { Object.assign(planRows[m[1] - 1], body.plan); return reply(null); }
    if ((m = /^(\w+) \/api\/subscription\/admin\/users\/(\d+)\/subscriptions$/.exec(at))) {
      if (m[1] === 'GET') return reply(subs.filter(row => row.user_id === +m[2]).map(subscription => ({subscription})));
      const title = titles[body.plan_id - 1], plan = PLANS.find(item => title.startsWith(item.title)), total = planRows[body.plan_id - 1].total_amount;
      const nowSec = Math.floor(clock.now / 1000);
      subs.push({id: subs.length + 1, user_id: +m[2], plan_id: body.plan_id, status: 'active', amount_total: total, amount_used: 0, end_time: nowSec + (title.endsWith('-long') || plan.id === 'free' ? 3650 : 30) * 86400, next_reset_time: nowSec + 86400});
      return reply(null);
    }
    if ((m = /^POST \/api\/subscription\/admin\/user_subscriptions\/(\d+)\/invalidate$/.exec(at))) { if (trouble.invalidate) return reply(null, false, 'busy'); subs[m[1] - 1].status = 'cancelled'; users.find(row => row.id === subs[m[1] - 1].user_id).group = 'default'; return reply(null); }
    if ((m = /^POST \/api\/subscription\/admin\/users\/(\d+)\/subscriptions\/reset$/.exec(at))) {
      if (!body.plan_id) return reply(null, false, 'Invalid parameters');
      let count = 0;
      for (const row of subs) if (row.user_id === +m[1] && row.plan_id === body.plan_id && row.status === 'active') {
        if (!trouble.stuckReset) row.amount_used = 0;
        if (body.advance_reset_time) row.next_reset_time += 7 * 86400;
        count++;
      }
      return reply({plan_id: body.plan_id, matched_count: count, reset_count: count, user_count: count ? 1 : 0, advance_reset_time: Boolean(body.advance_reset_time)});
    }
    if ((m = /^POST \/api\/subscription\/admin\/plans\/(\d+)\/subscriptions\/reset$/.exec(at))) {
      let count = 0;
      const pid = +m[1];
      for (const row of subs) if (row.plan_id === pid && row.status === 'active') {
        row.amount_used = 0;
        if (body?.advance_reset_time) row.next_reset_time += 7 * 86400;
        count++;
      }
      return reply({plan_id: pid, matched_count: count, reset_count: count, user_count: count});
    }
    if (at === 'GET /api/data/') return reply([{user_id: 2, model_name: 'glm', created_at: S - 3600, count: 4, token_used: 100, quota: USD / 2}, {user_id: 1, model_name: 'gpt', created_at: S - 86400, count: 1, token_used: 9, quota: USD}]);
    if (at === 'GET /api/channel/') return reply(paged(channels, q));
    // 和真中转站一样：改线路时带 status 直接拒绝，启停走单独接口。
    if (at === 'PUT /api/channel/') {
      if ('status' in body) return reply(null, false, 'Invalid parameters');
      const ch = channels.find(row => row.id === body.id);
      for (const key of ['group', 'models']) if (body[key]) ch[key] = body[key];
      for (const key of ['priority', 'weight', 'setting', 'param_override', 'model_mapping']) if (body[key] !== undefined) ch[key] = body[key];
      return reply(null);
    }
    if ((m = /^POST \/api\/channel\/(\d+)\/status$/.exec(at))) { channels.find(row => row.id === +m[1]).status = body.status; return reply(true); }
    if (at === 'POST /api/channel/') { channels.push({id: channels.length + 100, ...body.channel}); return reply(null); }
    if (at === 'GET /api/option/') return reply(Object.entries(options).filter(([key]) => key !== 'SMTPToken').map(([key, value]) => ({key, value})));
    if (at === 'PUT /api/option/') { if (trouble.stuck !== body.key) options[body.key] = body.value; return reply(null); }
    if (at.startsWith('GET /api/channel/test/')) return trouble.test ? reply(null, false, trouble.test) : reply(null);
    if (at === 'GET /api/log/') return reply(paged(q.get('username') ? logs.filter(row => row.username === q.get('username')) : logs, q));
    return {ok: false, status: 404, text: async () => '{}'};
  };
  return {fetchImpl, users, subs, seen, channels, trouble, options, planRows};
}

async function rig(t, {pools = [], core = null, extra = [], sendMail, sendGiftMail, mailBridge, linkReady} = {}) {
  const clock = {now: NOW}, fake = fakeRelay(clock), logged = [], now = () => clock.now, root = fs.mkdtempSync(path.join(os.tmpdir(), 'console-'));
  fs.writeFileSync(path.join(root, 'index.html'), '<title>x</title>'); fs.writeFileSync(path.join(root, '.env'), 'no'); fs.writeFileSync(path.join(root, 'key.pem'), 'no');
  const relay = createRelay({base: 'http://relay', token: ADMIN, fetchImpl: fake.fetchImpl, now});
  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
  const coreCall = core && createCore({base: 'http://core', password: 'core-pass', fetchImpl: core});
  const app = createConsole({db, links, relay, pools: createPools(pools), linkReady, core: coreCall, platforms: coreCall && createPlatforms({core: coreCall, db, extra, now}), sendMail, sendGiftMail, mailBridge, root, now, log: (...line) => logged.push(line)});
  const port = await new Promise(done => app.server.listen(0, '127.0.0.1', () => done(app.server.address().port)));
  t.after(async () => { await app.close(); db.close(); links.close(); fs.rmSync(root, {recursive: true, force: true}); });
  let jar = '';
  const raw = (method, route, body, headers = {}) => fetch(`http://127.0.0.1:${port}/console/${route}`, {method, redirect: 'manual', headers: {'X-Pinkie-Console': '1', Cookie: jar, ...(body ? {'Content-Type': 'application/json'} : {}), ...headers}, body: body && JSON.stringify(body)});
  const call = async (method, route, body, headers) => { const res = await raw(method, `api/${route}`, body, headers), text = await res.text(); assert.doesNotMatch(text, /admin-token|sk-secret|login-token|core-pass|gate-key|up-key|tok-|mail-pass/); return {status: res.status, body: JSON.parse(text), res}; };
  const enter = async () => { const {res, status} = await call('POST', 'session', {username: 'boss', password: 'right'}); assert.equal(status, 200); const set = res.headers.get('set-cookie'); jar = set.split(';')[0]; return set; };
  return {...fake, call, raw, enter, clock, db, links, relay, logged, root};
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

test('login surfaces session limit and relay errors instead of blaming password', async t => {
  const r = await rig(t);
  r.trouble.loginStatus = 409;
  r.trouble.loginCode = 'AUTH_SESSION_LIMIT';
  const hit409 = await r.call('POST', 'session', {username: 'boss', password: 'right'});
  assert.equal(hit409.status, 409);
  assert.equal(hit409.body.error.code, 'SESSION_LIMIT');
  assert.match(hit409.body.error.message, /活跃登录会话/);

  r.trouble.loginStatus = 500;
  r.trouble.loginMessage = 'db busy';
  const hit500 = await r.call('POST', 'session', {username: 'boss', password: 'right'});
  assert.equal(hit500.status, 502);
  assert.equal(hit500.body.error.code, 'RELAY_ERROR');
  assert.equal(hit500.body.error.message, 'db busy');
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
  // Resetting when already 0 still succeeds and advanceResetTime pushes next_reset_time forward
  const prevReset = (await r.call('GET', 'members/2')).body.resetsAt;
  const adv = (await r.call('POST', 'members/2/reset', {advanceResetTime: true, syncPlan: true})).body;
  assert.equal(adv.usedPercent, 0);
  assert.ok(adv.resetsAt > prevReset, 'advanceResetTime advances next_reset_time');
  // Stale plan weekly quota is synced when syncPlan: true
  await r.call('PATCH', 'tiers/max', {weekly: 150});
  const synced = (await r.call('POST', 'members/2/reset', {syncPlan: true})).body;
  assert.equal(synced.weekly, 150);
  // Read-after-write guard catches silent reset failure
  r.subs.at(-1).amount_used = 5 * USD;
  r.trouble.stuckReset = true;
  assert.equal((await r.call('POST', 'members/2/reset', {})).status, 502);
  r.trouble.stuckReset = false;
  // Whole-tier batch reset works through /api/subscription/admin/plans/:id/subscriptions/reset
  const tierReset = (await r.call('POST', 'tiers/max/reset', {})).body;
  assert.equal(tierReset.resetCount, 1);
  assert.equal((await r.call('GET', 'members/2')).body.usedPercent, 0);
  await r.call('PATCH', 'tiers/max', {weekly: null});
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

test('deleting members requires admin password proof, never deletes admins, invalidates subscriptions, and cleans cloud-link devices', async t => {
  const r = await rig(t); await r.enter();
  // Create two extra members + attach subscription and cloud-link device/events
  const bob = (await r.call('POST', 'members', {username: 'bob', displayName: '小波', plan: 'pro'})).body.member;
  const cat = (await r.call('POST', 'members', {username: 'cat', displayName: '小猫', plan: 'free'})).body.member;
  r.links.exec(`CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL, version TEXT NOT NULL, token_id INTEGER NOT NULL, sid TEXT NOT NULL, link_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, host_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, session TEXT NOT NULL, created_at INTEGER NOT NULL);`);
  r.links.prepare('INSERT INTO devices VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run('dev-bob', bob.id, 'MacBook', 'macos', '1.0', 11, 's1', 'h1', NOW);
  r.links.prepare('INSERT INTO events (user_id, host_id, kind, title, body, session, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(bob.id, 'dev-bob', 'ping', 'hi', '', 's1', NOW);

  // 1. Missing password -> 400; wrong admin password -> 403 (keeps session logged in and leaves subscription intact!)
  assert.equal((await r.call('POST', `members/${bob.id}/delete`, {})).status, 400);
  const badPw = await r.call('POST', `members/${bob.id}/delete`, {password: 'wrong'});
  assert.equal(badPw.status, 403);
  assert.equal(badPw.body.error.code, 'BAD_PASSWORD');
  assert.equal((await r.call('GET', 'session')).status, 200, 'wrong delete password must not log admin out');
  assert.equal(r.subs.filter(s => s.user_id === bob.id && s.status === 'active').length, 1, 'wrong password must not cancel member subscription');

  // 2. Administrators are strictly protected from deletion
  assert.equal((await r.call('POST', 'members/1/delete', {password: 'right'})).status, 404);

  // 3. Read-after-write guard catches silent deletion failure
  r.trouble.stuckDelete = true;
  assert.equal((await r.call('POST', `members/${bob.id}/delete`, {password: 'right'})).status, 502);
  r.trouble.stuckDelete = false;

  // 4. Single member delete succeeds with scoped X-Security-Proof, cancels subscription, cleans devices/events, logs out ephemeral session
  const delBob = await r.call('POST', `members/${bob.id}/delete`, {password: 'right'});
  assert.equal(delBob.status, 200);
  assert.equal(delBob.body.ok, true);
  assert.equal(delBob.body.username, 'bob');
  assert.equal(delBob.body.devicesRemoved, 1);
  assert.equal(r.subs.filter(s => s.user_id === bob.id && s.status === 'active').length, 0);
  assert.equal(r.links.prepare('SELECT COUNT(*) AS n FROM devices WHERE user_id = ?').get(bob.id).n, 0);
  assert.equal(r.links.prepare('SELECT COUNT(*) AS n FROM events WHERE user_id = ?').get(bob.id).n, 0);
  assert.ok(!(await r.call('GET', 'members')).body.some(m => m.id === bob.id));
  assert.deepEqual(r.seen.filter(row => row[0] === 'logout').at(-1), ['logout', 'Bearer login-token']);

  // 5. Batch delete removes multiple members in one pass while safely rejecting admin #1 in failed[]
  const batch = await r.call('POST', 'members/remove', {ids: [2, cat.id, 1], password: 'right'});
  assert.equal(batch.status, 200);
  assert.deepEqual(batch.body.done.map(x => x.username).sort(), ['ann', 'cat']);
  assert.equal(batch.body.failed.length, 1);
  assert.equal(batch.body.failed[0].id, 1);
  assert.deepEqual((await r.call('GET', 'members')).body, []);

  // Audit log records deletions cleanly without ever storing the admin password
  const acts = JSON.stringify((await r.call('GET', 'logs?kind=admin')).body);
  assert.match(acts, /删除会员 bob/);
  assert.match(acts, /批量删除 2 位会员/);
  assert.ok(!acts.includes('right'));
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

function fakeHub({patched = true} = {}) {
  const rows = [{uid: 'u-1', nickname: '13812345678', realm: 'cn', enabled: true, credits: {used: 30, size: 100, updated_at: S}, ...(patched ? {autoCheckin: true, checkin: {at: S - 60, ok: false, msg: '401 token expired', day: 'x', tries: 1}} : {lastCheckin: '2026-12-25 09:00:00'})}];
  const hub = {rows, logins: 0, password: 'pw', session: '', posts: []};
  hub.fetch = async (target, init) => {
    const {pathname} = new URL(target), reply = (body, status = 200) => ({ok: status < 300, status, json: async () => body}), body = init.body ? JSON.parse(init.body) : {};
    if (pathname === '/panel/login') { hub.logins++; if (body.password !== hub.password) return reply({}, 401); hub.session = `panel-${hub.logins}`; return reply({token: hub.session}); }
    if (!hub.session || init.headers['X-Panel-Token'] !== hub.session) return reply({}, 401);
    if (init.method === 'POST') hub.posts.push([pathname, body]);
    if (pathname === '/accounts/set') Object.assign(rows[0], 'enabled' in body ? {enabled: body.enabled} : {autoCheckin: body.autoCheckin});
    if (pathname === '/accounts/checkin') return reply({results: rows.filter(row => row.uid === body.uid).map(row => (hub.broken ? {uid: row.uid, ok: false, error: 'HTTP 500'} : {uid: row.uid, ok: true, msg: 'ok'}))});
    if (pathname === '/accounts/login/start') return reply({state: 'st-1', url: 'https://example.com/go'});
    if (pathname === '/accounts/login/poll') return reply({status: 'pending'});
    return reply({accounts: rows});
  };
  return hub;
}

test('WorkBuddy pool signs itself in, signs in again after a 401, and never asks the page for a password', async t => {
  const hub = fakeHub(); let secret = 'wrong', clock = NOW;
  const r = await rig(t, {pools: [workbuddyPool({base: 'http://hub', password: async () => secret, fetchImpl: hub.fetch, now: () => clock})]}); await r.enter();
  assert.match((await r.call('GET', 'pools')).body[0].message, /口令不对/);
  await r.call('GET', 'pools');
  assert.equal(hub.logins, 1, 'a wrong password is not retried in a loop');
  secret = 'pw';
  const [pool] = (await r.call('GET', 'pools')).body;
  assert.deepEqual([pool.accounts[0].name, pool.accounts[0].quota[0].usedPercent, pool.accounts[0].checkin.ok, pool.accounts[0].checkin.auto], ['138***', 30, false, true]);
  assert.equal(hub.logins, 2, 'one login shared by parallel calls');
  hub.session = 'restarted';
  assert.equal((await r.call('PATCH', 'pools/workbuddy/accounts/u-1', {enabled: false})).body.state, 'off');
  assert.equal(hub.logins, 3);
  assert.equal((await r.call('POST', 'pools/workbuddy/unlock', {password: 'pw'})).status, 404);
  assert.deepEqual((await r.call('POST', 'pools/workbuddy/login', {})).body, {url: 'https://example.com/go', loginId: 'st-1'});
  assert.equal((await r.call('GET', 'pools/workbuddy/login/st-1')).body.state, 'waiting');
});

test('WorkBuddy check-in: sign by hand, switch it per account, and leave an unpatched hub alone', async () => {
  const hub = fakeHub(), pool = workbuddyPool({base: 'http://hub', password: async () => 'pw', fetchImpl: hub.fetch, now: () => NOW});
  await pool.checkin('u-1');
  await assert.rejects(pool.checkin('nobody'), {code: 'NOT_FOUND'});
  hub.broken = true;
  await assert.rejects(pool.checkin('u-1'), {code: 'CHECKIN_FAILED'});
  assert.equal((await pool.setAutoCheckin('u-1', false)).checkin.auto, false);
  assert.equal(hub.rows[0].enabled, true);
  const old = fakeHub({patched: false}), plain = workbuddyPool({base: 'http://hub', password: async () => 'pw', fetchImpl: old.fetch});
  const [row] = await plain.list();
  assert.deepEqual(row.checkin, {auto: null, at: Date.parse('2026-12-25T09:00:00+08:00'), ok: null, message: ''});
  await assert.rejects(plain.setAutoCheckin('u-1', false), {code: 'NOT_SUPPORTED'});
  assert.deepEqual(old.posts, [], 'an old hub would read the switch as "disable this account"');
});

test('WorkBuddy import previews, skips what is there, and export goes back into the desktop console', async () => {
  const have = new Map([['old', {uid: 'old', accessToken: 'tok-old-000000000000', realm: 'cn', nickname: '13800000000'}]]), sent = [];
  const pool = {
    list: async () => [...have.keys()].map(id => ({id})),
    importRecords: async (records, overwrite) => records.map(row => { sent.push(row); const old = have.has(row.uid); if (old && !overwrite) return {uid: row.uid, state: 'skipped'}; have.set(row.uid, row); return {uid: row.uid, state: old ? 'updated' : 'added'}; }),
    exportRecords: async ids => [...have.values()].filter(row => !ids || ids.includes(row.uid)),
  };
  const others = [], rest = {
    previewImport: async files => { others.push(...files); return {items: []}; },
    importFiles: async () => ({added: [], skipped: [], failed: []}),
    exportAccounts: async () => { throw Object.assign(new Error('none'), {code: 'NOT_FOUND'}); },
  };
  const both = withWorkbuddy(rest, pool, {now: () => NOW}), jwt = `eyJh.${Buffer.from(JSON.stringify({sub: 'from-token'})).toString('base64url')}.sig`;
  const file = (value, name = 'a.json') => ({name, content: typeof value === 'string' ? value : JSON.stringify(value)});
  const list = [
    file({format: 'cle-workbuddy-accounts', schemaVersion: 1, accounts: [{uid: 'n1', nickname: 'name', access_token: 'tok-new-000000000001', refresh_token: 'tok-ref-000000000001', domain: 'www.workbuddy.ai'}, {uid: 'old', access_token: 'tok-new-000000000002'}]}),
    file({auth: {accessToken: `n2+${jwt}`, refreshToken: 'tok-ref-000000000002', domain: 'copilot.tencent.com'}, account: {uid: 'n2'}}),
    file(`${jwt}\nphone----password----tok`, 'lines.txt'),
    file([{uid: 'bad1', access_token: 'tok-new-000000000003', domain: 'evil.example.com'}, {uid: 'bad2', access_token: 'tok with spaces and\nnewline'}, {type: 'codex', access_token: 'tok-new-000000000004'}]),
  ];
  const {items} = await both.previewImport(list, 'workbuddy');
  assert.deepEqual(items.map(item => item.state), ['new', 'exists', 'new', 'new', 'bad', 'bad', 'bad', 'bad']);
  assert.ok(!JSON.stringify(items).includes('tok-'));
  const out = await both.importFiles(list, {platform: 'workbuddy'});
  assert.deepEqual([out.added.map(row => row.id), out.skipped.length, out.failed.length], [['n1', 'n2', 'from-token'], 1, 4]);
  assert.deepEqual([sent[0].realm, sent[1].realm, sent[1].accessToken === jwt], ['intl', 'cn', true]);
  const exported = await both.exportAccounts({platform: 'workbuddy', ids: ['n1']});
  assert.deepEqual([exported.data.format, exported.data.accounts[0].access_token, exported.count], ['cle-workbuddy-accounts', 'tok-new-000000000001', 1]);
  assert.equal((await both.previewImport([file(exported.data)])).items[0].state, 'exists');
  // 总的导入框：迁移包里只挑走 workbuddy 分区
  const bundle = {schema: 'cle-console.account-transfer', version: 1, platforms: {workbuddy: {exported_data: [{uid: 'n3', access_token: 'tok-new-000000000005'}]}, codex: {exported_data: [{email: 'x@y.z'}]}}};
  assert.deepEqual((await both.previewImport([file(bundle)])).items.map(item => item.platform), ['workbuddy']);
  assert.deepEqual(Object.keys(JSON.parse(others.at(-1).content).platforms), ['codex']);
  const all = await both.exportAccounts({});
  assert.equal(all.data.platforms.workbuddy.account_count, have.size);
});

test('WorkBuddy shows what is left and when it comes back, and asks for stale credits itself', async () => {
  const hub = fakeHub(), at = ms => new Date(ms + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
  hub.rows[0].credits = {size: 300, used: 250, remain: 50, updated_at: 0, packages: [
    {size: 200, remain: 0, cycleEnd: at(NOW + 3600_000)}, {size: 100, remain: 50, cycleEnd: null, endsAt: at(NOW + 7200_000)}]};
  const pool = workbuddyPool({base: 'http://hub', password: async () => 'pw', fetchImpl: hub.fetch, now: () => NOW});
  const [row] = await pool.list();
  assert.deepEqual(row.quota.map(item => [item.name, item.left, item.total, item.resetsAt, item.endsAt]), [['套餐', 0, 200, NOW + 3600_000, undefined], ['积分包', 50, 100, null, NOW + 7200_000]]);
  assert.deepEqual([row.state, row.checking], ['ready', true]);
  await settle();
  assert.deepEqual(hub.posts.filter(([path]) => path === '/accounts/credits').map(([, body]) => body), [{uid: 'u-1'}]);
  await pool.list();
  await settle();
  assert.equal(hub.posts.filter(([path]) => path === '/accounts/credits').length, 1, 'not asked again within ten minutes');
  hub.rows[0].credits.packages[1].remain = 0;
  const [empty] = await pool.list();
  assert.deepEqual([empty.state, empty.resumesAt], ['cooling', NOW + 3600_000]);
});

function fakeCore() {
  const rows = [
    {name: 'codex-a.json', provider: 'codex', auth_index: 'i1', email: 'someone@mail.com', id_token: {chatgpt_account_id: 'acc'}, disabled: false, priority: 3, success: 9, failed: 1, access_token: 'tok-never'},
    {name: 'codex-b.json', provider: 'codex', auth_index: 'i2', email: 'other@mail.com', disabled: false},
    {name: 'claude-c.json', provider: 'claude', auth_index: 'i3', email: 'third@mail.com', requires_sign_in: true, status_message: 'token expired tok-x'}];
  let compat = [], made = {'claude-api-key': [], 'gemini-api-key': []}, strategy = 'round-robin', alias = {}, login = 'wait';
  const disk = new Map(), seen = [], uploads = [], knobs = {'request-retry': 0, 'max-retry-credentials': 0, 'max-retry-interval': 30, 'quota-exceeded/switch-project': true, 'quota-exceeded/switch-preview-model': true};
  const impl = async (target, init) => {
    const url = new URL(target), at = `${init.method} ${url.pathname.replace('/v0/management/', '').replace('/v8/management/', 'v8:')}`, q = url.searchParams, body = init.body ? JSON.parse(init.body) : null;
    const reply = (data, status = 200) => ({ok: status < 300, status, json: async () => data});
    if (init.headers.Authorization !== 'Bearer core-pass') return reply({}, 401);
    if (init.method !== 'GET' && at !== 'POST api-call') seen.push([at, body, q.toString()]);
    const row = rows.find(item => item.name === (body?.name ?? q.get('name')));
    if (at === 'GET auth-files') return reply({files: rows});
    if (at === 'POST api-call') return reply(body.auth_index === 'i1' ? {status_code: 200, body: JSON.stringify({plan_type: 'plus', rate_limit: {primary_window: {used_percent: 100, limit_window_seconds: 18000, reset_at: S + 60}, secondary_window: {used_percent: 40, limit_window_seconds: 604800, reset_at: S + 9000}}})} : {status_code: 401, body: '{}'});
    if (at === 'PATCH auth-files/status') { row.disabled = body.disabled; return reply({}); }
    if (at === 'PATCH auth-files/fields') { Object.assign(row, body); return reply({}); }
    if (at === 'POST auth-files/refresh') return reply({error: 'invalid_grant'}, 500);
    if (at === 'DELETE auth-files') { rows.splice(rows.indexOf(row), 1); return reply({}); }
    if (at === 'POST auth-files') { uploads.push(q.get('name')); disk.set(q.get('name'), body); if (!rows.some(item => item.name === q.get('name'))) rows.push({name: q.get('name'), provider: body.type, email: body.email, auth_index: q.get('name'), disabled: body.disabled === true}); return reply({}); }
    if (at === 'GET auth-files/download') return reply(disk.get(q.get('name')) ?? {type: row.provider, email: row.email, access_token: `tok-${row.auth_index}`, refresh_token: 'tok-r', proxy_url: 'http://u:tok-proxy@h:1'});
    if (at === 'GET auth-files/models') return reply({models: [{id: 'gpt-5'}, {id: 'gpt-new'}]});
    if (at === 'GET openai-compatibility') return reply({'openai-compatibility': compat.map(item => ({...item, 'auth-index': 'x'}))});
    if (at === 'PUT openai-compatibility') { compat = body; return reply({}); }
    if (at === 'DELETE openai-compatibility') { compat = compat.filter(item => item.name !== q.get('name')); return reply({}); }
    const table = /^(GET|PUT) ((?:claude|gemini|codex|xai|vertex)-api-key)$/.exec(at);
    if (table?.[1] === 'GET') return reply({[table[2]]: (made[table[2]] ?? []).map(item => ({...item, 'auth-index': 'x'}))});
    if (table) { made[table[2]] = body; return reply({}); }
    if (at === 'GET model-definitions/claude') return reply({channel: 'claude', models: [{id: 'claude-a'}, {id: 'claude-b'}]});
    if (at.startsWith('GET model-definitions/')) return reply({channel: at.split('/').pop(), models: [{id: `${at.split('/').pop()}-m1`}]});
    const knob = /^(GET|PUT) (.+)$/.exec(at);
    if (knob && knob[2] in knobs) { if (knob[1] === 'PUT') { knobs[knob[2]] = body.value; return reply({}); } return reply({[knob[2].split('/').pop()]: knobs[knob[2]]}); }
    if (at === 'GET v8:oauth/auth-url') return reply({url: 'https://github.com/login/device', state: 'st-copilot', user_code: 'ABCD-1234'});
    if (at === 'GET routing/strategy') return reply({strategy});
    if (at === 'PUT routing/strategy') { strategy = body.value; return reply({}); }
    if (at === 'GET oauth-model-alias') return reply({'oauth-model-alias': alias});
    if (at === 'PATCH oauth-model-alias') { alias = {[body.channel]: body.aliases}; return reply({}); }
    if (at === 'DELETE oauth-model-alias') { alias = {}; return reply({}); }
    if (at === 'GET codex-auth-url') return reply({url: 'https://auth.example/go', state: 'state-1'});
    if (at === 'GET xai-auth-url') return reply({url: 'https://x.example/device', state: 'state-2', user_code: 'AB-12', flow: 'device'});
    if (at === 'POST oauth-callback') { login = 'ok'; return reply({status: 'ok'}); }
    if (at === 'GET get-auth-status') return reply({status: login});
    if (at === 'GET api-keys') return reply({'api-keys': ['gate-key']});
    return reply({}, 404);
  };
  return {impl, disk, rows, seen, uploads, compat: () => compat, made: () => made};
}
const settle = () => new Promise(done => setTimeout(done, 40));

test('signing up: mail is proven before it is saved, then registration can open; invites are shown once', async t => {
  const sent = []; let refuse = true;
  const r = await rig(t, {sendMail: async mail => { if (refuse) throw new MailError('发信账号或密码不对。'); sent.push(mail.to); }}); await r.enter();
  assert.deepEqual((await r.call('GET', 'signup')).body, {open: false, mailReady: false, mail: {host: '', port: 587, account: '', from: ''}});
  assert.equal((await r.call('PATCH', 'signup', {open: true})).body.error.code, 'NO_MAIL');
  const mail = {host: 'smtp.example.com', port: 465, account: 'me@example.com', password: 'mail-pass', testTo: 'you@example.com'};
  assert.equal((await r.call('PUT', 'signup/mail', mail)).body.error.message, '发信账号或密码不对。'); assert.equal(r.options.SMTPServer, undefined, 'a wrong password changes nothing');
  assert.equal((await r.call('PUT', 'signup/mail', {...mail, host: '127.0.0.1'})).status, 400);
  refuse = false;
  assert.equal((await r.call('PUT', 'signup/mail', mail)).body.mailReady, true); assert.deepEqual(sent, ['you@example.com']); assert.equal(r.options.SMTPToken, 'mail-pass');
  assert.equal((await r.call('PATCH', 'signup', {open: true})).body.open, true);
  const {code} = (await r.call('POST', 'invites', {room: 3, note: '同学'})).body; assert.match(code, /^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
  const [row] = (await r.call('GET', 'invites')).body; assert.deepEqual([row.room, row.used, row.note, row.enabled, row.tail], [3, 0, '同学', true, code.slice(-4)]); assert.ok(!JSON.stringify(row).includes(code));
  assert.equal((await r.call('PATCH', `invites/${row.id}`, {enabled: false})).body.enabled, false);
  assert.deepEqual((await r.call('GET', `invites/${row.id}/people`)).body, []);
  assert.equal((await r.call('POST', 'invites', {room: 0})).status, 400);
});

test('test mail over a real socket: login is checked and the letter arrives', async t => {
  const got = [], server = net.createServer(socket => {
    let data = false; socket.write('220 hi\r\n');
    socket.on('error', () => {});
    socket.on('data', chunk => { for (const line of String(chunk).split('\r\n').filter(Boolean)) {
      if (data) { if (line === '.') { data = false; socket.write('250 ok\r\n'); } else got.push(line); continue; }
      if (line.startsWith('EHLO')) socket.write('250-hi\r\n250 AUTH PLAIN LOGIN\r\n');
      else if (line.startsWith('AUTH')) socket.write(Buffer.from(line.split(' ')[2], 'base64').toString() === '\0me\0pw' ? '235 ok\r\n' : '535 no\r\n');
      else if (line === 'DATA') { data = true; socket.write('354 go\r\n'); } else socket.write('250 ok\r\n');
    } });
  });
  const port = await new Promise(done => server.listen(0, '127.0.0.1', () => done(server.address().port))); t.after(() => server.close());
  const via = {secure: () => net.connect(port, '127.0.0.1')}, mail = {host: 'x', port: 465, account: 'me', password: 'pw', from: 'a@b.c', to: 'd@e.f'};
  await sendTest(mail, via); assert.ok(got.includes('To: <d@e.f>'));
  await assert.rejects(sendTest({...mail, password: 'bad'}, via), /密码不对/);
});

test('platforms: counts, account rows and quota arrive without anything secret', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  await r.call('GET', 'platforms'); await settle();
  const {platforms} = (await r.call('GET', 'platforms')).body, gpt = platforms.find(item => item.id === 'codex'), claude = platforms.find(item => item.id === 'claude');
  assert.deepEqual([gpt.total, gpt.ready, gpt.cooling, gpt.expired, gpt.flow], [2, 0, 1, 1, 'web']); assert.deepEqual(gpt.windows, [{name: '5 小时', resetsAt: NOW + 60_000, usedPercent: 100}, {name: '每周', resetsAt: NOW + 9000_000, usedPercent: 40}]); assert.equal(claude.expired, 1);
  const {accounts: [a, b]} = (await r.call('GET', 'platforms/codex/accounts')).body;
  assert.deepEqual([a.name, a.state, a.plan, a.resumesAt, a.priority, a.success, a.quota.map(item => item.name)], ['som***@mail.com', 'cooling', 'plus', NOW + 60_000, 3, 9, ['5 小时', '每周']]);
  assert.equal(b.state, 'expired'); assert.ok(!JSON.stringify([a, b]).includes('someone'));
  assert.ok((await r.call('GET', 'overview')).body.alerts.some(item => item.text === 'GPT 没有可用的账号'));
  assert.equal((await r.call('GET', 'platforms/nothing/accounts')).status, 404);
});

test('platforms: Grok and Kimi quota, and what is not known is not shown as zero', async t => {
  const core = fakeCore(), answers = new Map(), iso = seconds => new Date(NOW + seconds * 1000).toISOString();
  core.rows.push(...['k1', 'k2', 'x1', 'x2', 'x3'].map(id => ({name: `${id === 'k2' ? 'kimi-ai-' : ''}${id}.json`, provider: id[0] === 'k' ? 'kimi' : 'xai', auth_index: id, email: `${id}@mail.com`, disabled: false})));
  const asked = [], r = await rig(t, {core: async (target, init) => {
    const body = init.body ? JSON.parse(init.body) : null, set = answers.get(body?.auth_index);
    if (!target.endsWith('/api-call') || !set) return core.impl(target, init);
    asked.push([body.auth_index, body.url]);
    const [status, out] = set[body.url.includes('credits') || set.length === 1 ? 0 : 1];
    return {ok: true, status: 200, json: async () => ({status_code: status, body: JSON.stringify(out)})};
  }}); await r.enter();
  answers.set('k1', [[200, {usage: {limit: '200', remaining: '150', resetTime: iso(9000)}, limits: [{window: {duration: 300, timeUnit: 'TIME_UNIT_MINUTE'}, detail: {used: '100', limit: '100', reset_in: 60}}]}]]);
  answers.set('k2', [[200, {usages: {limit_month_total: {used_ratio: 0.25, reset_time: iso(500)}}}]]);
  answers.set('x1', [[200, {config: {currentPeriod: {type: 'USAGE_PERIOD_TYPE_WEEKLY', end: iso(700)}, creditUsagePercent: 41.6}}], [200, {config: {monthlyLimit: {val: 2000}, used: {val: 500}, billingPeriodEnd: iso(800)}}]]);
  answers.set('x2', [[200, {config: {currentPeriod: {type: 'USAGE_PERIOD_TYPE_WEEKLY', end: iso(700)}}}], [403, {}]]);
  answers.set('x3', [[401, {}], [401, {}]]);
  const rows = async id => { await r.call('GET', `platforms/${id}/accounts`); await settle(); return (await r.call('GET', `platforms/${id}/accounts`)).body.accounts.map(row => [row.state, ...row.quota.map(item => [item.name, item.usedPercent, item.resetsAt - NOW])]); };
  assert.deepEqual(await rows('kimi'), [['cooling', ['5 小时', 100, 60_000], ['每周', 25, 9000_000]], ['ready', ['每月', 25, 500_000]]]);
  assert.deepEqual(await rows('xai'), [['ready', ['每周', 42, 700_000], ['每月', 25, 800_000]], ['ready'], ['expired']]);
  assert.deepEqual(asked.filter(([id]) => id[0] === 'k').map(([, url]) => new URL(url).host), ['api.kimi.com', 'api.kimi.ai']);
});

test('platforms: many accounts at once, and each failure is named', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  const {accounts} = (await r.call('GET', 'platforms/codex/accounts')).body, ids = accounts.map(row => row.id);
  let {body} = await r.call('PATCH', 'platforms/codex/accounts', {ids: [...ids, 'gone'], enabled: false, group: '主力', tags: ['a', 'a', 'b'], priority: 5});
  assert.deepEqual([body.done.length, body.failed.map(row => row.id)], [2, ['gone']]);
  const after = (await r.call('GET', 'platforms/codex/accounts')).body.accounts[0];
  assert.deepEqual([after.state, after.group, after.tags, after.priority], ['off', '主力', ['a', 'b'], 5]);
  assert.equal((await r.call('PATCH', 'platforms/codex/accounts', {ids, proxyUrl: 'file:///x'})).status, 400);
  assert.equal((await r.call('PATCH', 'platforms/codex/accounts', {ids: [], enabled: true})).status, 400);
  ({body} = await r.call('POST', 'platforms/codex/accounts/remove', {ids: [ids[1]]}));
  assert.deepEqual([body.done.length, core.rows.length], [1, 2]);
  const claude = (await r.call('GET', 'platforms/claude/accounts')).body.accounts[0];
  assert.equal((await r.call('POST', 'platforms/codex/accounts/remove', {ids: [claude.id]})).body.failed.length, 1, 'an id from another platform is not touched');
  assert.equal((await r.call('GET', 'logs?kind=admin')).body.items[0].what, '删除 GPT 1 个账号');
});

test('platforms: signing in by web, by device code, and by file', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  const web = (await r.call('POST', 'platforms/codex/login', {})).body;
  assert.deepEqual([web.flow, web.url, web.userCode], ['web', 'https://auth.example/go', null]); assert.ok(!JSON.stringify(web).includes('state-1'));
  assert.equal((await r.call('GET', `platforms/codex/login/${web.loginId}`)).body.state, 'waiting');
  assert.equal((await r.call('POST', `platforms/codex/login/${web.loginId}/callback`, {url: 'http://localhost:1455/cb?code=1&state=other'})).status, 400);
  assert.equal((await r.call('POST', `platforms/xai/login/${web.loginId}/callback`, {url: 'http://localhost:1455/cb?code=1&state=state-1'})).status, 410);
  assert.equal((await r.call('POST', `platforms/codex/login/${web.loginId}/callback`, {url: 'http://localhost:1455/cb?code=1&state=state-1'})).status, 200);
  assert.equal((await r.call('GET', `platforms/codex/login/${web.loginId}`)).body.state, 'done');
  assert.equal((await r.call('POST', 'platforms/xai/login', {})).body.userCode, 'AB-12');
  assert.equal((await r.call('POST', 'platforms/gemini/login', {})).status, 501);
  const file = (name, value) => ({name, content: JSON.stringify(value)});
  const {body} = await r.call('POST', 'platforms/import', {files: [file('a.json', {type: 'kimi', email: 'new@mail.com', access_token: 'tok-1'}), file('b.json', {type: 'kimi', email: 'new@mail.com', access_token: 'tok-1'}), file('c.json', {type: '../x', token: 'tok-1'}), {name: 'd.json', content: '{'}]});
  assert.deepEqual([body.added.map(row => row.platform), body.skipped.length, body.failed.length, core.uploads], [['kimi'], 1, 2, ['kimi-new@mail.com.json']]);
});

test('platforms: own compatible platform, settings, and a line for chosen plans', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  assert.equal((await r.call('POST', 'platforms/custom', {name: 'X', baseUrl: 'http://x', keys: ['up-key'], models: ['m']})).status, 400);
  const made = (await r.call('POST', 'platforms/custom', {name: '我的平台', baseUrl: 'https://up.example/v1/', keys: ['up-key', 'up-key'], models: ['m', {name: 'n', alias: 'nn'}]})).body;
  assert.deepEqual([made.baseUrl, made.keys, made.models.at(-1).alias], ['https://up.example/v1', 1, 'nn']);
  assert.equal((await r.call('POST', 'platforms/custom', {name: '我的平台', baseUrl: 'https://up.example', keys: ['up-key'], models: ['m']})).status, 409);
  await r.call('PATCH', `platforms/${made.id}`, {enabled: false});
  assert.deepEqual([core.compat()[0].disabled, core.compat()[0]['api-key-entries'], 'auth-index' in core.compat()[0]], [true, [{'api-key': 'up-key'}], false], 'keys survive an edit that does not mention them');
  assert.equal((await r.call('DELETE', `platforms/${made.id}`)).status, 200); assert.equal(core.compat().length, 0);
  assert.equal((await r.call('PATCH', 'platforms/settings', {strategy: 'first'})).body.strategy, 'first');
  assert.equal((await r.call('PATCH', 'platforms/settings', {strategy: 'constructor'})).status, 400);
  assert.deepEqual((await r.call('PUT', 'platforms/codex/aliases', {aliases: [{name: 'gpt-5', alias: 'smart'}]})).body, [{name: 'gpt-5', alias: 'smart', keep: true}]);
  assert.equal((await r.call('POST', 'channels', {platform: 'codex', name: 'GPT 线', models: ['other'], plans: ['pro']})).status, 400);
  const line = (await r.call('POST', 'channels', {platform: 'codex', name: 'GPT 线', models: ['gpt-5', 'gpt-new'], plans: ['max', 'pro']})).body;
  assert.deepEqual([line.channel.plans, line.unpriced], [['pro', 'max'], ['gpt-new']]); assert.equal(r.channels.at(-1).key, 'gate-key');
});

test('platforms: official Claude keys are added up, switched off together and never read back', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  const listed = async () => (await r.call('GET', 'platforms')).body.platforms.filter(row => row.kind === 'custom');
  assert.deepEqual(await listed(), []);
  assert.equal((await r.call('POST', 'platforms/custom', {maker: 'other', keys: ['k-1']})).status, 400);
  assert.equal((await r.call('POST', 'platforms/custom', {maker: 'claude', keys: []})).status, 400);
  const made = (await r.call('POST', 'platforms/custom', {maker: 'claude', keys: ['k-1']})).body;
  assert.deepEqual([made.name, made.maker, made.keys, made.models, made.enabled], ['Claude 官方', 'claude', 1, [], true]);
  assert.deepEqual((await r.call('GET', `platforms/${made.id}/models`)).body.models, ['claude-a', 'claude-b'], 'no models of its own means all of them');
  core.made()['claude-api-key'][0]['proxy-url'] = 'http://p';
  await r.call('PATCH', `platforms/${made.id}`, {enabled: false});
  const more = (await r.call('POST', 'platforms/custom', {maker: 'claude', keys: ['k-2', 'k-1'], models: [{name: 'claude-a', alias: 'a'}]})).body;
  assert.deepEqual([more.keys, more.enabled, more.models], [2, false, [{name: 'claude-a', alias: 'a'}]]);
  const rows = core.made()['claude-api-key'];
  assert.deepEqual(rows.map(row => [row['api-key'], row['proxy-url'], row['excluded-models'], 'auth-index' in row]), [['k-1', 'http://p', ['*'], false], ['k-2', undefined, ['*'], false]]);
  await r.call('PATCH', `platforms/${made.id}`, {enabled: true, keys: ['k-2'], models: []});
  assert.deepEqual(core.made()['claude-api-key'], [{'api-key': 'k-2', models: [], 'excluded-models': []}]);
  assert.deepEqual((await listed()).map(row => [row.id, row.ready, row.keys]), [[made.id, 1, 1]]);
  assert.ok(!JSON.stringify([made, more, await listed()]).includes('k-1'));
  assert.equal((await r.call('DELETE', `platforms/${made.id}`)).status, 200);
  assert.deepEqual([core.made()['claude-api-key'], (await r.call('PATCH', `platforms/${made.id}`, {enabled: true})).status], [[], 404]);
});

test('platforms: older pools sit in the same list and a silent core is said out loud', async t => {
  const pool = {id: 'aws', name: 'AWS', list: async () => [{id: 'aws', name: 'Q', enabled: true, state: 'ready', quota: []}], refresh: async () => {}};
  const r = await rig(t, {core: async () => { throw new Error('down'); }, extra: [pool]}); await r.enter();
  const {body} = await r.call('GET', 'platforms');
  assert.deepEqual([body.message, body.platforms.map(row => [row.id, row.ready])], ['平台内核没有回应。', [['aws', 1]]]);
  assert.equal((await r.call('PATCH', 'platforms/aws/accounts', {ids: ['aws'], enabled: false})).status, 501);
  assert.equal((await r.call('PATCH', 'platforms/aws/accounts', {ids: ['aws'], group: 'g'})).body.done.length, 1);
  assert.equal((await r.call('GET', 'overview')).status, 200);
});

test('line status goes through its own endpoint and line settings reach the relay without touching other overrides', async t => {
  const r = await rig(t); await r.enter();
  assert.equal((await r.call('PATCH', 'channels/23', {enabled: false})).body.enabled, false);
  assert.equal(r.channels[0].status, 2);
  r.channels[0].param_override = '{"safety_identifier":"keep-me"}';
  r.channels[0].setting = '{"proxy":""}';
  let {body} = await r.call('PATCH', 'channels/23', {priority: 5, weight: 0, maxOutput: 4000, mapping: [{from: 'glm', to: 'glm-5.3'}]});
  assert.deepEqual([body.priority, body.weight, body.maxOutput, body.mapping], [5, 0, 4000, [{from: 'glm', to: 'glm-5.3'}]]);
  const override = JSON.parse(r.channels[0].param_override);
  assert.equal(override.safety_identifier, 'keep-me');
  assert.ok(override.operations.length >= 3 && override.operations.every(op => op.description === 'pinkie:cap'));
  assert.equal(r.channels[0].model_mapping, '{"glm":"glm-5.3"}');
  ({body} = await r.call('PATCH', 'channels/23', {maxOutput: null, mapping: []}));
  assert.deepEqual([body.maxOutput, body.mapping], [null, []]);
  assert.equal(r.channels[0].param_override, '{"safety_identifier":"keep-me"}');
  for (const bad of [{priority: 2000}, {weight: -1}, {maxOutput: 3}, {mapping: [{from: 'none', to: 'x'}]}, {mapping: [{from: 'glm', to: 'a,b'}]}]) assert.equal((await r.call('PATCH', 'channels/23', bad)).status, 400, JSON.stringify(bad));
});

test('settings show value, range and default, and only claim success after reading back', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  const all = async () => Object.fromEntries((await r.call('GET', 'settings')).body.groups.flatMap(group => group.items).map(item => [item.id, item]));
  let items = await all();
  assert.deepEqual([items['retry.times'].value, items['retry.times'].def, items['retry.times'].min, items['retry.times'].max], [10, 0, 0, 20]);
  assert.equal(items['limit.free.total'].value, null);
  assert.equal(items['rotate.wait'].value, 30);
  assert.equal((await r.call('PATCH', 'settings', {id: 'retry.times', value: 3})).body.value, 3);
  assert.equal(r.options.RetryTimes, '3');
  assert.equal((await r.call('PATCH', 'settings', {id: 'rotate.retry', value: 2})).body.value, 2);
  assert.equal((await r.call('PATCH', 'settings', {id: 'rotate.strategy', value: 'fill-first'})).body.value, 'fill-first');
  assert.equal((await r.call('PATCH', 'settings', {id: 'limit.pro.success', value: 50})).body.value, 50);
  assert.deepEqual(JSON.parse(r.options.ModelRequestRateLimitGroup), {pro: [0, 50]});
  assert.equal((await r.call('PATCH', 'settings', {id: 'limit.pro.success', value: null})).body.value, null);
  assert.equal(r.options.ModelRequestRateLimitGroup, '{}');
  for (const [id, value] of [['retry.times', 99], ['retry.times', 1.5], ['retry.times', '3'], ['limit.on', 'yes'], ['rotate.strategy', 'random'], ['retry.codes', 'abc'], ['limit.success', 0]]) assert.equal((await r.call('PATCH', 'settings', {id, value})).status, 400, `${id}=${value}`);
  assert.equal((await r.call('PATCH', 'settings', {id: 'nope', value: 1})).status, 404);
  r.trouble.stuck = 'RetryTimes';
  assert.equal((await r.call('PATCH', 'settings', {id: 'retry.times', value: 7})).body.error.code, 'NOT_APPLIED');
  items = await all();
  assert.equal(items['code.plan'].value, 'plus');
  await r.call('PATCH', 'settings', {id: 'alert.percent', value: 60});
  await r.call('PATCH', 'members/2', {plan: 'plus'});
  r.subs.at(-1).amount_used = 8 * USD * 0.7;
  assert.ok((await r.call('GET', 'overview')).body.alerts.some(item => item.text === '1 位会员本周用量超过 60%'));
});

test('tiers: weekly quota changes both plans; only long and free members are moved early', async t => {
  const r = await rig(t); await r.enter();
  await r.call('PATCH', 'members/2', {plan: 'pro', term: 'forever'});
  const {body} = await r.call('PATCH', 'tiers/pro', {weekly: 45.5});
  assert.deepEqual([body.weekly, body.times, body.stale, body.staleTimed], [45.5, 46, 1, 0]);
  assert.deepEqual(r.planRows.filter(plan => plan.title.startsWith('pinkie-pro')).map(plan => plan.total_amount), [45.5 * USD, 45.5 * USD]);
  assert.equal((await r.call('GET', 'plans')).body.find(plan => plan.id === 'pro').weekly, 45.5);
  assert.deepEqual((await r.call('POST', 'tiers/pro/apply', {})).body, {done: 1, skipped: 0});
  assert.equal((await r.call('GET', 'members/2')).body.weekly, 45.5);
  await r.call('PATCH', 'members/2', {plan: 'plus', term: 'month'});
  await r.call('PATCH', 'tiers/plus', {weekly: 10});
  assert.deepEqual((await r.call('POST', 'tiers/plus/apply', {})).body, {done: 0, skipped: 1});
  assert.deepEqual((await r.call('PATCH', 'tiers/plus', {models: ['甲', '甲', '乙']})).body.models, ['甲', '乙']);
  assert.deepEqual((await r.call('PATCH', 'tiers/plus', {models: null, weekly: null})).body.models, PLANS[1].models);
  assert.equal((await r.call('PATCH', 'tiers/plus', {weekly: 0})).status, 400);
  assert.equal((await r.call('PATCH', 'tiers/gold', {weekly: 1})).status, 404);
});

test('prices are per million, can be put back, and tiered ones are read only', async t => {
  const r = await rig(t); await r.enter();
  r.options.ModelRatio = '{"glm":0.5}'; r.options['billing_setting.billing_mode'] = '{"hy4-flash":"tiered_expr"}';
  let list = (await r.call('GET', 'prices')).body;
  assert.deepEqual(list.map(row => [row.model, row.mode, row.input, row.output]), [['glm', 'ratio', 1, 1], ['hy4-flash', 'tiered', null, null]]);
  const row = (await r.call('PATCH', 'prices', {model: 'glm', input: 3, output: 12})).body;
  assert.deepEqual([row.input, row.output, row.edited], [3, 12, true]);
  assert.deepEqual([JSON.parse(r.options.ModelRatio).glm, JSON.parse(r.options.CompletionRatio).glm], [1.5, 4]);
  const back = (await r.call('PATCH', 'prices', {model: 'glm', restore: true})).body;
  assert.deepEqual([back.input, back.output, back.edited], [1, 1, false]);
  assert.equal((await r.call('PATCH', 'prices', {model: 'hy4-flash', input: 1, output: 1})).status, 409);
  assert.equal((await r.call('PATCH', 'prices', {model: 'glm', input: 0, output: 1})).status, 400);
  assert.equal((await r.call('PATCH', 'prices', {model: 'nope', input: 1, output: 1})).status, 404);
});

test('the preset prompt goes on member lines only, a line can have its own, and turning it off takes it back', async t => {
  const r = await rig(t); await r.enter();
  assert.equal((await r.call('PUT', 'prompt', {enabled: true, text: ' '})).status, 400);
  r.channels[1].setting = '{"system_prompt":"手写的"}';
  let {body} = await r.call('PUT', 'prompt', {enabled: true, text: '回答用简体中文。'});
  assert.deepEqual([body.lines, body.applied, body.failed], [1, 1, []]);
  assert.deepEqual(JSON.parse(r.channels[0].setting), {system_prompt: '回答用简体中文。', system_prompt_override: true});
  assert.ok(JSON.parse(r.channels[0].param_override).operations.every(op => op.description === 'pinkie:prompt'));
  assert.equal(r.channels[1].setting, '{"system_prompt":"手写的"}');
  await r.call('PATCH', 'channels/23', {prompt: '这条单独的'});
  assert.equal(JSON.parse(r.channels[0].setting).system_prompt, '这条单独的');
  await r.call('PATCH', 'channels/23', {prompt: null});
  assert.equal(JSON.parse(r.channels[0].setting).system_prompt, '回答用简体中文。');
  await r.call('PUT', 'prompt', {enabled: false, text: '回答用简体中文。'});
  assert.equal(r.channels[0].setting, '');
  assert.equal(r.channels[0].param_override, '');
  assert.equal(r.channels[1].setting, '{"system_prompt":"手写的"}');
});

test('payment methods are stored for members and bad pictures are refused', async t => {
  const r = await rig(t); await r.enter();
  const method = {name: '支付宝', account: '测试账号', note: '仅管理员可见', qr: 'data:image/png;base64,iVBORw0KGgo='};
  assert.equal((await r.call('PUT', 'payment', {enabled: true, methods: []})).status, 400);
  assert.equal((await r.call('PUT', 'payment', {enabled: true, methods: [{name: '支付宝'}]})).status, 400);
  assert.equal((await r.call('PUT', 'payment', {enabled: true, methods: [{...method, qr: 'https://x/y.png'}]})).status, 400);
  assert.deepEqual((await r.call('PUT', 'payment', {enabled: true, methods: [method]})).body, {enabled: true, methods: [method], pending: ''});
  assert.equal(r.links.prepare("SELECT count(*) AS n FROM shared WHERE name = 'payment'").get().n, 1);
  const member = createMembership({db: r.links});
  assert.deepEqual(member.publicSupport(), {enabled: true, methods: [{name: method.name, qr: method.qr}]});
  assert.equal((await r.call('PUT', 'payment', {enabled: true, methods: [{name: '微信', account: '仅账号'}]})).status, 200);
  assert.deepEqual(member.publicSupport(), {enabled: false, methods: []});
});

test('until the link service is updated, the shared settings say they do not work yet', async t => {
  const r = await rig(t, {linkReady: async () => false}); await r.enter();
  const items = (await r.call('GET', 'settings')).body.groups.flatMap(group => group.items);
  assert.equal(items.find(item => item.id === 'free.auto').pending, '连接服务更新后才起作用');
  assert.equal(items.find(item => item.id === 'retry.times').pending, undefined);
  assert.equal((await r.call('PATCH', 'settings', {id: 'free.auto', value: false})).body.pending, '连接服务更新后才起作用');
  assert.equal((await r.call('GET', 'payment')).body.pending, '连接服务更新后才起作用');
  assert.equal((await r.call('GET', 'tiers')).body[0].pending, '连接服务更新后才起作用');
});

test('platforms: Copilot quota is asked with the GitHub token, which never comes back out', async t => {
  const core = fakeCore(), asked = [];
  core.rows.push({name: 'copilot-a.json', provider: 'copilot', auth_index: 'p1', email: 'dev@mail.com', disabled: false});
  const r = await rig(t, {core: async (target, init) => {
    if (target.includes('auth-files/download')) return {ok: true, status: 200, json: async () => ({type: 'copilot', access_token: 'tok-short', refresh_token: 'tok-github'})};
    const body = init.body ? JSON.parse(init.body) : null;
    if (!target.endsWith('/api-call') || body?.auth_index !== 'p1') return core.impl(target, init);
    asked.push(body.header.Authorization);
    return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({copilot_plan: 'individual', quota_reset_date: '2027-04-01', quota_snapshots: {premium_interactions: {entitlement: 300, percent_remaining: 75}, chat: {unlimited: true}, completions: {entitlement: 0}}})})};
  }}); await r.enter();
  await r.call('GET', 'platforms/copilot/accounts'); await settle();
  const {body} = await r.call('GET', 'platforms/copilot/accounts'), [row] = body.accounts;
  assert.deepEqual([row.state, row.plan, row.quota.map(item => [item.name, item.usedPercent])], ['ready', 'individual', [['高级请求', 25]]]);
  assert.equal(asked[0], 'token tok-github');
  assert.ok(!JSON.stringify(body).includes('tok-'));
});

test('platforms: Copilot signs in by device code through the v8 route', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  const {platforms} = (await r.call('GET', 'platforms')).body;
  assert.equal(platforms.find(item => item.id === 'copilot').flow, 'device');
  const {body} = await r.call('POST', 'platforms/copilot/login', {});
  assert.deepEqual([body.flow, body.userCode, body.url], ['device', 'ABCD-1234', 'https://github.com/login/device']);
});

const jwt = claims => `tok-h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.tok-s`;
const asFile = (name, value) => ({name, content: typeof value === 'string' ? value : JSON.stringify(value)});

test('transfer: every shape the desktop console and local clients write is recognised', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  const id = jwt({email: 'jwt@mail.com', 'https://api.openai.com/auth': {chatgpt_account_id: 'w1'}});
  const files = [
    asFile('codex-cle.json', [{type: 'codex', id_token: id, access_token: 'tok-a', refresh_token: 'tok-r', account_id: 'w1', email: 'cle@mail.com', account_password: 'tok-pw'}]),
    asFile('auth.json', {OPENAI_API_KEY: null, tokens: {id_token: id, access_token: 'tok-b', refresh_token: 'tok-r'}}),
    asFile('sub2api.json', {type: 'sub2api-data', version: 1, accounts: [{name: 'n', platform: 'openai', type: 'oauth', credentials: {access_token: 'tok-c', refresh_token: 'tok-r', email: 'sub@mail.com'}}]}),
    asFile('.credentials.json', {claudeAiOauth: {accessToken: 'tok-d', refreshToken: 'tok-r4', expiresAt: NOW}}),
    asFile('claude.json', [{email: 'cl@mail.com', auth_mode: 'oauth', claude_credentials_raw: {claudeAiOauth: {accessToken: 'tok-e', refreshToken: 'tok-r'}}}]),
    asFile('ag.json', [{email: 'ag@mail.com', refresh_token: '1//tok-f'}]),
    asFile('apps.json', {'github.com:Iv1.x': {user: 'gh-user', oauth_token: 'gho_tok-g'}}),
    asFile('grok.json', {'https://auth.x.ai::client': {key: 'tok-h', refresh_token: 'tok-r', email: 'gk@mail.com'}}),
    asFile('sa.json', {type: 'service_account', project_id: 'p1', client_email: 'sa@p1.iam', private_key: 'tok-key'}),
    asFile('bundle.json', {schema: 'cle-console.account-transfer', version: 1, platforms: {'github-copilot': {account_count: 1, exported_data: [{id: '1', github_login: 'copi', github_id: 5, github_access_token: 'tok-i', copilot_token: 'tok-j', created_at: 1, last_used: 1}]}, cursor: {account_count: 1, exported_data: [{email: 'c@mail.com', access_token: 'tok-k'}]}, codex: {account_count: 0, exported_data: []}}}),
    asFile('gemini.json', [{email: 'g@mail.com', access_token: 'tok-l', selected_auth_type: 'oauth-personal'}]),
    asFile('粘贴 1', '1//tok-m\nsk-ant-api03-tok-n'),
    asFile('wb.json', {format: 'cle-workbuddy-accounts', schemaVersion: 1, accounts: [{email: 'w@mail.com', access_token: 'tok-o'}]}),
    asFile('broken.json', '{'),
  ];
  const {body} = await r.call('POST', 'platforms/import/preview', {files});
  assert.deepEqual(body.items.map(item => `${item.platform ?? '-'}:${item.state}`), [
    'codex:new', 'codex:new', 'codex:new', 'claude:new', 'claude:new', 'antigravity:new', 'copilot:new', 'xai:new', 'vertex:new',
    'copilot:new', 'cursor:bad', 'gemini:bad', 'antigravity:new', 'custom-claude:new', 'workbuddy:bad', '-:bad']);
  assert.equal(core.uploads.length, 0, 'previewing writes nothing');
  const out = (await r.call('POST', 'platforms/import', {files})).body;
  assert.deepEqual([out.added.length, out.skipped.length, out.failed.length], [12, 0, 4]);
  const stored = [...core.disk.values()];
  assert.ok(!JSON.stringify(stored).includes('tok-pw'), 'passwords are never passed on');
  assert.deepEqual(stored.filter(file => file.type === 'copilot').map(file => file.refresh_token).sort(), ['gho_tok-g', 'tok-i']);
  assert.equal(stored.find(file => file.type === 'vertex').service_account.private_key, 'tok-key');
  assert.equal(stored.find(file => file.email === 'cl@mail.com').refresh_token, 'tok-r');
});

test('transfer: known accounts are skipped, or replaced when asked, keeping their settings', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  core.disk.set('codex-a.json', {type: 'codex', email: 'someone@mail.com', access_token: 'tok-old', priority: 3, note: '主号', proxy_url: 'http://tok-proxy:1'});
  const files = [asFile('a.json', {type: 'codex', email: 'someone@mail.com', account_id: 'acc', access_token: 'tok-new'})];
  assert.equal((await r.call('POST', 'platforms/import/preview', {files})).body.items[0].state, 'exists');
  assert.deepEqual([(await r.call('POST', 'platforms/import', {files})).body.skipped.length, core.uploads.length], [1, 0]);
  const out = (await r.call('POST', 'platforms/import', {files, overwrite: true})).body;
  assert.deepEqual([out.added[0].updated, core.uploads], [true, ['codex-a.json']]);
  const now = core.disk.get('codex-a.json');
  assert.deepEqual([now.access_token, now.priority, now.note, now.proxy_url], ['tok-new', 3, '主号', 'http://tok-proxy:1']);
});

test('transfer: hostile or oversized imports are refused', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  for (const files of [[], 'x', [asFile('a', Array.from({length: 501}, (_, i) => ({type: 'kimi', access_token: `tok-${i}`})))]]) assert.equal((await r.call('POST', 'platforms/import/preview', {files})).status, 400);
  const out = (await r.call('POST', 'platforms/import', {files: [asFile('a', {type: 'kimi', access_token: {deep: 1}}), asFile('b', 'null'), asFile('c', {type: '../x', token: 'tok'})]})).body;
  assert.deepEqual([out.added.length, out.failed.length, core.uploads.length], [0, 3, 0]);
});

test('transfer: export needs a session, is noted without secrets, and imports again', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl});
  assert.equal((await r.raw('POST', 'api/platforms/export', {platform: 'codex'})).status, 401);
  await r.enter();
  assert.equal((await r.raw('POST', 'api/platforms/export', {platform: 'codex'}, {'X-Pinkie-Console': ''})).status, 403);
  const take = async body => { const res = await r.raw('POST', 'api/platforms/export', body); assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'no-store'); return res.json(); };
  const one = await take({platform: 'codex'});
  assert.deepEqual([one.count, one.data.length, one.data[0].type, 'proxy_url' in one.data[0]], [2, 2, 'codex', false]);
  assert.match(one.name, /^pinkie-codex-\d{8}-\d{4}\.json$/);
  const listed = (await r.call('GET', 'platforms/codex/accounts')).body.accounts;
  assert.equal((await take({platform: 'codex', ids: [listed[1].id]})).data.length, 1);
  const all = await take({});
  assert.deepEqual([all.data.schema, all.data.version, Object.keys(all.data.platforms).sort(), all.data.platforms.claude_manager.account_count], ['cle-console.account-transfer', 1, ['claude_manager', 'codex'], 1]);
  assert.equal(all.data.platforms.claude_manager.exported_data[0].claude_credentials_raw.claudeAiOauth.accessToken, 'tok-i3');
  const log = (await r.call('GET', 'logs?kind=admin')).body.items.map(item => item.what);
  assert.ok(log.includes('导出 3 个账号')); assert.doesNotMatch(JSON.stringify([log, r.logged]), /tok-/);
  // 拿导出的文件灌进一个空内核：一个不少
  const fresh = fakeCore(), second = await rig(t, {core: fresh.impl}); await second.enter();
  fresh.rows.length = 0;
  const back = (await second.call('POST', 'platforms/import', {files: [asFile(all.name, all.data)]})).body;
  assert.deepEqual([back.added.length, back.failed.length], [3, 0]);
  assert.deepEqual([...fresh.disk.values()].map(file => file.access_token).sort(), ['tok-i1', 'tok-i2', 'tok-i3']);
  assert.equal((await r.call('POST', 'platforms/export', {platform: 'custom-claude'})).status, 501);
});

test('pages: only known file types inside the folder', async t => {
  const r = await rig(t);
  const home = await r.raw('GET', ''); assert.equal(home.status, 200); assert.match(home.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await r.raw('GET', '', null, {'If-None-Match': home.headers.get('etag')})).status, 304);
  for (const bad of ['.env', 'key.pem', '..%2f..%2fpackage.json', '%', 'nothing.js']) assert.equal((await r.raw('GET', bad)).status, 404, bad);
  assert.equal(r.logged.length, 0);
});

test('pages: an update changes the address of every script, so nobody keeps an old one', async t => {
  const r = await rig(t); fs.mkdirSync(path.join(r.root, 'js')); const js = path.join(r.root, 'js', 'main.js');
  fs.writeFileSync(js, 'one'); fs.writeFileSync(path.join(r.root, 'index.html'), '<script src="js/main.js"></script>');
  const address = async () => /src="(v-[0-9a-f]{12}\/js\/main\.js)"/.exec(await (await r.raw('GET', '')).text())[1];
  const before = await address(), served = await r.raw('GET', before);
  assert.deepEqual([served.status, await served.text(), served.headers.get('cache-control')], [200, 'one', 'private, no-cache']);
  fs.writeFileSync(js, 'two'); const after = await address();
  assert.notEqual(after, before); assert.equal(await (await r.raw('GET', after)).text(), 'two');
  for (const bad of ['v-000000000000/.env', 'v-000000000000/..%2f..%2fpackage.json']) assert.equal((await r.raw('GET', bad)).status, 404, bad);
});

test('words for people', () => {
  assert.equal(plain('All credentials are cooling down'), '上游限流，正在冷却。');
  assert.equal(plain('odd http://10.0.0.1/x thing'), 'odd thing');
  assert.equal(maskName('ab@c.d'), 'ab***@c.d');
});

test('import refuses an account file that would send traffic somewhere unofficial', async () => {
  const {recognise} = await import('../services/control-center/transfer.mjs');
  const one = (type, extra) => recognise([{name: 'a.json', content: JSON.stringify({type, email: 'a@mail.com', access_token: 'tok-a', refresh_token: 'tok-r', ...extra})}])[0];
  for (const base_url of ['https://evil.example/v1', 'http://api.openai.com', 'https://api.openai.com.evil.example', 'https://openai.com@evil.example', 'http://127.0.0.1:8317', 7]) assert.match(one('codex', {base_url}).error, /不是官方/);
  assert.match(one('xai', {token_endpoint: 'https://evil.example/token'}).error, /不是官方/);
  assert.match(one('codex', {metadata: {base_url: 'https://evil.example'}}).error, /不是官方/);
  assert.equal(one('codex', {base_url: 'https://chatgpt.com/backend-api/codex'}).error, undefined);
  assert.equal(one('copilot', {base_url: 'https://api.individual.githubcopilot.com'}).error, undefined);
  assert.equal(one('codex', {proxy_url: 'socks5://evil.example:1080'}).data.proxy_url, undefined);
});

test('transfer: community formats (CSV, JSONL, Base64, separated tokens, sk-ant-ort, typeless sub2api, CC-Switch, Any2API, Kimi CLI, Meta DCA)', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  const b64 = Buffer.from(JSON.stringify({type: 'kimi', email: 'b64@mail.com', access_token: 'tok-b64'})).toString('base64');
  const files = [
    asFile('lines.txt', [
      'user1@mail.com----tok-pw-drop----rt_codex_tok-1',
      'sk-ant-ort01-tok-oauth-refresh-123456',
      'sk-ant-api03-tok-apikey-123456',
    ].join('\n')),
    asFile('accounts.csv', 'email,platform,access_token,refresh_token,password\ncsv@mail.com,codex,tok-csv-a,tok-csv-r,tok-pw-csv\n'),
    asFile('batch.jsonl', `${JSON.stringify({type: 'kimi', email: 'jl1@mail.com', access_token: 'tok-jl1'})}\n${JSON.stringify({type: 'devin', email: 'jl2@mail.com', access_token: 'tok-jl2'})}`),
    asFile('encoded.txt', b64),
    asFile('any-auto.json', {proxies: [], accounts: [{name: 'sub@mail.com', platform: 'openai', credentials: {access_token: 'tok-sub-a', refresh_token: 'tok-sub-r'}}]}),
    asFile('ccswitch.json', {env: {ANTHROPIC_AUTH_TOKEN: 'sk-ant-api03-tok-ccswitch'}}),
    asFile('any2api.json', {providers: {chatgptConfig: {accessToken: 'tok-a2a', refreshToken: 'tok-a2ar', email: 'a2a@mail.com'}}}),
    asFile('meta.json', {type: 'meta', email: 'm@mail.com', dca_token: 'tok-dca'}),
  ];
  const {body: prev} = await r.call('POST', 'platforms/import/preview', {files});
  assert.deepEqual(prev.items.map(item => `${item.platform}:${item.state}`), [
    'codex:new', 'claude:new', 'custom-claude:new', 'codex:new', 'kimi:new', 'devin:new', 'kimi:new', 'codex:new', 'custom-claude:new', 'codex:new', 'meta:new',
  ]);
  assert.ok(prev.items.every(item => typeof item.format === 'string' && item.format.length > 0), 'preview includes detected format badge');
  const {body: out} = await r.call('POST', 'platforms/import', {files});
  assert.deepEqual([out.added.length, out.failed.length], [11, 0]);
  const stored = [...core.disk.values()];
  assert.ok(!JSON.stringify(stored).includes('tok-pw'), 'passwords from CSV and delimited token lines are stripped');
  const claudeOAuth = stored.find(item => item.type === 'claude');
  assert.equal(claudeOAuth.refresh_token, 'sk-ant-ort01-tok-oauth-refresh-123456', 'sk-ant-ort goes to claude OAuth refresh_token, NOT custom-claude API key');
  assert.equal(core.made()['claude-api-key'].length, 2, 'only sk-ant-api03 keys go to claude-api-key');
});

test('transfer: all 7 export formats work and round-trip cleanly without secrets in logs', async t => {
  const core = fakeCore(), r = await rig(t, {core: core.impl}); await r.enter();
  const {formats} = (await r.call('GET', 'platforms/export-formats')).body;
  assert.deepEqual(formats.map(f => f.id), ['portable', 'cpa', 'sub2api', 'client', 'jsonl', 'csv', 'tokens']);
  const take = async body => { const res = await r.raw('POST', 'api/platforms/export', body); assert.equal(res.status, 200); return res.json(); };
  for (const format of ['cpa', 'sub2api', 'client', 'jsonl', 'csv', 'tokens']) {
    const out = await take({format});
    assert.equal(out.format, format);
    assert.equal(out.count, 3);
    if (format === 'jsonl') assert.equal(out.text.trim().split('\n').length, 3);
    if (format === 'csv') assert.match(out.text, /^platform,email,/);
    if (format === 'tokens') assert.equal(out.text.trim().split('\n').length, 3);
    if (format === 'sub2api') assert.equal(out.data.type, 'sub2api-data');
    if (format === 'cpa') assert.equal(out.data.length, 3);
    // 可逆格式导入到空内核能还原
    if (['cpa', 'sub2api', 'jsonl', 'csv'].includes(format)) {
      const fresh = fakeCore(), second = await rig(t, {core: fresh.impl}); await second.enter();
      fresh.rows.length = 0;
      const content = out.text ?? JSON.stringify(out.data);
      const back = (await second.call('POST', 'platforms/import', {files: [{name: out.name, content}]})).body;
      assert.deepEqual([format, back.added.length, back.failed.length], [format, 3, 0]);
    }
  }
  const log = (await r.call('GET', 'logs?kind=admin')).body.items.map(item => item.what);
  assert.ok(log.some(item => item.includes('（sub2api）')));
  assert.doesNotMatch(JSON.stringify([log, r.logged]), /tok-/);
});

test('quota: Antigravity, Google Ultra, Claude UA/profile, Codex UA, Copilot free tier, Devin, and Meta', async t => {
  const core = fakeCore(), seenHeaders = new Map();
  core.rows.length = 0;
  core.rows.push(
    {name: 'ag-1.json', provider: 'antigravity', auth_index: 'ag1', email: 'ag1@mail.com', disabled: false},
    {name: 'ag-2.json', provider: 'antigravity', auth_index: 'ag2', email: 'ag2@mail.com', disabled: false},
    {name: 'gu-1.json', provider: 'google-ultra', auth_index: 'gu1', email: 'gu1@mail.com', disabled: false},
    {name: 'cl-1.json', provider: 'claude', auth_index: 'cl1', email: 'cl1@mail.com', disabled: false},
    {name: 'cx-1.json', provider: 'codex', auth_index: 'cx1', email: 'cx1@mail.com', disabled: false},
    {name: 'cp-1.json', provider: 'copilot', auth_index: 'cp1', email: 'cp1@mail.com', disabled: false},
    {name: 'dv-1.json', provider: 'devin', auth_index: 'dv1', email: 'dv1@mail.com', disabled: false},
    {name: 'mt-1.json', provider: 'meta', auth_index: 'mt1', email: 'mt1@mail.com', disabled: false},
  );
  const iso = sec => new Date(NOW + sec * 1000).toISOString();
  const r = await rig(t, {core: async (target, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (target.includes('auth-files/download')) {
      const name = new URL(target).searchParams.get('name');
      if (name === 'cp-1.json') return {ok: true, status: 200, json: async () => ({type: 'copilot', refresh_token: 'tok-gh'})};
      if (name.startsWith('ag-')) return {ok: true, status: 200, json: async () => ({type: 'antigravity', project_id: 'proj-1'})};
      if (name === 'mt-1.json') return {ok: true, status: 200, json: async () => ({type: 'meta', dca_token: 'dca:tok-meta'})};
      return {ok: true, status: 200, json: async () => ({type: 'x'})};
    }
    if (!target.endsWith('/api-call')) return core.impl(target, init);
    seenHeaders.set(body.auth_index, body.header);
    if (body.auth_index === 'ag1' && body.url.includes('retrieveUserQuotaSummary')) return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({quotaGroups: [{groupName: 'Gemini Pro', buckets: [{remainingFraction: 0.7, resetTime: iso(600)}]}]})})};
    if (body.auth_index === 'ag2' && body.url.includes('fetchAvailableModels')) return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({models: {'claude-sonnet': {quotaInfo: {remainingFraction: 0.25, resetTime: iso(900)}}}})})};
    if (body.auth_index === 'ag2') return {ok: true, status: 200, json: async () => ({status_code: 404, body: '{}'})};
    if (body.auth_index === 'gu1') return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({remainingPercentage: 60, resetTime: iso(1200)})})};
    if (body.auth_index === 'cl1' && body.url.includes('/usage')) return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({five_hour: {utilization: 30, resets_at: iso(300)}, seven_day_sonnet: {utilization: 20, resets_at: iso(800)}})})};
    if (body.auth_index === 'cl1' && body.url.includes('/profile')) return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({organization: {rate_limit_tier: 'default_claude_max_20x'}, account: {has_claude_max: true}})})};
    if (body.auth_index === 'cx1') return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({planType: 'pro', rateLimit: {primaryWindow: {usedPercent: 15, limitWindowSeconds: 18000, resetAt: S + 500}}, additionalRateLimits: [{limitName: 'Codex Spark', rateLimit: {primaryWindow: {usedPercent: 45, resetAt: S + 600}}}]})})};
    if (body.auth_index === 'cp1') return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({copilot_plan: 'free', quota_reset_date_utc: iso(1500), limited_user_quotas: {chat: 40, completions: 1500}, monthly_quotas: {chat: 50, completions: 2000}})})};
    if (body.auth_index === 'dv1') return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({userStatus: {planStatus: {planInfo: {planName: 'Team'}, availablePromptCredits: 120, monthlyPromptCredits: 400, nextResetTime: iso(1800)}}})})};
    if (body.auth_index === 'mt1') return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({is_subs_active: true, subs_tier_name: 'Meta Pro', subs_usage: {window: {used_percent: 20, window_duration_mins: 300, resets_at: iso(400)}, weekly: {used_percent: 35, resets_at: iso(1400)}}})})};
    return {ok: true, status: 200, json: async () => ({status_code: 404, body: '{}'})};
  }}); await r.enter();
  const pull = async id => { await r.call('GET', `platforms/${id}/accounts`); await settle(); return (await r.call('GET', `platforms/${id}/accounts`)).body.accounts; };
  const [ag1, ag2] = await pull('antigravity');
  assert.deepEqual([ag1.quota[0].usedPercent, ag2.quota[0].usedPercent], [30, 75]);
  const [gu1] = await pull('google-ultra');
  assert.deepEqual([gu1.plan, gu1.quota[0].usedPercent], ['AI Ultra', 40]);
  const [cl1] = await pull('claude');
  assert.deepEqual([cl1.plan, cl1.quota.map(q => q.usedPercent)], ['Max 20x', [30, 20]]);
  assert.match(seenHeaders.get('cl1')['User-Agent'], /^claude-cli\//);
  const [cx1] = await pull('codex');
  assert.deepEqual([cx1.plan, cx1.quota.map(q => q.usedPercent)], ['pro', [15, 45]]);
  assert.match(seenHeaders.get('cx1')['User-Agent'], /^codex-tui\//);
  const [cp1] = await pull('copilot');
  assert.deepEqual([cp1.plan, cp1.quota.map(q => [q.name, q.usedPercent])], ['free', [['对话', 20], ['补全', 25]]]);
  const [dv1] = await pull('devin');
  assert.deepEqual([dv1.plan, dv1.quota[0].usedPercent, dv1.quota[0].left], ['Team', 70, 120]);
  const [mt1] = await pull('meta');
  assert.deepEqual([mt1.plan, mt1.quota.map(q => q.usedPercent)], ['Meta Pro', [20, 35]]);
});

test('login: Claude code#state, xAI raw code, proxyUrl via v8, Kimi intl, google-ultra, real error and cancel', async t => {
  const core = fakeCore(), seen = [];
  let statusReply = {status: 'wait'};
  const r = await rig(t, {core: async (target, init) => {
    const url = new URL(target), at = `${init.method} ${url.pathname.replace('/v0/management/', '').replace('/v8/management/', 'v8:')}`;
    const body = init.body ? JSON.parse(init.body) : null;
    seen.push([at, body, url.searchParams.toString()]);
    const reply = (data, status = 200) => ({ok: status < 300, status, json: async () => data});
    if (at === 'GET anthropic-auth-url') return reply({url: 'https://claude.ai/oauth', state: 'st-claude'});
    if (at === 'GET xai-auth-url') return reply({url: 'https://accounts.x.ai/authorize', state: 'st-xai', flow: 'browser'});
    if (at === 'GET kimi-ai-auth-url') return reply({url: 'https://kimi.ai/device', state: 'st-kimi-ai', user_code: 'KM-99'});
    if (at === 'GET v8:oauth/auth-url' && url.searchParams.get('provider') === 'google-ultra') return reply({url: 'https://accounts.google.com/o/oauth2', state: 'st-ultra', flow: 'browser'});
    if (at === 'POST v8:oauth/auth-url') return reply({url: 'https://auth.openai.com/proxied', state: 'st-proxy', flow: 'browser'});
    if (at === 'POST oauth-callback' || at === 'POST v8:oauth/callback') return reply({status: 'ok'});
    if (at === 'GET get-auth-status' || at === 'GET v8:oauth/status') return reply(statusReply);
    if (at === 'DELETE oauth-session' || at === 'DELETE v8:oauth/session') return reply({status: 'ok'});
    return core.impl(target, init);
  }}); await r.enter();

  // Claude code#state 回调 + provider
  const cl = (await r.call('POST', 'platforms/claude/login', {})).body;
  assert.equal((await r.call('POST', `platforms/claude/login/${cl.loginId}/callback`, {url: 'my-code-123#st-claude'})).status, 200);
  const clCb = seen.find(([at]) => at === 'POST oauth-callback');
  assert.deepEqual([clCb[1].provider, clCb[1].code, clCb[1].state], ['anthropic', 'my-code-123', 'st-claude']);

  // xAI 纯 code 回调 + 真实报错展示
  const xa = (await r.call('POST', 'platforms/xai/login', {})).body;
  assert.equal(xa.flow, 'web');
  assert.equal((await r.call('POST', `platforms/xai/login/${xa.loginId}/callback`, {url: 'raw-xai-code-999'})).status, 200);
  statusReply = {status: 'error', error: 'status 401 invalid_grant'};
  assert.match((await r.call('GET', `platforms/xai/login/${xa.loginId}`)).body.message, /重新登录/);

  // proxyUrl 走 v8 POST + 校验协议 + 取消会话
  assert.equal((await r.call('POST', 'platforms/codex/login', {proxyUrl: 'file:///etc/passwd'})).status, 400);
  const px = (await r.call('POST', 'platforms/codex/login', {proxyUrl: 'socks5://127.0.0.1:1080'})).body;
  assert.equal(px.url, 'https://auth.openai.com/proxied');
  assert.equal((await r.call('DELETE', `platforms/codex/login/${px.loginId}`)).status, 200);
  assert.ok(seen.some(([at, , q]) => at === 'DELETE v8:oauth/session' && q.includes('st-proxy')));
  assert.equal((await r.call('GET', `platforms/codex/login/${px.loginId}`)).status, 410);

  // Kimi 国际版 + Google AI Ultra
  const km = (await r.call('POST', 'platforms/kimi/login', {realm: 'intl'})).body;
  assert.deepEqual([km.flow, km.userCode], ['device', 'KM-99']);
  const gu = (await r.call('POST', 'platforms/google-ultra/login', {})).body;
  assert.equal(gu.flow, 'web');
});

test('platforms: all 5 official makers and GitHub plugin store discovery/install/remove', async t => {
  const core = fakeCore();
  const plugins = [{id: 'cpa-qwen', name: 'Qwen 插件', description: '通义千问', version: '1.0.0', providers: ['qwen'], oauth_providers: ['qwen'], registered: true, enabled: true, effective_enabled: true, license: 'MIT', repository: 'https://github.com/example/qwen', installed: false}];
  const r = await rig(t, {core: async (target, init) => {
    const url = new URL(target), at = `${init.method} ${url.pathname.replace('/v0/management/', '').replace('/v8/management/', 'v8:')}`;
    const reply = (data, status = 200) => ({ok: status < 300, status, json: async () => data});
    if (at === 'GET v8:plugins') return reply({plugins: plugins.filter(p => p.installed)});
    if (at === 'GET v8:plugins/store') return reply({plugins_enabled: true, plugins});
    if (at === 'POST v8:plugins/store/cpa-qwen/install') { plugins[0].installed = true; return reply({status: 'ok', version: '1.0.0'}); }
    if (at === 'DELETE v8:plugins/cpa-qwen') { plugins[0].installed = false; return reply({status: 'ok'}); }
    return core.impl(target, init);
  }}); await r.enter();

  // OpenAI / xAI / Vertex 官方钥匙
  for (const maker of ['codex', 'xai', 'vertex']) {
    const made = (await r.call('POST', 'platforms/custom', {maker, keys: [`k-${maker}`]})).body;
    assert.equal(made.maker, maker);
    assert.equal((await r.call('GET', `platforms/${made.id}/models`)).body.models[0], `${maker}-m1`);
    assert.equal((await r.call('DELETE', `platforms/${made.id}`)).status, 200);
  }

  // 插件商店列出、安装（动态出现在平台列表）、卸载
  const before = (await r.call('GET', 'plugins')).body;
  assert.deepEqual([before.plugins.length, before.plugins[0].installed], [1, false]);
  assert.equal((await r.call('POST', 'plugins/install', {id: 'cpa-qwen'})).status, 200);
  assert.ok((await r.call('GET', 'platforms')).body.platforms.some(p => p.id === 'qwen' && p.plugin === true));
  assert.equal((await r.call('DELETE', 'plugins/cpa-qwen')).status, 200);
  assert.equal((await r.call('GET', 'plugins')).body.plugins[0].installed, false);
});

test('channels: dev tier and bulk column select-all skip self-use channels', async t => {
  const r = await rig(t); await r.enter();
  // 加一条仅自用（cursor/auto）线路，确保批量全选开发者档会自动跳过它
  r.channels.push({id: 77, type: 1, name: 'Cursor 自用', status: 1, group: 'default', models: 'cursor/auto', key: 'sk-secret'});
  const bulkOn = (await r.call('POST', 'channels/plans', {tier: 'dev', enabled: true})).body;
  assert.deepEqual(bulkOn.updated.sort((a, b) => a - b), [9, 23]);
  assert.deepEqual(bulkOn.skipped.map(s => s.id), [77]);
  assert.ok(bulkOn.channels.find(c => c.id === 23).plans.includes('dev'));
  assert.deepEqual(bulkOn.channels.find(c => c.id === 77).plans, []);
  const bulkOff = (await r.call('POST', 'channels/plans', {tier: 'dev', enabled: false})).body;
  assert.deepEqual(bulkOff.updated.sort((a, b) => a - b), [9, 23]);
  assert.ok(!bulkOff.channels.find(c => c.id === 23).plans.includes('dev'));
  assert.equal((await r.call('POST', 'channels/plans', {tier: 'gold', enabled: true})).status, 400);
});

test('quota: Gemini CLI loadCodeAssist+retrieveUserQuota, Codex downloaded account_id, Cursor web usage fallback, and multi-shape plugin quota', async t => {
  const core = fakeCore(), seenHeaders = [];
  core.rows.push(
    {name: 'gemini-cli-1.json', provider: 'gemini', auth_index: 'gem1', email: 'g@gmail.com', disabled: false},
    {name: 'codex-team.json', provider: 'codex', auth_index: 'cxTeam', email: 'team@oai.com', disabled: false},
    {name: 'cursor-web.json', provider: 'cursor', auth_index: 'curWeb', email: 'c@cursor.com', disabled: false},
  );
  const r = await rig(t, {core: async (target, init) => {
    const url = new URL(target);
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.pathname.endsWith('/auth-files/download')) {
      const n = url.searchParams.get('name');
      if (n === 'codex-team.json') return {ok: true, status: 200, json: async () => ({account_id: 'org-acc-777', access_token: 't'})};
      if (n === 'cursor-web.json') return {ok: true, status: 200, json: async () => ({account_id: 'auth0|user_999', access_token: 't'})};
      if (n === 'gemini-cli-1.json') return {ok: true, status: 200, json: async () => ({type: 'gemini'})};
    }
    if (url.pathname.endsWith('/api-call')) {
      seenHeaders.push([body.auth_index, body.url, body.header]);
      if (body.auth_index === 'gem1' && body.url.includes('loadCodeAssist')) {
        return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({cloudaicompanionProject: 'proj-g1', currentTier: {name: 'Google AI Pro'}})})};
      }
      if (body.auth_index === 'gem1' && body.url.includes('retrieveUserQuota')) {
        return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({buckets: [{modelId: 'gemini-2.5-pro', remainingFraction: 0.6, resetTime: new Date(NOW + 3600_000).toISOString()}, {modelId: 'gemini-2.5-flash', remainingFraction: 0.9, resetTime: new Date(NOW + 7200_000).toISOString()}]})})};
      }
      if (body.auth_index === 'cxTeam') {
        return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({plan_type: 'team', rate_limit: {primary_window: {used_percent: 35, limit_window_seconds: 18000, reset_at: S + 3600}}})})};
      }
      if (body.auth_index === 'curWeb' && body.url.includes('GetCurrentPeriodUsage')) {
        return {ok: true, status: 200, json: async () => ({status_code: 404, body: '{}'})};
      }
      if (body.auth_index === 'curWeb' && body.url.includes('cursor.com/api/usage')) {
        return {ok: true, status: 200, json: async () => ({status_code: 200, body: JSON.stringify({'gpt-4': {numRequests: 120, maxRequestUsage: 500}, startOfMonth: new Date(NOW - 5 * 86400_000).toISOString()})})};
      }
    }
    return core.impl(target, init);
  }}); await r.enter();

  const {platforms} = (await r.call('GET', 'platforms')).body;
  const gemPlat = platforms.find(p => p.id === 'gemini');
  assert.deepEqual(gemPlat.windows.map(w => [w.name, w.usedPercent]), [['Pro', 40], ['Flash', 10]], 'Gemini CLI quotas populate right on first overview load');
  const {accounts: [gemAcc]} = (await r.call('GET', 'platforms/gemini/accounts')).body;
  assert.equal(gemAcc.plan, 'Google AI Pro');

  const cxCall = seenHeaders.find(([id]) => id === 'cxTeam');
  assert.equal(cxCall[2]['ChatGPT-Account-Id'], 'org-acc-777', 'Codex downloads missing account_id for ChatGPT-Account-Id header');

  const {accounts: [curAcc]} = (await r.call('GET', 'platforms/cursor/accounts')).body;
  assert.deepEqual([curAcc.quota[0].name, curAcc.quota[0].usedPercent, curAcc.quota[0].left, curAcc.quota[0].total], ['快速请求', 24, 380, 500]);

  // 通用插件额度解析支持 buckets[]、windows[]、usage 三种社区形态
  assert.equal(normalizePluginQuotaPayload({buckets: [{name: '每日', remainingFraction: 0.75}]}).quota[0].usedPercent, 25);
  assert.equal(normalizePluginQuotaPayload({windows: [{label: '月额', remainingPercent: 80}]}).quota[0].usedPercent, 20);
  const uq = normalizePluginQuotaPayload({plan: 'Pro', usage: {used: 30, limit: 100}});
  assert.deepEqual([uq.plan, uq.quota[0].usedPercent, uq.quota[0].left], ['Pro', 30, 70]);
});

test('member MD memory: CRUD, revisions, single-file rollback, deleted recovery, backups with safety snapshot, import, JSON/ZIP export, and purge on delete', async t => {
  const r = await rig(t); await r.enter();

  // 1. 列表总览包含普通会员（不含管理员）的记忆统计
  const list0 = (await r.call('GET', 'memories')).body;
  assert.equal(list0.members.length, 1);
  assert.deepEqual([list0.members[0].id, list0.members[0].fileCount], [2, 0]);

  // 2. 路径越界与非法后缀被拒绝
  assert.equal((await r.call('PUT', 'memories/2/file', {mode: 'chat', path: '../secret.md', content: 'x'})).status, 400);
  assert.equal((await r.call('PUT', 'memories/2/file', {mode: 'chat', path: 'script.sh', content: 'x'})).status, 400);
  assert.equal((await r.call('PUT', 'memories/2/file', {mode: 'invalid', path: 'USER.md', content: 'x'})).status, 400);

  // 3. 新建并编辑 MD 记忆文件，自动记录版本历史
  const c1 = (await r.call('PUT', 'memories/2/file', {mode: 'chat', path: 'USER.md', content: '# 用户\n- 称呼：阿宝\n', note: '建档'})).body;
  assert.equal(c1.file.version, 1);
  assert.equal(c1.changed, true);
  const c2 = (await r.call('PUT', 'memories/2/file', {mode: 'chat', path: 'USER.md', content: '# 用户\n- 称呼：阿宝\n- 偏好：极简\n', note: '补充偏好'})).body;
  assert.equal(c2.file.version, 2);
  await r.call('PUT', 'memories/2/file', {mode: 'project', path: 'memory/INDEX.md', content: '# Index\n- super-pinkie\n'});

  const got = (await r.call('GET', 'memories/2/file?mode=chat&path=USER.md')).body;
  assert.equal(got.revisions.length, 2);
  const v1RevId = got.revisions.find(x => x.version === 1).id;

  // 4. 创建整库手动备份快照
  const snap = (await r.call('POST', 'memories/2/backups', {label: '上线前基线'})).body;
  assert.deepEqual([snap.label, snap.fileCount], ['上线前基线', 2]);

  // 5. 单文件一键回滚到 v1（生成 v3）
  const rb = (await r.call('POST', 'memories/2/file/rollback', {revisionId: v1RevId})).body;
  assert.equal(rb.file.version, 3);
  assert.equal(rb.file.content, '# 用户\n- 称呼：阿宝\n');

  // 6. 删除文件进入已删除留档，可一键恢复
  assert.equal((await r.call('POST', 'memories/2/file/delete', {mode: 'project', path: 'memory/INDEX.md'})).status, 200);
  const detailAfterDel = (await r.call('GET', 'memories/2')).body;
  assert.equal(detailAfterDel.files.length, 1);
  assert.equal(detailAfterDel.deleted.length, 1);
  const delRevId = detailAfterDel.deleted[0].revisionId;
  const recovered = (await r.call('POST', 'memories/2/file/rollback', {revisionId: delRevId})).body;
  assert.equal(recovered.file.path, 'memory/INDEX.md');
  assert.match(recovered.file.content, /super-pinkie/);

  // 7. 批量覆盖导入（自动创建 pre_import 保护快照）
  const imp = (await r.call('POST', 'memories/2/import', {
    replace: true,
    files: [{mode: 'learning', path: 'MEMORY.md', content: '# 学习记忆\n只剩这一份\n'}],
  })).body;
  assert.deepEqual([imp.imported, imp.removed, imp.safetyBackup.kind], [1, 2, 'pre_import']);
  assert.deepEqual((await r.call('GET', 'memories/2')).body.files.map(f => `${f.mode}/${f.path}`), ['learning/MEMORY.md']);

  // 8. 整库回滚至「上线前基线」：自动先建 pre_rollback 保护快照，恢复原有 2 份并清理多余文件
  const restored = (await r.call('POST', `memories/2/backups/${snap.id}/restore`, {})).body;
  assert.deepEqual([restored.restored, restored.removed, restored.safetyBackup.kind], [2, 1, 'pre_rollback']);
  const afterRestore = (await r.call('GET', 'memories/2')).body;
  assert.deepEqual(afterRestore.files.map(f => `${f.mode}/${f.path}`), ['chat/USER.md', 'project/memory/INDEX.md']);
  assert.match((await r.call('GET', 'memories/2/file?mode=chat&path=USER.md')).body.file.content, /偏好：极简/);

  // 9. JSON 导出与 ZIP 下载均可正常工作
  const bundle = (await r.call('GET', 'memories/2/export')).body;
  assert.deepEqual([bundle.format, bundle.files.length], ['super-pinkie-member-memory-v1', 2]);
  const zipRes = await r.raw('GET', 'api/memories/2/export.zip');
  assert.equal(zipRes.status, 200);
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());
  assert.equal(zipBuf.subarray(0, 2).toString('ascii'), 'PK');
  assert.ok(zipBuf.includes(Buffer.from('chat/USER.md')));

  // 10. 删除会员时一并清理其托管记忆、修订与备份记录
  assert.equal((await r.call('POST', 'members/2/delete', {password: 'right'})).status, 200);
  assert.equal(r.links.prepare('SELECT COUNT(*) AS n FROM member_memory_files WHERE user_id = 2').get().n, 0);
  assert.equal(r.links.prepare('SELECT COUNT(*) AS n FROM member_memory_revisions WHERE user_id = 2').get().n, 0);
  assert.equal(r.links.prepare('SELECT COUNT(*) AS n FROM member_memory_backups WHERE user_id = 2').get().n, 0);
});

test('Pinkie mail bridge: classifies New-API English/Chinese emails, rewrites to Pinkie persona HTML+text, enforces AUTH LOGIN, and hides bridge in signup API', async t => {
  // 1. 英文注册验证码邮件识别与碧琪文案改写
  const rawVerifEn = [
    'To: new@example.com',
    'Subject: =?UTF-8?B?' + Buffer.from('Super Pinkie Studio Email Verification').toString('base64') + '?=',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<p>Hello! You are verifying your email for Super Pinkie Studio.</p><p>Your verification code is: <strong>842916</strong></p><p>The verification code is valid for 10 minutes.</p>',
  ].join('\r\n');
  const parsedEn = classifyNewApiMail(rawVerifEn);
  assert.deepEqual([parsedEn.kind, parsedEn.code, parsedEn.validityMinutes], ['verification', '842916', 10]);
  const mailEn = renderPinkieMail(parsedEn);
  assert.equal(mailEn.fromName, 'Super Pinkie');
  assert.equal(mailEn.subject, '碧琪把入场暗号递过来啦 · 842916');
  assert.match(mailEn.text, /希望碧琪都能陪在你旁边，实实在在帮上忙/);
  assert.match(mailEn.html, /4px double #c6ae89/);
  assert.match(mailEn.html, /cid:pinkie-seal/);
  assert.match(mailEn.html, /842916/);
  assert.ok(!mailEn.html.includes('超级碧琪'), 'brand name stays English Super Pinkie');

  // 2. 中文注册验证码 + 找回密码邮件识别与碧琪改写
  const rawVerifZh = [
    'Subject: =?UTF-8?B?' + Buffer.from('Super Pinkie Studio 邮箱验证').toString('base64') + '?=',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<p>您好，您的验证码为：<code>9a2b3c</code>，10 分钟内有效。</p>',
  ].join('\r\n');
  assert.equal(classifyNewApiMail(rawVerifZh).code, '9a2b3c');

  const rawReset = [
    'Subject: =?UTF-8?B?' + Buffer.from('Super Pinkie Studio Password Reset').toString('base64') + '?=',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<p>Reset your password: <a href="https://api.cle0726.cv/user/reset?email=u%40x.cn&amp;token=0123456789abcdef0123456789abcdef">click</a>. Valid for 10 minutes.</p>',
  ].join('\r\n');
  const parsedReset = classifyNewApiMail(rawReset);
  assert.equal(parsedReset.kind, 'reset');
  assert.equal(parsedReset.resetUrl, 'https://api.cle0726.cv/user/reset?email=u%40x.cn&token=0123456789abcdef0123456789abcdef');
  const mailReset = renderPinkieMail(parsedReset);
  assert.equal(mailReset.subject, '别急，碧琪帮你配了把新钥匙 · 重设密码');
  assert.match(mailReset.html, /去换一把新密码/);
  assert.match(mailReset.text, /碧琪照旧在这里陪你、帮你搭把手/);

  // 3. 真实本地 TCP SMTP 桥测试：未认证拒绝 530，错误口令 535，AUTH LOGIN 成功后改写并转交真实上游
  const db = new DatabaseSync(':memory:');
  const sent = [];
  const bridge = createPinkieMailBridge({
    db, secret: 'admin-secret', bridgeToken: 'bridge-tok-123',
    bridgeHost: '10.88.0.1', listenHost: '127.0.0.1', port: 0,
    sendImpl: async payload => { sent.push(payload); },
    log: () => {},
  });
  bridge.saveUpstream({host: 'smtp.qq.com', port: 465, account: 'bot@qq.com', password: 'qq-auth-secret', from: 'bot@qq.com'});
  const addr = await bridge.listen();
  t.after(() => bridge.close());

  const talk = async commands => {
    const sock = net.connect(addr.port, '127.0.0.1');
    let buf = '', wake = () => {};
    sock.on('data', c => { buf += c.toString('utf8'); wake(); });
    const next = async () => {
      for (;;) {
        const m = /^(\d{3}) [^\n]*\n/m.exec(buf);
        if (m) { const line = buf.slice(0, m.index + m[0].length); buf = buf.slice(line.length); return line.trim(); }
        await new Promise(r => { wake = r; });
      }
    };
    const replies = [await next()];
    for (const cmd of commands) {
      sock.write(`${cmd}\r\n`);
      replies.push(await next());
    }
    sock.destroy();
    return replies;
  };

  // 未认证直接 MAIL FROM 被拒 530
  const unauth = await talk(['EHLO test', 'MAIL FROM:<bot@qq.com>']);
  assert.match(unauth.at(-1), /^530 /);
  // 错误密码被拒 535
  const badAuth = await talk(['EHLO test', 'AUTH LOGIN', Buffer.from('bot@qq.com').toString('base64'), Buffer.from('wrong').toString('base64')]);
  assert.match(badAuth.at(-1), /^535 /);
  // 正确 AUTH LOGIN 放行并完成碧琪邮件改写转发
  const okFlow = await talk([
    'EHLO new-api',
    'AUTH LOGIN',
    Buffer.from('bot@qq.com').toString('base64'),
    Buffer.from('bridge-tok-123').toString('base64'),
    'MAIL FROM:<bot@qq.com>',
    'RCPT TO:<user@example.com>',
    'DATA',
    `${rawVerifEn}\r\n.`,
    'QUIT',
  ]);
  assert.match(okFlow[okFlow.length - 2], /^250 OK/);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].host, sent[0].port, sent[0].to, sent[0].fromName, sent[0].subject], [
    'smtp.qq.com', 465, 'user@example.com', 'Super Pinkie', '碧琪把入场暗号递过来啦 · 842916',
  ]);
  // 密码加密落盘，绝不以明文存入 SQLite，也不从 getPublicConfig 泄出
  const rawDb = JSON.stringify(db.prepare('SELECT * FROM pinkie_mail_upstream').all());
  assert.ok(!rawDb.includes('qq-auth-secret'));
  assert.deepEqual(bridge.getPublicConfig(), {host: 'smtp.qq.com', port: 465, account: 'bot@qq.com', from: 'bot@qq.com'});
});

test('reset cards: issue, filter, keep secrets and void only unclaimed cards', async t => {
  const r = await rig(t); await r.enter();
  const kind = 'weekly_reset';
  await r.call('POST', 'codes', {plan: 'pro'});
  for (const count of [0, 201, 1.5]) assert.equal((await r.call('POST', 'codes', {kind, count})).status, 400);
  assert.equal((await r.call('POST', 'codes', {kind: 'wrong', plan: 'pro'})).status, 400);
  const made = (await r.call('POST', 'codes', {kind, count: 200, note: '活动'})).body.codes;
  assert.equal(new Set(made).size, 200);
  const rows = (await r.call('GET', 'codes?kind=weekly_reset')).body;
  assert.equal(rows.length, 200);
  assert.ok(rows.every(row => row.kind === kind && row.plan === null && row.note === '活动'));
  assert.ok(!JSON.stringify(rows).includes(clean(made[0])));
  assert.deepEqual((await r.call('GET', 'codes?kind=membership')).body.map(x => x.kind), ['membership']);
  assert.equal((await r.call('GET', 'codes?kind=bad')).status, 400);
  r.links.prepare("UPDATE codes SET used_by=2, used_at=?, reset_pending='{}' WHERE substr(hash,1,16)=?").run(NOW, rows[0].id);
  assert.equal((await r.call('DELETE', 'codes/' + rows[0].id)).status, 409);
  assert.equal((await r.call('DELETE', 'codes/' + rows[1].id)).status, 200);
  assert.equal((await r.call('GET', 'codes?kind=weekly_reset')).body.length, 199);
});

test('services: remote computer traffic daily visualization and separated success/failure request metrics', async t => {
  const {createTrafficRecorder} = await import('../services/cloud-link/traffic.mjs');
  const {createModelRouter} = await import('../services/control-center/model-router.mjs');
  const {createConsole} = await import('../services/control-center/server.mjs');
  const {createRelay} = await import('../services/control-center/relay.mjs');
  const {DatabaseSync} = await import('node:sqlite');
  const http = await import('node:http');

  // 1. 假上游：ok-model 直接 200；flaky-model 首次 502 后备模 rescue-model 200；dead-model 全线 502；bad-auth 401
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (body.model === 'ok-model' || body.model === 'rescue-model') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'c1', choices: [{message: {role: 'assistant', content: 'OK'}}]}));
      return;
    }
    if (body.model === 'bad-auth') {
      res.writeHead(401, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {type: 'new_api_error', message: '无效的令牌 sk-secret123456'}}));
      return;
    }
    res.writeHead(502, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'upstream http://10.0.0.9:8080 rate limit 429'}}));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const upPort = upstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  let clock = Date.UTC(2026, 11, 29, 12, 0, 0);
  const now = () => clock;

  // 写入昨天与今天的远程控制电脑流量
  const rec = createTrafficRecorder(links, {now, flushMs: 0});
  clock = Date.UTC(2026, 11, 28, 12, 0, 0);
  rec.recordSession(2);
  rec.recordHostToPhone(2, 2_000_000);
  rec.recordPhoneToHost(2, 100_000);
  rec.flush();
  clock = Date.UTC(2026, 11, 29, 12, 0, 0);
  rec.recordSession(2);
  rec.recordHostToPhone(2, 5_000_000);
  rec.recordPhoneToHost(2, 250_000);
  rec.recordSession(3);
  rec.recordHostToPhone(3, 1_500_000);
  rec.flush();
  rec.close();

  const router = createModelRouter({db, relayBase: `http://127.0.0.1:${upPort}`, now, maxAttempts: 2, primaryReconnectDelayMs: 0, log: () => {}});
  router.saveRule({model: 'flaky-model', timeoutMs: 5000, cooldownMs: 60_000, fallbacks: ['rescue-model']});
  router.saveRule({model: 'dead-model', timeoutMs: 5000, cooldownMs: 60_000, fallbacks: []});

  const fakeRelay = {
    signIn: async () => ({id: 1, username: 'admin', name: '管理员'}),
    members: async () => [{id: 2, username: 'alice', displayName: '小爱'}, {id: 3, username: 'bob', displayName: '阿博'}],
    logs: async () => ({items: [], next: null}),
  };
  const app = createConsole({
    db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router, now,
    services: async () => ({services: [{id: 'link', name: '手机连接', ok: true, since: clock, detail: '5 毫秒'}], linkLive: {hosts: 2, phones: 1}, host: {diskPercent: 45, memoryPercent: 31}, backupAt: clock}),
  });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  t.after(async () => {
    await app.close();
    await new Promise(resolve => upstream.close(resolve));
  });

  // 真实经过路由发 4 类请求：直连成功、降级救回成功、全线失败、鉴权失败
  const sendChat = (model) => fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer sk-user-token-test', 'Content-Type': 'application/json'},
    body: JSON.stringify({model, messages: [{role: 'user', content: 'hi'}]}),
  });
  assert.equal((await sendChat('ok-model')).status, 200);
  assert.equal((await sendChat('flaky-model')).status, 200);
  assert.equal((await sendChat('dead-model')).status, 502);
  assert.equal((await sendChat('bad-auth')).status, 401);

  // 登录中控台
  const login = await fetch(`http://127.0.0.1:${port}/console/api/session`, {
    method: 'POST', headers: {'Content-Type': 'application/json', 'x-pinkie-console': '1'},
    body: JSON.stringify({username: 'admin', password: 'pw'}),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const getApi = async (p) => (await fetch(`http://127.0.0.1:${port}/console/api/${p}`, {headers: {Cookie: cookie}})).json();

  // 检查 /api/services 返回的远程流量与请求成功/失败统计
  const svc = await getApi('services');
  assert.deepEqual(svc.remoteTraffic.live, {hosts: 2, phones: 1});
  assert.equal(svc.remoteTraffic.days.length, 7);
  assert.equal(svc.remoteTraffic.today.totalBytes, 6_750_000);
  assert.equal(svc.remoteTraffic.today.downBytes, 6_500_000);
  assert.equal(svc.remoteTraffic.today.upBytes, 250_000);
  assert.equal(svc.remoteTraffic.today.sessions, 2);
  assert.equal(svc.remoteTraffic.today.activeUsers, 2);
  assert.equal(svc.remoteTraffic.total7d.totalBytes, 8_850_000);
  assert.equal(svc.remoteTraffic.topUsers[0].member, '小爱');
  assert.equal(svc.remoteTraffic.topUsers[0].totalBytes, 7_350_000);

  assert.equal(svc.requestHealth.today.ok, 2);
  assert.equal(svc.requestHealth.today.directOk, 1);
  assert.equal(svc.requestHealth.today.failoverOk, 1);
  assert.equal(svc.requestHealth.today.fail, 2);
  assert.equal(svc.requestHealth.today.total, 4);
  assert.equal(svc.requestHealth.today.successRate, 50);
  assert.equal(svc.requestHealth.recentFailures.length, 2);
  assert.ok(!JSON.stringify(svc.requestHealth).includes('sk-secret123456'));
  assert.ok(!JSON.stringify(svc.requestHealth).includes('10.0.0.9'));

  // 检查 /api/logs?kind=failed 只返回失败记录
  const failLogs = await getApi('logs?kind=failed');
  assert.equal(failLogs.items.length, 2);
  assert.ok(failLogs.items.every(row => row.ok === false));
  assert.deepEqual(failLogs.items.map(row => row.model).sort(), ['bad-auth', 'dead-model']);
});
