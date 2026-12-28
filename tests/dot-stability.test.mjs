// ChatGPT · Dot 稳定性回归测试：
// 1. 真正实时流式 SSE（首字秒到，不必等整段结束）+ 首字前报错无损跨号切换
// 2. 401 自动单飞 refresh_token 自救（并发只发 1 次 /oauth/token，绝不双花轮换 RT）
// 3. 502 / Attach 失败 / 空回复 / 静默超时 / 429 额度耗尽跨号切换 + 按号冷却跳过
// 4. 挂起工具线程被云端回收（Attach 404）时自动无感新建线程重放工具结果
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createDotPool} from '../services/control-center/muse-dot.mjs';
import {createConsole} from '../services/control-center/server.mjs';
import {createRelay} from '../services/control-center/relay.mjs';
import {createPools} from '../services/control-center/pools.mjs';
import {createPlatforms, createCore} from '../services/control-center/platforms.mjs';

const jsonRes = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: {'content-type': 'application/json'},
});

function makeJwt(email, uid, accId, expOffsetSec = 3600) {
  const payload = {
    email,
    exp: Math.floor(Date.now() / 1000) + expOffsetSec,
    'https://api.openai.com/auth': {
      chatgpt_account_id: accId,
      chatgpt_plan_type: 'team',
      chatgpt_user_id: uid,
    },
  };
  return `eyJh.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;
}

function ndjsonStream(lines) {
  return new Response(new ReadableStream({
    start(ctrl) {
      for (const l of lines) ctrl.enqueue(new TextEncoder().encode(JSON.stringify(l) + '\n'));
      ctrl.close();
    },
  }), {status: 200, headers: {'content-type': 'application/x-ndjson'}});
}

test('Dot stability: true real-time SSE streaming (TTFB before turnCompleted) and pre-first-token account failover', async t => {
  const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
  t.after(() => { db.close(); links.close(); });

  const jwt1 = makeJwt('a1@dot.test', 'u1', 'acc1');
  const jwt2 = makeJwt('a2@dot.test', 'u2', 'acc2');
  const prewarmAccs = [];
  let releaseSecondChunk;
  const secondGate = new Promise(r => { releaseSecondChunk = r; });

  const dot = createDotPool({
    db, secret: 'dot-stab-1', gateway: 'http://10.88.0.1:8791/dot', proxyKey: 'dot-pk',
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      const auth = String(init.headers?.Authorization || init.headers?.authorization || '');
      const accId = String(init.headers?.['ChatGPT-Account-Id'] || init.headers?.['chatgpt-account-id'] || '');
      if (u.pathname.includes('/wham/usage')) {
        const pct = accId === 'acc1' ? 10 : 30;
        return jsonRes({plan_type: 'team', rate_limit: {allowed: true, secondary_window: {used_percent: pct, limit_window_seconds: 604800}}});
      }
      if (u.pathname === '/backend-api/tbo/primary') return jsonRes({selection: {available: true}, profile: {id: 'p1', status: 'active'}});
      if (u.pathname === '/grpc') {
        const body = JSON.parse(init.body || '{}');
        if (body.method.endsWith('/Prewarm')) {
          prewarmAccs.push(accId);
          return jsonRes({thread: {id: `th-${accId}`}});
        }
        if (body.method.endsWith('/AddUserMessage')) return jsonRes({turn: {id: 'turn-1'}});
        if (body.method.endsWith('/Attach')) {
          // acc1 在首字之前返回 502 Attach 失败 -> 必须无缝切到 acc2，且不提交残缺 SSE 头
          if (accId === 'acc1') return jsonRes({message: 'upstream attach dropped'}, 502);
          // acc2 实时推第一块，然后卡在 gate 等我们验证客户端已经实时收到第一块！
          return new Response(new ReadableStream({
            async start(ctrl) {
              const enc = new TextEncoder();
              ctrl.enqueue(enc.encode(JSON.stringify({result: {notification: {turnStarted: {params: {turn: {id: 'turn-1'}}}}}}) + '\n'));
              ctrl.enqueue(enc.encode(JSON.stringify({result: {notification: {itemReasoningSummaryTextDelta: {params: {delta: '思考中'}}}}}) + '\n'));
              ctrl.enqueue(enc.encode(JSON.stringify({result: {notification: {itemAgentMessageDelta: {params: {delta: '第一段'}}}}}) + '\n'));
              await secondGate;
              ctrl.enqueue(enc.encode(JSON.stringify({result: {notification: {itemAgentMessageDelta: {params: {delta: '第二段'}}}}}) + '\n'));
              ctrl.enqueue(enc.encode(JSON.stringify({result: {notification: {turnCompleted: {params: {turn: {id: 'turn-1'}}}}}}) + '\n'));
              ctrl.close();
            },
          }), {status: 200, headers: {'content-type': 'application/x-ndjson'}});
        }
      }
      return jsonRes({auth}, 404);
    },
  });
  for (const tok of [jwt1, jwt2]) {
    const l = await dot.login('token');
    await dot.loginBack(l.loginId, tok);
  }

  const relay = createRelay({base: 'http://relay', token: 'adm', fetchImpl: async () => jsonRes({success: true, data: []})});
  const core = createCore({base: 'http://core', password: 'p', fetchImpl: async () => jsonRes({files: []})});
  const app = createConsole({db, links, relay, core, pools: createPools([]), platforms: createPlatforms({core, db, extra: [dot]}), dot, dotProxyKey: 'dot-pk', log: () => {}});
  const port = await new Promise(r => app.server.listen(0, '127.0.0.1', () => r(app.server.address().port)));
  t.after(() => app.close());

  const res = await fetch(`http://127.0.0.1:${port}/dot/v1/chat/completions`, {
    method: 'POST',
    headers: {Authorization: 'Bearer dot-pk', 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'dot/gpt-6.3-astra', stream: true, messages: [{role: 'user', content: 'hi'}]}),
  });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let seen = '';
  // 在释放 secondGate 之前就应该已经实时收到思考与第一段！
  while (!seen.includes('第一段')) {
    const {done, value} = await reader.read();
    assert.equal(done, false, 'stream must stay open waiting for secondGate');
    seen += dec.decode(value, {stream: true});
  }
  assert.ok(seen.includes('"reasoning_content":"思考中"'), 'reasoning delta must stream in real time');
  assert.ok(seen.includes('"content":"第一段"'), 'first content delta must arrive BEFORE turnCompleted');
  assert.ok(!seen.includes('第二段'), 'second delta must not have arrived before gate release');

  releaseSecondChunk();
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    seen += dec.decode(value, {stream: true});
  }
  assert.ok(seen.includes('"content":"第二段"'));
  assert.ok(seen.includes('data: [DONE]'));
  assert.deepEqual(prewarmAccs, ['acc1', 'acc2'], 'must rotate from failing acc1 to healthy acc2');

  // acc1 刚进入冷却，下一次请求应直接选 acc2，不再白撞 acc1！
  prewarmAccs.length = 0;
  const r2 = await dot.chatOpenAI({model: 'dot/gpt-6.3-astra', messages: [{role: 'user', content: 'again'}]});
  assert.equal(r2.choices[0].message.content, '第一段第二段');
  assert.deepEqual(prewarmAccs, ['acc2'], 'cooling acc1 must be skipped immediately on next request');
});

