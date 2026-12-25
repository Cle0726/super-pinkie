// 1 + 2 免费模型聚合网关 & 豆包（小豆）原生登录/额度/对话桥测试（全部离线假上游）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createFreeRouter} from '../services/free-router/router.mjs';
import {createFreeRouterServer} from '../services/free-router/server.mjs';
import {createFreeRouterClient} from '../services/control-center/free-router-client.mjs';
import {createDoubaoPool, parseCookieInput, parseDoubaoQuota, xorMixEncode, normalizeSmsMobile, collectXiaodouMedia, DOUBAO_MODELS} from '../services/control-center/doubao.mjs';
import {createMusePool, createDotPool, extractMuseActionId, parseMuseSubscriptionBody, parseDotWhamUsage, MUSE_MODELS, DOT_MODELS} from '../services/control-center/muse-dot.mjs';
import {normalizeDotDynamicTools, resolveDotWireModel} from '../services/control-center/dot-asb.mjs';
import {createNoiseXXState, pbWriter, pbDecode} from '../services/control-center/muse-bridge.mjs';
import {createCuePool, createHarkPool, extractCueCallbackToken, parseCueQuota, parseHarkBillingSummary, applyHarkFrame, CUE_MODELS} from '../services/control-center/cue-hark.mjs';
import {createFlowPool, parseFlowCredits, extractFlowSessionToken, FLOW_MODELS} from '../services/control-center/flow.mjs';
import {withFlow} from '../services/control-center/flow-transfer.mjs';
import {createLoginBrowser, filterPlatformCookies, isOAuthCallbackUrl} from '../services/control-center/login-browser.mjs';
import {createRelay, USD} from '../services/control-center/relay.mjs';
import {createPools} from '../services/control-center/pools.mjs';
import {createCore, createPlatforms} from '../services/control-center/platforms.mjs';
import {createConsole} from '../services/control-center/server.mjs';
import {PLANS} from '../services/cloud-link/membership.mjs';

const jsonRes = (data, status = 200, headers = {}) => ({
  ok: status < 300, status,
  headers: new Headers({'content-type': 'application/json', ...headers}),
  json: async () => data,
  text: async () => JSON.stringify(data),
  arrayBuffer: async () => Buffer.from(JSON.stringify(data)),
});

test('free-router: strict free filtering, encrypted keys, priority BYOK -> 429 rotation -> keyless fallback, and SSE failover', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url), auth = init.headers?.Authorization || '';
    calls.push([init.method || 'GET', u.hostname, u.pathname, auth]);
    if (init.method === 'GET' && u.pathname.endsWith('/models')) {
      if (u.hostname === 'openrouter.ai') {
        return jsonRes({data: [
          {id: 'deepseek/deepseek-r1:free', pricing: {prompt: '0', completion: '0'}},
          {id: 'anthropic/claude-opus-4-paid', pricing: {prompt: '0.015', completion: '0.075'}},
        ]});
      }
      if (u.hostname === 'api.groq.com') return jsonRes({data: [{id: 'llama-3.3-70b-versatile'}, {id: 'whisper-large-v3'}]});
      if (u.hostname === 'api.kilo.ai') return jsonRes({data: [{id: 'z-ai/glm-5.3:free', isFree: true}, {id: 'paid/pro', isFree: false}]});
      if (u.hostname === 'api.siliconflow.cn') return jsonRes({data: [{id: 'Qwen/Qwen3-8B'}, {id: 'Pro/Paid-Expensive'}]});
      return jsonRes({data: []});
    }
    if (init.method === 'POST' && u.pathname.endsWith('/chat/completions')) {
      const body = JSON.parse(init.body);
      // 模拟 OpenRouter 429 限流，Groq 第一把 Key 429，Groq 第二把 Key 正常，或两者都 429 降级到免 Key Kilo
      if (u.hostname === 'openrouter.ai') return jsonRes({error: 'rate limit'}, 429, {'retry-after': '120'});
      if (u.hostname === 'api.groq.com' && auth.includes('k-groq-1')) return jsonRes({error: 'rate limit'}, 429);
      if (u.hostname === 'api.groq.com' && auth.includes('k-groq-2') && !body.forceGroqFail) {
        if (body.stream) {
          const stream = new ReadableStream({start(c) { c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"from-groq-2"}}]}\n\ndata: [DONE]\n\n')); c.close(); }});
          return {ok: true, status: 200, headers: new Headers({'content-type': 'text/event-stream'}), body: stream};
        }
        return jsonRes({choices: [{message: {content: 'from-groq-2'}}]});
      }
      if (u.hostname === 'api.groq.com') return jsonRes({error: 'rate limit'}, 429);
      if (u.hostname === 'api.kilo.ai') return jsonRes({choices: [{message: {content: 'from-keyless-kilo'}}]});
      return jsonRes({error: 'down'}, 503);
    }
    return jsonRes({}, 404);
  };

  const srv = createFreeRouterServer({db, apiKey: 'gate-secret-123', fetchImpl});
  const port = await new Promise(done => srv.server.listen(0, '127.0.0.1', () => done(srv.server.address().port)));
  t.after(() => srv.close());

  // 1. 填官方免费 Key：加密存库，绝不存明文，也不回传明文
  await srv.router.addProviderKeys('openrouter', ['secret-or-key-1']);
  await srv.router.addProviderKeys('groq', ['secret-k-groq-1', 'secret-k-groq-2']);
  await srv.router.addProviderKeys('siliconflow', ['secret-sf-key-1']);
  await srv.router.discover();

  const rawRows = db.prepare('SELECT cipher, mask FROM fr_keys').all();
  assert.equal(rawRows.length, 4);
  assert.ok(!JSON.stringify(rawRows).includes('secret-'), 'plaintext keys must never appear in SQLite');
  const snap = srv.router.snapshot();
  assert.ok(!JSON.stringify(snap).includes('secret-'), 'plaintext keys must never appear in admin state');

  // 2. 强锁免费校验：收费模型和 whisper 绝不入库
  const ids = srv.router.listModels().map(m => m.id);
  assert.ok(ids.includes('free/auto'));
  assert.ok(ids.includes('openrouter/deepseek/deepseek-r1:free'));
  assert.ok(!ids.includes('openrouter/anthropic/claude-opus-4-paid'));
  assert.ok(ids.includes('groq/llama-3.3-70b-versatile'));
  assert.ok(!ids.includes('groq/whisper-large-v3'));
  assert.ok(ids.includes('siliconflow/Qwen/Qwen3-8B'));
  assert.ok(!ids.includes('siliconflow/Pro/Paid-Expensive'));
  assert.ok(ids.includes('kilo/z-ai/glm-5.3:free'));
  assert.ok(!ids.includes('kilo/paid/pro'));

  // 3. 流式 SSE 遇 429 自动切 Key 2，首包零中断
  const sseRes = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer gate-secret-123', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'free/auto', stream: true, messages: [{role: 'user', content: 'hi'}]}),
  });
  assert.equal(sseRes.status, 200);
  assert.equal(sseRes.headers.get('x-free-router-route'), 'groq/llama-3.3-70b-versatile');
  assert.match(await sseRes.text(), /from-groq-2/);

  // 4. 所有官方免费 Key 均限流时，自动降级到免 Key Kilo 通道兜底
  await srv.router.updateProvider('siliconflow', {enabled: false});
  const fbRes = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer gate-secret-123', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'free/auto', forceGroqFail: true, messages: [{role: 'user', content: 'hi'}]}),
  });
  assert.equal(fbRes.status, 200);
  assert.equal(fbRes.headers.get('x-free-router-route'), 'kilo/z-ai/glm-5.3:free');
  assert.equal((await fbRes.json()).choices[0].message.content, 'from-keyless-kilo');

  // 5. 探活 + 鉴权拦截
  assert.equal((await fetch(`http://127.0.0.1:${port}/v1/models`)).status, 401);
  const probe = await srv.router.probe('kilo');
  assert.ok(probe.healthy >= 1);
});

test('doubao: native QR login, SMS login, Cookie import, quota parsing, and OpenAI chat bridge', async t => {
  assert.equal(xorMixEncode('24'), '3731');
  assert.equal(normalizeSmsMobile('13800138000'), '+86 13800138000');
  assert.equal(parseCookieInput('Cookie: sessionid=abc; evil=1'), 'sessionid=abc; evil=1');
  assert.equal(parseCookieInput(JSON.stringify([{name: 'sessionid', value: 's1', domain: '.doubao.com'}, {name: 'hack', value: 'x', domain: 'evil.com'}])), 'sessionid=s1');
  assert.throws(() => parseCookieInput('foo=bar'), /sessionid/);

  const parsedQ = parseDoubaoQuota({
    code: 0, data: {
      current_subscription: {display: {short_name: '免费体验'}},
      quota_remaining_amount: '10,200',
      quota_blance_usage: [
        {category: 1, title: '套餐', total_amount: '7,200', used_amount: '1,800', used_percent: 25},
        {category: 2, title: '赠送', total_amount: '4,800', used_amount: '0', used_percent: 0},
      ],
      window_limit_section: {usage_exhausted: false, window_limit_groups: [{window_limits: [{end_time: 1800000000000}]}]},
    },
  });
  assert.deepEqual([parsedQ.plan, parsedQ.quota.length, parsedQ.quota[0].usedPercent, parsedQ.quota[0].left], ['免费体验', 2, 25, 5400]);

  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let qrStep = 0;
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname.includes('get_qrcode')) return jsonRes({data: {error_code: 0, token: 'qr-t1', qrcode: 'iVBORw0KGgo=', expire_time: 9999999999}});
    if (u.pathname.includes('check_qrconnect')) {
      qrStep++;
      if (qrStep === 1) return jsonRes({data: {error_code: 0, status: '2'}});
      return jsonRes({data: {error_code: 0, status: '3'}}, 200, {'set-cookie': 'sessionid=qr-sess-secret; Domain=.doubao.com; Path=/'});
    }
    if (u.pathname.includes('csrf_token')) return jsonRes({data: {passport_csrf_token: 'csrf-1'}});
    if (u.pathname.includes('send_code')) return jsonRes({message: 'success', data: {error_code: 0, retry_time: 60}});
    if (u.pathname.includes('sms_login')) return jsonRes({message: 'success', data: {error_code: 0}}, 200, {'set-cookie': 'sessionid=sms-sess-secret; Domain=.doubao.com; Path=/'});
    if (u.pathname.includes('account/info')) return jsonRes({message: 'success', data: {user_id_str: 'u-doubao-1', screen_name: '测试豆包', mobile: '13800138000'}});
    if (u.pathname.includes('launch/core')) return jsonRes({data: {assistant_bot_id: 'bot-88'}});
    if (u.pathname.includes('quota/summary')) return jsonRes({code: 0, data: {current_subscription: {display: {short_name: '免费体验'}}, quota_blance_usage: [{category: 1, title: '套餐', total_amount: '100', used_amount: '20', used_percent: 20}]}});
    if (u.pathname.includes('/chat/completion')) {
      return {ok: true, status: 200, headers: new Headers(), text: async () => 'event: FULL_MSG_NOTIFY\ndata: {"message":{"user_type":2,"content_block":[{"content":{"text_block":{"text":"小豆回复成功"}}}]}}\n\n'};
    }
    return jsonRes({}, 404);
  };

  const pool = createDoubaoPool({db, secret: 'db-sec', fetchImpl, gateway: 'http://local/doubao', proxyKey: 'db-proxy-key'});
  // 扫码登录流程
  const qr = await pool.login('qr');
  assert.equal(qr.flow, 'qr');
  assert.match(qr.qrDataUrl, /^data:image\/png;base64,/);
  assert.equal((await pool.loginState(qr.loginId)).state, 'waiting');
  assert.equal((await pool.loginState(qr.loginId)).state, 'done');
  const [acc] = await pool.list();
  assert.deepEqual([acc.state, acc.plan, acc.quota[0].usedPercent], ['ready', '免费体验', 20]);
  assert.ok(!JSON.stringify(acc).includes('qr-sess-secret'));

  // 短信验证码流程
  const sms = await pool.login('sms');
  assert.equal(sms.flow, 'sms');
  assert.equal((await pool.loginBack(sms.loginId, {action: 'send', mobile: '13800138000'})).sent, true);
  assert.equal((await pool.loginBack(sms.loginId, {action: 'verify', mobile: '13800138000', code: '123456'})).ok, true);
  assert.equal((await pool.loginState(sms.loginId)).state, 'done');

  // OpenAI 对话转发
  const reply = await pool.chatOpenAI({model: 'doubao-xiaodou', messages: [{role: 'user', content: '你好'}]});
  assert.equal(reply.choices[0].message.content, '小豆回复成功');
});

