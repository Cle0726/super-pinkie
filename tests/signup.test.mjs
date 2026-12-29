// 注册和找回密码：假中转站 + 真 HTTP。看邀请码名额、绕过注册的人拿不到额度、临时密码不外露。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {PLANS} from '../services/cloud-link/membership.mjs';
import {mintInvite} from '../services/cloud-link/signup.mjs';
import {createLinkServer, createRelay, openStore} from '../services/cloud-link/server.mjs';

const {WebSocketServer} = createRequire(import.meta.url)('ws');
const ADMIN = 'admin-token-never-shown', TOKEN = 'a'.repeat(32);

async function rig(t) {
  const users = [{id: 1, username: 'boss', group: 'default'}, {id: 2, username: 'old', group: 'default', email: 'old@mail.com', password: 'old-password'}];
  const status = {register_enabled: true, email_verification: true}, subs = [], mails = [], trouble = {}, clock = {now: Date.UTC(2027, 2, 3)};
  const fetchImpl = async (target, init) => {
    const url = new URL(target), at = `${init.method} ${url.pathname}`, q = url.searchParams, body = init.body ? JSON.parse(init.body) : null, bearer = init.headers.Authorization?.slice(7);
    const reply = (data, ok = true, message = '') => ({ok: true, status: 200, text: async () => JSON.stringify({success: ok, data, message})});
    if (at === 'GET /api/status') return reply(status);
    if (at === 'GET /api/verification') { mails.push(['code', q.get('email')]); return reply(null); }
    if (at === 'GET /api/reset_password') { mails.push(['reset', q.get('email')]); return reply(null); }
    if (at === 'POST /api/user/register') {
      if (trouble.lost) { users.push({id: users.length + 1, group: 'default', ...body}); throw new Error('socket hang up'); }
      if (body.verification_code !== 'abc123') return reply(null, false, 'Verification code is incorrect or has expired');
      if (users.some(row => row.email === body.email)) return reply(null, false, 'Email address is already in use');
      users.push({id: users.length + 1, group: 'default', quota: 0, ...body}); return reply(null);
    }
    if (at === 'POST /api/user/reset') { const user = users.find(row => row.email === body.email); if (!user || body.token !== TOKEN || user.spent) return reply(null, false, 'invalid'); user.spent = true; user.password = 'temp-random-1'; return reply('temp-random-1'); }
    if (at === 'POST /api/user/login') { const user = users.find(row => row.email === body.username && row.password === body.password); return user ? reply({access_token: `session-of-${user.id}-0123456789`, user: {id: user.id}}) : reply(null, false); }
    if (at === 'POST /api/user/auth/logout') return reply(null);
    const own = users.find(row => bearer === `session-of-${row.id}-0123456789`);
    if (at === 'POST /api/verify') return own && body.method === 'password' && body.scope === 'account.password.change' && body.password === own.password ? reply({proof_token: 'proof'}) : reply(null, false);
    if (at === 'PUT /api/user/self') { if (!own || init.headers['X-Security-Proof'] !== 'proof' || body.original_password !== own.password || trouble.save) return reply(null, false); own.password = body.password; return reply({access_token: 'next'}); }
    if (at === 'GET /api/user/self') return own ? reply({id: own.id, username: own.username, status: 1}) : {ok: false, status: 401, text: async () => '{}'};
    if (bearer !== ADMIN) return {ok: false, status: 401, text: async () => '{}'};
    if (at === 'GET /api/user/') return reply({items: users, total: users.length});
    if (at === 'GET /api/user/search') return reply({items: users.filter(row => row.username.includes(q.get('keyword')))});
    if (at === 'PUT /api/user/') { Object.assign(users.find(row => row.id === body.id), body); return reply(null); }
    let m; if ((m = /^GET \/api\/user\/(\d+)$/.exec(at))) return reply(users.find(row => row.id === +m[1]));
    if (at === 'GET /api/subscription/admin/plans') return reply(PLANS.map((plan, i) => ({plan: {id: i + 1, title: plan.title}})));
    if ((m = /subscriptions$/.exec(at))) { const id = +url.pathname.split('/').at(-2); if (init.method === 'GET') return reply(subs.filter(row => row.user_id === id)); subs.push({user_id: id, plan_id: body.plan_id, status: 'active', amount_total: 100, amount_used: 0, end_time: clock.now / 1000 + 9e6, next_reset_time: 0}); return reply(null); }
    return {ok: false, status: 404, text: async () => '{}'};
  };
  const store = openStore(':memory:'), link = createLinkServer({store, WebSocketServer, admin: {token: ADMIN, userId: 1}, relay: createRelay({base: 'http://relay', fetchImpl}), now: () => clock.now, log: () => {}});
  const port = await new Promise(done => link.server.listen(0, '127.0.0.1', () => done(link.server.address().port)));
  t.after(async () => { await link.close(); store.close(); });
  const call = async (method, path, body, headers = {}) => { const res = await fetch(`http://127.0.0.1:${port}/pinkie/v1${path}`, {method, headers: {...(body ? {'Content-Type': 'application/json'} : {}), ...headers}, body: body && JSON.stringify(body)}), text = await res.text(); assert.doesNotMatch(text, /temp-random|admin-token/); return {status: res.status, body: JSON.parse(text)}; };
  const member = id => call('GET', '/membership', null, {Authorization: `Bearer session-of-${id}-0123456789`});
  const used = () => store.db.prepare('SELECT used FROM invites').get().used;
  return {call, member, used, users, status, mails, trouble, clock, store, port};
}
const form = (invite, more) => ({email: 'New.One@mail.com', code: 'ABC123', password: 'my password', name: '小安', invite, ...more});