test('Dot stability: single-flight 401 refresh self-heals concurrent requests without double-spending RT', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());

  const oldJwt = makeJwt('sf@dot.test', 'u-sf', 'acc-sf', 3600);
  const newJwt = makeJwt('sf@dot.test', 'u-sf', 'acc-sf', 7200);
  let oauthRefreshes = 0;

  const dot = createDotPool({
    db, secret: 'dot-stab-2',
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      const auth = String(init.headers?.Authorization || init.headers?.authorization || '');
      if (u.pathname.includes('/wham/usage')) return jsonRes({plan_type: 'team', rate_limit: {allowed: true}});
      if (u.pathname === '/backend-api/tbo/primary') return jsonRes({selection: {available: true}, profile: {id: 'p1', status: 'active'}});
      if (u.pathname === '/oauth/token') {
        oauthRefreshes++;
        await new Promise(r => setTimeout(r, 40));
        return jsonRes({access_token: newJwt, refresh_token: 'rt-fresh-2', expires_in: 7200});
      }
      if (u.pathname === '/grpc') {
        // 旧 token 一律返 401，新 token 返回成功
        if (auth === `Bearer ${oldJwt}`) return jsonRes({message: 'token expired'}, 401);
        const body = JSON.parse(init.body || '{}');
        if (body.method.endsWith('/Prewarm')) return jsonRes({thread: {id: 'th-sf'}});
        if (body.method.endsWith('/AddUserMessage')) return jsonRes({turn: {id: 'turn-sf'}});
        if (body.method.endsWith('/Attach')) {
          return ndjsonStream([
            {result: {notification: {itemAgentMessageDelta: {params: {delta: 'SELF_HEALED'}}}}},
            {result: {notification: {turnCompleted: {params: {turn: {id: 'turn-sf'}}}}}},
          ]);
        }
      }
      return jsonRes({}, 404);
    },
  });

  const l = await dot.login('token');
  await dot.loginBack(l.loginId, JSON.stringify({access_token: oldJwt, refresh_token: 'rt-old-1'}));

  // 3 个并发请求同时撞到 401：必须共享 1 次 /oauth/token 单飞刷新，且全部 200 成功、账号保持 ready！
  const results = await Promise.all([
    dot.chatOpenAI({model: 'dot/gpt-6.2-sol', messages: [{role: 'user', content: 'q1'}]}),
    dot.chatOpenAI({model: 'dot/gpt-6.2-sol', messages: [{role: 'user', content: 'q2'}]}),
    dot.chatOpenAI({model: 'dot/gpt-6.2-sol', messages: [{role: 'user', content: 'q3'}]}),
  ]);
  assert.equal(oauthRefreshes, 1, 'concurrent 401s must trigger exactly ONE single-flight OAuth refresh');
  for (const r of results) assert.equal(r.choices[0].message.content, 'SELF_HEALED');
  const [row] = await dot.list();
  assert.equal(row.state, 'ready', 'self-healed account must remain ready, not expired');
});

