// 会员：假中转站记套餐，兑换码和档位规则走真接口。
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createLinkServer, createRelay, openStore} from '../services/cloud-link/server.mjs';
import {mint, PLANS, writeShared} from '../services/cloud-link/membership.mjs';

const {WebSocketServer} = createRequire(import.meta.url)('ws');
const TOKEN = 'alice-access-token-0123456789', ADMIN = 'admin-access-token-0123456789';
const START = Date.UTC(2027, 2, 1, 4);

async function rig(t, {perMinute, admin = {token: ADMIN, userId: 1}} = {}) {
  const subs = [], clock = {now: START}, trouble = {bind: ''}, titles = [...PLANS.map(plan => plan.title), 'pinkie-max-long', 'someone-else'];
  const fetchImpl = async (url, init) => {
    const at = `${init.method} ${new URL(url).pathname}`, token = init.headers.Authorization.slice(7);
    const reply = (data, status = 200) => ({ok: status < 300, status, text: async () => JSON.stringify({success: status < 300, data})});
    if (at === 'GET /api/user/self') return token === TOKEN ? reply({id: 7, username: 'alice', status: 1}) : reply(null, 401);
    // 管理接口只认管理员，用户自己的令牌不许流到这里。
    if (token !== ADMIN || init.headers['New-Api-User'] !== '1') return reply(null, 401);
    if (at === 'GET /api/user/') return reply({items: [{id: 1}, {id: 7}], total: 2});
    if (at === 'GET /api/subscription/admin/plans') return reply(titles.map((title, i) => ({plan: {id: i + 1, title}})));
    if (at === 'GET /api/subscription/admin/users/7/subscriptions') {
      if (trouble.offline) throw new Error('timeout');
      return reply(subs.map(subscription => ({subscription})));
    }
    if (at === 'POST /api/subscription/admin/users/7/subscriptions/reset') {
      const body = JSON.parse(init.body);
      (trouble.resets ??= []).push(body);
      if (trouble.reset === 'refuse') return reply(null, 400);
      if (trouble.reset === 'offline') { trouble.offline = true; throw new Error('timeout'); }
      if (trouble.reset !== 'noop') subs.find(row => row.plan_id === body.plan_id).amount_used = 0;
      if (trouble.reset === 'silent') throw new Error('timeout');
      if (trouble.reset === 'changed') subs[0].next_reset_time++;
      return reply(null);
    }
    if (at === 'POST /api/subscription/admin/users/7/subscriptions') {
      if (trouble.bind === 'refuse') return reply(null, 400);
      const plan = JSON.parse(init.body).plan_id, seconds = Math.floor(clock.now / 1000);
      subs.push({plan_id: plan, status: 'active', amount_total: 1000, amount_used: 0, end_time: seconds + (plan === 1 ? 3650 : 30) * 86400, next_reset_time: seconds + 7 * 86400});
      if (trouble.bind === 'silent') throw new Error('timeout');
      return reply(null);
    }
    return reply(null, 404);
  };
  const store = openStore(':memory:');
  const link = createLinkServer({store, WebSocketServer, perMinute, admin, now: () => clock.now, relay: createRelay({base: 'http://relay', fetchImpl, now: () => clock.now}), log: () => {}});
  const port = await new Promise(r => link.server.listen(0, '127.0.0.1', () => r(link.server.address().port)));
  t.after(async () => { await link.close(); store.close(); });
  const call = async (method, path, body, token = TOKEN) => {
    const res = await fetch(`http://127.0.0.1:${port}/pinkie/v1${path}`, {method, headers: {...(typeof token === 'string' ? {Authorization: `Bearer ${token}`} : token), ...(body ? {'Content-Type': 'application/json'} : {})}, body: body && JSON.stringify(body)});
    return {status: res.status, body: await res.json()};
  };
  return {port, call, subs, store, clock, trouble, titles, redeem: code => call('POST', '/membership/redeem', {code})};
}