test('sign up: code by mail, one seat per person, then the free plan is there', async t => {
  const r = await rig(t), invite = mintInvite(r.store.db, {room: 1});
  assert.equal((await r.member(2)).body.plan, 'free', 'people from before keep their free plan');
  assert.deepEqual((await r.call('GET', '/signup')).body, {open: true});
  assert.equal((await r.call('POST', '/signup/code', {email: 'new.one@mail.com', invite: 'WRONG'})).body.error.code, 'BAD_INVITE'); assert.equal(r.mails.length, 0);
  assert.equal((await r.call('POST', '/signup/code', {email: 'New.One@mail.com', invite: invite.toLowerCase()})).status, 200); assert.deepEqual(r.mails, [['code', 'new.one@mail.com']]);
  assert.equal((await r.call('POST', '/signup', form(invite, {code: 'zzz999'}))).body.error.code, 'BAD_CODE'); assert.equal(r.used(), 0, 'a wrong code gives the seat back');
  assert.equal((await r.call('POST', '/signup', form(invite, {password: 'short'}))).status, 400);
  assert.equal((await r.call('POST', '/signup', form(invite, {email: 'old@mail.com'}))).body.error.code, 'EMAIL_TAKEN');
  const made = await r.call('POST', '/signup', form(invite)); assert.equal(made.status, 200); assert.match(made.body.username, /^newone_[0-9a-f]{6}$/);
  assert.deepEqual([r.users.at(-1).display_name, r.used()], ['小安', 1]);
  assert.equal((await r.member(3)).body.plan, 'free');
  r.clock.now += 60_000;
  assert.equal((await r.call('POST', '/signup', form(invite, {email: 'two@mail.com'}))).body.error.code, 'INVITE_FULL');
});

test('an account made straight on the relay gets nothing; a lost answer does not strand anyone', async t => {
  const r = await rig(t), invite = mintInvite(r.store.db, {room: 5}); await r.member(2);
  r.users.push({id: 3, username: 'sneaky', email: 's@mail.com', group: 'default'});
  assert.deepEqual([(await r.member(3)).status, (await r.member(3)).body.error.code], [403, 'NEED_INVITE']);
  r.trouble.lost = true;
  assert.equal((await r.call('POST', '/signup', form(invite))).status, 503);
  assert.equal((await r.member(4)).body.plan, 'free');
  r.status.register_enabled = false; r.clock.now += 60_000;
  assert.equal((await r.call('POST', '/signup', form(invite, {email: 'x@mail.com'}))).body.error.code, 'SIGNUP_CLOSED');
});

test('forgotten password: same answer for everyone, own password at the end, the temporary one never leaves', async t => {
  const r = await rig(t);
  assert.deepEqual((await r.call('POST', '/password/code', {email: 'nobody@mail.com'})).body, (await r.call('POST', '/password/code', {email: 'old@mail.com'})).body);
  assert.equal((await r.call('POST', '/password/reset', {email: 'old@mail.com', token: 'b'.repeat(32), password: 'brand new one'})).body.error.code, 'BAD_LINK');
  assert.equal((await r.call('POST', '/password/reset', {email: 'old@mail.com', token: TOKEN, password: 'brand new one'})).status, 200); assert.equal(r.users[1].password, 'brand new one');
  r.users[1].spent = false; r.trouble.save = true;
  assert.equal((await r.call('POST', '/password/reset', {email: 'old@mail.com', token: TOKEN, password: 'another one'})).body.error.code, 'RESET_FAILED');
  const page = await fetch(`http://127.0.0.1:${r.port}/user/reset?email=a@b.c&token=${TOKEN}`); assert.equal(page.status, 200); assert.equal(page.headers.get('referrer-policy'), 'no-referrer'); assert.match(await page.text(), /重设密码/);
});

test('mail cannot be used to flood one address', async t => {
  const r = await rig(t); let last;
  for (let i = 0; i < 3; i++) last = await r.call('POST', '/password/code', {email: 'old@mail.com'});
  assert.equal(last.status, 429); assert.equal(r.mails.length, 2);
});
