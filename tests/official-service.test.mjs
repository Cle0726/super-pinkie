// 官方服务：账号登录换专用密钥、积分显示、退出；密码和密钥不外露。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createModelSetup} from '../services/mode-architecture/model-setup.mjs';
import {createOfficialService, registerOfficialService, toPoints, OFFICIAL_BASE} from '../services/mode-architecture/official-service.mjs';

const PASSWORD = 'pass-word-123456';
const KEY = 'sk-officialkey1234567890';

function relay(overrides = {}) {
  const tokens = [];
  const calls = [];
  const routes = {
    'POST /api/user/login': body => body.password === PASSWORD
      ? {body: {success: true, data: {access_token: 'jwt', user: {id: 7, username: 'studio01'}}}}
      : {body: {success: false, message: 'Username or password is incorrect'}},
    'GET /api/token/': () => ({body: {success: true, data: {items: tokens}}}),
    'POST /api/token/': body => { tokens.push({id: 3, name: body.name, status: 1, unlimited_quota: body.unlimited_quota}); return {body: {success: true}}; },
    'POST /api/token/3/key': () => ({body: {success: true, data: {key: KEY.slice(3)}}}),
    'GET /v1/models': () => ({body: {data: [{id: 'glm-5.3'}, {id: 'deepseek-v4.1-flash'}, {id: 'brand-new'}]}}),
    'POST /api/user/auth/logout': () => ({body: {success: true}}),
    'GET /api/usage/token/': () => ({body: {data: {user_quota: {total_available: 4_999_771}}}}),
    'POST /pinkie/v1/devices': () => ({status: 404}),
    ...overrides,
  };
  const fetchImpl = async (url, init) => {
    assert.ok(url.startsWith(`${OFFICIAL_BASE}/`), url);
    const {pathname} = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({route: `${init.method} ${pathname}`, body, headers: init.headers});
    const route = routes[`${init.method} ${pathname}`]?.(body);
    if (route instanceof Error) throw route;
    if (!route) throw new Error(`unexpected ${init.method} ${pathname}`);
    const status = route.status || 200;
    return {ok: status < 300, status, text: async () => JSON.stringify(route.body ?? {})};
  };
  return {fetchImpl, calls, tokens};
}

function harness(server, initial = {}) {
  let cfg = structuredClone(initial);
  const config = {current: () => cfg, async mutateConfigFile({mutate}) { const draft = structuredClone(cfg); await mutate(draft); cfg = draft; return {nextConfig: draft}; }};
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'official-'));
  const setup = createModelSetup({config, stateDir, fetchImpl: server.fetchImpl});
  const links = [], slot = {};
  const startLink = options => { const link = {options, stopped: false, phones: 0, stop() { link.stopped = true; }}; links.push(link); return link; };
  const make = () => createOfficialService({config, setup, stateDir, fetchImpl: server.fetchImpl, phoneOptions: {startLink, slot, issueToken: async () => ({token: 'boot', expiresAtMs: 5})}});
  return {setup, config, stateDir, links, make, service: make(), get cfg() { return cfg; }};
}
const own = () => ({
  models: {providers: {deepseek: {baseUrl: 'https://api.deepseek.com', apiKey: 'sk-own-key-1', models: [{id: 'deepseek-flash'}]}}},
  agents: {defaults: {model: {primary: 'deepseek/deepseek-flash'}}},
});