test('console integration: free-router sync-channel creates & updates one unified line, and Doubao bridge serves /doubao/v1', async t => {
  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:'), frDb = new DatabaseSync(':memory:');
  t.after(() => { db.close(); links.close(); frDb.close(); });
  const channels = [];
  const planRows = PLANS.map((p, i) => ({id: i + 1, title: p.title, total_amount: p.weekly * USD}));
  const relayFetch = async (target, init = {}) => {
    const u = new URL(target), at = `${init.method} ${u.pathname}`, body = init.body ? JSON.parse(init.body) : null;
    const ok = data => jsonRes({success: true, data});
    if (at === 'POST /api/user/login') return ok({user: {id: 1, username: 'admin', display_name: 'Boss', role: 100, status: 1}});
    if (at === 'GET /api/subscription/admin/plans') return ok(planRows.map(plan => ({plan})));
    if (at === 'GET /api/channel/') return ok({total: channels.length, items: channels});
    if (at === 'POST /api/channel/') { channels.push({id: channels.length + 1, status: 1, ...body.channel}); return ok(null); }
    if (at === 'PUT /api/channel/') { Object.assign(channels.find(c => c.id === body.id), body); return ok(null); }
    if (at === 'GET /api/option/') return ok([{key: 'ModelRatio', value: '{}'}]);
    return ok([]);
  };
  const frEngine = createFreeRouter({db: frDb, secret: 's', fetchImpl: async () => jsonRes({data: [{id: 'z-ai/glm-5.3:free', isFree: true}]})});
  const freeRouter = createFreeRouterClient({base: 'http://10.88.0.1:8322', key: 'fr-key', router: frEngine});
  const doubao = createDoubaoPool({
    db, secret: 's', gateway: 'http://127.0.0.1/doubao', proxyKey: 'db-k',
    fetchImpl: async url => url.includes('/chat/completion')
      ? {ok: true, status: 200, headers: new Headers(), text: async () => 'event: FULL_MSG_NOTIFY\ndata: {"message":{"user_type":2,"content_block":[{"content":{"text_block":{"text":"ok-from-doubao"}}}]}}\n\n'}
      : url.includes('account/info') ? jsonRes({message: 'success', data: {user_id_str: 'd1', screen_name: '豆'}})
      : jsonRes({code: 0, data: {}}),
  });
  const ck = await doubao.login('cookie');
  await doubao.loginBack(ck.loginId, 'sessionid=ok-sess-1');
  const core = createCore({base: 'http://core', password: 'p', fetchImpl: async url => jsonRes(url.includes('auth-files') ? {files: []} : url.includes('openai-compatibility') ? {'openai-compatibility': []} : {})});
  const platforms = createPlatforms({core, db, extra: [doubao]});
  const relay = createRelay({base: 'http://relay', token: 'adm', fetchImpl: relayFetch});
  const app = createConsole({db, links, relay, pools: createPools([]), platforms, freeRouter, doubao, doubaoProxyKey: 'db-k', log: () => {}});
  const port = await new Promise(done => app.server.listen(0, '127.0.0.1', () => done(app.server.address().port)));
  t.after(() => app.close());

  const loginRes = await fetch(`http://127.0.0.1:${port}/console/api/session`, {method: 'POST', headers: {'X-Pinkie-Console': '1', 'Content-Type': 'application/json'}, body: JSON.stringify({username: 'admin', password: 'x'})});
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];
  const apiCall = (m, p, b) => fetch(`http://127.0.0.1:${port}/console/api/${p}`, {method: m, headers: {'X-Pinkie-Console': '1', Cookie: cookie, ...(b ? {'Content-Type': 'application/json'} : {})}, body: b && JSON.stringify(b)}).then(async r => ({status: r.status, body: await r.json()}));

  // 平台列表同时包含 免费聚合 与 豆包（小豆）
  const {body: plat} = await apiCall('GET', 'platforms');
  assert.ok(plat.platforms.some(p => p.id === 'free-router' && p.kind === 'free-router'));
  assert.ok(plat.platforms.some(p => p.id === 'doubao' && p.realms?.length === 3));

  // 一键同步创建单条「免费聚合」线路，再次同步原地更新不重复建线
  const first = await apiCall('POST', 'free-router/sync-channel', {});
  assert.equal(first.status, 200);
  assert.equal(first.body.created, true);
  assert.equal(channels.length, 1);
  assert.ok(first.body.channel.models.includes('free/auto'));
  const second = await apiCall('POST', 'free-router/sync-channel', {});
  assert.equal(second.body.created, false);
  assert.equal(channels.length, 1);

  // 豆包 /doubao/v1 桥接校验 Bearer 口令并可正常对话
  assert.equal((await fetch(`http://127.0.0.1:${port}/doubao/v1/models`)).status, 401);
  const chat = await fetch(`http://127.0.0.1:${port}/doubao/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer db-k', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'doubao-xiaodou', messages: [{role: 'user', content: 'hi'}]}),
  }).then(r => r.json());
  assert.equal(chat.choices[0].message.content, 'ok-from-doubao');
});

test('muse & dot: Cookie/OAuth PKCE login, Next-Action action-id auto-discovery, WHAM quota, and Dot chat bridge', async t => {
  // Muse 工具函数校验
  const js = 'const a = createServerReference("0123456789abcdef0123456789abcdef01234567", callServer, void 0, "fetchSubscriptionAction");';
  assert.equal(extractMuseActionId(js), '0123456789abcdef0123456789abcdef01234567');
  const sub = parseMuseSubscriptionBody('0:["x"]\n1:{"subscription":{"tier":{"name":"Muse Pro"},"usage":{"state":"ACTIVE","percentUsed":42,"resetsAt":1800000000},"topupTotal":500,"topupBalance":300}}\n');
  assert.deepEqual([sub.plan, sub.quota.length, sub.quota[0].usedPercent, sub.quota[1].left], ['Muse Pro', 2, 42, 300]);

  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let museSubCalls = 0;
  const muse = createMusePool({
    db, secret: 'm-sec',
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      if (u.pathname === '/api/auth/check') return jsonRes({ok: true, userId: 'm1', email: 'm@meta.test'});
      if (init.method === 'POST' && init.headers['next-action'] === '0123456789abcdef0123456789abcdef01234567') {
        museSubCalls++;
        return {ok: true, status: 200, headers: new Headers(), text: async () => '1:{"subscription":{"tier":{"name":"Muse Plus"},"usage":{"state":"ACTIVE","percentUsed":15}}}\n'};
      }
      if (init.method === 'POST') return {ok: false, status: 404, headers: new Headers(), text: async () => ''};
      if (u.pathname === '/') return {ok: true, status: 200, headers: new Headers(), text: async () => '<script src="/_next/static/chunks/app.js"></script>'};
      if (u.pathname.endsWith('app.js')) return {ok: true, status: 200, headers: new Headers(), text: async () => js};
      return jsonRes({}, 404);
    },
  });
  const ml = await muse.login();
  await muse.loginBack(ml.loginId, JSON.stringify([{name: 'muse_tok', value: 'secret-muse-1', domain: '.muse.ai'}, {name: 'bad', value: 'x', domain: 'evil.example'}]));
  assert.equal((await muse.loginState(ml.loginId)).state, 'done');
  assert.equal(museSubCalls, 1, 'auto-discovered fresh Next-Action ID from JS bundle');
  const [mAcc] = await muse.list();
  assert.deepEqual([mAcc.state, mAcc.plan, mAcc.quota[0].usedPercent], ['ready', 'Muse Plus', 15]);
  assert.ok(!JSON.stringify(mAcc).includes('secret-muse-1'));

  // Dot OAuth PKCE 登录 + WHAM 额度 + /tbo 对话桥
  const wham = parseDotWhamUsage({plan_type: 'pro', rate_limit: {primary_window: {used_percent: 33, limit_window_seconds: 18000, reset_at: 1800000000}}});
  assert.deepEqual([wham.plan, wham.quota[0].name, wham.quota[0].usedPercent], ['pro', '5 小时', 33]);
  const jwt = `eyJh.${Buffer.from(JSON.stringify({email: 'dot@oai.test', exp: Math.floor(Date.now() / 1000) + 3600, 'https://api.openai.com/auth': {chatgpt_account_id: 'acc-9', chatgpt_plan_type: 'plus', chatgpt_user_id: 'u-dot-1'}})).toString('base64url')}.sig`;
  const dot = createDotPool({
    db, secret: 'd-sec', gateway: 'http://127.0.0.1/dot', proxyKey: 'dot-k',
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      if (u.pathname === '/oauth/token') return jsonRes({access_token: jwt, refresh_token: 'secret-dot-rt', expires_in: 3600});
      if (u.pathname === '/backend-api/wham/usage') return jsonRes({plan_type: 'plus', additional_rate_limits: [{limit_name: 'aeon', rate_limit: {primary_window: {used_percent: 12, limit_window_seconds: 18000, reset_at: 1800000000}}}]});
      if (u.pathname === '/backend-api/tbo') return jsonRes({items: [{id: 'p-1', is_primary: true, messaging_room_id: 'room-1'}]});
      if (u.pathname === '/backend-api/messaging/rooms/room-1/messages' && init.method === 'POST') return jsonRes({id: 'msg-1'});
      if (u.pathname === '/backend-api/messaging/rooms/room-1/messages' && init.method === 'GET') return jsonRes({items: [{author: {role: 'assistant'}, content: {text: '来自 Dot 的回复'}}]});
      return jsonRes({}, 404);
    },
  });
  const dl = await dot.login('oauth');
  assert.equal(dl.flow, 'web');
  const st = new URL(dl.url).searchParams.get('state');
  await dot.loginBack(dl.loginId, `http://localhost:1455/auth/callback?code=c-123&state=${st}`);
  assert.equal((await dot.loginState(dl.loginId)).state, 'done');
  const [dAcc] = await dot.list();
  assert.deepEqual([dAcc.state, dAcc.plan, dAcc.quota[0].usedPercent], ['ready', 'plus', 12]);
  assert.ok(!JSON.stringify(dAcc).includes('secret-dot-rt'));
  const chatRes = await dot.chatOpenAI({model: 'dot-agent', messages: [{role: 'user', content: 'hi'}]});
  assert.equal(chatRes.choices[0].message.content, '来自 Dot 的回复');
});