test('anonymous support is opt-in and exposes only named raster data URLs on both paths', async t => {
  const r = await rig(t), off = await rig(t, {admin: null});
  const empty = {status: 200, body: {enabled: false, methods: []}};
  const support = (server = r) => server.call('GET', '/support', undefined, {});
  assert.deepEqual(await support(off), empty);
  assert.deepEqual(await support(), empty);
  const qr = 'data:image/png;base64,iVBORw0KGgo=';
  const method = {name: '微信', qr, account: 'private', note: 'secret'};
  for (const enabled of [false, 'true', 1]) {
    writeShared(r.store.db, 'payment', {enabled, methods: [method]});
    assert.deepEqual(await support(), empty);
  }
  const bad = [null, {name: '   ', qr}, {name: 12, qr}, {name: '仅账号', account: 'private'},
    ...['', 'https://example.org/a.png', 'javascript:alert(1)', 'data:image/svg+xml;base64,AAAA',
      'data:image/png;base64,', 'data:image/webp;base64,xx?!'].map(qr => ({name: '无效', qr}))];
  writeShared(r.store.db, 'payment', {enabled: true, methods: bad});
  assert.deepEqual(await support(), empty);
  const methods = [method, {...method, name: '支付宝', qr: 'data:image/jpeg;base64,YWJj'},
    {...method, name: '其他', qr: 'data:image/webp;base64,QUJD'}];
  writeShared(r.store.db, 'payment', {enabled: true, methods: [...bad, ...methods]});
  const expected = {enabled: true, methods: methods.map(({name, qr}) => ({name, qr}))};
  assert.deepEqual(await support(), {status: 200, body: expected});
  const bare = await fetch('http://127.0.0.1:' + r.port + '/support');
  assert.equal(bare.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await bare.json(), expected);
  assert.equal(r.subs.length, 0);
  assert.equal((await r.call('GET', '/membership')).status, 200, 'a broken row should not hide the plans');
  writeShared(r.store.db, 'payment', {enabled: true, methods});
  assert.deepEqual((await r.call('GET', '/membership')).body.payment, methods);
});

test('anonymous support uses the global IP throttle', async t => {
  const r = await rig(t, {perMinute: 1});
  for (const status of [200, 200, 200, 200, 429]) {
    assert.equal((await r.call('GET', '/support', undefined, {})).status, status);
  }
});

test('everyone starts on the free plan, once', async t => {
  const r = await rig(t);
  const [a, b] = await Promise.all([r.call('GET', '/membership'), r.call('GET', '/membership')]);
  assert.equal(r.subs.length, 1);
  assert.deepEqual([a.body.plan, a.body.used_percent, a.body.expires_at, a.body.for_sale, a.body.plans.length], ['free', 0, null, false, 4]);
  assert.equal(b.body.plan, 'free');
  r.subs[0].amount_used = 1;
  assert.equal((await r.call('GET', '/membership')).body.used_percent, 1);
  r.subs[0].amount_used = 999;
  assert.equal((await r.call('GET', '/membership')).body.used_percent, 99);
  assert.ok(!JSON.stringify(a.body).includes('weekly'), '价格不外传');
});

test('a code opens its plan once, however it is typed', async t => {
  const r = await rig(t), [code, other] = mint(r.store.db, 'pro', 2);
  assert.match(code, /^PINKIE(-[A-Z2-9]{4}){4}$/);
  const done = await r.redeem(` ${code.toLowerCase().replaceAll('-', ' ')} `);
  assert.deepEqual([done.status, done.body.plan, done.body.expires_at], [200, 'pro', START + 30 * 86_400_000]);
  assert.equal((await r.redeem(code)).body.error.code, 'USED_CODE');
  const again = await r.redeem(other);
  assert.deepEqual([again.status, again.body.error.message], [409, '你现在是 Pro，到 3 月 31 日。到期后再兑换。']);
  assert.equal(r.subs.filter(row => row.plan_id === 3).length, 1);
  // 到期后回到免费档，没用掉的码还能用。
  r.clock.now += 31 * 86_400_000;
  assert.equal((await r.call('GET', '/membership')).body.plan, 'free');
  assert.equal((await r.redeem(other)).body.plan, 'pro');
});