test('login exchanges the password for a key, wires the models and ends the web session', async () => {
  const server = relay(); const h = harness(server);
  const result = await h.service.login({username: ' studio01 ', password: PASSWORD});
  assert.match(result.message, /手机连接/);
  assert.deepEqual({...result}, {devicePending: true, loggedIn: true, username: 'studio01', displayName: 'studio01', modelCount: 3, isDefault: true, points: 999, membership: null, expired: false, message: result.message});
  const provider = h.cfg.models.providers.official;
  assert.equal(provider.baseUrl, `${OFFICIAL_BASE}/v1`); assert.equal(provider.apiKey, KEY);
  assert.equal(h.cfg.agents.defaults.model.primary, 'official/deepseek-v4.1-flash');
  const byId = Object.fromEntries(provider.models.map(m => [m.id, m]));
  assert.equal(byId['glm-5.3'].contextWindow, 1_000_000); assert.deepEqual(byId['glm-5.3'].input, ['text', 'image']);
  assert.deepEqual(byId['glm-5.3'].compat.supportedReasoningEfforts, ['high']);
  assert.equal(byId['brand-new'].contextWindow, 128_000); assert.deepEqual(byId['brand-new'].input, ['text', 'image']);
  assert.ok(server.calls.some(c => c.route === 'POST /api/user/auth/logout'));
  const saved = fs.readdirSync(h.stateDir).map(name => fs.readFileSync(path.join(h.stateDir, name), 'utf8')).join('\n');
  for (const text of [saved, JSON.stringify(h.cfg), JSON.stringify(result)]) assert.ok(!text.includes(PASSWORD));
  assert.ok(!saved.includes(KEY) && !JSON.stringify(result).includes(KEY));
});

test('login separates generation permissions before picking the first chat model, and logout clears them', async () => {
  const rows = [{id: 'veo3'}, {id: 'gpt-image-2'}, {id: 'hy4-flash', available: false},
    {id: 'alias', display_name: '即梦生图'}, {id: 'studio', supported_endpoint_types: ['image-generation']},
    {id: 'denied-image', available: false}, {id: 'glm-5.3'}, {id: 'whisper-1'}];
  const h = harness(relay({'GET /v1/models': () => ({body: {data: rows}})}));
  await h.service.login({username: 'studio01', password: PASSWORD});
  const ids = () => h.cfg.plugins.entries['pinkie-mode-architecture'].config.generationModels.official?.map(row => row.id);
  assert.equal(h.cfg.agents.defaults.model.primary, 'official/glm-5.3');
  assert.deepEqual(h.cfg.models.providers.official.models.map(m => m.id), ['glm-5.3']);
  assert.deepEqual(ids(), ['alias', 'gpt-image-2', 'studio', 'veo3']);
  h.cfg.agents.defaults.videoGenerationModel = {primary: 'official/veo3'};
  await h.service.logout();
  assert.equal(ids(), undefined);
  assert.equal(h.cfg.agents.defaults.videoGenerationModel, undefined);
});

test('a new sign-in starts on hy4-flash when the account has it', async () => {
  const h = harness(relay({'GET /v1/models': () => ({body: {data: [{id: 'deepseek-v4.1-flash'}, {id: 'glm-5.3'}, {id: 'hy4-flash'}]}})}));
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.equal(h.cfg.agents.defaults.model.primary, 'official/hy4-flash');
  const model = h.cfg.models.providers.official.models.find(m => m.id === 'hy4-flash');
  assert.equal(model.contextWindow, 960_000); assert.deepEqual(model.input, ['text', 'image']);
});

test('a working default model of the user is kept, and the login card owns the provider row', async () => {
  const h = harness(relay(), own());
  const result = await h.service.login({username: 'studio01', password: PASSWORD});
  assert.equal(result.isDefault, false);
  assert.equal(h.cfg.agents.defaults.model.primary, 'deepseek/deepseek-flash');
  assert.deepEqual(h.setup.list().providers.map(p => p.id), ['deepseek']);
  assert.ok(!h.setup.presets().presets.some(p => p.id === 'official'));
});

test('logging in again reuses the same key and does not add a second provider', async () => {
  const server = relay(); const h = harness(server);
  await h.service.login({username: 'studio01', password: PASSWORD});
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.equal(server.tokens.length, 1);
  assert.deepEqual(Object.keys(h.cfg.models.providers), ['official']);
});