test('cue & hark: desktop callback/nonce, Connect-RPC credits, Socket.IO bridge, Hark billing & Sync Poll bridge, and console HTTP endpoints', async t => {
  // Cue 回调校验与积分解析
  assert.equal(extractCueCallbackToken('cuedev://login?token=tok_cue_1234567890&nonce=n1', 'n1'), 'tok_cue_1234567890');
  assert.throws(() => extractCueCallbackToken('cuedev://login?token=abc&nonce=wrong', 'n1'), /nonce/);
  const cq = parseCueQuota({membershipVersion: 'pro'}, {totalCredits: 1500, refreshCredits: 150, maxRefreshCredits: 300, refreshInterval: 'daily'}, null);
  assert.deepEqual([cq.plan, cq.quota.length, cq.quota[0].usedPercent, cq.quota[1].left], ['PRO', 2, 50, 1350]);

  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
  t.after(() => { db.close(); links.close(); });

  // Cue 原生池 + Socket.IO v4 假 WS 桥
  const makeFakeCueWs = () => {
    const handlers = new Map();
    const emit = (ev, data) => (handlers.get(ev) || []).forEach(fn => fn(data));
    const ws = {
      on: (ev, fn) => {
        if (!handlers.has(ev)) handlers.set(ev, []);
        handlers.get(ev).push(fn);
        if (ev === 'message') queueMicrotask(() => emit('message', '0{"sid":"open"}'));
      },
      send: (raw) => {
        if (raw.startsWith('40')) {
          queueMicrotask(() => emit('message', '40{"sid":"s1"}'));
          return;
        }
        if (raw.startsWith('42')) {
          const [, payload] = JSON.parse(raw.slice(2));
          if (payload.type === 'user_message') {
            queueMicrotask(() => {
              emit('message', '2'); // Engine.IO ping
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 'sess-9', event: {type: 'chat', sender: 'user', id: payload.id}}])}`);
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 'sess-9', event: {type: 'chatDelta', id: 'd1', sender: 'assistant', targetEventId: 'a1', delta: {content: '你好，'}}}])}`);
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 'sess-9', event: {type: 'chatDelta', id: 'd2', sender: 'assistant', targetEventId: 'a1', delta: {content: '我是 Cue'}}}])}`);
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 'sess-9', event: {type: 'statusUpdate', agentStatus: 'stopped'}}])}`);
            });
          }
        }
      },
      close: () => {},
    };
    return ws;
  };
  const cue = createCuePool({
    db, secret: 'c-sec', gateway: 'http://127.0.0.1/cue', proxyKey: 'cue-k',
    wsFactory: async () => makeFakeCueWs(),
    fetchImpl: async (url) => {
      const u = new URL(url);
      if (u.pathname.includes('UserInfo')) return jsonRes({userId: 'u-cue-1', email: 'cue@manus.test', membershipVersion: 'pro'});
      if (u.pathname.includes('GetAvailableCredits')) return jsonRes({totalCredits: 1200, refreshCredits: 240, maxRefreshCredits: 300, refreshInterval: 'daily'});
      if (u.pathname.includes('ListAgentsV2')) return jsonRes({agents: [{uid: 'ag-1', sessionUid: 'sess-9', isManus: true}]});
      return jsonRes({}, 404);
    },
  });
  const cl = await cue.login('web');
  assert.equal(cl.flow, 'web');
  const cueNonce = new URL(cl.url).searchParams.get('nonce');
  await cue.loginBack(cl.loginId, `cuedev://login?token=secret-cue-tok-123456&nonce=${cueNonce}`);
  assert.equal((await cue.loginState(cl.loginId)).state, 'done');
  const [cAcc] = await cue.list();
  assert.deepEqual([cAcc.state, cAcc.plan, cAcc.quota[0].usedPercent], ['ready', 'PRO', 20]);
  assert.ok(!JSON.stringify(cAcc).includes('secret-cue-tok-123456'));

  // Hark 账单解析、帧合并与 Sync Poll 桥
  const hb = parseHarkBillingSummary({plan: {name: 'Hark Pro'}, meters: {harkTokens: {dailyLimit: 500, dailyUsed: 250, dailyResetsAt: '2026-12-26T00:00:00Z', poolLimit: 5000, poolUsed: 1000, poolResetsAt: '2027-01-01T00:00:00Z'}}});
  assert.deepEqual([hb.plan, hb.quota.length, hb.quota[0].usedPercent, hb.quota[1].usedPercent], ['Pro', 2, 50, 20]);
  const hMap = new Map();
  applyHarkFrame({type: 'patches', data: [{op: 'message_add', id: 'm1', value: {role: 'assistant', content: 'A', isStreaming: true}}, {op: 'message_update', id: 'm1', fields: {delta: 'B', isStreaming: false}}]}, hMap);
  assert.equal(hMap.get('m1').content, 'AB');

  let harkPolls = 0;
  const hark = createHarkPool({
    db, secret: 'h-sec', gateway: 'http://127.0.0.1/hark', proxyKey: 'hark-k', pollDelayMs: 0,
    fetchImpl: async (url) => {
      const u = new URL(url);
      if (u.pathname.includes('/auth/get-session')) return jsonRes({user: {id: 'u-hark-1', email: 'hark@hark.test', name: 'HarkUser'}, session: {id: 's1'}});
      if (u.pathname.includes('/billing/summary')) return jsonRes({plan: {name: 'Hark Plus'}, meters: {harkTokens: {dailyLimit: 100, dailyUsed: 25}}});
      if (u.pathname.includes('/conversations/main')) return jsonRes({conversationId: 'cid-7'});
      if (u.pathname.includes('/messages/send')) return jsonRes({ok: true});
      if (u.pathname.includes('/sync/poll')) {
        harkPolls++;
        if (harkPolls === 1) return jsonRes({frames: [{type: 'snapshot', data: {messages: [{id: 'old-1', role: 'assistant', content: 'old', isStreaming: false}]}}]});
        return jsonRes({frames: [{type: 'patches', data: [{op: 'message_add', id: 'new-1', value: {role: 'assistant', content: '来自 Hark ', isStreaming: true}}, {op: 'message_update', id: 'new-1', fields: {delta: '的回复', isStreaming: false, jobStatus: 'completed'}}]}]});
      }
      return jsonRes({}, 404);
    },
  });
  const hl = await hark.login();
  await hark.loginBack(hl.loginId, JSON.stringify([{name: 'hark_sess', value: 'secret-hark-1', domain: '.app.hark.com'}, {name: 'evil', value: 'x', domain: 'bad.example'}]));
  assert.equal((await hark.loginState(hl.loginId)).state, 'done');
  const [hAcc] = await hark.list();
  assert.deepEqual([hAcc.state, hAcc.plan, hAcc.quota[0].usedPercent], ['ready', 'Plus', 25]);
  assert.ok(!JSON.stringify(hAcc).includes('secret-hark-1'));

  // 控制台 /cue/v1/* 与 /hark/v1/* HTTP 桥验证
  const relay = createRelay({base: 'http://relay', token: 'adm', fetchImpl: async () => jsonRes({success: true, data: []})});
  const core = createCore({base: 'http://core', password: 'p', fetchImpl: async () => jsonRes({files: []})});
  const app = createConsole({db, links, relay, core, pools: createPools([]), platforms: createPlatforms({core, db, extra: [cue, hark]}), cue, cueProxyKey: 'cue-k', hark, harkProxyKey: 'hark-k', log: () => {}});
  const port = await new Promise(r => app.server.listen(0, '127.0.0.1', () => r(app.server.address().port)));
  t.after(() => app.close());

  const cueChat = await fetch(`http://127.0.0.1:${port}/cue/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer cue-k', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'cue-manus', messages: [{role: 'user', content: 'hi'}]}),
  }).then(r => r.json());
  assert.equal(cueChat.choices[0].message.content, '你好，我是 Cue');

  const harkChat = await fetch(`http://127.0.0.1:${port}/hark/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer hark-k', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'hark-agent', messages: [{role: 'user', content: 'hi'}]}),
  }).then(r => r.json());
  assert.equal(harkChat.choices[0].message.content, '来自 Hark 的回复');

  const badAuth = await fetch(`http://127.0.0.1:${port}/hark/v1/models`, {headers: {Authorization: 'Bearer wrong'}});
  assert.equal(badAuth.status, 401);
});