test('two taps at the same moment spend one code', async t => {
  const r = await rig(t), [code] = mint(r.store.db, 'plus');
  const both = await Promise.all([r.redeem(code), r.redeem(code)]);
  assert.deepEqual(both.map(x => x.status).sort(), [200, 409]);
  assert.equal(r.subs.filter(row => row.plan_id === 2).length, 1);
});

test('a code is not lost when the relay refuses, nor given back when it only fell silent', async t => {
  const r = await rig(t), [code] = mint(r.store.db, 'plus');
  await r.call('GET', '/membership');
  r.trouble.bind = 'refuse';
  assert.equal((await r.redeem(code)).status, 503);
  r.trouble.bind = 'silent';
  assert.equal((await r.redeem(code)).body.plan, 'plus');
  r.trouble.bind = '';
  assert.equal((await r.redeem(code)).body.error.code, 'USED_CODE');
});

test('what the console changes shows up: free tier off, models listed, multiples and payment', async t => {
  const r = await rig(t), [code] = mint(r.store.db, 'plus');
  writeShared(r.store.db, 'free.auto', false);
  const closed = await r.call('GET', '/membership');
  assert.deepEqual([closed.status, closed.body.error.code, r.subs.length], [403, 'NO_PLAN', 0]);
  writeShared(r.store.db, 'tier.models', {plus: ['新模型']});
  writeShared(r.store.db, 'payment', {enabled: true, methods: [{name: '支付宝', account: 'a', note: '', qr: ''}]});
  const opened = (await r.redeem(code)).body;
  assert.equal(opened.plan, 'plus');
  assert.deepEqual(opened.plans.find(plan => plan.id === 'plus').models, ['新模型']);
  assert.equal(opened.payment[0].name, '支付宝');
  // 开通过的人到期后照样回免费档。
  r.clock.now += 31 * 86_400_000;
  assert.equal((await r.call('GET', '/membership')).body.plan, 'free');
});

test('guessing, strangers and a service without an administrator', async t => {
  const r = await rig(t);
  for (let i = 0; i < 5; i++) assert.equal((await r.redeem('PINKIE-AAAA-BBBB-CCCC-DDDD')).status, 404);
  assert.equal((await r.redeem('PINKIE-AAAA-BBBB-CCCC-DDDD')).status, 429);
  assert.equal((await r.call('GET', '/membership', undefined, 'nobody-0123456789-0123456789')).status, 401);
  assert.throws(() => mint(r.store.db, 'free'));
  const off = await rig(t, {admin: null});
  assert.equal((await off.call('GET', '/membership')).status, 503);
  assert.equal((await off.call('GET', '/me')).status, 200);
});

test('a plan made after the service started is still recognised', async t => {
  const r = await rig(t), seconds = START / 1000;
  assert.equal((await r.call('GET', '/membership')).body.plan, 'free');
  r.titles.push('pinkie-pro-long');
  r.subs.push({plan_id: r.titles.length, status: 'active', amount_total: 1000, amount_used: 0, end_time: seconds + 3650 * 86400, next_reset_time: seconds + 86400});
  assert.equal((await r.call('GET', '/membership')).body.plan, 'pro');
});