test('only official models usable still counts as set up', async () => {
  const h = harness(relay());
  assert.equal(h.setup.list().needsSetup, true);
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.equal(h.setup.list().needsSetup, false);
});

test('login failures are plain Chinese and leave the config alone', async () => {
  const cases = [
    [{}, {username: 'studio01', password: 'nope'}, /账号或密码不对/],
    [{}, {username: '', password: PASSWORD}, /请填写/],
    [{'POST /api/user/login': () => new TypeError(`fetch failed ${PASSWORD}`)}, {username: 'studio01', password: PASSWORD}, /连不上官方服务/],
    [{'POST /api/user/login': () => ({status: 502})}, {username: 'studio01', password: PASSWORD}, /暂时不可用/],
    [{'POST /api/user/login': () => ({status: 429})}, {username: 'studio01', password: PASSWORD}, /太频繁/],
    [{'POST /api/user/login': () => ({body: {success: true, data: {require_2fa: true}}})}, {username: 'studio01', password: PASSWORD}, /两步验证/],
    [{'GET /v1/models': () => ({body: {data: []}})}, {username: 'studio01', password: PASSWORD}, /没有可用的模型/],
  ];
  for (const [routes, params, pattern] of cases) {
    const h = harness(relay(routes), own());
    await assert.rejects(h.service.login(params), error => pattern.test(error.message) && !error.message.includes(PASSWORD));
    assert.deepEqual(h.cfg, own());
  }
});

test('status reports used up, revoked and unreachable without failing', async () => {
  for (const [route, check] of [
    [() => ({body: {data: {user_quota: {total_available: -5}}}}), s => s.points === 0 && !s.expired],
    [() => ({status: 401}), s => s.expired && /重新登录/.test(s.message)],
    [() => new TypeError('fetch failed'), s => s.points === null && !s.expired && /读不到积分/.test(s.message)],
  ]) {
    const server = relay(); const h = harness(server);
    await h.service.login({username: 'studio01', password: PASSWORD});
    const service = createOfficialService({config: h.config, setup: h.setup, stateDir: h.stateDir, fetchImpl: relay({'GET /api/usage/token/': route}).fetchImpl});
    const status = await service.status();
    assert.ok(status.loggedIn && check(status), JSON.stringify(status));
  }
});

test('logout removes the key and moves the default to another provider, or clears it', async () => {
  const both = harness(relay(), own());
  await both.service.login({username: 'studio01', password: PASSWORD});
  await both.setup.setDefault({model: 'official/glm-5.3'});
  assert.deepEqual(await both.service.logout(), {loggedIn: false});
  assert.equal(both.cfg.models.providers.official, undefined);
  assert.equal(both.cfg.agents.defaults.model.primary, 'deepseek/deepseek-flash');
  const only = harness(relay());
  await only.service.login({username: 'studio01', password: PASSWORD});
  await only.service.logout();
  assert.equal(only.cfg.agents.defaults.model, undefined);
  assert.equal(only.setup.list().needsSetup, true);
  assert.deepEqual(await only.service.status(), {loggedIn: false});
});

test('membership passes through at most four named raster codes, never payment metadata', async () => {
  const member = {plan: 'free', plans: []};
  const {service} = harness(relay({
    'POST /pinkie/v1/devices': () => ({body: {key: KEY, link_token: 'link-token', device: {id: '0123456789abcdef'}}}),
    'GET /pinkie/v1/membership': () => ({body: member}),
  }));
  const before = await service.login({username: 'studio01', password: PASSWORD});
  assert.deepEqual(before.membership.payment, []);
  const methods = ['png', 'jpeg', 'webp', 'png', 'jpeg'].map((format, i) => ({
    name: '  ' + i + '微信'.repeat(12), qr: 'data:image/' + format + ';base64,QUJDRA==', account: 'private', note: 'secret',
  }));
  member.payment = [null, {name: '无图'}, {name: ' ', qr: methods[0].qr}, {name: 1, qr: methods[0].qr},
    ...['https://example.org/a.png', 'data:image/svg+xml;base64,QUJD', 'data:image/png;base64,??', 'javascript:alert(1)']
      .map(qr => ({name: '无效', qr})), ...methods];
  assert.deepEqual((await service.status()).membership.payment,
    methods.slice(0, 4).map(({name, qr}) => ({name: name.trim().slice(0, 20), qr})));
});