test('routing & streaming audit: channel creation base/key for Cue/Hark/Dot/Doubao, SSE stream:true, Dot raw_messages/resume, Doubao code_block, free-router HTTP stream & provider-diversified failover, loginCancel', async t => {
  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:'), frDb = new DatabaseSync(':memory:');
  t.after(() => { db.close(); links.close(); frDb.close(); });

  // 1. 豆包 code_block + JSON 字符串 content 解析
  const doubao = createDoubaoPool({
    db, secret: 'd-s', gateway: 'http://10.88.0.1:8791/doubao', proxyKey: 'db-pk',
    fetchImpl: async (url) => {
      if (url.includes('account/info')) return jsonRes({message: 'success', data: {user_id_str: 'db1', screen_name: '豆'}});
      if (url.includes('launch/core')) return jsonRes({data: {assistant_bot_id: 'b1'}});
      if (url.includes('quota/summary')) return jsonRes({code: 0, data: {}});
      return {
        ok: true, status: 200, headers: new Headers(),
        text: async () => 'event: CHUNK\ndata: {"patch_op":[{"patch_value":{"content_block":[{"content":{"code_block":{"language":"js","code":"console.log(1)"}}}]}}]}\n\nevent: SSE_REPLY_END\ndata: {}\n\n',
      };
    },
  });
  const dl = await doubao.login('cookie');
  await doubao.loginBack(dl.loginId, 'sessionid=tok-db-audit');
  const dl2 = await doubao.login('cookie');
  await doubao.loginCancel(dl2.loginId);
  await assert.rejects(() => doubao.loginState(dl2.loginId), /超时/);

  // 2. Dot 唤醒 paused profile、跳过 baseline 旧消息、等待 generation.status=in_progress 并解析 raw_messages
  const dotJwt = `eyJh.${Buffer.from(JSON.stringify({email: 'd@o.test', exp: Math.floor(Date.now() / 1000) + 3600, 'https://api.openai.com/auth': {chatgpt_account_id: 'a1', chatgpt_plan_type: 'pro', chatgpt_user_id: 'u1'}})).toString('base64url')}.sig`;
  let dotResumed = false, dotPolls = 0;
  const dot = createDotPool({
    db, secret: 'dt-s', gateway: 'http://10.88.0.1:8791/dot', proxyKey: 'dot-pk',
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      if (u.pathname.includes('/wham/usage')) return jsonRes({plan_type: 'pro', rate_limit: {}});
      if (u.pathname === '/backend-api/tbo') return jsonRes({items: [{id: 'p1', is_primary: true, is_paused: true, messaging_room_id: 'r1'}]});
      if (u.pathname === '/backend-api/tbo/p1/runtime/resume') { dotResumed = true; return jsonRes({ok: true}); }
      if (u.pathname === '/backend-api/messaging/rooms/r1/messages' && init.method === 'POST') return jsonRes({id: 'u-msg-1'});
      if (u.pathname === '/backend-api/messaging/rooms/r1/messages' && init.method === 'GET') {
        dotPolls++;
        if (dotPolls === 1) return jsonRes({items: [{id: 'old-1', role: 'assistant', content: {text: '旧消息'}}]});
        if (dotPolls === 2) return jsonRes({items: [{id: 'new-1', sender_aeon_id: 'aeon-1', generation: {status: 'in_progress'}, raw_messages: [{content: {parts: ['生成中']}}]}]});
        return jsonRes({items: [{id: 'old-1', role: 'assistant', content: {text: '旧消息'}}, {id: 'new-1', sender_aeon_id: 'aeon-1', generation: {status: 'completed'}, raw_messages: [{content: {parts: ['最终', '答案']}}]}]});
      }
      return jsonRes({}, 404);
    },
  });
  const dtl = await dot.login('token');
  await dot.loginBack(dtl.loginId, dotJwt);

  // 3. Cue 与 Hark 独立 gateway/key + 未配 key 时禁止建线路
  const cueNoKey = createCuePool({db, secret: 'c-s'});
  assert.equal(cueNoKey.models, undefined, 'unconfigured Cue pool does not expose channel creation');
  const cue = createCuePool({
    db, secret: 'c-s', gateway: 'http://10.88.0.1:8791/cue', proxyKey: 'cue-pk',
    wsFactory: async () => {
      const h = new Map();
      const emit = (ev, d) => (h.get(ev) || []).forEach(fn => fn(d));
      return {
        on: (ev, fn) => { if (!h.has(ev)) h.set(ev, []); h.get(ev).push(fn); if (ev === 'message') queueMicrotask(() => emit('message', '0{}')); },
        send: raw => {
          if (raw.startsWith('40')) queueMicrotask(() => emit('message', '40{}'));
          else if (raw.startsWith('42')) {
            const [, p] = JSON.parse(raw.slice(2));
            if (p.type === 'user_message') queueMicrotask(() => {
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 's1', event: {type: 'chat', sender: 'user', id: p.id}}])}`);
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 's1', event: {type: 'chat', sender: 'assistant', id: 'a1', content: 'Cue流式回答'}}])}`);
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 's1', event: {type: 'statusUpdate', agentStatus: 'stopped'}}])}`);
            });
          }
        },
        close: () => {},
      };
    },
    fetchImpl: async (url) => {
      if (url.includes('UserInfo')) return jsonRes({userId: 'c1', email: 'c@m.test'});
      if (url.includes('GetAvailableCredits')) return jsonRes({totalCredits: 500, refreshCredits: 100, maxRefreshCredits: 200});
      return jsonRes({agents: [{uid: 'a1', sessionUid: 's1', isManus: true}]});
    },
  });
  const cl = await cue.login('token');
  await cue.loginBack(cl.loginId, 'cue-token-audit-123456789');

  const hark = createHarkPool({
    db, secret: 'h-s', gateway: 'http://10.88.0.1:8791/hark', proxyKey: 'hark-pk', pollDelayMs: 0,
    fetchImpl: async (url) => {
      if (url.includes('/auth/get-session')) return jsonRes({user: {id: 'h1', email: 'h@h.test'}, session: {id: 's'}});
      if (url.includes('/billing/summary')) return jsonRes({plan: {name: 'Pro'}, meters: {harkTokens: {dailyLimit: 100, dailyUsed: 10}}});
      if (url.includes('/conversations/main')) return jsonRes({conversationId: 'cid1'});
      if (url.includes('/messages/send')) return jsonRes({ok: true});
      return jsonRes({frames: [{type: 'snapshot', data: {messages: [{id: 'm2', role: 'assistant', content: 'Hark回答', isStreaming: false, jobStatus: 'completed'}]}}]});
    },
  });
  const hl = await hark.login();
  await hark.loginBack(hl.loginId, 'hark_s=tok-h1');

  // 4. 验证控制台建线路把精确 base_url 和 key 写进 New-API，且 4 个桥均支持 stream: true + x-api-key
  const createdChannels = [];
  let nextChId = 200;
  const relay = createRelay({
    base: 'http://relay', token: 'adm',
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url), b = init.body ? JSON.parse(init.body) : null;
      if (u.pathname === '/api/user/login') return jsonRes({success: true, data: {user: {id: 1, username: 'admin', display_name: 'Boss', role: 100, status: 1}}});
      if (u.pathname === '/api/channel/' && (!init.method || init.method === 'GET')) return jsonRes({success: true, data: {items: createdChannels, total: createdChannels.length}});
      if (u.pathname === '/api/channel/' && init.method === 'POST') { createdChannels.push({id: ++nextChId, ...b.channel}); return jsonRes({success: true}); }
      if (u.pathname === '/api/option/') return jsonRes({success: true, data: []});
      return jsonRes({success: true, data: []});
    },
  });
  const core = createCore({base: 'http://core', password: 'p', fetchImpl: async (url) => url.includes('api-keys') ? jsonRes({'api-keys': ['cpa-key']}) : jsonRes({files: []})});
  const platforms = createPlatforms({core, db, extra: [doubao, dot, cue, hark]});
  const app = createConsole({db, links, relay, core, pools: createPools([]), platforms, doubao, doubaoProxyKey: 'db-pk', dot, dotProxyKey: 'dot-pk', cue, cueProxyKey: 'cue-pk', hark, harkProxyKey: 'hark-pk', log: () => {}});
  const port = await new Promise(r => app.server.listen(0, '127.0.0.1', () => r(app.server.address().port)));
  t.after(() => app.close());

  const loginRes = await fetch(`http://127.0.0.1:${port}/console/api/session`, {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pinkie-Console': '1'},
    body: JSON.stringify({username: 'admin', password: 'pw'}),
  });
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];
  const createLine = (platform, name, models) => fetch(`http://127.0.0.1:${port}/console/api/channels`, {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pinkie-Console': '1', Cookie: cookie},
    body: JSON.stringify({platform, name, models, plans: ['dev']}),
  }).then(async r => ({status: r.status, body: await r.json()}));

  for (const [p, name, model, wantBase, wantKey] of [
    ['doubao', '豆包线', 'doubao-xiaodou', 'http://10.88.0.1:8791/doubao', 'db-pk'],
    ['dot', 'Dot线', 'dot-agent', 'http://10.88.0.1:8791/dot', 'dot-pk'],
    ['cue', 'Cue线', 'cue-manus', 'http://10.88.0.1:8791/cue', 'cue-pk'],
    ['hark', 'Hark线', 'hark-agent', 'http://10.88.0.1:8791/hark', 'hark-pk'],
  ]) {
    const res = await createLine(p, name, [model]);
    assert.equal(res.status, 200, `${p} channel creation succeeded`);
    const ch = createdChannels.find(c => c.name === name);
    assert.equal(ch.base_url, wantBase, `${p} channel points at its own bridge`);
    assert.equal(ch.key, wantKey, `${p} channel uses its own proxy key`);
  }

  // 验证 stream: true 返回标准 OpenAI SSE + [DONE]，以及 x-api-key 鉴权
  const sseRes = await fetch(`http://127.0.0.1:${port}/cue/v1/chat/completions`, {
    method: 'POST', headers: {'x-api-key': 'cue-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'cue-manus', stream: true, stream_options: {include_usage: true}, messages: [{role: 'user', content: 'hi'}]}),
  });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
  const sseText = await sseRes.text();
  assert.ok(sseText.includes('"object":"chat.completion.chunk"') && sseText.includes('Cue流式回答') && sseText.includes('data: [DONE]'));

  const dotOut = await fetch(`http://127.0.0.1:${port}/dot/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer dot-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'dot-agent', messages: [{role: 'user', content: 'hi'}]}),
  }).then(r => r.json());
  assert.equal(dotResumed, true, 'paused Dot profile was resumed');
  assert.equal(dotOut.choices[0].message.content, '最终答案');
  assert.ok(dotOut.usage.total_tokens > 0);

  const dbOut = await fetch(`http://127.0.0.1:${port}/doubao/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer db-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'doubao-xiaodou', messages: [{role: 'user', content: 'code'}]}),
  }).then(r => r.json());
  assert.ok(dbOut.choices[0].message.content.includes('```js\nconsole.log(1)\n```'));

  // 5. free-router HTTP 真实传输（验证 res.on('close') 不提前中止请求 + 跨源打散一定走到 Tier 2 兜底）
  const frSrv = createFreeRouterServer({
    db: frDb, apiKey: 'fr-k',
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      if (init.signal?.aborted) throw new Error('prematurely aborted');
      if (u.hostname === 'openrouter.ai' && u.pathname.endsWith('/models')) {
        return jsonRes({data: Array.from({length: 12}, (_, i) => ({id: `m-${i}:free`, pricing: {prompt: '0', completion: '0'}}))});
      }
      if (u.hostname === 'openrouter.ai') return jsonRes({error: 'down'}, 503);
      if (u.hostname === 'api.kilo.ai') {
        const enc = new TextEncoder();
        const stream = new ReadableStream({
          start(c) {
            c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"免Key兜底成功"}}]}\n\n'));
            c.enqueue(enc.encode('data: [DONE]\n\n'));
            c.close();
          },
        });
        return {ok: true, status: 200, headers: new Headers({'content-type': 'text/event-stream'}), body: stream};
      }
      return jsonRes({error: 'down'}, 503);
    },
  });
  await frSrv.router.addProviderKeys('openrouter', ['sk-or-v1-audit-key-999']);
  const frPort = await new Promise(r => frSrv.server.listen(0, '127.0.0.1', () => r(frSrv.server.address().port)));
  t.after(() => frSrv.close());

  const frStream = await fetch(`http://127.0.0.1:${frPort}/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer fr-k', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'free/auto', stream: true, messages: [{role: 'user', content: 'hello'}]}),
  });
  assert.equal(frStream.status, 200);
  assert.match(frStream.headers.get('x-free-router-route') || '', /^kilo\//, 'diversified failover reached Tier 2 keyless even with 12 failing BYOK models');
  const frBody = await frStream.text();
  assert.ok(frBody.includes('免Key兜底成功') && frBody.includes('data: [DONE]'));
});

test('doubao media: image & video generation via /images/generations, /videos/generations, chat Markdown, and async recent_conv polling', async t => {
  // 1. 媒体提取优先级：原图优先于缩略图，忽略头像，解析字符串内嵌 JSON 与主视频流
  const parsed = collectXiaodouMedia({
    avatar_url: 'https://cdn.example/avatar.png',
    creations: [
      {image_ori: {url: 'https://cdn.example/ori-1.png'}, image_preview: {url: 'https://cdn.example/thumb-1.png'}},
      JSON.stringify({video: {main_url: 'https://cdn.example/vid-1.mp4'}}),
    ],
  });
  assert.deepEqual(parsed.map(m => [m.kind, m.url]), [['image', 'https://cdn.example/ori-1.png'], ['video', 'https://cdn.example/vid-1.mp4']]);
  assert.deepEqual([...DOUBAO_MODELS], ['doubao-xiaodou', 'doubao-xiaodou-think', 'doubao-image', 'doubao-video']);

  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
  t.after(() => { db.close(); links.close(); });
  let convPolls = 0;
  const doubao = createDoubaoPool({
    db, secret: 'db-media-sec', gateway: 'http://10.88.0.1:8791/doubao', proxyKey: 'db-media-key',
    mediaPollDelayMs: 0, mediaPollMax: 5,
    fetchImpl: async (url, init = {}) => {
      if (url.includes('account/info')) return jsonRes({message: 'success', data: {user_id_str: 'dm1', screen_name: '豆包画师'}});
      if (url.includes('launch/core')) return jsonRes({data: {assistant_bot_id: 'b1'}});
      if (url.includes('quota/summary')) return jsonRes({code: 0, data: {}});
      if (url === 'https://img.doubao.test/seedream-ori.png') {
        return {ok: true, status: 200, headers: new Headers({'content-type': 'image/png'}), arrayBuffer: async () => Buffer.from('FAKEPNG')};
      }
      if (url.includes('/chat/completion')) {
        const body = JSON.parse(init.body);
        const prompt = body.messages[0].content_block[0].content.text_block.text;
        if (prompt.includes('视频')) {
          // 模拟 Seedance 异步渲染：SSE 先回占位文字，视频随后出现在 recent_conv
          return {
            ok: true, status: 200, headers: new Headers(),
            text: async () => 'event: SSE_ACK\ndata: {"query_list":[{"question_id":"q-vid-1"}]}\n\nevent: FULL_MSG_NOTIFY\ndata: {"message":{"user_type":2,"content_block":[{"content":{"text_block":{"text":"视频生成好了"}}}]}}\n\n',
          };
        }
        return {
          ok: true, status: 200, headers: new Headers(),
          text: async () => 'event: FULL_MSG_NOTIFY\ndata: {"message":{"user_type":2,"content_block":[{"content":{"text_block":{"text":"画好了"}}},{"block_type":2074,"content":{"creations":[{"image":{"image_ori":{"url":"https://img.doubao.test/seedream-ori.png"},"image_preview":{"url":"https://img.doubao.test/thumb.png"}}}]}}]}}\n\n',
        };
      }
      if (url.includes('/im/chain/recent_conv')) {
        convPolls++;
        if (convPolls === 1) return jsonRes({status_code: 0, downlink_body: {pull_recent_conv_chain_downlink_body: {messages: []}}});
        return jsonRes({
          status_code: 0,
          downlink_body: {
            pull_recent_conv_chain_downlink_body: {
              messages: [{
                user_type: 2, reply_id: 'q-vid-1',
                content_block: [{content: {text_block: {text: '视频已完成'}}}],
                creations: [{video: {main_url: 'https://vid.doubao.test/seedance.mp4'}, image_ori: {url: 'https://img.doubao.test/cover.png'}}],
              }],
            },
          },
        });
      }
      return jsonRes({}, 404);
    },
  });
  const ck = await doubao.login('cookie');
  await doubao.loginBack(ck.loginId, 'sessionid=db-media-sess');

  const relay = createRelay({base: 'http://relay', token: 'adm', fetchImpl: async () => jsonRes({success: true, data: []})});
  const core = createCore({base: 'http://core', password: 'p', fetchImpl: async () => jsonRes({files: []})});
  const app = createConsole({db, links, relay, core, pools: createPools([]), platforms: createPlatforms({core, db, extra: [doubao]}), doubao, doubaoProxyKey: 'db-media-key', log: () => {}});
  const port = await new Promise(r => app.server.listen(0, '127.0.0.1', () => r(app.server.address().port)));
  t.after(() => app.close());

  // 2. /doubao/v1/models 包含生图与生视频模型
  const modelsRes = await fetch(`http://127.0.0.1:${port}/doubao/v1/models`, {headers: {Authorization: 'Bearer db-media-key'}}).then(r => r.json());
  assert.deepEqual(modelsRes.data.map(m => m.id), ['doubao-xiaodou', 'doubao-xiaodou-think', 'doubao-image', 'doubao-video']);

  // 3. 标准 OpenAI /doubao/v1/images/generations（支持 url 与 b64_json）
  const imgUrl = await fetch(`http://127.0.0.1:${port}/doubao/v1/images/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer db-media-key', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'doubao-image', prompt: '赛博朋克小猫', size: '1792x1024'}),
  }).then(r => r.json());
  assert.equal(imgUrl.data[0].url, 'https://img.doubao.test/seedream-ori.png');

  const imgB64 = await fetch(`http://127.0.0.1:${port}/doubao/v1/images/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer db-media-key', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'doubao-image', prompt: '赛博朋克小猫', response_format: 'b64_json'}),
  }).then(r => r.json());
  assert.equal(Buffer.from(imgB64.data[0].b64_json, 'base64').toString('utf8'), 'FAKEPNG');

  // 4. 标准 /doubao/v1/videos/generations 与别名 /doubao/v1/video/generations（触发异步 recent_conv 轮询）
  const vidRes = await fetch(`http://127.0.0.1:${port}/doubao/v1/videos/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer db-media-key', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'doubao-video', prompt: '海浪拍打沙滩', seconds: 5, aspect_ratio: '16:9'}),
  }).then(r => r.json());
  assert.equal(vidRes.status, 'completed');
  assert.equal(vidRes.url, 'https://vid.doubao.test/seedance.mp4');
  assert.equal(vidRes.cover_url, 'https://img.doubao.test/cover.png');
  assert.ok(convPolls >= 2, 'polled recent_conv until async video landed');

  const vidAlias = await fetch(`http://127.0.0.1:${port}/doubao/v1/video/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer db-media-key', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'doubao-video', prompt: '城市延时摄影'}),
  }).then(r => r.json());
  assert.equal(vidAlias.url, 'https://vid.doubao.test/seedance.mp4');

  // 5. 聊天接口 /doubao/v1/chat/completions 直接调用 doubao-image 与 doubao-video（含流式 SSE）
  const chatImg = await fetch(`http://127.0.0.1:${port}/doubao/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer db-media-key', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'doubao-image', messages: [{role: 'user', content: '一只柴犬'}]}),
  }).then(r => r.json());
  assert.ok(chatImg.choices[0].message.content.includes('![豆包生图](https://img.doubao.test/seedream-ori.png)'));
  assert.equal(chatImg.media[0].kind, 'image');

  const chatVidSse = await fetch(`http://127.0.0.1:${port}/doubao/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer db-media-key', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'doubao-video', stream: true, messages: [{role: 'user', content: '航拍雪山'}]}),
  });
  const sseBody = await chatVidSse.text();
  assert.ok(sseBody.includes('https://vid.doubao.test/seedance.mp4') && sseBody.includes('data: [DONE]'));
});