test('Dot stability: stale parked tool thread auto-replays on fresh Prewarm, and empty/idle-stalled turns rotate cleanly', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());

  const jwt1 = makeJwt('e1@dot.test', 'ue1', 'acce1');
  const jwt2 = makeJwt('e2@dot.test', 'ue2', 'acce2');
  let prewarmCount = 0;
  let attachCalls = 0;
  let staleHit = false;

  const dot = createDotPool({
    db, secret: 'dot-stab-3', toolSettleMs: 5, streamIdleMs: 80,
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      const accId = String(init.headers?.['ChatGPT-Account-Id'] || init.headers?.['chatgpt-account-id'] || '');
      if (u.pathname.includes('/wham/usage')) {
        return jsonRes({plan_type: 'team', rate_limit: {allowed: true, secondary_window: {used_percent: accId === 'acce1' ? 5 : 40}}});
      }
      if (u.pathname === '/backend-api/tbo/primary') return jsonRes({selection: {available: true}, profile: {id: 'p1', status: 'active'}});
      if (u.pathname === '/grpc') {
        const body = JSON.parse(init.body || '{}');
        if (body.method.endsWith('/Prewarm')) {
          prewarmCount++;
          return jsonRes({thread: {id: `th-${prewarmCount}-${accId}`}});
        }
        if (body.method.endsWith('/AddUserMessage')) return jsonRes({turn: {id: `turn-${prewarmCount}`}});
        if (body.method.endsWith('/Attach')) {
          attachCalls++;
          const tid = body.request?.threadId || '';
          // 场景 A：第 1 次 acce1 返回工具调用（挂起线程 th-1-acce1）
          if (tid === 'th-1-acce1' && attachCalls === 1) {
            return ndjsonStream([
              {result: {serverRequest: {itemToolCall: {id: {string: 'sr-1'}, params: {turnId: 'turn-1', callId: 'call_stale_1', tool: 'get_time', arguments: {}}}}}},
            ]);
          }
          // 场景 B：第 2 次续跑 th-1-acce1 时云端返回 404（模拟旧线程被 OpenAI 回收）-> 应自动重开新线程 th-2-acce1！
          if (tid === 'th-1-acce1' && attachCalls === 2) {
            staleHit = true;
            return jsonRes({message: 'thread not found'}, 404);
          }
          if (tid === 'th-2-acce1') {
            return ndjsonStream([
              {result: {notification: {itemAgentMessageDelta: {params: {delta: 'REPLAYED_TOOL_OK'}}}}},
              {result: {notification: {turnCompleted: {params: {turn: {id: 'turn-2'}}}}}},
            ]);
          }
          // 场景 C：acce1 静默卡死不吐字节触发 streamIdleMs 超时 -> 必须切到 acce2 成功！
          if (accId === 'acce1') {
            return new Response(new ReadableStream({
              start() { /* 故意永不推数据，测试 streamIdleMs 熔断 */ },
            }), {status: 200, headers: {'content-type': 'application/x-ndjson'}});
          }
          return ndjsonStream([
            {result: {notification: {itemAgentMessageDelta: {params: {delta: 'FALLBACK_ACCE2_OK'}}}}},
            {result: {notification: {turnCompleted: {params: {turn: {id: `turn-${prewarmCount}`}}}}}},
          ]);
        }
      }
      return jsonRes({}, 404);
    },
  });

  for (const tok of [jwt1, jwt2]) {
    const l = await dot.login('token');
    await dot.loginBack(l.loginId, tok);
  }

  // 1. 拿到挂起工具调用
  const t1 = await dot.chatOpenAI({
    model: 'dot/gpt-6.2-sol',
    tools: [{type: 'function', function: {name: 'get_time', parameters: {type: 'object', properties: {}}}}],
    messages: [{role: 'user', content: '几点了'}],
  });
  assert.equal(t1.choices[0].finish_reason, 'tool_calls');

  // 2. 回传工具结果，旧线程 Attach 404 -> 自动透明重放成功！
  const t2 = await dot.chatOpenAI({
    model: 'dot/gpt-6.2-sol',
    tools: [{type: 'function', function: {name: 'get_time', parameters: {type: 'object', properties: {}}}}],
    messages: [
      {role: 'user', content: '几点了'},
      {role: 'assistant', content: null, tool_calls: t1.choices[0].message.tool_calls},
      {role: 'tool', tool_call_id: 'call_stale_1', content: '19:30'},
    ],
  });
  assert.equal(staleHit, true, 'must have attempted stale parked thread first');
  assert.equal(t2.choices[0].message.content, 'REPLAYED_TOOL_OK');

  // 3. acce1 静默流超时 (80ms) -> 自动切到 acce2 成功，不傻等 5 分钟！
  const t3 = await dot.chatOpenAI({
    model: 'dot/gpt-6.2-sol',
    messages: [{role: 'user', content: 'hello'}],
  });
  assert.equal(t3.choices[0].message.content, 'FALLBACK_ACCE2_OK');
});