test('membership replaces points, and a code brings the new plan and its models', async () => {
  const member = plan => ({plan, name: plan === 'pro' ? 'Pro' : '免费', used_percent: 12, resets_at: 5, expires_at: plan === 'pro' ? 9 : null, plans: [{id: 'free', name: '免费', times: 1, models: []}]});
  let plan = 'free';
  const routes = {
    'POST /pinkie/v1/devices': () => ({body: {key: KEY, link_token: 'link-token', device: {id: '0123456789abcdef'}}}),
    'GET /pinkie/v1/membership': () => ({body: member(plan)}),
    'POST /pinkie/v1/membership/redeem': body => (body.code === 'GOOD' ? (plan = 'pro', {body: member(plan)}) : {status: 404, body: {error: {message: '兑换码不对，请检查后再试。'}}}),
    'GET /v1/models': () => ({body: {data: (plan === 'pro' ? ['hy4-flash', 'gpt-6-luna'] : ['hy4-flash']).map(id => ({id}))}}),
  };
  const server = relay(routes), h = harness(server);
  const before = await h.service.login({username: 'studio01', password: PASSWORD});
  assert.deepEqual([before.points, before.membership.plan, before.membership.usedPercent, before.modelCount], [null, 'free', 12, 1]);
  assert.equal(server.calls.find(c => c.route === 'GET /pinkie/v1/membership').headers['X-Pinkie-Link'], 'link-token');
  await assert.rejects(h.service.redeem({code: 'BAD'}), /兑换码不对/);
  await assert.rejects(h.service.redeem({code: ' '}), /请填写/);
  const after = await h.service.redeem({code: 'GOOD'});
  assert.deepEqual([after.membership.plan, after.membership.expiresAt, after.modelCount], ['pro', 9, 2]);
  assert.equal(h.cfg.agents.defaults.model.primary, 'official/hy4-flash');
});

test('signing up asks for a code, then signs in with the email; errors come back with their codes', async () => {
  const server = relay({
    'GET /pinkie/v1/signup': () => ({body: {open: true}}),
    'POST /pinkie/v1/signup/code': body => (body.invite === 'ABCDE-12345' ? {body: {ok: true, wait: 60}} : {status: 400, body: {error: {code: 'BAD_INVITE', message: '邀请码不对。'}}}),
    'POST /pinkie/v1/signup': body => (body.code === 'A1B2C3' ? {body: {ok: true, username: 'u1', name: body.name}} : {status: 409, body: {error: {code: 'EMAIL_TAKEN', message: '这个邮箱注册过了，直接登录。'}}}),
    'POST /pinkie/v1/password/code': () => ({body: {ok: true, wait: 60}}),
  });
  const h = harness(server);
  assert.deepEqual(await h.service.signupStatus(), {open: true});
  assert.equal((await h.service.signupCode({email: ' New@Mail.com ', invite: 'nope'})).error.code, 'BAD_INVITE');
  assert.equal((await h.service.signupCode({email: 'new@mail.com', invite: 'ABCDE-12345'})).wait, 60);
  const taken = await h.service.signup({email: 'new@mail.com', invite: 'ABCDE-12345', code: 'ZZZZZZ', password: PASSWORD, name: '小林'});
  assert.equal(taken.error.code, 'EMAIL_TAKEN'); assert.ok(!server.calls.some(c => c.route === 'POST /api/user/login'));
  const done = await h.service.signup({email: ' New@Mail.com ', invite: 'ABCDE-12345', code: 'A1B2C3', password: PASSWORD, name: '小林'});
  assert.equal(done.loggedIn, true);
  assert.deepEqual(server.calls.find(c => c.route === 'POST /api/user/login').body, {username: 'new@mail.com', password: PASSWORD});
  assert.equal((await h.service.passwordCode({email: 'new@mail.com'})).ok, true);
});