test('a long-term plan set in the console counts as its tier', async t => {
  const r = await rig(t), seconds = START / 1000;
  r.subs.push({plan_id: r.titles.indexOf('pinkie-max-long') + 1, status: 'active', amount_total: 1000, amount_used: 10, end_time: seconds + 3650 * 86400, next_reset_time: seconds + 86400});
  r.subs.push({plan_id: r.titles.indexOf('someone-else') + 1, status: 'active', amount_total: 1000, amount_used: 0, end_time: seconds + 86400, next_reset_time: 0});
  const {body} = await r.call('GET', '/membership');
  assert.equal(body.plan, 'max');
  assert.equal(r.subs.length, 2);
});

test('dev tier works when present and missing pinkie-dev never breaks the core 4 tiers', async t => {
  const r = await rig(t);
  // 模拟中转站里还没有建 pinkie-dev：基础四档照常可用，且不外露开发者档卡片
  r.titles.splice(r.titles.indexOf('pinkie-dev'), 1);
  const free = await r.call('GET', '/membership');
  assert.deepEqual([free.status, free.body.plan, free.body.plans.length], [200, 'free', 4]);
  const [devCode] = mint(r.store.db, 'dev');
  assert.equal((await r.redeem(devCode)).status, 503);
  // 补建 pinkie-dev 后，同一个码立即可以兑换成功，且持有人能看到开发者档
  r.titles.push('pinkie-dev');
  const opened = await r.redeem(devCode);
  assert.deepEqual([opened.status, opened.body.plan, opened.body.plans.some(item => item.id === 'dev')], [200, 'dev', true]);
});

test('legacy codes migrate in place and new reset cards require no plan', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE codes(hash TEXT PRIMARY KEY, plan TEXT NOT NULL, created_at INTEGER NOT NULL, used_by INTEGER, used_at INTEGER); INSERT INTO codes VALUES ('old','plus',1,9,2)");
    mint(db, null, 1, START, 'weekly_reset');
    mint(db, 'pro');
    assert.deepEqual(db.prepare('SELECT kind, plan, used_by FROM codes ORDER BY rowid').all().map(row => Object.values(row)),
      [['membership', 'plus', 9], ['weekly_reset', '', null], ['membership', 'pro', null]]);
    assert.throws(() => mint(db, null, 1, START, 'other'), /卡种/);
  } finally { db.close(); }
});

const resetCode = r => mint(r.store.db, null, 1, START, 'weekly_reset')[0];
const preview = (r, code) => r.call('POST', '/membership/code/preview', {code});

test('preview is authenticated, read-only and does not auto-create a subscription', async t => {
  const r = await rig(t), [normal] = mint(r.store.db, 'plus'), reset = resetCode(r);
  assert.equal((await r.call('POST', '/membership/code/preview', {code: normal}, 'bad')).status, 401);
  assert.equal((await preview(r, normal)).body.plan_name, 'Plus');
  assert.equal((await preview(r, 'bad')).body.error.code, 'BAD_CODE');
  assert.equal((await preview(r, reset)).body.error.code, 'NO_PLAN');
  assert.equal((await r.redeem(reset)).body.error.code, 'NO_PLAN');
  assert.equal(r.subs.length, 0);
  assert.equal((await r.redeem(normal)).body.plan, 'plus');
  assert.equal((await preview(r, normal)).body.error.code, 'USED_CODE');
});

for (const [idx, plan] of PLANS.entries()) test('reset only active ' + plan.id + ' with legacy redeem and preview', async t => {
  const r = await rig(t), code = resetCode(r);
  await r.call('GET', '/membership');
  if (idx) {
    r.subs[0].amount_used = 800;
    await r.redeem(mint(r.store.db, plan.id)[0]);
  }
  const active = r.subs.at(-1);
  assert.equal((await preview(r, code)).body.already_full, true);
  const full = await r.redeem(code);
  assert.deepEqual([full.status, full.body.error.code], [409, 'ALREADY_FULL']);
  active.amount_used = 234;
  const unchanged = structuredClone(r.subs);
  assert.deepEqual((await preview(r, code)).body, {kind: 'weekly_reset', plan: plan.id, plan_name: plan.name,
    used_percent: 24, resets_at: active.next_reset_time * 1000, expires_at: idx ? active.end_time * 1000 : null, already_full: false});
  assert.deepEqual(r.subs, unchanged);
  const pair = await Promise.all([r.redeem(code), r.redeem(code)]);
  const done = pair.find(x => x.status === 200).body;
  assert.deepEqual([done.plan, done.redeemed_kind, done.reset_applied, done.used_percent], [plan.id, 'weekly_reset', true, 0]);
  assert.equal(pair.find(x => x.status === 409).body.error.code, 'USED_CODE');
  assert.deepEqual(r.trouble.resets, [{plan_id: idx + 1, advance_reset_time: false}]);
  unchanged.at(-1).amount_used = 0;
  assert.deepEqual(r.subs, unchanged);
});