test('Dot stability: workspace-level depleted fast-fail skips duplicate Team seats, exposes 5h+weekly quota, and keeps dot-agent working', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());

  // 2 个共享同一 Team workspace (ws-shared) 的号 + 1 个独立 Plus 号 (ws-plus)
  const team1 = makeJwt('t1@dot.test', 'u-t1', 'ws-shared');
  const team2 = makeJwt('t2@dot.test', 'u-t2', 'ws-shared');
  const plus1 = makeJwt('p1@dot.test', 'u-p1', 'ws-plus');
  const prewarmByUser = [];
  let tboMsgPolls = 0;

  const dot = createDotPool({
    db, secret: 'dot-stab-ws', toolSettleMs: 5,
    fetchImpl: async (url, init = {}) => {
      const u = new URL(url);
      const auth = String(init.headers?.Authorization || init.headers?.authorization || '');
      const who = auth.includes(team1) ? 't1' : auth.includes(team2) ? 't2' : 'p1';
      if (u.pathname.includes('/wham/usage')) {
        return jsonRes({
          plan_type: who === 'p1' ? 'plus' : 'team',
          rate_limit: {
            allowed: false,
            primary_window: {used_percent: 100, limit_window_seconds: 18000, reset_after_seconds: 3600},
            secondary_window: {used_percent: 31, limit_window_seconds: 604800, reset_after_seconds: 200000},
          },
        });
      }
      if (u.pathname === '/backend-api/tbo/primary') return jsonRes({selection: {available: true}, profile: {id: 'prof-1', status: 'active'}});
      if (u.pathname === '/backend-api/tbo') return jsonRes({items: [{id: 'prof-1', status: 'active', is_primary: true, messaging_room_id: 'room-1'}]});
      if (u.pathname === '/backend-api/messaging/rooms/room-1') return jsonRes({id: 'room-1', members: [{aeon_id: 'ae1', account_user_id: 'calpico-member-1'}], latest_messages: []});
      if (u.pathname === '/backend-api/messaging/rooms/room-1/messages' && init.method === 'POST') return jsonRes({id: 'msg-u-1'});
      if (u.pathname === '/backend-api/messaging/rooms/room-1/messages') {
        tboMsgPolls++;
        if (tboMsgPolls <= 1) return jsonRes({items: []});
        return jsonRes({items: [{id: 'msg-u-1'}, {id: 'msg-a-1', account_user_id: 'calpico-member-1', content: {text: 'DOT_NATIVE_ALIVE'}}]});
      }
      if (u.pathname === '/grpc') {
        const body = JSON.parse(init.body || '{}');
        if (body.method.endsWith('/Prewarm')) {
          prewarmByUser.push(who);
          return jsonRes({thread: {id: `th-${who}`}});
        }
        if (body.method.endsWith('/Attach')) {
          if (who === 't1' || who === 't2') {
            return ndjsonStream([{result: {notification: {error: {params: {error: {message: 'Your workspace is out of credits. Add credits to continue.'}}}}}}]);
          }
          return ndjsonStream([{result: {notification: {error: {params: {error: {message: 'You’ve hit your usage limit. Upgrade to Pro'}}}}}}]);
        }
        if (body.method.endsWith('/AddUserMessage')) return jsonRes({turn: {id: `turn-${who}`}});
      }
      return jsonRes({}, 404);
    },
  });

  for (const tok of [team1, team2, plus1]) {
    const l = await dot.login('token');
    await dot.loginBack(l.loginId, tok);
  }

  // 1) 额度展示必须同时带出「ASB 选模 5 小时」与「ASB 选模每周」
  const listed = await dot.list();
  const names = listed[0].quota.map(q => q.name);
  assert.ok(names.includes('ASB 选模5 小时') && names.includes('ASB 选模每周'), `expected both 5h and weekly windows, got: ${JSON.stringify(names)}`);

  // 2) 第 1 次 ASB 请求：t1/t2 共享 ws-shared，命中 out of credits 后必须立刻跳过另一个同工作区席位，只打 1 次 ws-shared + 1 次 ws-plus = 共 2 次（不是 3 次）
  await assert.rejects(() => dot.chatOpenAI({model: 'dot/gpt-6.3-astra', messages: [{role: 'user', content: 'hi'}]}), err => err.status === 429);
  assert.equal(prewarmByUser.length, 2, `must skip duplicate workspace seat, got calls: ${JSON.stringify(prewarmByUser)}`);

  // 3) 第 2 次 ASB 请求：所有账号均已 depleted 冷却 -> 必须 0 次上游请求毫秒级快失败 (429)，让 model-router 秒切备用模型！
  const before = prewarmByUser.length;
  await assert.rejects(() => dot.chatOpenAI({model: 'dot/gpt-6.3-astra', messages: [{role: 'user', content: 'hi again'}]}), err => err.status === 429);
  assert.equal(prewarmByUser.length, before, 'depleted pool must fast-fail with 0 upstream calls');

  // 4) 同时 dot-agent（原生对话，不耗 ASB 额度）仍可正常返回！
  const nativeRes = await dot.chatOpenAI({model: 'dot-agent', messages: [{role: 'user', content: 'hello dot'}]});
  assert.equal(nativeRes.choices[0].message.content, 'DOT_NATIVE_ALIVE');
});