test('an account without an invite shows the backend sentence instead of a plan', async () => {
  const server = relay({
    'POST /pinkie/v1/devices': () => ({body: {key: KEY, link_token: 'link-token', device: {id: '0123456789abcdef'}}}),
    'GET /pinkie/v1/membership': () => ({status: 403, body: {error: {code: 'NEED_INVITE', message: '这个账号不是用邀请码注册的。'}}}),
  });
  const h = harness(server);
  const result = await h.service.login({username: 'studio01', password: PASSWORD});
  assert.deepEqual([result.membership, result.points, result.message], [null, null, '这个账号不是用邀请码注册的。']);
});

test('points round down and never go below zero', () => {
  assert.equal(toPoints(5_000_000), 1000); assert.equal(toPoints(4_999), 0); assert.equal(toPoints(-1), 0); assert.equal(toPoints(undefined), 0);
});

test('gateway methods use the right scopes and hide unexpected error text', async () => {
  const methods = new Map();
  const h = harness(relay());
  registerOfficialService({runtime: {config: h.config, state: {resolveStateDir: () => h.stateDir}}, registerGatewayMethod: (name, fn, opts) => methods.set(name, {fn, ...opts})},
    {...h.setup, list() { throw new Error(`boom ${KEY}`); }}, {fetchImpl: relay().fetchImpl});
  assert.deepEqual([...methods].filter(([name]) => !name.startsWith('pinkie.live.')).map(([name, m]) => [name, m.scope]), [['pinkie.official.status', 'operator.read'], ['pinkie.official.support', 'operator.read'], ['pinkie.official.login', 'operator.admin'], ['pinkie.official.logout', 'operator.admin'], ['pinkie.official.redeem', 'operator.admin'], ['pinkie.official.previewCode', 'operator.admin'], ['pinkie.official.ackGift', 'operator.admin'], ['pinkie.official.useGift', 'operator.admin'], ['pinkie.official.signupStatus', 'operator.read'], ['pinkie.official.signupCode', 'operator.admin'], ['pinkie.official.signup', 'operator.admin'], ['pinkie.official.passwordCode', 'operator.admin'], ['pinkie.official.profile', 'operator.read'], ['pinkie.official.profile.save', 'operator.approvals'], ['pinkie.phone.status', 'operator.read'], ['pinkie.phone.set', 'operator.admin']]);
  let reply; await methods.get('pinkie.official.login').fn({params: {username: 'studio01', password: PASSWORD}, respond: (...args) => { reply = args; }});
  assert.equal(reply[0], false); assert.equal(reply[2].message, '操作没有完成，请稍后再试。');
});

const LINK = 'L'.repeat(43);
const withDevices = () => { let n = 0; return {
  'POST /pinkie/v1/devices': () => ({body: {device: {id: `dev${++n}`}, key: `${KEY}-${n}`, link_token: LINK.slice(1) + n}}),
  'DELETE /pinkie/v1/devices/dev1': () => ({body: {ok: true}}), 'DELETE /pinkie/v1/self': () => ({body: {ok: true}}),
}; };

test('each computer gets its own key; signing in again replaces its old registration', async () => {
  const server = relay(withDevices()), h = harness(server);
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.equal(h.cfg.models.providers.official.apiKey, `${KEY}-1`); assert.equal(server.tokens.length, 0);
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.ok(server.calls.some(c => c.route === 'DELETE /pinkie/v1/devices/dev1'));
  assert.equal(h.cfg.models.providers.official.apiKey, `${KEY}-2`); assert.equal(h.service.phone.status().deviceId, 'dev2');
});

