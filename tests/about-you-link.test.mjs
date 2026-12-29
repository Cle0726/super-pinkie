// 记忆小卡片的服务器端：加密落盘、会员才能写、到期只能删、版本冲突、别人读不到。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createLinkServer, createRelay, openStore} from '../services/cloud-link/server.mjs';
import {PLANS} from '../services/cloud-link/membership.mjs';

const TOKENS = {alice: 'alice-access-token-0123456789', bob: 'bob-access-token-0123456789'};
const ADMIN = 'admin-access-token-0123456789', KEY = 'test-only-key-not-a-secret-0123456789';
const USERS = {[TOKENS.alice]: 7, [TOKENS.bob]: 8};
// 这里只走 HTTP，用不到 WebSocket。
class NoSockets { clients = []; }

async function rig(t, {aboutKey = KEY, store = openStore(':memory:')} = {}) {
  const plan = {7: 2, 8: 1};
  const fetchImpl = async (url, init) => {
    const at = `${init.method} ${new URL(url).pathname}`, token = init.headers.Authorization.slice(7);
    const reply = (data, status = 200) => ({ok: status < 300, status, text: async () => JSON.stringify({success: status < 300, data})});
    if (at === 'GET /api/user/self') return USERS[token] ? reply({id: USERS[token], username: `user${USERS[token]}`, status: 1}) : reply(null, 401);
    if (token !== ADMIN) return reply(null, 401);
    if (at === 'GET /api/subscription/admin/plans') return reply(PLANS.map((item, i) => ({plan: {id: i + 1, title: item.title}})));
    const subs = /^GET \/api\/subscription\/admin\/users\/(\d+)\/subscriptions$/.exec(at);
    if (subs) return reply([{subscription: {plan_id: plan[subs[1]], status: 'active', amount_total: 100, amount_used: 0, end_time: Math.floor(Date.now() / 1000) + 86400, next_reset_time: 0}}]);
    return reply(null, 404);
  };
  const link = createLinkServer({store, aboutKey, WebSocketServer: NoSockets, admin: {token: ADMIN, userId: 1}, relay: createRelay({base: 'http://relay', fetchImpl}), log: () => {}});
  const port = await new Promise(resolve => link.server.listen(0, '127.0.0.1', () => resolve(link.server.address().port)));
  t.after(() => link.close());
  const api = async (method, {user = 'alice', body} = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}/pinkie/v1/about-you`, {method, headers: {Authorization: `Bearer ${TOKENS[user] || user}`, ...(body ? {'Content-Type': 'application/json'} : {})}, body: body && JSON.stringify(body)});
    return {status: response.status, body: await response.json()};
  };
  return {api, plan, store};
}

const item = (id, text, extra = {}) => ({id, kind: 'habit', at: 1, said: true, text, ...extra});
const gone = id => ({id, kind: 'habit', at: 2, said: true, gone: true, sig: ['0123abcd']});
const doc = (...items) => ({v: 1, items});

test('会员写得进、读得回，落盘的是密文；别人读到的是自己的空卡片', async t => {
  const {api, store} = await rig(t);
  assert.deepEqual((await api('GET')).body, {version: 0, doc: null, history: [], updated_at: null, writable: true});
  assert.deepEqual((await api('PUT', {body: {version: 0, doc: doc(item('a', '回答先说结论', {extra: 'x'}))}})).body, {version: 1});
  const read = (await api('GET')).body;
  assert.deepEqual(read.doc, doc(item('a', '回答先说结论')), '不认识的字段不留');
  const raw = store.db.prepare('SELECT body FROM about_you WHERE user_id = 7').get().body;
  assert.ok(!raw.includes('结论') && !Buffer.from(raw, 'base64').toString('utf8').includes('结论'));
  assert.equal((await api('GET', {user: 'bob'})).body.doc, null);
  assert.equal((await api('GET', {user: 'nobody-token-000000000000'})).status, 401);
});

test('版本对不上回 409；格式不对、超长回 400', async t => {
  const {api} = await rig(t);
  await api('PUT', {body: {version: 0, doc: doc(item('a', '一'))}});
  const stale = await api('PUT', {body: {version: 0, doc: doc(item('b', '二'))}});
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'CONFLICT');
  for (const bad of [{v: 2, items: []}, doc(item('a', 'x'.repeat(201))), doc(item('a', '一'), item('a', '二')), doc({...item('a', '一'), kind: 'note'}), {v: 1, items: 'no'}]) {
    assert.equal((await api('PUT', {body: {version: 1, doc: bad}})).status, 400);
  }
});

test('删掉的条目连旧版里的原文一起清掉', async t => {
  const {api} = await rig(t);
  await api('PUT', {body: {version: 0, doc: doc(item('a', '要删的话'), item('b', '留下的话'))}});
  await api('PUT', {body: {version: 1, doc: doc(item('a', '要删的话'), item('b', '留下的话改过'))}});
  await api('PUT', {body: {version: 2, doc: doc(gone('a'), item('b', '留下的话改过'))}});
  const read = (await api('GET')).body;
  assert.equal(read.version, 3);
  assert.equal(read.history.length, 2);
  assert.ok(!JSON.stringify(read).includes('要删的话'));
  assert.ok(JSON.stringify(read.history).includes('留下的话'));
});

test('会员到期：读得到、删得掉，加不进也改不了', async t => {
  const {api, plan} = await rig(t);
  await api('PUT', {body: {version: 0, doc: doc(item('a', '一'), item('b', '二'))}});
  plan[7] = 1;
  assert.equal((await api('GET')).body.writable, false);
  for (const next of [doc(item('a', '一'), item('b', '二'), item('c', '三')), doc(item('a', '改了'), item('b', '二'))]) {
    const refused = await api('PUT', {body: {version: 1, doc: next}});
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, 'NOT_MEMBER');
  }
  assert.equal((await api('PUT', {body: {version: 1, doc: doc(gone('a'), item('b', '二'))}})).status, 200);
  assert.equal((await api('PUT', {user: 'bob', body: {version: 0, doc: doc(item('x', '免费档'))}})).status, 403);
});

test('没配密钥整个关掉；换过密钥读不出来时不许覆盖', async t => {
  const off = await rig(t, {aboutKey: ''});
  assert.equal((await off.api('GET')).body.error.code, 'ABOUT_OFF');
  const first = await rig(t);
  await first.api('PUT', {body: {version: 0, doc: doc(item('a', '一'))}});
  const moved = await rig(t, {aboutKey: `${KEY}-rotated`, store: first.store});
  assert.equal((await moved.api('GET')).body.error.code, 'ABOUT_UNREADABLE');
  assert.equal((await moved.api('PUT', {body: {version: 0, doc: doc(item('b', '二'))}})).status, 503);
  assert.equal(first.store.db.prepare('SELECT version FROM about_you WHERE user_id = 7').get().version, 1);
});