test('google flow: web Cookie/ST login, credits & tier, selectable image/video models, /flow/v1 bridge, and flow2api import/export round-trip', async t => {
  // 1. 积分与 ST 解析校验
  assert.equal(extractFlowSessionToken('__Secure-next-auth.session-token=st-token-1234567890abcdef; foo=bar'), 'st-token-1234567890abcdef');
  const fc = parseFlowCredits({credits: 1250, subscriptionCredits: 1000, topUpCredits: 250, userPaygateTier: 'PAYGATE_TIER_ONE'});
  assert.deepEqual([fc.plan, fc.credits, fc.quota.length, fc.quota[0].left, fc.quota[1].left], ['AI Pro', 1250, 2, 1000, 250]);
  assert.equal(parseFlowCredits({credits: 0, userPaygateTier: 'PAYGATE_TIER_ZERO'}).blocked, true);
  assert.equal(FLOW_MODELS.length, 7);

  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
  t.after(() => { db.close(); links.close(); });
  const upstreamHits = [];
  let videoPoll = 0;
  const flow = createFlowPool({
    db, secret: 'flow-test-sec', gateway: 'http://10.88.0.1:8791/flow', proxyKey: 'flow-pk',
    videoPollDelayMs: 0, videoPollMax: 5,
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url), b = init.body ? JSON.parse(init.body) : null;
      upstreamHits.push([u.pathname, b]);
      if (u.pathname === '/fx/api/auth/session') {
        const cookie = String(init.headers?.Cookie || '');
        if (cookie.includes('st-flow-1')) return jsonRes({access_token: 'ya29.flow-at-1', expires: new Date(Date.now() + 3600_000).toISOString(), user: {email: 'flow1@gmail.test'}});
        if (cookie.includes('st-flow-2')) return jsonRes({access_token: 'ya29.flow-at-2', expires: new Date(Date.now() + 3600_000).toISOString(), user: {email: 'flow2@gmail.test'}});
        return jsonRes({}, 401);
      }
      if (u.pathname === '/v1/credits') {
        const isSecond = String(init.headers?.Authorization || '').includes('at-2');
        return jsonRes({credits: isSecond ? 12500 : 800, userPaygateTier: isSecond ? 'PAYGATE_TIER_TWO' : 'PAYGATE_TIER_ONE'});
      }
      if (u.pathname.includes('project.createProject')) return jsonRes({result: {data: {json: {result: {projectId: 'proj-flow-99'}}}}});
      if (u.pathname.includes('flowMedia:batchGenerateImages')) {
        return jsonRes({media: [{image: {generatedImage: {fifeUrl: 'https://lh3.googleusercontent.test/banana-pro.png'}}}]});
      }
      if (u.pathname === '/v1/video:batchAsyncGenerateVideoText') {
        return jsonRes({operations: [{operation: {name: 'operations/veo-op-1'}, sceneId: 'sc-1', status: 'MEDIA_GENERATION_STATUS_PENDING'}]});
      }
      if (u.pathname === '/v1/video:batchCheckAsyncVideoGenerationStatus') {
        videoPoll++;
        if (videoPoll === 1) return jsonRes({operations: [{status: 'MEDIA_GENERATION_STATUS_ACTIVE'}]});
        return jsonRes({operations: [{status: 'MEDIA_GENERATION_STATUS_SUCCESSFUL', operation: {metadata: {video: {fifeUrl: 'https://flow-content.google.test/veo31.mp4'}}}}]});
      }
      if (url === 'https://lh3.googleusercontent.test/banana-pro.png') {
        return {ok: true, status: 200, headers: new Headers({'content-type': 'image/png'}), arrayBuffer: async () => Buffer.from('FLOWPNG')};
      }
      return jsonRes({}, 404);
    },
  });

  // 2. 网页 Cookie 登录 + 积分展示（新版 flow.google.com 地址）
  const fl = await flow.login('web');
  assert.equal(fl.url, 'https://flow.google.com/');
  await flow.loginBack(fl.loginId, '__Secure-next-auth.session-token=st-flow-1-0000000000000000');
  assert.equal((await flow.loginState(fl.loginId)).state, 'done');
  const [fAcc] = await flow.list();
  assert.deepEqual([fAcc.state, fAcc.plan, fAcc.quota[0].left], ['ready', 'AI Pro', 800]);
  assert.ok(!JSON.stringify(fAcc).includes('st-flow-1'));

  // 3. 控制台集成：flow2api 批量导入 + 多格式导出 + 自选 Flow 模型建线路 + /flow/v1/* 调用
  const createdChannels = [];
  let nextChId = 300;
  const relay = createRelay({
    base: 'http://relay', token: 'adm',
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url), b = init.body ? JSON.parse(init.body) : null;
      if (u.pathname === '/api/user/login') return jsonRes({success: true, data: {user: {id: 1, username: 'admin', display_name: 'Boss', role: 100, status: 1}}});
      if (u.pathname === '/api/channel/' && (!init.method || init.method === 'GET')) return jsonRes({success: true, data: {items: createdChannels, total: createdChannels.length}});
      if (u.pathname === '/api/channel/' && init.method === 'POST') { createdChannels.push({id: ++nextChId, ...b.channel}); return jsonRes({success: true}); }
      if (u.pathname === '/api/option/') return jsonRes({success: true, data: []});
      return jsonRes({success: true, data: []});
    },
  });
  const core = createCore({base: 'http://core', password: 'p', fetchImpl: async () => jsonRes({files: []})});
  const platforms = withFlow(createPlatforms({core, db, extra: [flow]}), flow);
  const app = createConsole({db, links, relay, core, pools: createPools([]), platforms, flow, flowProxyKey: 'flow-pk', log: () => {}});
  const port = await new Promise(r => app.server.listen(0, '127.0.0.1', () => r(app.server.address().port)));
  t.after(() => app.close());

  const loginRes = await fetch(`http://127.0.0.1:${port}/console/api/session`, {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pinkie-Console': '1'},
    body: JSON.stringify({username: 'admin', password: 'pw'}),
  });
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];
  const apiCall = (m, p, b) => fetch(`http://127.0.0.1:${port}/console/api/${p}`, {
    method: m, headers: {'X-Pinkie-Console': '1', Cookie: cookie, ...(b ? {'Content-Type': 'application/json'} : {})},
    body: b ? JSON.stringify(b) : undefined,
  }).then(async r => ({status: r.status, body: await r.json()}));

  // 导入 flow2api JSON（同时验证全局导入自动识别 & 去重跳过）
  const imp = await apiCall('POST', 'platforms/import', {
    files: [{name: 'flow2api-tokens.json', content: JSON.stringify([{st: 'st-flow-2-0000000000000000', email: 'flow2@gmail.test'}, {st: 'st-flow-1-0000000000000000', email: 'flow1@gmail.test'}])}],
  });
  assert.equal(imp.status, 200);
  assert.equal(imp.body.added.length, 1);
  assert.equal(imp.body.skipped.length, 1);

  // 多格式导出（client=flow2api 兼容、tokens、portable）
  const expClient = await apiCall('POST', 'platforms/export', {platform: 'flow', format: 'client'});
  assert.equal(expClient.status, 200);
  assert.equal(expClient.body.count, 2);
  assert.ok(expClient.body.data.some(x => x.st === 'st-flow-2-0000000000000000'));
  const expTokens = await apiCall('POST', 'platforms/export', {platform: 'flow', format: 'tokens'});
  assert.ok(expTokens.body.text.includes('st-flow-2-0000000000000000'));

  // 自选部分 Flow 模型建线路
  const chRes = await apiCall('POST', 'channels', {platform: 'flow', name: 'Flow 影音线', models: ['flow-nano-banana-pro', 'flow-veo-3.1-fast'], plans: ['pro', 'dev']});
  assert.equal(chRes.status, 200);
  assert.equal(createdChannels[0].base_url, 'http://10.88.0.1:8791/flow');
  assert.equal(createdChannels[0].key, 'flow-pk');
  assert.equal(createdChannels[0].models, 'flow-nano-banana-pro,flow-veo-3.1-fast');

  // 调用 /flow/v1/images/generations（验证传入 GEM_PIX_2 与 b64_json）
  const imgOut = await fetch(`http://127.0.0.1:${port}/flow/v1/images/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer flow-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'flow-nano-banana-pro', prompt: 'cyberpunk cat', size: '1024x1024', response_format: 'b64_json'}),
  }).then(r => r.json());
  assert.equal(Buffer.from(imgOut.data[0].b64_json, 'base64').toString('utf8'), 'FLOWPNG');
  const imgHit = upstreamHits.find(([p]) => p.includes('batchGenerateImages'));
  assert.equal(imgHit[1].requests[0].imageModelName, 'GEM_PIX_2');
  assert.equal(imgHit[1].requests[0].imageAspectRatio, 'IMAGE_ASPECT_RATIO_SQUARE');

  // 调用 /flow/v1/videos/generations 与 /flow/v1/chat/completions（stream: true SSE）
  const vidOut = await fetch(`http://127.0.0.1:${port}/flow/v1/videos/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer flow-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'flow-veo-3.1-fast', prompt: 'ocean waves', aspect_ratio: '9:16'}),
  }).then(r => r.json());
  assert.equal(vidOut.url, 'https://flow-content.google.test/veo31.mp4');
  const vidHit = upstreamHits.find(([p]) => p.includes('batchAsyncGenerateVideoText'));
  assert.equal(vidHit[1].requests[0].videoModelKey, 'veo_3_1_t2v_fast');
  assert.equal(vidHit[1].requests[0].aspectRatio, 'VIDEO_ASPECT_RATIO_PORTRAIT');

  const sseFlow = await fetch(`http://127.0.0.1:${port}/flow/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer flow-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'flow-veo-3.1-fast', stream: true, messages: [{role: 'user', content: 'sunset'}]}),
  }).then(r => r.text());
  assert.ok(sseFlow.includes('https://flow-content.google.test/veo31.mp4') && sseFlow.includes('data: [DONE]'));

  // 4. 2026 flow.google.com batchexecute RPC（Google Cookie -> SNlM0e -> nzlxg 实时积分 + xsrf 自动重试）
  let xsrfRetried = false;
  const flow2026 = createFlowPool({
    db: new DatabaseSync(':memory:'),
    secret: 'flow-2026',
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith('https://flow.google.com/projects')) {
        return new Response('<html>boq_labs-ai-sandbox-frontend_20261224.01_p0 "FdrFJe":"-987654321" "SNlM0e":"init-xsrf-tok" "oPEP7c":"modern2026@gmail.com"</html>', {status: 200});
      }
      if (u.includes('/_/AiSandboxAngularFrontend/data/batchexecute') && u.includes('rpcids=nzlxg')) {
        const body = String(init.body || '');
        if (!xsrfRetried && body.includes('init-xsrf-tok')) {
          xsrfRetried = true;
          return new Response(')]}\'\n[["xsrf","fresh-xsrf-tok"]]', {status: 200});
        }
        assert.match(body, /fresh-xsrf-tok/);
        return new Response(')]}\'\n[["wrb.fr","nzlxg","[1450]",null,null,null,"generic"]]', {status: 200});
      }
      return new Response('not found', {status: 404});
    },
  });
  const s26 = await flow2026.login('web');
  await flow2026.loginBack(s26.loginId, 'SID=abc1234567890; __Secure-1PSID=xyz9876543210; SAPISID=sapi12345');
  assert.equal(xsrfRetried, true);
  const acc26 = await flow2026.list();
  assert.equal(acc26.length, 1);
  assert.equal(acc26[0].plan, 'AI Pro');
  assert.equal(acc26[0].quota[0].left, 1450);
  const exp26 = await flow2026.exportRecords();
  assert.ok(exp26[0].google_cookies.includes('__Secure-1PSID=xyz9876543210'));
});

test('Muse Noise_XX video/image/chat bridge, Dot quota separation from Codex, Cue media & extension.zip', async t => {
  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
  t.after(() => { db.close(); links.close(); });

  // 1. Noise_XX_25519_AESGCM_SHA256 真加密握手（发起端 <-> 响应端）+ 双向加解密
  const initHs = createNoiseXXState('initiator');
  const respHs = createNoiseXXState('responder');
  const m1 = initHs.writeMsg1(Buffer.from('hello'));
  assert.equal(respHs.readMsg1(m1).toString('utf8'), 'hello');
  const m2 = respHs.writeMsg2(Buffer.from('world'));
  assert.equal(initHs.readMsg2(m2).toString('utf8'), 'world');
  const m3 = initHs.writeMsg3(Buffer.from('done'));
  assert.equal(respHs.readMsg3(m3).toString('utf8'), 'done');
  const initTr = initHs.intoTransport(), respTr = respHs.intoTransport();
  assert.equal(respTr.decrypt(initTr.encrypt(Buffer.from('muse-ping'))).toString('utf8'), 'muse-ping');
  assert.equal(initTr.decrypt(respTr.encrypt(Buffer.from('muse-pong'))).toString('utf8'), 'muse-pong');

  // 2. Muse 全链路桥（lease -> token -> Noise WS -> /chat/stream + /fs/raw/ 视频与图片回读）
  const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const fakeMp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
  const makeFakeMuseWs = async () => {
    const srvHs = createNoiseXXState('responder');
    let srvTr = null, hsStep = 0;
    const inbox = [], waiters = [];
    const push = b => (waiters.length ? waiters.shift()(b) : inbox.push(b));
    const sendDaemonFrame = (sid, status, bodyBuf, end = true) => {
      const rf = pbWriter().uint(1, status).bytes(3, bodyBuf).bool(4, end).finish();
      const sf = pbWriter().uint(1, sid).bytes(3, rf).finish();
      const sr = pbWriter().bytes(1, sf).finish();
      const nf = pbWriter().uint(1, 99).uint(2, 0).uint(3, 1).bytes(4, sr).finish();
      push(srvTr.encrypt(nf));
    };
    return {
      sendBinary(bin) {
        if (hsStep === 0) {
          hsStep = 1;
          srvHs.readMsg1(bin);
          push(srvHs.writeMsg2());
          return;
        }
        if (hsStep === 1) {
          hsStep = 2;
          srvHs.readMsg3(bin);
          srvTr = srvHs.intoTransport();
          return;
        }
        const plain = srvTr.decrypt(bin);
        const nf = pbDecode(plain);
        const srBytes = nf.find(f => f.field === 4)?.bytes;
        const sfBytes = pbDecode(srBytes).find(f => f.field === 2)?.bytes;
        const sf = pbDecode(sfBytes);
        const sid = sf.find(f => f.field === 1)?.int ?? 0;
        const app = pbDecode(sf.find(f => f.field === 2)?.bytes);
        const reqPath = app.find(f => f.field === 2)?.bytes?.toString('utf8') || '';
        const reqBody = app.find(f => f.field === 4)?.bytes?.toString('utf8') || '';
        if (reqPath === '/chat/subscribe') {
          sendDaemonFrame(sid, 200, Buffer.alloc(0), false);
        } else if (reqPath === '/chat/stream') {
          const isVid = reqBody.includes('视频');
          const isImg = reqBody.includes('图片');
          const ev = isVid
            ? {event: 'message_complete', payload: {text: '视频已生成', media_paths: ['sandbox://workspace/out/demo.mp4'], status: 'done'}}
            : isImg
              ? {event: 'message_complete', payload: {text: '图片已生成', media_paths: ['sandbox://workspace/out/pic.png'], status: 'done'}}
              : {event: 'message_complete', payload: {text: '来自 Muse Spark 的回复', status: 'done'}};
          sendDaemonFrame(1, 200, Buffer.from(`data: ${JSON.stringify(ev)}\n`), false);
          sendDaemonFrame(sid, 200, Buffer.alloc(0), true);
        } else if (reqPath.startsWith('/fs/raw/')) {
          sendDaemonFrame(sid, 200, reqPath.endsWith('.mp4') ? fakeMp4 : fakePng, true);
        }
      },
      nextBinary: () => (inbox.length ? Promise.resolve(inbox.shift()) : new Promise(r => waiters.push(r))),
      close: () => {},
    };
  };

  const muse = createMusePool({
    db, secret: 'm-sec', gateway: 'http://10.88.0.1:8791/muse', proxyKey: 'muse-pk',
    wsFactory: makeFakeMuseWs,
    fetchImpl: async url => {
      const u = String(url);
      if (u.includes('/api/auth/check')) return jsonRes({ok: true, userId: 'mu-1', email: 'muse@meta.test'});
      if (u.includes('/api/hatch/vm/wake')) return jsonRes({ok: true});
      if (u.includes('/api/hatch/lease-vm')) return jsonRes({status: 'assigned', vmId: 'vm-1', vmName: 'vm-1', gatewayUrl: 'wss://hatch.metaaivm.com/v1/noise'});
      if (u.includes('/api/hatch/token')) return jsonRes({token: 'ht-1', notary_token: 'nt-1'});
      return new Response('0:{"subscription":{"subscriptionType":"PAID","usage":{"state":"UNLIMITED","percentUsed":0}}}\n', {status: 200});
    },
  });
  const ml = await muse.login();
  await muse.loginBack(ml.loginId, '__Secure-authjs.session-token=secret-muse-sess');
  assert.deepEqual(await muse.models(), [...MUSE_MODELS]);

  // 3. Dot 额度与 Codex 彻底分离：
  //    a) additional_rate_limits 含 aeon/dot/orbit 时必须使用 Dot 独立桶并填写真实 resumesAt
  const dotBucketParsed = parseDotWhamUsage({
    plan_type: 'team',
    rate_limit: {allowed: false, limit_reached: true, secondary_window: {used_percent: 100, limit_window_seconds: 604800, reset_at: 1800000000}},
    additional_rate_limits: [{
      limit_name: 'Aeon Orbit',
      metered_feature: 'aeon',
      rate_limit: {allowed: true, limit_reached: false, primary_window: {used_percent: 25, limit_window_seconds: 18000, reset_at: 1800010000}},
    }],
  }, 'team');
  assert.equal(dotBucketParsed.blocked, false);
  assert.equal(dotBucketParsed.quota[0].usedPercent, 25);

  const dotExhausted = parseDotWhamUsage({
    plan_type: 'team',
    additional_rate_limits: [{
      limit_name: 'dot_limit',
      rate_limit: {allowed: false, limit_reached: true, secondary_window: {used_percent: 100, limit_window_seconds: 604800, reset_at: 1800050000}},
    }],
  }, 'team');
  assert.equal(dotExhausted.blocked, true);
  assert.equal(dotExhausted.resumesAt, 1800050000 * 1000);

  //    b) 没有独立桶、Codex 周限额为 100%，但 /tbo/primary 返回 available=true -> Dot 仍为 ready，绝不把 Codex 0% 当 Dot 冷却
  const dotHeadersSeen = [];
  const dotJwt2 = `eyJh.${Buffer.from(JSON.stringify({email: 'dotonly@gmail.test', exp: Math.floor(Date.now() / 1000) + 3600, 'https://api.openai.com/auth': {chatgpt_account_id: 'acc-dot-1', chatgpt_plan_type: 'team', chatgpt_user_id: 'u-dot-1'}})).toString('base64url')}.sig`;
  const dotPool = createDotPool({
    db, secret: 'dot-s2',
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      if (u.pathname.includes('/wham/usage')) {
        dotHeadersSeen.push(init.headers);
        return jsonRes({
          plan_type: 'team',
          rate_limit: {allowed: false, limit_reached: true, primary_window: {used_percent: 0, limit_window_seconds: 18000, reset_at: 1800010000}, secondary_window: {used_percent: 100, limit_window_seconds: 604800, reset_at: 1800090000}},
          additional_rate_limits: null,
          credits: {has_credits: false, unlimited: false, balance: null},
        });
      }
      if (u.pathname === '/backend-api/tbo/primary') {
        return jsonRes({selection: {available: true, aeon_id: 'aeon-1'}, profile: {id: 'aeon-1', status: 'active', is_paused: false, is_admin_paused: false}});
      }
      if (u.pathname === '/backend-api/tbo') {
        return jsonRes({items: [{id: 'aeon-1', is_primary: true, status: 'active', messaging_room_id: 'room-live'}]});
      }
      if (u.pathname === '/backend-api/messaging/rooms/room-live') {
        return jsonRes({members: [{aeon_id: 'aeon-1', account_user_id: 'calpico-member-deadbeef'}], latest_messages: [{id: 'm-old'}]});
      }
      if (u.pathname === '/backend-api/messaging/rooms/room-live/messages' && init.method === 'POST') {
        return jsonRes({id: 'm-sent'});
      }
      if (u.pathname === '/backend-api/messaging/rooms/room-live/messages' && init.method === 'GET') {
        if (!u.searchParams.get('after')) {
          return jsonRes({items: [{id: 'm-old', role: 'user', account_user_id: 'calpico-member-deadbeef', content: {text: '旧消息'}}]});
        }
        // 真实 OpenAI Dot 线上结构：role='user'、account_user_id='calpico-member-...'、message_metadata.turn_trigger='chatgpt_messaging'
        return jsonRes({items: [
          {id: 'm-cron', role: 'user', account_user_id: 'calpico-member-deadbeef', message_metadata: {turn_trigger: 'automation_cron_scheduled'}, content: {text: '定时巡检通知'}},
          {id: 'm-sent', role: 'user', account_user_id: 'user-human', message_metadata: {dot_owner_locale: 'en-US'}, content: {text: 'hi'}},
          {id: 'm-reply', role: 'user', account_user_id: 'calpico-member-deadbeef', message_metadata: {turn_trigger: 'chatgpt_messaging'}, content: {text: '真实Dot回复OK'}},
        ]});
      }
      return jsonRes({}, 404);
    },
  });
  const dl = await dotPool.login('token');
  await dotPool.loginBack(dl.loginId, dotJwt2);
  const [dotAcc] = await dotPool.list();
  assert.equal(dotAcc.state, 'ready', 'Codex weekly cap must NOT mark active Dot account as cooling');
  assert.equal(dotAcc.quota[0].name, 'Dot 对话');
  assert.equal(dotAcc.quota[0].usedPercent, 0);
  assert.equal(dotHeadersSeen[0]['oai-app-brand'], 'chatgpt', 'must not send codex brand header');
  const dotLiveReply = await dotPool.chatOpenAI({model: 'dot-agent', messages: [{role: 'user', content: 'hi'}]});
  assert.equal(dotLiveReply.choices[0].message.content, '真实Dot回复OK', 'must match real calpico-member Dot reply and skip cron/prior messages');

  // 4. Cue 图片与视频附件桥 + HTTP /muse/v1/* + /cue/v1/* + /console/api/extension.zip
  const cueMedia = createCuePool({
    db, secret: 'cm-s', gateway: 'http://10.88.0.1:8791/cue', proxyKey: 'cue-pk',
    wsFactory: async () => {
      const h = new Map();
      const emit = (ev, d) => (h.get(ev) || []).forEach(fn => fn(d));
      return {
        on: (ev, fn) => { if (!h.has(ev)) h.set(ev, []); h.get(ev).push(fn); if (ev === 'message') queueMicrotask(() => emit('message', '0{}')); },
        send: raw => {
          if (raw.startsWith('40')) queueMicrotask(() => emit('message', '40{}'));
          else if (raw.startsWith('42')) {
            const [, p] = JSON.parse(raw.slice(2));
            if (p.type === 'user_message') queueMicrotask(() => {
              const isVid = String(p.content || '').includes('视频');
              const att = isVid
                ? [{url: 'https://cdn.manus.test/out.mp4', mimeType: 'video/mp4'}]
                : [{url: 'https://cdn.manus.test/out.png', mimeType: 'image/png'}];
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 's1', event: {type: 'chat', sender: 'user', id: p.id}}])}`);
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 's1', event: {type: 'chat', sender: 'assistant', id: 'a1', content: '已完成', attachments: att}}])}`);
              emit('message', `42${JSON.stringify(['message', {type: 'event', sessionId: 's1', event: {type: 'statusUpdate', agentStatus: 'stopped'}}])}`);
            });
          }
        },
        close: () => {},
      };
    },
    fetchImpl: async url => {
      if (url.includes('UserInfo')) return jsonRes({userId: 'cm1', email: 'cm@manus.test'});
      if (url.includes('GetAvailableCredits')) return jsonRes({totalCredits: 500, refreshCredits: 100, maxRefreshCredits: 200});
      return jsonRes({agents: [{uid: 'a1', sessionUid: 's1', isManus: true}]});
    },
  });
  const cl = await cueMedia.login('token');
  await cueMedia.loginBack(cl.loginId, 'cue-media-token-123456789');
  assert.deepEqual(await cueMedia.models(), [...CUE_MODELS]);

  const relay = createRelay({
    base: 'http://relay', token: 'adm',
    fetchImpl: async url => url.includes('/api/user/login') ? jsonRes({success: true, data: {user: {id: 1, username: 'admin', display_name: 'Boss', role: 100, status: 1}}}) : jsonRes({success: true, data: []}),
  });
  const core = createCore({base: 'http://core', password: 'p', fetchImpl: async () => jsonRes({files: []})});
  const app = createConsole({
    db, links, relay, core, pools: createPools([]),
    platforms: createPlatforms({core, db, extra: [muse, dotPool, cueMedia]}),
    muse, museProxyKey: 'muse-pk', cue: cueMedia, cueProxyKey: 'cue-pk', log: () => {},
  });
  const port = await new Promise(r => app.server.listen(0, '127.0.0.1', () => r(app.server.address().port)));
  t.after(() => app.close());

  // /muse/v1/* chat + image + video
  const museModels = await fetch(`http://127.0.0.1:${port}/muse/v1/models`, {headers: {Authorization: 'Bearer muse-pk'}}).then(r => r.json());
  assert.deepEqual(museModels.data.map(m => m.id), ['muse-spark', 'muse-image', 'muse-video']);
  const museChat = await fetch(`http://127.0.0.1:${port}/muse/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer muse-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'muse-spark', messages: [{role: 'user', content: '你好'}]}),
  }).then(r => r.json());
  assert.equal(museChat.choices[0].message.content, '来自 Muse Spark 的回复');
  const museImg = await fetch(`http://127.0.0.1:${port}/muse/v1/images/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer muse-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'muse-image', prompt: '画一只猫', response_format: 'b64_json'}),
  }).then(r => r.json());
  assert.deepEqual(Buffer.from(museImg.data[0].b64_json, 'base64'), fakePng);
  const museVid = await fetch(`http://127.0.0.1:${port}/muse/v1/videos/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer muse-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'muse-video', prompt: '海浪视频'}),
  }).then(r => r.json());
  assert.ok(museVid.data[0].url.startsWith('data:video/mp4;base64,'));

  // /cue/v1/images/generations & videos/generations
  const cueImg = await fetch(`http://127.0.0.1:${port}/cue/v1/images/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer cue-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'cue-image', prompt: '画山'}),
  }).then(r => r.json());
  assert.equal(cueImg.data[0].url, 'https://cdn.manus.test/out.png');
  const cueVid = await fetch(`http://127.0.0.1:${port}/cue/v1/videos/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer cue-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'cue-video', prompt: '生成海浪视频'}),
  }).then(r => r.json());
  assert.equal(cueVid.data[0].url, 'https://cdn.manus.test/out.mp4');

  // /console/api/extension.zip：未登录 401，登录后返回合法 ZIP 包含插件核心文件
  const unauthZip = await fetch(`http://127.0.0.1:${port}/console/api/extension.zip`);
  assert.equal(unauthZip.status, 401);
  const loginRes = await fetch(`http://127.0.0.1:${port}/console/api/session`, {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pinkie-Console': '1'},
    body: JSON.stringify({username: 'admin', password: 'pw'}),
  });
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];
  const zipRes = await fetch(`http://127.0.0.1:${port}/console/api/extension.zip`, {headers: {Cookie: cookie}});
  assert.equal(zipRes.status, 200);
  assert.equal(zipRes.headers.get('content-type'), 'application/zip');
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());
  assert.deepEqual(zipBuf.subarray(0, 4), Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const zipStr = zipBuf.toString('latin1');
  assert.ok(zipStr.includes('pinkie-login-helper/manifest.json'));
  assert.ok(zipStr.includes('pinkie-login-helper/background.js'));
  assert.ok(zipStr.includes('pinkie-login-helper/content.js'));
});