test('signing in is all it takes: the computer goes online by itself, once, until switched off', async () => {
  const h = harness(relay(withDevices()));
  assert.throws(() => h.service.phone.set({enabled: true}), /请先登录/);
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.equal(h.links.length, 1); assert.deepEqual([h.service.phone.status().available, h.service.phone.status().enabled], [true, true]);
  assert.equal(h.links[0].options.url, 'wss://api.cle0726.cv/pinkie/v1/link/host'); assert.match(h.links[0].options.gatewayUrl, /^ws:\/\/127\.0\.0\.1:\d+$/);
  assert.deepEqual(await h.links[0].options.join(), {token: 'boot', expiresAtMs: 5});
  h.make().phone.sync(); h.service.phone.sync();
  assert.equal(h.links.length, 1);
  assert.ok(!JSON.stringify(h.service.phone.status()).includes(LINK.slice(1)));
  h.service.phone.set({enabled: false});
  assert.equal(h.links[0].stopped, true); assert.equal(h.service.phone.status().state, 'stopped');
});

test('signing in again keeps both switches, signing out stops the link and unregisters', async () => {
  const server = relay(withDevices()), h = harness(server);
  await h.service.login({username: 'studio01', password: PASSWORD});
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.deepEqual(h.links.map(l => l.stopped), [true, false]);
  h.service.phone.set({enabled: false, screen: false});
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.equal(h.links.length, 2, '用户关掉的，重新登录也不会自己打开'); assert.deepEqual([h.service.phone.status().enabled, h.service.phone.status().screen], [false, false]);
  h.service.phone.set({enabled: true}); await h.service.logout();
  assert.equal(h.links[2].stopped, true); assert.ok(server.calls.some(c => c.route === 'DELETE /pinkie/v1/self'));
  assert.equal(h.service.phone.status().available, false);
});

test('looking at the screen can be switched off on its own', async () => {
  const h = harness(relay(withDevices()));
  assert.equal(h.service.phone.screenAllowed(), false);
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.equal(h.service.phone.screenAllowed(), true);
  assert.deepEqual((({enabled, screen}) => [enabled, screen])(h.service.phone.set({screen: false})), [true, false]);
  assert.equal(h.service.phone.screenAllowed(), false);
  assert.throws(() => h.service.phone.set({}), /true 或 false/);
});

test('code preview needs a link, only missing routes downgrade, reset uses verified quota without changing models', async () => {
  const member = {plan: 'free', name: '免费', used_percent: 77, plans: []};
  const server = relay({
    'POST /pinkie/v1/devices': () => ({body: {key: KEY, link_token: 'link-token', device: {id: '0123456789abcdef'}}}),
    'GET /pinkie/v1/membership': () => ({body: member}),
    'POST /pinkie/v1/membership/code/preview': ({code}) => {
      if (code === 'old') return {status: 404, body: {error: {code: 'NOT_FOUND'}}};
      if (code === 'bad') return {status: 404, body: {error: {code: 'BAD_CODE', message: '兑换码不对'}}};
      if (code === 'busy') return {status: 503};
      return {body: {...member, plan_name: member.name, already_full: false, kind: 'weekly_reset'}};
    },
    'POST /pinkie/v1/membership/redeem': () => ({body: {...member, used_percent: 0, redeemed_kind: 'weekly_reset', reset_applied: true}}),
  });
  const h = harness(server);
  await assert.rejects(h.service.previewCode({code: 'card'}), /登录/);
  await h.service.login({username: 'studio01', password: PASSWORD});
  assert.equal((await h.service.previewCode({code: 'old'})).kind, 'legacy');
  await assert.rejects(h.service.previewCode({code: 'bad'}), /兑换码不对/);
  await assert.rejects(h.service.previewCode({code: 'busy'}), /无法预览/);
  const preview = await h.service.previewCode({code: 'card'});
  assert.deepEqual([preview.kind, preview.usedPercent, preview.planName], ['weekly_reset', 77, '免费']);
  assert.equal(server.calls.at(-1).headers['X-Pinkie-Link'], 'link-token');
  assert.ok(!server.calls.some(call => call.route.endsWith('/redeem')));
  const before = server.calls.length;
  const result = await h.service.redeem({code: 'card'});
  assert.deepEqual([result.membership.usedPercent, result.resetApplied, result.membership.plan], [0, true, 'free']);
  assert.ok(!server.calls.slice(before).some(call => call.route.endsWith('/models') || call.route.endsWith('/membership')));
});