test('reset refused or no-op is refunded; timeout after commit is verified without replay', async t => {
  const r = await rig(t), code = resetCode(r);
  await r.call('GET', '/membership'); r.subs[0].amount_used = 32;
  for (const mode of ['refuse', 'noop']) {
    r.trouble.reset = mode;
    assert.equal((await r.redeem(code)).body.error.code, 'RESET_FAILED');
    assert.equal((await preview(r, code)).status, 200);
  }
  r.trouble.reset = 'silent';
  assert.equal((await r.redeem(code)).body.reset_applied, true);
  assert.equal((await r.redeem(code)).body.error.code, 'USED_CODE');
  assert.equal(r.trouble.resets.length, 3);
});

for (const applied of [true, false]) test('lost read-back reconciles the original claim: ' + applied, async t => {
  const r = await rig(t), code = resetCode(r);
  await r.call('GET', '/membership'); r.subs[0].amount_used = 32;
  r.trouble.reset = 'offline';
  assert.equal((await r.redeem(code)).body.error.code, 'RESET_PENDING');
  r.trouble.offline = false;
  if (applied) r.subs[0].amount_used = 0;
  r.clock.now += 31000;
  assert.equal((await preview(r, code)).body.pending, true);
  const check = await r.redeem(code);
  assert.equal(applied ? check.body.reset_applied : check.body.error.code, applied ? true : 'RESET_FAILED');
  assert.equal(r.trouble.resets.length, 1);
  if (!applied) assert.equal((await preview(r, code)).status, 200);
});

test('a changed reset date does not pass verification', async t => {
  const r = await rig(t), code = resetCode(r);
  await r.call('GET', '/membership'); r.subs[0].amount_used = 32;
  r.trouble.reset = 'changed';
  assert.equal((await r.redeem(code)).body.error.code, 'RESET_PENDING');
});

test('linked phone or desktop can preview without spending and redeem through the old endpoint', async t => {
  const r = await rig(t), code = resetCode(r), token = 's'.repeat(43);
  r.store.s.add.run('phone1', 7, 'mobile', 'ios', '', 1, '', createHash('sha256').update(token).digest('hex'), START);
  const headers = {'X-Pinkie-Link': token};
  await r.call('GET', '/membership', undefined, headers);
  r.subs[0].amount_used = 500;
  const route = '/membership/code/preview';
  assert.equal((await r.call('POST', route, {code}, {'X-Pinkie-Link': 'x'.repeat(43)})).status, 401);
  assert.equal((await r.call('POST', route, {code}, headers)).body.used_percent, 50);
  assert.equal((await r.call('POST', '/membership/redeem', {code}, headers)).body.reset_applied, true);
  assert.equal((await r.call('POST', route, {code}, headers)).body.error.code, 'USED_CODE');
});

function pushGift(r, id = 'gift1', owner = 7) {
  r.store.db.prepare("INSERT INTO reset_gifts(id,batch_id,user_id,title,message,created_at) VALUES (?,'batch',?,'新年','第一行' || char(10) || '第二行',?)").run(id, owner, START);
  return '/membership/gifts/' + id;
}