test('server-side built-in login browser: CDP OAuth auto-capture, Cookie auto-capture, mouse/text input, SSE frames & cleanup', async t => {
  const {EventEmitter} = await import('node:events');
  assert.equal(isOAuthCallbackUrl('http://localhost:1455/auth/callback?code=abc&state=1', 'dot'), true);
  assert.equal(isOAuthCallbackUrl('cuedev://login?token=xyz', 'cue'), true);
  assert.equal(isOAuthCallbackUrl('http://localhost:8791/console/#/pools', 'dot'), false);
  const fck = filterPlatformCookies([
    {name: 'SID', value: 's1', domain: '.google.com'},
    {name: '__Secure-1PSID', value: 's2', domain: '.google.com'},
    {name: 'TRACK', value: 'no', domain: '.google.com'},
    {name: 'evil', value: 'x', domain: '.evil.com'},
  ], 'flow');
  assert.equal(fck.hasAuth, true);
  assert.deepEqual(fck.list.map(c => c.name).sort(), ['SID', '__Secure-1PSID']);

  const captured = [];
  const fakePlatforms = {
    loginBack: async (platform, loginId, payload) => { captured.push({platform, loginId, payload}); },
    loginState: async () => ({state: 'done', message: '已自动导入测试号'}),
  };

  let killed = 0;
  const sentCdp = [];
  const makeFakeSpawn = () => {
    const proc = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.kill = () => { killed++; proc.emit('exit', 0); };
    queueMicrotask(() => proc.stderr.emit('data', Buffer.from('DevTools listening on ws://127.0.0.1:59999/devtools/browser/fake-1\n')));
    return proc;
  };
  let emitCdpEvent = null;
  const makeFakeWs = async () => {
    const handlers = new Map();
    const ws = {
      readyState: 1,
      addEventListener: (ev, fn) => { if (!handlers.has(ev)) handlers.set(ev, []); handlers.get(ev).push(fn); },
      send(raw) {
        const msg = JSON.parse(raw);
        sentCdp.push(msg);
        let result = {};
        if (msg.method === 'Target.getTargets') result = {targetInfos: [{targetId: 't1', type: 'page', url: 'about:blank', title: ''}]};
        else if (msg.method === 'Target.attachToTarget') result = {sessionId: 's1'};
        else if (msg.method === 'Browser.getVersion') result = {userAgent: 'HeadlessChrome/159.0'};
        else if (msg.method === 'Storage.getCookies') result = {cookies: [{name: 'SID', value: 'sid-live', domain: '.google.com'}, {name: '__Secure-1PSID', value: 'psid-live', domain: '.google.com'}]};
        queueMicrotask(() => (handlers.get('message') || []).forEach(fn => fn({data: JSON.stringify({id: msg.id, result})})));
      },
      close: () => { ws.readyState = 3; },
    };
    emitCdpEvent = (method, params, sessionId = 's1') => (handlers.get('message') || []).forEach(fn => fn({data: JSON.stringify({method, params, sessionId})}));
    return ws;
  };

  const loginBrowser = createLoginBrowser({
    platforms: fakePlatforms,
    chromePath: process.execPath, // 仅检查存在性
    spawnImpl: makeFakeSpawn,
    wsFactory: makeFakeWs,
  });

  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
  t.after(async () => { await loginBrowser.closeAll(); db.close(); links.close(); });
  const relay = createRelay({
    base: 'http://relay', token: 'adm',
    fetchImpl: async url => url.includes('/api/user/login') ? jsonRes({success: true, data: {user: {id: 1, username: 'admin', display_name: 'Boss', role: 100, status: 1}}}) : jsonRes({success: true, data: []}),
  });
  const core = createCore({base: 'http://core', password: 'p', fetchImpl: async () => jsonRes({files: []})});
  const app = createConsole({db, links, relay, core, pools: createPools([]), platforms: createPlatforms({core, db}), loginBrowser, log: () => {}});
  const port = await new Promise(r => app.server.listen(0, '127.0.0.1', () => r(app.server.address().port)));
  t.after(() => app.close());

  const loginRes = await fetch(`http://127.0.0.1:${port}/console/api/session`, {
    method: 'POST', headers: {'Content-Type': 'application/json', 'X-Pinkie-Console': '1'},
    body: JSON.stringify({username: 'admin', password: 'pw'}),
  });
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];
  const apiCall = (m, p, b) => fetch(`http://127.0.0.1:${port}/console/api/${p}`, {
    method: m, headers: {'X-Pinkie-Console': '1', Cookie: cookie, ...(b ? {'Content-Type': 'application/json'} : {})},
    body: b ? JSON.stringify(b) : undefined,
  }).then(async r => ({status: r.status, body: await r.json()}));

  // 1. status + start + mouse/text input + OAuth Fetch.requestPaused 自动拦截导入
  assert.equal((await apiCall('GET', 'browser/status')).body.available, true);
  const st = await apiCall('POST', 'browser/start', {platform: 'dot', loginId: 'lid-1', url: 'https://auth.openai.com/oauth/authorize', mode: 'oauth'});
  assert.equal(st.status, 200);
  const bid = st.body.id;

  // 订阅 SSE 并验证收到 frame + done 事件
  const sseChunks = [];
  const ac = new AbortController();
  const ssePromise = fetch(`http://127.0.0.1:${port}/console/api/browser/${bid}/stream`, {headers: {Cookie: cookie}, signal: ac.signal}).then(async r => {
    const reader = r.body.getReader(), dec = new TextDecoder();
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      sseChunks.push(dec.decode(value));
    }
  }).catch(() => {});
  await new Promise(r => setTimeout(r, 40));

  emitCdpEvent('Page.screencastFrame', {data: 'RkFLRUpQRUc=', sessionId: 7});
  await apiCall('POST', `browser/${bid}/input`, {type: 'down', x: 100, y: 200});
  await apiCall('POST', `browser/${bid}/input`, {type: 'text', text: 'test@example.com'});
  assert.ok(sentCdp.some(m => m.method === 'Input.dispatchMouseEvent' && m.params.x === 100));
  assert.ok(sentCdp.some(m => m.method === 'Input.insertText' && m.params.text === 'test@example.com'));
  assert.ok(sentCdp.some(m => m.method === 'Network.setUserAgentOverride' && !m.params.userAgent.includes('HeadlessChrome')));

  // 模拟 OAuth 回调到 localhost:1455 -> 自动拦截并导入
  emitCdpEvent('Fetch.requestPaused', {requestId: 'r1', request: {url: 'http://localhost:1455/auth/callback?code=c999&state=s1'}});
  await new Promise(r => setTimeout(r, 80));
  ac.abort();
  await ssePromise;
  assert.equal(captured.length, 1);
  assert.equal(captured[0].payload, 'http://localhost:1455/auth/callback?code=c999&state=s1');
  const sseText = sseChunks.join('');
  assert.ok(sseText.includes('event: frame') && sseText.includes('RkFLRUpQRUc='));
  assert.ok(sseText.includes('event: done') && sseText.includes('已自动导入测试号'));

  // 2. Cookie 平台手动/自动抓取（Google Flow）+ 清理进程
  const st2 = await apiCall('POST', 'browser/start', {platform: 'flow', loginId: 'lid-2', url: 'https://flow.google.com/', mode: 'cookie'});
  assert.equal(st2.status, 200);
  const cap = await apiCall('POST', `browser/${st2.body.id}/capture`, {});
  assert.equal(cap.status, 200);
  assert.equal(cap.body.ok, true);
  assert.equal(captured.length, 2);
  assert.ok(captured[1].payload.includes('__Secure-1PSID'));
  await new Promise(r => setTimeout(r, 450));
  assert.ok(killed >= 2);
});