test('login preserves upstream context_window, max_output_tokens, and reasoning efforts instead of falling back to 128K', async () => {
  const server = relay({
    'GET /v1/models': () => ({body: {data: [
      {id: 'hy4-flash', context_window: 1_000_000, max_output_tokens: 64_000, supported_reasoning_efforts: ['high']},
      {id: 'spark-x2.6', context_window: 1_000_000, max_output_tokens: 32_000, supported_reasoning_efforts: ['high']},
      {id: 'gpt-6.3-astra', context_window: 272_000, max_output_tokens: 128_000, supported_reasoning_efforts: ['low', 'medium', 'high', 'xhigh', 'max']},
      {id: 'plain-fallback'},
    ]}}),
  });
  const h = harness(server);
  await h.service.login({username: 'studio01', password: PASSWORD});
  const byId = new Map(h.cfg.models.providers.official.models.map(m => [m.id, m]));
  assert.equal(byId.get('hy4-flash').contextWindow, 1_000_000);
  assert.equal(byId.get('hy4-flash').maxTokens, 64_000);
  assert.equal(byId.get('spark-x2.6').contextWindow, 1_000_000);
  assert.equal(byId.get('spark-x2.6').maxTokens, 32_000);
  assert.equal(byId.get('gpt-6.3-astra').contextWindow, 272_000);
  assert.equal(byId.get('gpt-6.3-astra').maxTokens, 128_000);
  assert.deepEqual(byId.get('gpt-6.3-astra').compat?.supportedReasoningEfforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(byId.get('plain-fallback').contextWindow, 128_000);
});

test('gift gateway: own link only, legacy 404, confirmed gift id and verified zero', async () => {
  const gift = {id: 'a-1', message: '你好\n碧琪', seen_at: null, dismissed_at: null};
  const member = {plan: 'free', plans: [], used_percent: 85, gifts: [gift]};
  const server = relay({
    'POST /pinkie/v1/devices': () => ({body: {key: KEY, link_token: 'link-token', device: {id: '0123456789abcdef'}}}),
    'GET /pinkie/v1/membership': () => ({body: member}),
    'POST /pinkie/v1/membership/gifts/a-1/ack': ({action}) => ({body: {id: gift.id, first: action === 'seen'}}),
    'POST /pinkie/v1/membership/gifts/old/use': () => ({status: 404, body: {error: {code: 'NOT_FOUND'}}}),
    'POST /pinkie/v1/membership/gifts/a-1/use': () => ({body: {...member, gifts: [], gift_id: gift.id, redeemed_kind: 'weekly_reset', reset_applied: true}}),
  });
  const {service} = harness(server);
  await assert.rejects(service.useGift({id: gift.id}), /登录/);
  assert.deepEqual((await service.login({username: 'studio01', password: PASSWORD})).membership.gifts, [gift]);
  await assert.rejects(service.ackGift({id: '../a', action: 'seen'}), /编号/);
  assert.equal((await service.ackGift({id: gift.id, action: 'seen'})).first, true);
  await assert.rejects(service.useGift({id: 'old'}), /不支持/);
  await assert.rejects(service.useGift({id: gift.id}), /核实/);
  member.used_percent = 0;
  const result = await service.useGift({id: gift.id});
  assert.deepEqual([result.resetApplied, result.giftId, result.membership.gifts], [true, gift.id, []]);
  assert.ok(server.calls.filter(c => c.route.includes('/gifts/')).every(c => c.headers['X-Pinkie-Link'] === 'link-token'));
});

test('registration outage keeps chat, reports phone unavailable and recovers on explicit sign-in', async () => {
  let down = true;
  const devices = withDevices(), server = relay({...devices,
    'POST /pinkie/v1/devices': () => down ? {status: 503} : devices['POST /pinkie/v1/devices'](),
  });
  const h = harness(server), login = () => h.service.login({username:'studio01',password:PASSWORD});
  const fallback = await login();
  assert.ok(fallback.loggedIn && fallback.devicePending);
  assert.match(fallback.message, /手机/);
  assert.equal(h.service.phone.status().available, false);
  assert.ok((await h.make().status()).devicePending);
  down = false;
  assert.equal((await login()).devicePending, undefined);
  assert.equal(h.service.phone.status().available, true);
  down = true;
  await assert.rejects(login(), /登记/);
  assert.equal(h.service.phone.status().deviceId, 'dev1');
  assert.ok(!server.calls.some(c => c.route === 'DELETE /pinkie/v1/devices/dev1'));
});

test('failed model read during replacement preserves the original registration', async () => {
  let bad = false;
  const server = relay({...withDevices(), 'GET /v1/models': () => bad ? {status:503} : {body:{data:[{id:'hy4-flash'}]}}});
  const h = harness(server), login = () => h.service.login({username:'studio01',password:PASSWORD});
  await login(); bad = true;
  await assert.rejects(login(), /模型/);
  assert.deepEqual(server.calls.filter(c=>c.route.startsWith('DELETE ')).map(c=>c.route), ['DELETE /pinkie/v1/devices/dev2']);
  assert.equal(h.service.phone.status().deviceId, 'dev1');
});

test('one in-flight account read per session; support is fetched separately', async () => {
  const qr='data:image/png;base64,QUJDRA==';
  const server=relay({...withDevices(),
    'GET /pinkie/v1/membership':()=>({body:{plan:'free',plans:[],support_available:true}}),
    'GET /pinkie/v1/support':()=>({body:{enabled:true,methods:[{name:'sample',qr,note:'private'}]}}),
  });
  const {service}=harness(server);
  await service.login({username:'studio01',password:PASSWORD});
  server.calls.length=0;
  const [a]=await Promise.all([service.status(),service.status(),service.status()]);
  assert.equal(server.calls.length,2);
  assert.equal(server.calls.find(c=>c.route.endsWith('/membership')).headers['X-Pinkie-Summary'],'1');
  assert.equal(a.membership.supportAvailable,true);
  assert.deepEqual(await service.support(),[{name:'sample',qr}]);
  await service.status();
  assert.equal(server.calls.filter(c=>c.route.endsWith('/membership')).length,2);
});

test('NO_PLAN, unavailable, restored and revoked membership stay distinct from points', async () => {
  let status=403;
  const server=relay({...withDevices(), 'GET /pinkie/v1/membership':()=>({status,body:status===200 ?
    {plan:'pro',name:'Pro',plans:[]} : {error:{code:status===403?'NO_PLAN':'OTHER'}}})});
  const {service}=harness(server);
  const initial=await service.login({username:'studio01',password:PASSWORD});
  assert.equal(initial.membershipState,'noPlan');
  assert.equal(initial.points,null);
  status=200;
  assert.equal((await service.status()).membership.plan,'pro');
  status=503;
  const bad=await service.status();
  assert.equal(bad.membershipState,'unavailable');
  assert.match(bad.message,/Pro/);
  assert.equal(bad.points,null);
  assert.equal(bad.membership,null);
  status=401;
  const revoked=await service.status();
  assert.equal(revoked.deviceRemoved,true);
  assert.doesNotMatch(revoked.message,/Pro/);
  status=503;
  assert.doesNotMatch((await service.status()).message,/Pro/);
});