test('gift privacy, linked-device acknowledgement, dismiss and concurrent free reset', async t => {
  const r = await rig(t), path = pushGift(r), token = 'g'.repeat(43);
  r.store.s.add.run('phone1', 7, 'mobile', 'ios', '', 1, '', createHash('sha256').update(token).digest('hex'), START);
  const headers = {'X-Pinkie-Link': token}, other = pushGift(r, 'other', 8);
  pushGift(r, 'void');
  r.store.db.exec("UPDATE reset_gifts SET revoked_at=1 WHERE id='void'");
  const member = async () => (await r.call('GET', '/membership')).body;
  assert.deepEqual((await member()).gifts, [{id: 'gift1', title: '新年', message: '第一行\n第二行', sender: 'Super Pinkie · 碧琪',
    created_at: START, seen_at: null, dismissed_at: null, pending: false}]);
  assert.equal((await r.call('POST', path + '/use', {}, 'bad')).status, 401);
  assert.equal((await r.call('POST', path + '/ack', {action: 'bad'})).status, 400);
  for (const key of [other, '/membership/gifts/void']) {
    assert.equal((await r.call('POST', key + '/ack', {action: 'seen'})).status, 404);
    assert.equal((await r.call('POST', key + '/use', {})).status, 404);
  }
  const first = await r.call('POST', path + '/ack', {action: 'seen'}, headers);
  assert.deepEqual([first.body.seen_at, first.body.first], [START, true]);
  const repeated = await r.call('POST', path + '/ack', {action: 'seen'});
  assert.equal(repeated.body.first, false, 'a second device must not auto-open');
  r.clock.now += 100;
  await r.call('POST', path + '/ack', {action: 'dismiss'});
  r.clock.now += 100;
  await r.call('POST', path + '/ack', {action: 'dismiss'});
  const gift = (await member()).gifts[0];
  assert.deepEqual([gift.seen_at, gift.dismissed_at], [START, START + 100]);
  const use = () => r.call('POST', path + '/use', {}, headers);
  assert.equal((await use()).body.error.code, 'ALREADY_FULL');
  assert.equal(r.trouble.resets, undefined);
  r.subs[0].amount_used = 850;
  const pair = await Promise.all([use(), use()]);
  assert.deepEqual(pair.map(x => x.status).sort(), [200, 404]);
  const done = pair.find(x => x.status === 200).body;
  assert.deepEqual([done.plan, done.gift_id, done.redeemed_kind, done.reset_applied, done.used_percent, done.gifts], ['free', 'gift1', 'weekly_reset', true, 0, []]);
  assert.deepEqual(r.trouble.resets, [{plan_id: 1, advance_reset_time: false}]);
  assert.deepEqual((await member()).gifts, []);
});

for (const applied of [false, true]) test('gift pending survives offline, blocks other cards and never posts twice: ' + applied, async t => {
  const r = await rig(t), path = pushGift(r), use = () => r.call('POST', path + '/use', {});
  await r.redeem(mint(r.store.db, 'plus')[0]);
  r.subs.at(-1).amount_used = 50;
  r.trouble.reset = 'offline';
  assert.equal((await use()).body.error.code, 'RESET_PENDING');
  r.trouble.offline = false;
  assert.equal((await r.call('GET', '/membership')).body.gifts[0].pending, true);
  assert.equal((await r.redeem(resetCode(r))).body.error.code, 'RESET_PENDING');
  if (applied) r.subs.at(-1).amount_used = 0;
  r.clock.now += 31000;
  const checked = await use();
  assert.equal(applied ? checked.body.gift_id : checked.body.error.code, applied ? 'gift1' : 'RESET_FAILED');
  assert.equal(r.trouble.resets.length, 1);
  assert.deepEqual((await r.call('GET', '/membership')).body.gifts.map(g => g.pending), applied ? [] : [false]);
});