test('Dot Cloud ASB: multi-model selection, native dynamicTools (local__ aliasing), parked-turn RespondServerRequest, SSE tool_calls, vision input, and gpt-image-2', async t => {
  assert.equal(resolveDotWireModel('dot/gpt-6.3-astra'), 'gpt-6.3-astra');
  const norm = normalizeDotDynamicTools([
    {type: 'function', function: {name: 'exec_command', description: 'Run cmd', parameters: {type: 'object', properties: {cmd: {type: 'string'}}}}},
    {type: 'function', function: {name: 'get_weather', description: 'Weather', parameters: {type: 'object', properties: {city: {type: 'string'}}}}},
  ], {type: 'function', function: {name: 'exec_command'}});
  assert.equal(norm.dynamicTools[0].function.name, 'local__exec_command', 'shadowed cloud tool must be aliased');
  assert.equal(norm.dynamicTools[1].function.name, 'get_weather');
  assert.ok(norm.toolHint.includes('local__exec_command'));

  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
  t.after(() => { db.close(); links.close(); });

  const prewarms = [], addInputs = [], toolResponses = [];
  let attachStep = 0;
  const ndjsonStream = lines => new Response(new ReadableStream({
    start(ctrl) {
      for (const l of lines) ctrl.enqueue(new TextEncoder().encode(JSON.stringify(l) + '\n'));
      ctrl.close();
    },
  }), {status: 200, headers: {'content-type': 'application/x-ndjson'}});

  const dotJwt = `eyJh.${Buffer.from(JSON.stringify({email: 'asb@oai.test', exp: Math.floor(Date.now() / 1000) + 3600, 'https://api.openai.com/auth': {chatgpt_account_id: 'acc-asb', chatgpt_plan_type: 'team', chatgpt_user_id: 'u-asb'}})).toString('base64url')}.sig`;
  const dot = createDotPool({
    db, secret: 'dot-asb-sec', gateway: 'http://10.88.0.1:8791/dot', proxyKey: 'dot-pk', toolSettleMs: 10,
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      if (u.pathname.includes('/wham/usage')) return jsonRes({plan_type: 'team', rate_limit: {allowed: true, secondary_window: {used_percent: 20, limit_window_seconds: 604800, reset_at: 1800090000}}});
      if (u.pathname === '/backend-api/tbo/primary') return jsonRes({selection: {available: true}, profile: {id: 'ae1', status: 'active'}});
      if (u.pathname === '/backend-api/codex/images/generations') {
        return jsonRes({created: 1700000000, data: [{url: 'https://cdn.oai.test/dot-img.png'}]});
      }
      if (u.hostname === 'codex-cloud-backend.chatgpt.com' && u.pathname === '/grpc') {
        const body = JSON.parse(init.body || '{}');
        if (body.method.endsWith('/Prewarm')) {
          prewarms.push(body.request);
          return jsonRes({thread: {id: 'th-asb-1'}, model: body.request.model});
        }
        if (body.method.endsWith('/Attach')) {
          attachStep++;
          if (attachStep === 1) {
            return ndjsonStream([
              {result: {notification: {turnStarted: {params: {turn: {id: 'turn-1'}}}}}},
              {result: {notification: {itemReasoningSummaryTextDelta: {params: {turnId: 'turn-1', delta: '先查天气再执行'}}}}},
              {result: {serverRequest: {itemToolCall: {id: {string: 'sreq-1'}, params: {turnId: 'turn-1', callId: 'call_wx_1', tool: 'local__exec_command', arguments: {cmd: 'echo hi'}}}}}},
            ]);
          }
          return ndjsonStream([
            {result: {notification: {itemAgentMessageDelta: {params: {turnId: 'turn-1', delta: '执行完成：hi'}}}}},
            {result: {notification: {threadTokenUsageUpdated: {params: {turnId: 'turn-1', tokenUsage: {last: {inputTokens: 120, outputTokens: 15, totalTokens: 135}}}}}}},
            {result: {notification: {turnCompleted: {params: {turn: {id: 'turn-1', status: 'TURN_STATUS_COMPLETED'}}}}}},
          ]);
        }
        if (body.method.endsWith('/AddUserMessage')) {
          addInputs.push(body.request);
          return jsonRes({turn: {id: 'turn-1'}});
        }
        if (body.method.endsWith('/RespondServerRequest')) {
          toolResponses.push(body.request);
          return jsonRes({});
        }
      }
      return jsonRes({}, 404);
    },
  });
  const dl = await dot.login('token');
  await dot.loginBack(dl.loginId, dotJwt);
  const [dRow] = await dot.list();
  assert.equal(dRow.state, 'ready');
  assert.equal(dRow.quota[0].name, 'Dot 对话');
  assert.equal(dRow.quota[1].name, 'ASB 选模每周');
  assert.ok(DOT_MODELS.includes('dot/gpt-6.3-astra') && DOT_MODELS.includes('dot/gpt-image-2'));

  const relay = createRelay({base: 'http://relay', token: 'adm', fetchImpl: async () => jsonRes({success: true, data: []})});
  const core = createCore({base: 'http://core', password: 'p', fetchImpl: async () => jsonRes({files: []})});
  const app = createConsole({db, links, relay, core, pools: createPools([]), platforms: createPlatforms({core, db, extra: [dot]}), dot, dotProxyKey: 'dot-pk', log: () => {}});
  const port = await new Promise(r => app.server.listen(0, '127.0.0.1', () => r(app.server.address().port)));
  t.after(() => app.close());

  // 1. 第一轮：选模型 dot/gpt-6.3-astra + effort=ultra + 图片输入 + tools -> SSE 返回还原后的 tool_calls & reasoning_content
  const sse1 = await fetch(`http://127.0.0.1:${port}/dot/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer dot-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({
      model: 'dot/gpt-6.3-astra', reasoning_effort: 'ultra', service_tier: 'fast', stream: true,
      messages: [{role: 'user', content: [{type: 'text', text: '看图并运行命令'}, {type: 'image_url', image_url: {url: 'data:image/png;base64,AAAA'}}]}],
      tools: [{type: 'function', function: {name: 'exec_command', description: 'run', parameters: {type: 'object', properties: {cmd: {type: 'string'}}}}}],
    }),
  }).then(r => r.text());
  assert.equal(prewarms[0].model, 'gpt-6.3-astra');
  assert.equal(prewarms[0].serviceTier.string, 'fast');
  assert.equal(prewarms[0].dynamicTools.values[0].function.name, 'local__exec_command');
  assert.equal(addInputs[0].effort, 'ultra');
  assert.deepEqual(addInputs[0].input.values[1], {image: {image: {url: 'data:image/png;base64,AAAA'}}});
  assert.ok(sse1.includes('"reasoning_content":"先查天气再执行"'));
  assert.ok(sse1.includes('"name":"exec_command"') && sse1.includes('"finish_reason":"tool_calls"'));

  // 2. 第二轮：回传 role=tool 结果 -> 原地续跑 parked thread (RespondServerRequest) -> 返回最终回答与真实 usage
  const r2 = await fetch(`http://127.0.0.1:${port}/dot/v1/chat/completions`, {
    method: 'POST', headers: {Authorization: 'Bearer dot-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({
      model: 'dot/gpt-6.3-astra',
      messages: [
        {role: 'user', content: '运行命令'},
        {role: 'assistant', content: null, tool_calls: [{id: 'call_wx_1', type: 'function', function: {name: 'exec_command', arguments: '{"cmd":"echo hi"}'}}]},
        {role: 'tool', tool_call_id: 'call_wx_1', content: 'hi'},
      ],
    }),
  }).then(r => r.json());
  assert.equal(prewarms.length, 1, 'second turn must resume parked cloud thread without re-prewarming');
  assert.equal(toolResponses.length, 1);
  assert.equal(toolResponses[0].requestId, 'sreq-1');
  assert.equal(r2.choices[0].message.content, '执行完成：hi');
  assert.equal(r2.usage.total_tokens, 135);

  // 3. 原生生图 /dot/v1/images/generations
  const img = await fetch(`http://127.0.0.1:${port}/dot/v1/images/generations`, {
    method: 'POST', headers: {Authorization: 'Bearer dot-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'dot/gpt-image-2', prompt: 'red dot'}),
  }).then(r => r.json());
  assert.equal(img.data[0].url, 'https://cdn.oai.test/dot-img.png');
});
