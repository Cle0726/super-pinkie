// 按「模型」粒度的超时路由与故障转移回归测试：
// 覆盖流式假 200 卡死首字超时切走、非流式 504/429 切走、按模型独立冷却与半开恢复、
// 401/403/404 鉴权保护绝不越权兜底、跳过当前套餐无权的备用模型、生图兜底与规则持久化。
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {createConsole} from '../services/control-center/server.mjs';
import {createModelSynchronizer} from '../services/mode-architecture/model-sync.mjs';
import {
  createModelRouter,
  defaultFallbacksForModel,
  defaultTimeoutForModel,
  estimateRequestInputTokens,
  isLightweightModel,
  streamFirstTokenTimeout,
  LIGHTWEIGHT_SAFETY_CHAIN,
  UNIVERSAL_CHAT_SAFETY_NET,
  UNIVERSAL_IMAGE_SAFETY_NET,
} from '../services/control-center/model-router.mjs';

test('model-router: per-model TTFB timeout, stalled SSE failover, model-isolated cooldown, auth safety, and images failover', async () => {
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const upstreamHits = [];
  let hangGlm = true;

  // 模拟 New-API 上游服务器
  const mockNewApi = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const auth = String(req.headers.authorization || '');
    upstreamHits.push({path: req.url, model: body.model, stream: Boolean(body.stream), auth});

    // 1. 模拟假 200 卡死流（glm-4.5-flash 返回 200 SSE 头但不吐首字）
    if (body.model === 'glm-4.5-flash' && hangGlm) {
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
      // 故意不 write 任何字节，直到被超时路由 abort
      req.on('close', () => { if (!res.writableEnded) res.end(); });
      return;
    }
    // 冷却恢复后正常返回
    if (body.model === 'glm-4.5-flash' && !hangGlm) {
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
      res.end('data: {"choices":[{"delta":{"content":"RECOVERED"}}]}\n\ndata: [DONE]\n\n');
      return;
    }
    // 2. glm-5.3-flash 秒回
    if (body.model === 'glm-5.3-flash') {
      if (body.stream) {
        res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
        res.end('data: {"choices":[{"delta":{"content":"FROM_GLM53"}}]}\n\ndata: [DONE]\n\n');
      } else {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({id: 'cmpl-1', choices: [{message: {role: 'assistant', content: 'FROM_GLM53'}}]}));
      }
      return;
    }
    // 3. 模拟套餐权限控制：免费用户调 claude-opus-5-5 返回 404 model_not_found（绝不能兜底越权！）
    if (body.model === 'claude-opus-5-5' && auth === 'Bearer sk-free-user') {
      res.writeHead(404, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {code: 'model_not_found', message: 'Model claude-opus-5-5 is not configured for group free'}}));
      return;
    }
    // 4. 模拟 gpt-6-luna 504 超时 -> 兜底 1 (dot-gpt-6-luna) 对 plus 无权 404 -> 自动跳过 -> 兜底 2 (deepseek-v4-pro) 200 成功
    if (body.model === 'gpt-6-luna') {
      res.writeHead(504, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'upstream gateway timeout'}}));
      return;
    }
    if (body.model === 'dot-gpt-6-luna' && auth === 'Bearer sk-plus-user') {
      res.writeHead(404, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {code: 'model_not_found', message: 'not in plus'}}));
      return;
    }
    if (body.model === 'deepseek-v4-pro') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'cmpl-2', choices: [{message: {role: 'assistant', content: 'FROM_DS_PRO'}}]}));
      return;
    }
    // 5. 同渠道另一模型 hy4-flash 始终正常（验证冷却按模型隔离、绝不影响同渠道其他模型）
    if (body.model === 'hy4-flash') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'cmpl-3', choices: [{message: {role: 'assistant', content: 'HY4_OK'}}]}));
      return;
    }
    // 6. 生图兜底：gpt-image-2 429 -> 跳过无权 -> gemini-3.1-flash-image 200
    if (req.url === '/v1/images/generations' && body.model === 'gpt-image-2') {
      res.writeHead(429, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'usage_limit_reached'}}));
      return;
    }
    if (req.url === '/v1/images/generations' && body.model === 'gemini-3.1-flash-image') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({created: 1700000000, data: [{b64_json: 'AAAA'}]}));
      return;
    }
    res.writeHead(404, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: `unhandled ${body.model}`}}));
  });
  await new Promise(r => mockNewApi.listen(0, '127.0.0.1', r));
  const newApiPort = mockNewApi.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const modelRouter = createModelRouter({
    db,
    relayBase: `http://127.0.0.1:${newApiPort}`,
    now,
    defaultCooldownMs: 30_000,
    maxAttempts: 5,
  });
  // 给测试把 glm-4.5-flash 超时缩短到 200ms 便于秒级测试
  db.prepare('INSERT INTO model_failover_rules (model, timeout_ms, cooldown_ms, fallbacks_json, enabled, updated_at) VALUES (?, ?, ?, ?, 1, ?)')
    .run('glm-4.5-flash', 250, 30_000, JSON.stringify(['glm-5.3-flash']), clock);
  // getRule 下限 2000ms 仅用于管理 API；这里验证直接读库时仍受 clamp，下面用 2000ms？为了测试快，直接覆盖：
  db.prepare('DELETE FROM model_failover_rules').run();
  const fastRouter = createModelRouter({
    db,
    relayBase: `http://127.0.0.1:${newApiPort}`,
    now,
    defaultCooldownMs: 30_000,
    maxAttempts: 5,
  });
  // 为单测写入 2000ms 超时规则（最小合法值）
  fastRouter.saveRule({model: 'glm-4.5-flash', timeoutMs: 2000, cooldownMs: 30_000, fallbacks: ['glm-5.3-flash']});
  fastRouter.saveRule({model: 'gpt-image-2', timeoutMs: 2000, cooldownMs: 30_000, fallbacks: ['dot-gpt-image-2', 'gemini-3.1-flash-image']});

  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: fastRouter, now});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // 1. 流式假 200 卡死 -> 2s 首字超时自动无感切到 glm-5.3-flash
    const r1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free-user', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'glm-4.5-flash', stream: true, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('x-pinkie-requested-model'), 'glm-4.5-flash');
    assert.equal(r1.headers.get('x-pinkie-served-model'), 'glm-5.3-flash');
    assert.equal(r1.headers.get('x-pinkie-failover'), '1');
    const sse1 = await r1.text();
    assert.match(sse1, /FROM_GLM53/);

    // 2. 冷却期间再次调用 glm-4.5-flash -> 0ms 直接跳过卡死主模型直达 glm-5.3-flash（不再等 2s！）
    const hitsBefore = upstreamHits.length;
    const t0 = Date.now();
    const r2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free-user', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'glm-4.5-flash', stream: true, messages: [{role: 'user', content: 'hi again'}]}),
    });
    assert.equal(r2.status, 200);
    assert.ok(Date.now() - t0 < 800, 'cooling model should fail over immediately without waiting 2s');
    assert.equal(upstreamHits[hitsBefore].model, 'glm-5.3-flash');

    // 3. 冷却期间同账号调用其他模型 hy4-flash 丝毫不受影响
    const rHy = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free-user', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rHy.status, 200);
    assert.equal(rHy.headers.get('x-pinkie-failover'), null);
    assert.equal((await rHy.json()).choices[0].message.content, 'HY4_OK');

    // 4. 冷却到期后半开探测恢复主模型 glm-4.5-flash
    hangGlm = false;
    clock += 35_000;
    const rRec = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free-user', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'glm-4.5-flash', stream: true, messages: [{role: 'user', content: 'back?'}]}),
    });
    assert.equal(rRec.status, 200);
    assert.equal(rRec.headers.get('x-pinkie-served-model'), 'glm-4.5-flash');
    assert.equal(rRec.headers.get('x-pinkie-failover'), null);
    assert.match(await rRec.text(), /RECOVERED/);

    // 5. 鉴权红线：免费用户请求无权模型 claude-opus-5-5 -> 原样 404，绝不触发兜底越权！
    const hitsPreAuth = upstreamHits.length;
    const rAuth = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free-user', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'claude-opus-5-5', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rAuth.status, 404);
    assert.equal(upstreamHits.length - hitsPreAuth, 1, 'unauthorized 404 must never trigger fallback');

    // 6. 套餐 A 的主模型 504 -> 兜底 1 对当前套餐无权(404)自动跳过 -> 命中兜底 2 (deepseek-v4-pro)
    const rPlus = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-plus-user', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gpt-6-luna', messages: [{role: 'user', content: 'hello'}]}),
    });
    assert.equal(rPlus.status, 200);
    assert.equal(rPlus.headers.get('x-pinkie-served-model'), 'deepseek-v4-pro');
    assert.equal((await rPlus.json()).choices[0].message.content, 'FROM_DS_PRO');

    // 7. 生图模型 /v1/images/generations：gpt-image-2 429 -> 跳过无权 -> 自动切到 gemini-3.1-flash-image 200 出图
    const rImg = await fetch(`http://127.0.0.1:${port}/v1/images/generations`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-pro-user', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gpt-image-2', prompt: 'a cat'}),
    });
    assert.equal(rImg.status, 200);
    assert.equal(rImg.headers.get('x-pinkie-served-model'), 'gemini-3.1-flash-image');
    assert.equal((await rImg.json()).data[0].b64_json, 'AAAA');

    // 8. 验证 state & resetCooldowns
    const st = fastRouter.listState();
    assert.ok(st.recentFailovers.length >= 3);
    assert.ok(st.custom.some(r => r.model === 'glm-4.5-flash'));
    fastRouter.resetCooldowns();
    assert.equal(fastRouter.listState().cooldowns.length, 0);
  } finally {
    await app.close();
    await new Promise(r => mockNewApi.close(r));
  }
});

test('preset prompts: per-model injection across chat/responses/messages, failover preservation, and per-channel batch sync', async () => {
  const seen = [];
  const mockNewApi = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push({path: req.url, body});
    if (body.model === 'fail-model') {
      res.writeHead(504, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'timeout'}}));
      return;
    }
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({ok: true, model: body.model, echo: body}));
  });
  await new Promise(r => mockNewApi.listen(0, '127.0.0.1', r));
  const newApiPort = mockNewApi.address().port;

  // 构造带真实 setChannel 语义的假 relay，验证线路提示词批量同步、屏蔽全局与恢复跟全局
  const rawChannels = [
    {id: 10, name: 'GPT · 主力', base_url: 'http://10.88.0.1:8317', group: 'pro,max', models: 'gpt-6.2-sol,gpt-6-sol', status: 1, setting: '', param_override: ''},
    {id: 11, name: 'Antigravity · Pro Claude Sonnet', base_url: 'http://10.88.0.1:8317', group: 'pro,max', models: 'claude-sonnet-5-5,gemini-4-carbon', status: 1, setting: '', param_override: ''},
    {id: 12, name: 'Antigravity · Max Claude Opus', base_url: 'http://10.88.0.1:8317', group: 'max', models: 'claude-opus-5-5,gemini-4-neon', status: 1, setting: '', param_override: ''},
    {id: 13, name: '独立测试线', base_url: 'http://example.local', group: 'other', models: 'hy4-flash', status: 1, setting: '{"system_prompt":"后台手写"}', param_override: ''},
  ];
  const fakeRelay = {
    signIn: async () => ({name: 'admin'}),
    rawChannels: async () => rawChannels.map(r => ({...r})),
    channels: async () => rawChannels.map(r => ({id: r.id, name: r.name, plans: r.group.split(','), models: r.models.split(','), enabled: r.status === 1})),
    setChannel: async (id, patch) => {
      const row = rawChannels.find(r => r.id === id);
      if (patch.prompt !== undefined) {
        row.setting = patch.prompt ? JSON.stringify({system_prompt: patch.prompt, system_prompt_override: true}) : '';
      }
      return row;
    },
    members: async () => [],
    usage: async () => [],
    byDay: () => [{requests: 0, tokens: 0, cost: 0}],
    byModel: () => [],
  };

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const modelRouter = createModelRouter({db, relayBase: `http://127.0.0.1:${newApiPort}`, maxAttempts: 3});
  modelRouter.saveRule({model: 'fail-model', timeoutMs: 2000, cooldownMs: 30_000, fallbacks: ['backup-model']});

  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  // 登录管理员拿到 cookie
  const login = await fetch(`http://127.0.0.1:${port}/console/api/session`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'x-pinkie-console': '1'},
    body: JSON.stringify({username: 'admin', password: 'pw'}),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const apiCall = async (method, p, body) => {
    const res = await fetch(`http://127.0.0.1:${port}/console/api/${p}`, {
      method,
      headers: {
        Cookie: cookie,
        ...(method !== 'GET' ? {'x-pinkie-console': '1'} : {}),
        ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return {status: res.status, body: await res.json()};
  };

  try {
    // 1. 开启全局提示词
    const g1 = await apiCall('PUT', 'prompt', {enabled: true, text: '全局默认：请用简体中文。'});
    assert.equal(g1.status, 200);
    assert.equal(g1.body.applied, 3);
    assert.equal(g1.body.channels.find(c => c.id === 11).category, 'Antigravity');
    assert.equal(g1.body.channels.find(c => c.id === 11).source, 'global');
    assert.equal(g1.body.channels.find(c => c.id === 13).source, 'manual');
    assert.equal(JSON.parse(rawChannels[3].setting).system_prompt, '后台手写');

    // 2. 按渠道批量设置（Antigravity 两条线路一起改）
    const c1 = await apiCall('PUT', 'prompt/channels', {ids: [11, 12], text: 'Antigravity 专属提示词'});
    assert.equal(c1.status, 200);
    assert.equal(JSON.parse(rawChannels[1].setting).system_prompt, 'Antigravity 专属提示词');
    assert.equal(JSON.parse(rawChannels[2].setting).system_prompt, 'Antigravity 专属提示词');
    assert.equal(JSON.parse(rawChannels[0].setting).system_prompt, '全局默认：请用简体中文。');
    assert.equal(c1.body.channels.find(c => c.id === 11).source, 'custom');
    assert.equal(c1.body.own, 2);

    // 3. 单独一条线路屏蔽全局提示词（text: ''），即使全局开启也必须清空 New-API setting
    const cOff = await apiCall('PUT', 'prompt/channels', {ids: [10], text: ''});
    assert.equal(cOff.status, 200);
    assert.equal(rawChannels[0].setting, '');
    assert.equal(cOff.body.channels.find(c => c.id === 10).source, 'off');

    // 4. 空格校验拒绝 400
    assert.equal((await apiCall('PUT', 'prompt/channels', {ids: [10], text: '   '})).status, 400);

    // 5. 恢复跟全局（text: null）
    const cBack = await apiCall('PUT', 'prompt/channels', {ids: [10, 11], text: null});
    assert.equal(cBack.status, 200);
    assert.equal(JSON.parse(rawChannels[0].setting).system_prompt, '全局默认：请用简体中文。');
    assert.equal(JSON.parse(rawChannels[1].setting).system_prompt, '全局默认：请用简体中文。');
    assert.equal(JSON.parse(rawChannels[2].setting).system_prompt, 'Antigravity 专属提示词');

    // 6. 添加单个模型提示词（prepend / replace / 带斜杠冒号的模型名 / 故障转移模型）
    const m1 = await apiCall('PUT', 'prompt/model', {model: 'claude-sonnet-5-5', text: '[SONNET-RULE]', mode: 'prepend', enabled: true});
    assert.equal(m1.status, 200);
    assert.equal(m1.body.modelPrompts.length, 1);
    await apiCall('PUT', 'prompt/model', {model: 'gpt-6.2-sol', text: '[GPT-REPLACE]', mode: 'replace', enabled: true});
    await apiCall('PUT', 'prompt/model', {model: 'fail-model', text: '[KEEP-ON-FAILOVER]', mode: 'prepend', enabled: true});
    await apiCall('PUT', 'prompt/model', {model: 'qwen/qwen3:free', text: '[SLASH-MODEL]', mode: 'prepend', enabled: true});
    await apiCall('PUT', 'prompt/model', {model: 'gpt-image-2', text: '[IMG-IGNORED]', mode: 'prepend', enabled: true});

    // 7. 实时校验 /v1/chat/completions（prepend 合并进单个 system 消息，不产生双 system）
    const chatPrepend = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-test', 'Content-Type': 'application/json'},
      body: JSON.stringify({
        model: 'claude-sonnet-5-5',
        messages: [{role: 'system', content: 'CLIENT_SYS'}, {role: 'user', content: 'hi'}],
      }),
    });
    assert.equal(chatPrepend.status, 200);
    assert.equal(chatPrepend.headers.get('x-pinkie-model-prompt'), '1');
    const chatPrependBody = (await chatPrepend.json()).echo;
    assert.equal(chatPrependBody.messages.length, 2);
    assert.equal(chatPrependBody.messages[0].role, 'system');
    assert.equal(chatPrependBody.messages[0].content, '[SONNET-RULE]\n\nCLIENT_SYS');

    // 8. 实时校验 /v1/chat/completions（replace 替换所有 system 与 developer 消息）
    const chatReplace = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-test', 'Content-Type': 'application/json'},
      body: JSON.stringify({
        model: 'gpt-6.2-sol',
        messages: [{role: 'developer', content: 'DEV_SYS'}, {role: 'system', content: 'OLD_SYS'}, {role: 'user', content: 'go'}],
      }),
    });
    assert.equal(chatReplace.status, 200);
    assert.equal(chatReplace.headers.get('x-pinkie-model-prompt'), '1');
    const chatReplaceBody = (await chatReplace.json()).echo;
    assert.deepEqual(chatReplaceBody.messages, [{role: 'system', content: '[GPT-REPLACE]'}, {role: 'user', content: 'go'}]);

    // 9. 实时校验 /v1/responses（prepend + replace）
    const respPre = await fetch(`http://127.0.0.1:${port}/v1/responses`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-test', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'claude-sonnet-5-5', instructions: 'USER_INST', input: 'hi'}),
    });
    assert.equal(respPre.headers.get('x-pinkie-model-prompt'), '1');
    assert.equal((await respPre.json()).echo.instructions, '[SONNET-RULE]\n\nUSER_INST');

    const respRep = await fetch(`http://127.0.0.1:${port}/v1/responses`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-test', 'Content-Type': 'application/json'},
      body: JSON.stringify({
        model: 'gpt-6.2-sol',
        instructions: 'OLD_INST',
        input: [{role: 'system', content: 'DROP_ME'}, {role: 'user', content: 'keep'}],
      }),
    });
    const respRepBody = (await respRep.json()).echo;
    assert.equal(respRepBody.instructions, '[GPT-REPLACE]');
    assert.deepEqual(respRepBody.input, [{role: 'user', content: 'keep'}]);

    // 10. 实时校验 /v1/messages（字符串 system + 数组 system）
    const msgArr = await fetch(`http://127.0.0.1:${port}/v1/messages`, {
      method: 'POST',
      headers: {'x-api-key': 'sk-test', 'Content-Type': 'application/json'},
      body: JSON.stringify({
        model: 'claude-sonnet-5-5',
        system: [{type: 'text', text: 'CLAUDE_EXISTING'}],
        messages: [{role: 'user', content: 'hello'}],
      }),
    });
    assert.equal(msgArr.headers.get('x-pinkie-model-prompt'), '1');
    assert.deepEqual((await msgArr.json()).echo.system, [
      {type: 'text', text: '[SONNET-RULE]'},
      {type: 'text', text: 'CLAUDE_EXISTING'},
    ]);

    // 11. 故障转移保留原请求模型提示词
    const fo = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-test', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'fail-model', messages: [{role: 'user', content: 'ping'}]}),
    });
    assert.equal(fo.status, 200);
    assert.equal(fo.headers.get('x-pinkie-served-model'), 'backup-model');
    assert.equal(fo.headers.get('x-pinkie-model-prompt'), '1');
    assert.equal((await fo.json()).echo.messages[0].content, '[KEEP-ON-FAILOVER]');

    // 12. 生图接口绝不注入模型提示词
    const img = await fetch(`http://127.0.0.1:${port}/v1/images/generations`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-test', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gpt-image-2', prompt: 'draw a pinkie'}),
    });
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('x-pinkie-model-prompt'), null);

    // 13. 停用单模型提示词后不再注入
    await apiCall('PUT', 'prompt/model', {model: 'claude-sonnet-5-5', text: '[SONNET-RULE]', mode: 'prepend', enabled: false});
    const chatOff = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-test', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'claude-sonnet-5-5', messages: [{role: 'user', content: 'plain'}]}),
    });
    assert.equal(chatOff.headers.get('x-pinkie-model-prompt'), null);
    assert.deepEqual((await chatOff.json()).echo.messages, [{role: 'user', content: 'plain'}]);

    // 14. 含 `/` 与 `:` 的模型名可正常通过 POST prompt/model/delete 删除
    const delSlash = await apiCall('POST', 'prompt/model/delete', {model: 'qwen/qwen3:free'});
    assert.equal(delSlash.status, 200);
    assert.ok(!delSlash.body.modelPrompts.some(m => m.model === 'qwen/qwen3:free'));
    const delPath = await apiCall('DELETE', 'prompt/model/gpt-6.2-sol');
    assert.equal(delPath.status, 200);
    assert.ok(!delPath.body.modelPrompts.some(m => m.model === 'gpt-6.2-sol'));
  } finally {
    await app.close();
    await new Promise(r => mockNewApi.close(r));
  }
});

test('model-router: free-first universal safety net, upstream 401/404/fake-200 degradation, and non-counting tier skips', async () => {
  // 1. 任意文本模型默认链末端必须包含全档免费保底网，生图收敛到 flux，视频绝不降级成文本
  const opusChain = defaultFallbacksForModel('claude-opus-5-5');
  for (const freeModel of UNIVERSAL_CHAT_SAFETY_NET) assert.ok(opusChain.includes(freeModel), `missing ${freeModel}`);
  const imgChain = defaultFallbacksForModel('gpt-image-2', true);
  for (const imgFb of UNIVERSAL_IMAGE_SAFETY_NET) assert.ok(imgChain.includes(imgFb), `missing ${imgFb}`);
  const vidChain = defaultFallbacksForModel('flow-veo-3.1-fast');
  assert.ok(vidChain.length > 0 && vidChain.every(m => /video|veo/i.test(m)));

  const hits = [];
  const mockNewApi = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const auth = String(req.headers.authorization || '');
    hits.push({model: body.model, auth});

    // 用户令牌无效 -> New-API 401 new_api_error（绝不降级）
    if (auth === 'Bearer sk-bad-key') {
      res.writeHead(401, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {code: '', message: 'Invalid token (request id: 123)', type: 'new_api_error'}}));
      return;
    }
    // 免费用户请求 Max 模型 -> New-API 403 new_api_error（绝不越权降级）
    if (auth === 'Bearer sk-free' && ['claude-opus-5-5', 'dot-gpt-6.3-astra', 'gemini-4-neon', 'claude-sonnet-5-5'].includes(body.model)) {
      res.writeHead(403, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {code: '', message: 'No permission to access group free', type: 'new_api_error'}}));
      return;
    }
    // 上游账号登录过期 401（如 AWS Quick）-> 必须自动降级
    if (body.model === 'aws-smart') {
      res.writeHead(401, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'Amazon Quick refused the sign-in; sign in again (HTTP 400 from oidc.us-east-1.amazonaws.com: invalid_grant)', type: 'invalid_request_error'}}));
      return;
    }
    // 上游免费模型下线 404（如 zrouter）-> 必须自动降级
    if (body.model === 'subq-savant-1.4') {
      res.writeHead(404, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: "The free model 'subq-savant-1.4:free' has ended.", type: 'not_found_error', code: 'model_not_found'}}));
      return;
    }
    // 第三方免费中转假 200 JSON 报错 -> 必须自动降级
    if (body.model === 'fake200-model') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'Free requests are at capacity right now'}}));
      return;
    }
    // 兜底链路里夹着 3 个无权 403 候选后到达免费保底 hy4-flash
    if (body.model === 'primary-503') {
      res.writeHead(503, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: '没有可用的账号。', type: 'upstream_error'}}));
      return;
    }
    if (body.model === 'claude-sonnet-5-5' || body.model === 'hy4-flash') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'ok', choices: [{message: {role: 'assistant', content: `SERVED:${body.model}`}}]}));
      return;
    }
    res.writeHead(404, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: `not configured for group: ${body.model}`}}));
  });
  await new Promise(r => mockNewApi.listen(0, '127.0.0.1', r));
  const newApiPort = mockNewApi.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  // 故意把 maxAttempts 设成 2，验证跳过 3 个无权 403 兜底不会耗尽重试额度
  const modelRouter = createModelRouter({db, relayBase: `http://127.0.0.1:${newApiPort}`, maxAttempts: 2});
  modelRouter.saveRule({
    model: 'primary-503',
    timeoutMs: 3000,
    cooldownMs: 30_000,
    fallbacks: ['claude-opus-5-5', 'dot-gpt-6.3-astra', 'gemini-4-neon', 'hy4-flash'],
  });
  modelRouter.saveRule({
    model: 'fake200-model',
    timeoutMs: 3000,
    cooldownMs: 30_000,
    fallbacks: ['hy4-flash'],
  });

  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // A. 用户无效令牌 401 -> 立刻停止，只打 1 次上游
    const h0 = hits.length;
    const rBad = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST', headers: {Authorization: 'Bearer sk-bad-key', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rBad.status, 401);
    assert.equal(hits.length - h0, 1);

    // B. 免费用户越权调 Max 模型 403 -> 立刻停止，绝不越权兜底
    const h1 = hits.length;
    const rDeny = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST', headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'claude-opus-5-5', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rDeny.status, 403);
    assert.equal(hits.length - h1, 1);

    // C. 上游 401（AWS Quick 登录过期）-> 先跳过当前 mock 无权的免费/Web/Dot 候选，自动降级到 claude-sonnet-5-5 返回 200
    const rAws = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST', headers: {Authorization: 'Bearer sk-dev', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'aws-smart', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rAws.status, 200);
    assert.equal(rAws.headers.get('x-pinkie-served-model'), 'claude-sonnet-5-5');
    assert.equal(rAws.headers.get('x-pinkie-degraded-chain'), 'aws-smart->qwen4-max->glm-5.4->deepseek-v4-pro->gemini-web-helium->dot-gpt-6.2-sol->claude-sonnet-5-5');

    // D. 上游 404（zrouter 免费模型下线）-> 自动降级到 hy4-flash 返回 200
    const rZr = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST', headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'subq-savant-1.4', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rZr.status, 200);
    assert.equal(rZr.headers.get('x-pinkie-served-model'), 'hy4-flash');

    // E. 非流式假 200 JSON 报错 -> 自动降级到 hy4-flash 返回 200
    const rFake = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST', headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'fake200-model', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rFake.status, 200);
    assert.equal(rFake.headers.get('x-pinkie-served-model'), 'hy4-flash');

    // F. 跳过 3 个无权 403 候选不计入 maxAttempts=2，依然命中最终免费保底 hy4-flash
    const rSkip = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST', headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'primary-503', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rSkip.status, 200);
    assert.equal(rSkip.headers.get('x-pinkie-served-model'), 'hy4-flash');
    assert.equal(rSkip.headers.get('x-pinkie-degraded-chain'), 'primary-503->claude-opus-5-5->dot-gpt-6.3-astra->gemini-4-neon->hy4-flash');
  } finally {
    await app.close();
    await new Promise(r => mockNewApi.close(r));
  }
});

test('model-router: free/web/dot before subscription GPT priority, generous timeouts, and SSE keepalive heartbeat', async () => {
  // 1. 充裕超时档位（保留思考开启）：轻量 90s / 中档 120s / 旗舰与长思考 180s / 生图与视频 240s
  assert.equal(defaultTimeoutForModel('hy4-flash'), 90_000);
  assert.equal(defaultTimeoutForModel('gpt-6-luna'), 120_000);
  assert.equal(defaultTimeoutForModel('gpt-6.3-astra'), 180_000);
  assert.equal(defaultTimeoutForModel('dot-gpt-6.3-astra'), 180_000);
  assert.equal(defaultTimeoutForModel('claude-opus-5-5'), 180_000);
  assert.equal(defaultTimeoutForModel('gemini-4-neon'), 180_000);
  assert.equal(defaultTimeoutForModel('gemini-helium'), 180_000);
  assert.equal(defaultTimeoutForModel('gemini-web-neon'), 95_000);
  assert.equal(defaultTimeoutForModel('gemini-web-helium'), 95_000);
  assert.equal(defaultTimeoutForModel('gpt-image-2', true), 240_000);
  assert.equal(defaultTimeoutForModel('flow-veo-3.1-fast'), 240_000);

  // 2. 全模型严格执行「免费旗舰 → 订阅账号（Dot/Web/Claude） → 订阅 GPT 会员号垫底 → 轻量免费」
  const gpt63 = defaultFallbacksForModel('gpt-6.3-astra');
  assert.equal(gpt63[0], 'qwen4-max');
  assert.ok(gpt63.indexOf('qwen4-max') < gpt63.indexOf('dot-gpt-6.3-astra'));
  assert.ok(gpt63.indexOf('dot-gpt-6.3-astra') < gpt63.indexOf('claude-opus-5-5'));
  const gpt62 = defaultFallbacksForModel('gpt-6.2-sol');
  assert.equal(gpt62[0], 'qwen4-max');
  assert.ok(gpt62.indexOf('dot-gpt-6.2-sol') < gpt62.indexOf('gpt-6.1-terra'));
  assert.ok(gpt62.indexOf('qwen4-max') < gpt62.indexOf('gpt-6.1-terra'));
  assert.ok(gpt62.indexOf('gemini-web-helium') < gpt62.indexOf('gpt-6-sol'));
  const gemNeon = defaultFallbacksForModel('gemini-4-neon');
  assert.equal(gemNeon[0], 'qwen4-max');
  assert.ok(gemNeon.indexOf('gemini-web-helium') > 0 && gemNeon.indexOf('gemini-web-helium') < gemNeon.indexOf('gpt-6.3-astra'));
  assert.ok(gemNeon.indexOf('qwen4-max') < gemNeon.indexOf('gpt-6.3-astra'));
  assert.ok(gemNeon.indexOf('claude-opus-5-5') < gemNeon.indexOf('gpt-6.3-astra'));
  const gemWebNeon = defaultFallbacksForModel('gemini-web-neon');
  assert.equal(gemWebNeon[0], 'gemini-4-neon');
  assert.ok(gemWebNeon.indexOf('qwen4-max') < gemWebNeon.indexOf('flash'));
  const opus = defaultFallbacksForModel('claude-opus-5-5');
  assert.ok(opus.indexOf('qwen4-max') < opus.indexOf('gpt-6.3-astra'));
  assert.ok(opus.indexOf('dot-gpt-6.3-astra') < opus.indexOf('gpt-6.3-astra'));

  // 3. 长思考静默期发送 SSE 心跳注释 `: ping\n\n` 防止代理中途断开
  const slowUpstream = http.createServer(async (req, res) => {
    for await (const _ of req) {}
    res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
    res.write('data: {"choices":[{"delta":{"content":"PART1"}}]}\n\n');
    await new Promise(r => setTimeout(r, 140));
    res.write('data: {"choices":[{"delta":{"content":"PART2"}}]}\n\n');
    res.end('data: [DONE]\n\n');
  });
  await new Promise(r => slowUpstream.listen(0, '127.0.0.1', r));
  const upPort = slowUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const modelRouter = createModelRouter({
    db,
    relayBase: `http://127.0.0.1:${upPort}`,
    keepaliveMs: 40,
    idleStreamTimeoutMs: 5000,
  });
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-dev', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gpt-6.3-astra', stream: true, messages: [{role: 'user', content: 'think'}]}),
    });
    assert.equal(resp.status, 200);
    const body = await resp.text();
    assert.match(body, /: ping\n\n/);
    assert.match(body, /PART1/);
    assert.match(body, /PART2/);
    // 自定义超时上限支持到 600s
    const rule = modelRouter.saveRule({model: 'gpt-6.3-astra', timeoutMs: 300_000, cooldownMs: 60_000, fallbacks: ['dot-gpt-6.3-astra']});
    assert.equal(rule.timeoutMs, 300_000);
  } finally {
    await app.close();
    await new Promise(r => slowUpstream.close(r));
  }
});

test('model-router: phone/daily lightweight chain stays strictly lightweight-only and serves as universal safety net', async () => {
  // 1. 通用保底网与轻量级日常链完全同源，且绝不含重型/付费旗舰模型
  assert.deepEqual(UNIVERSAL_CHAT_SAFETY_NET, LIGHTWEIGHT_SAFETY_CHAIN);
  assert.equal(LIGHTWEIGHT_SAFETY_CHAIN[0], 'hy4-flash');
  assert.equal(LIGHTWEIGHT_SAFETY_CHAIN[1], 'deepseek-v4-flash');
  const heavyRe = /claude-|opus|sonnet|gpt-6|gpt-5\.|qwen4-max|deepseek-v4-pro|gemini-4-|gemini-3\.8|dot-|cue-|muse-|hark-|aws-smart|397b/i;
  for (const m of LIGHTWEIGHT_SAFETY_CHAIN) {
    assert.ok(isLightweightModel(m), `expected ${m} to be lightweight`);
    assert.ok(!heavyRe.test(m), `heavy model ${m} must never enter LIGHTWEIGHT_SAFETY_CHAIN`);
    const fbs = defaultFallbacksForModel(m);
    assert.ok(fbs.length >= 10, `expected deep multi-provider lightweight chain for ${m}`);
    for (const fb of fbs) {
      assert.ok(isLightweightModel(fb), `lightweight model ${m} must never fall back to non-lightweight ${fb}`);
      assert.ok(!heavyRe.test(fb), `lightweight model ${m} leaked heavy fallback ${fb}`);
    }
  }

  // 2. hy4-flash 与 phone-default 别名：主模型 503 时自动无感切到下一个轻量免费快模 deepseek-v4-flash
  const seen = [];
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push(body.model);
    if (body.model === 'hy4-flash') {
      res.writeHead(503, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'hy4 upstream busy'}}));
      return;
    }
    if (body.model === 'deepseek-v4-flash') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'cmpl-light', choices: [{message: {role: 'assistant', content: 'LIGHT_OK'}}]}));
      return;
    }
    res.writeHead(502, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'unexpected'}}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({db, relayBase: `http://127.0.0.1:${upPort}`});
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  try {
    const r1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-phone', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('x-pinkie-served-model'), 'deepseek-v4-flash');
    assert.equal(r1.headers.get('x-pinkie-failover'), '1');
    assert.equal((await r1.json()).choices[0].message.content, 'LIGHT_OK');

    // 虚拟别名 phone-default 在 hy4-flash 冷却期直接命中健康轻量备模 deepseek-v4-flash
    const before = seen.length;
    const r2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-phone', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'phone-default', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('x-pinkie-served-model'), 'deepseek-v4-flash');
    assert.equal(seen[before], 'deepseek-v4-flash');
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router: pinkie-fast-light dynamically routes to fastest healthy lightweight model in user tier', async () => {
  const seen = [];
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push(body.model);
    if (body.model === 'kimi-k3.2-flash') {
      if (req.headers.authorization === 'Bearer sk-tier-b') {
        res.writeHead(403, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'model not configured for group free'}}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'c-fast', model: 'kimi-k3.2-flash', choices: [{message: {role: 'assistant', content: 'FAST_KIMI'}}]}));
      return;
    }
    if (body.model === 'hy4-flash') {
      await new Promise(r => setTimeout(r, 80));
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'c-slow', model: 'hy4-flash', choices: [{message: {role: 'assistant', content: 'SLOW_HY4'}}]}));
      return;
    }
    if (body.model === 'deepseek-v4-flash') {
      res.writeHead(403, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'model not configured for group free'}}));
      return;
    }
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({id: 'c-other', model: body.model, choices: [{message: {role: 'assistant', content: 'OTHER_OK'}}]}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upstreamPort = mockUpstream.address().port;

  let clock = 100_000;
  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({
    db,
    relayBase: `http://127.0.0.1:${upstreamPort}`,
    now: () => clock,
    log: () => {},
  });
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  try {
    // 1) Measure kimi-k3.2-flash as very fast (~10ms) and hy4-flash as slow (~3400ms).
    const origNow = clock;
    await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-tier-a', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'kimi-k3.2-flash', messages: [{role: 'user', content: 'ping'}]}),
    });
    const slowPromise = fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-tier-a', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', messages: [{role: 'user', content: 'ping'}]}),
    });
    await new Promise(r => setTimeout(r, 25));
    clock = origNow + 3400;
    await slowPromise;

    // 2) pinkie-fast-light must jump straight to kimi-k3.2-flash (fastest measured in pool), NOT static hy4-flash!
    const before = seen.length;
    const fastRes = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-tier-a', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'pinkie-fast-light', messages: [{role: 'user', content: 'format'}]}),
    });
    assert.equal(fastRes.status, 200);
    assert.equal(fastRes.headers.get('x-pinkie-served-model'), 'kimi-k3.2-flash');
    assert.equal(seen[before], 'kimi-k3.2-flash');
    assert.equal((await fastRes.json()).choices[0].message.content, 'FAST_KIMI');

    // 3) For another user's package where kimi-k3.2-flash is 403 tier-denied, pinkie-fast-light falls through
    //    to the next fastest allowed model AND caches tierDenied so the next call skips kimi-k3.2-flash in 0ms!
    const resB1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-tier-b', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'pinkie-fast-light', messages: [{role: 'user', content: 'format'}]}),
    });
    assert.equal(resB1.status, 200);
    assert.notEqual(resB1.headers.get('x-pinkie-served-model'), 'kimi-k3.2-flash');
    assert.notEqual(resB1.headers.get('x-pinkie-served-model'), 'hy4-flash');

    const beforeB2 = seen.length;
    const resB2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-tier-b', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'pinkie-fast-light', messages: [{role: 'user', content: 'format again'}]}),
    });
    assert.equal(resB2.status, 200);
    assert.notEqual(seen[beforeB2], 'kimi-k3.2-flash');
    assert.notEqual(seen[beforeB2], 'hy4-flash');
  } finally {
    await app.close();
    mockUpstream.closeAllConnections();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router: role-only SSE failover, thinking preservation, primary reconnect, and res.on(close) abort', async () => {
  let upstreamAborted = false;
  let hy4Mode = 'role-empty';
  let transientHits = 0;

  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));

    if (body.model === 'hy4-flash') {
      if (hy4Mode === 'role-empty') {
        res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
        res.write('data: {"choices":[{"index":0,"delta":{"role":"assistant"}}]}\n\n');
        res.end('data: [DONE]\n\n');
        return;
      }
      if (hy4Mode === 'thinking-ok') {
        res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
        res.write('data: {"choices":[{"index":0,"delta":{"role":"assistant"}}]}\n\n');
        res.write('data: {"choices":[{"index":0,"delta":{"reasoning_content":"先思考一下"}}]}\n\n');
        res.write('data: {"choices":[{"index":0,"delta":{"content":"最终回答"}}]}\n\n');
        res.end('data: [DONE]\n\n');
        return;
      }
      if (hy4Mode === 'slow-abort') {
        res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
        res.write('data: {"choices":[{"index":0,"delta":{"reasoning_content":"开始思考"}}]}\n\n');
        res.on('close', () => { if (!res.writableEnded) { upstreamAborted = true; res.end(); } });
        return;
      }
      if (hy4Mode === 'transient-once') {
        transientHits++;
        if (transientHits === 1) {
          req.socket.destroy();
          return;
        }
        res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
        res.end('data: {"choices":[{"index":0,"delta":{"content":"RECONNECTED_OK"}}]}\n\ndata: [DONE]\n\n');
        return;
      }
    }
    if (body.model === 'deepseek-v4-flash') {
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
      res.end('data: {"choices":[{"index":0,"delta":{"content":"FALLBACK_DS"}}]}\n\ndata: [DONE]\n\n');
      return;
    }
    res.writeHead(502, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'unexpected'}}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const logs = [];
  const router = createModelRouter({
    db,
    relayBase: `http://127.0.0.1:${upPort}`,
    primaryReconnectDelayMs: 20,
    keepaliveMs: 1000,
    log: msg => logs.push(msg),
  });
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // 1. 仅返回 role 帧后空结束 -> 绝不吐空 200，自动无缝降级到 deepseek-v4-flash
    const rEmpty = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-phone-1', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', stream: true, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rEmpty.status, 200);
    assert.equal(rEmpty.headers.get('x-pinkie-served-model'), 'deepseek-v4-flash');
    assert.equal(rEmpty.headers.get('x-pinkie-failover'), '1');
    assert.match(await rEmpty.text(), /FALLBACK_DS/);
    assert.ok(logs.some(l => l.includes('failover hy4-flash -> deepseek-v4-flash')));

    // 2. 完整保留思考流：role 帧后收到 reasoning_content 即提交 200，思考与正文原样透传
    router.resetCooldowns();
    hy4Mode = 'thinking-ok';
    const rThink = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-phone-1', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', stream: true, messages: [{role: 'user', content: 'think'}]}),
    });
    assert.equal(rThink.status, 200);
    assert.equal(rThink.headers.get('x-pinkie-served-model'), 'hy4-flash');
    assert.equal(rThink.headers.get('x-pinkie-failover'), null);
    const thinkBody = await rThink.text();
    assert.match(thinkBody, /先思考一下/);
    assert.match(thinkBody, /最终回答/);

    // 3. 主模型遇瞬时连接断开 -> 自动短退避重连 1 次并直接成功，无需降级
    hy4Mode = 'transient-once';
    const rReconn = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-phone-1', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', stream: true, messages: [{role: 'user', content: 'retry'}]}),
    });
    assert.equal(rReconn.status, 200);
    assert.equal(rReconn.headers.get('x-pinkie-served-model'), 'hy4-flash');
    assert.equal(rReconn.headers.get('x-pinkie-failover'), null);
    assert.equal(transientHits, 2);
    assert.match(await rReconn.text(), /RECONNECTED_OK/);
    assert.ok(logs.some(l => l.includes('reconnect hy4-flash')));

    // 4. 客户端流式中途断连 -> res.on('close') 触发上游 abort（修复原 req.on('close') 失效 bug）
    hy4Mode = 'slow-abort';
    const abortCtl = new AbortController();
    const rAbort = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-phone-1', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', stream: true, messages: [{role: 'user', content: 'cancel'}]}),
      signal: abortCtl.signal,
    });
    assert.equal(rAbort.status, 200);
    const reader = rAbort.body.getReader();
    await reader.read(); // 读到首包后主动断开客户端
    abortCtl.abort();
    await new Promise(r => setTimeout(r, 150));
    assert.equal(upstreamAborted, true, 'upstream request should abort promptly when client disconnects mid-SSE');
    assert.ok(logs.some(l => l.includes('stream_abort') && l.includes('client_abort')));
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router: GET /v1/models enriches Gemini Web and all major models with true max context windows and auto-upgrades desktop model-sync', async () => {
  const rawModels = [
    {id: 'gemini-web-neon', object: 'model', owned_by: 'google'},
    {id: 'gemini-web-helium', object: 'model', owned_by: 'google'},
    {id: 'gemini-web-hydrogen', object: 'model', owned_by: 'google'},
    {id: 'gemini-web-argon', object: 'model', owned_by: 'google'},
    {id: 'gemini-4-neon', object: 'model', owned_by: 'google'},
    {id: 'claude-opus-5-5', object: 'model', owned_by: 'anthropic'},
    {id: 'gpt-6.3-astra', object: 'model', owned_by: 'openai'},
    {id: 'dot-gpt-6.3-astra', object: 'model', owned_by: 'openai'},
    {id: 'gpt-6.2-sol', object: 'model', owned_by: 'openai'},
    {id: 'qwen4-max', object: 'model', owned_by: 'qwen'},
    {id: 'deepseek-v4-pro', object: 'model', owned_by: 'deepseek'},
    {id: 'hy4-flash', object: 'model', owned_by: 'tencent'},
    {id: 'minimax-m3', object: 'model', owned_by: 'minimax'},
    {id: 'codex-auto-review', object: 'model', owned_by: 'openai'},
    {id: 'doubao-xiaodou', object: 'model', owned_by: 'bytedance'},
    {id: 'nemotron-3-nano-30b', object: 'model', owned_by: 'nvidia'},
    {id: 'nemotron-3.5-lightning', object: 'model', owned_by: 'nvidia'},
    {id: 'nemotron-3.5-super-vl', object: 'model', owned_by: 'nvidia'},
    {id: 'spark-x2.6', object: 'model', owned_by: 'iflytek'},
    {id: 'mimo-v2.6-flash', object: 'model', owned_by: 'xiaomi'},
    {id: 'kimi-k2.8-preview', object: 'model', owned_by: 'moonshot'},
    {id: 'muse-spark', object: 'model', owned_by: 'meta'},
    {id: 'intellect-4', object: 'model', owned_by: 'prime-intellect'},
    {id: 'particle-1', object: 'model', owned_by: 'particle'},
    {id: 'beam-contributor', object: 'model', owned_by: 'reflection'},
    {id: 'scaledown-toolcall', object: 'model', owned_by: 'scaledown'},
    {id: 'omni-best-free', object: 'model', owned_by: 'omniroute'},
    {id: 'solar-mini-4.5', object: 'model', owned_by: 'upstage'},
    {id: 'plugsky-lite', object: 'model', owned_by: 'plugsky'},
    {id: 'qwen3.8-flash-next', object: 'model', owned_by: 'qwen'},
    {id: 'qwen3-coder-plus', object: 'model', owned_by: 'qwen'},
    {id: 'minimax-m3.1-flash', object: 'model', owned_by: 'minimax'},
    {id: 'subq-savant-1.5', object: 'model', owned_by: 'nararouter'},
    {id: 'mistral-medium', object: 'model', owned_by: 'mistral'},
    {id: 'glm-5.3-flash-lite', object: 'model', owned_by: 'zhipu'},
    {id: 'muse-ember-1.1', object: 'model', owned_by: 'inferdex'},
    {id: 'deepseek-v4.1-flash-batch', object: 'model', owned_by: 'deepseek'},
    {id: 'deepseek-v4-flash-0731', object: 'model', owned_by: 'deepseek'},
    {id: 'auto-lite', object: 'model', owned_by: 'anonrouter'},
    {id: 'qwen3-32b', object: 'model', owned_by: 'qwen'},
    {id: '豆包', object: 'model', owned_by: 'openai'},
    {id: 'agent_brain', object: 'model', owned_by: 'openai'},
    {id: 'tiny-unlisted-model', object: 'model', owned_by: 'other'},
    {id: '@cf/zai-org/glm-4.7-flash', object: 'model', owned_by: 'cloudflare'},
    {id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', object: 'model', owned_by: 'cloudflare'},
    {id: 'gemini-nano-banana-3', object: 'model', owned_by: 'google'},
    {id: 'gpt-image-2', object: 'model', owned_by: 'openai'},
  ];

  const mockNewApi = http.createServer((req, res) => {
    if (req.url === '/v1/models' && req.method === 'GET') {
      if (req.headers.authorization !== 'Bearer sk-valid') {
        res.writeHead(401, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'Invalid token', type: 'new_api_error'}}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({object: 'list', data: rawModels}));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise(r => mockNewApi.listen(0, '127.0.0.1', r));
  const upPort = mockNewApi.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({db, relayBase: `http://127.0.0.1:${upPort}`});
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // 1. 无效令牌原样透传 401
    const unauth = await fetch(`http://127.0.0.1:${port}/v1/models`, {headers: {Authorization: 'Bearer sk-bad'}});
    assert.equal(unauth.status, 401);

    // 2. 合法令牌返回已补齐真实最大上下文与输出上限的模型列表
    const resp = await fetch(`http://127.0.0.1:${port}/v1/models`, {headers: {Authorization: 'Bearer sk-valid'}});
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get('x-pinkie-models-enriched'), '1');
    const json = await resp.json();
    const byId = Object.fromEntries(json.data.map(m => [m.id, m]));
    for (const id of ['gemini-web-neon', 'gemini-web-helium', 'gemini-web-hydrogen', 'gemini-web-argon', 'gemini-4-neon', 'claude-opus-5-5', 'qwen4-max', 'deepseek-v4-pro', 'hy4-flash']) {
      assert.equal(byId[id].context_window, 1_000_000, `${id} context_window`);
      assert.equal(byId[id].context_length, 1_000_000, `${id} context_length`);
      assert.ok(byId[id].max_output_tokens >= 64_000, `${id} max_output_tokens`);
      assert.deepEqual(byId[id].input_modalities, ['text', 'image']);
    }
    assert.equal(byId['gpt-6.3-astra'].context_window, 272_000);
    assert.equal(byId['dot-gpt-6.3-astra'].context_window, 272_000);
    assert.equal(byId['gpt-6.2-sol'].context_window, 500_000);
    assert.equal(byId['minimax-m3'].context_window, 512_000);
    assert.equal(byId['codex-auto-review'].context_window, 272_000);
    assert.equal(byId['doubao-xiaodou'].context_window, 256_000);
    assert.equal(byId['nemotron-3-nano-30b'].context_window, 262_144);
    for (const id of ['spark-x2.6', 'mimo-v2.6-flash', 'kimi-k2.8-preview', 'muse-spark', 'nemotron-3.5-lightning', 'nemotron-3.5-super-vl', 'intellect-4', 'particle-1', 'beam-contributor', 'scaledown-toolcall', 'omni-best-free']) {
      assert.equal(byId[id].context_window, 1_000_000, `${id} should advertise true 1M context window`);
    }
    assert.equal(byId['solar-mini-4.5'].context_window, 524_288);
    assert.equal(byId['plugsky-lite'].context_window, 262_144);
    assert.equal(byId['qwen3.8-flash-next'].context_window, 262_144);
    assert.equal(byId['qwen3-coder-plus'].context_window, 1_000_000);
    assert.equal(byId['minimax-m3.1-flash'].context_window, 1_000_000);
    assert.equal(byId['subq-savant-1.5'].context_window, 4_000_000);
    assert.equal(byId['mistral-medium'].context_window, 256_000);
    assert.equal(byId['glm-5.3-flash-lite'].context_window, 256_000);
    assert.equal(byId['muse-ember-1.1'].context_window, 1_000_000);
    assert.equal(byId['deepseek-v4.1-flash-batch'].context_window, 200_000);
    assert.equal(byId['deepseek-v4-flash-0731'].context_window, 262_144);
    assert.equal(byId['auto-lite'].context_window, 65_536);
    assert.equal(byId['qwen3-32b'].context_window, 20_000);
    for (const id of ['豆包', 'agent_brain', 'tiny-unlisted-model']) {
      assert.deepEqual(byId[id].input_modalities, ['text', 'image'], `${id} must default to vision support`);
    }
    assert.equal(byId['@cf/zai-org/glm-4.7-flash'].context_window, 131_072);
    assert.equal(byId['@cf/meta/llama-3.3-70b-instruct-fp8-fast'].context_window, 24_000);
    assert.equal(byId['gemini-nano-banana-3'].context_window, undefined, 'banana image model must not get chat context window');
    assert.equal(byId['gpt-image-2'].context_window, undefined, 'media model is not given a fake chat context window');

    // 3. 端到端验证：已安装桌面客户端（此前卡在 128000）走 model-sync 轮询 /v1/models 后自动升级为 1M / 200K
    const cfg = {
      models: {
        providers: {
          official: {
            baseUrl: `http://127.0.0.1:${port}/v1`,
            apiKey: 'sk-valid',
            models: [
              {id: 'gemini-web-neon', name: 'Gemini Web Neon', reasoning: true, input: ['text', 'image'], contextWindow: 128000, contextTokens: 128000},
              {id: 'gemini-web-helium', name: 'Gemini Web Helium', reasoning: true, input: ['text', 'image'], contextWindow: 128000, contextTokens: 128000},
              {id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', reasoning: true, input: ['text', 'image'], contextWindow: 128000, contextTokens: 128000},
              {id: 'claude-opus-5-5', name: 'Claude Opus 5.5', reasoning: true, input: ['text', 'image'], contextWindow: 128000, contextTokens: 128000},
              {id: '@cf/zai-org/glm-4.7-flash', name: 'GLM 4.7 Flash', reasoning: true, input: ['text', 'image'], contextWindow: 128000, contextTokens: 128000},
            ],
          },
        },
      },
    };
    const sync = createModelSynchronizer({
      runtime: {config: {current: () => cfg, async mutateConfigFile({mutate}) { mutate(cfg); }}},
    });
    const result = await sync.sync({force: true});
    assert.equal(result.contextUpdated, 5);
    for (const id of ['gemini-web-neon', 'gemini-web-helium', 'claude-opus-5-5']) {
      const m = cfg.models.providers.official.models.find(x => x.id === id);
      assert.equal(m.contextWindow, 1_000_000, `model-sync should upgrade ${id} to 1M`);
      assert.equal(m.contextTokens, 1_000_000);
    }
    assert.equal(cfg.models.providers.official.models.find(x => x.id === 'gpt-6.3-astra').contextWindow, 272_000);
    assert.equal(cfg.models.providers.official.models.find(x => x.id === '@cf/zai-org/glm-4.7-flash').contextWindow, 131_072);
  } finally {
    await app.close();
    await new Promise(r => mockNewApi.close(r));
  }
});

test('model-router: Gemini Web canned Google error returned as HTTP 200 triggers seamless failover (JSON & SSE)', async () => {
  const seen = [];
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push({model: body.model, stream: Boolean(body.stream)});

    if (body.model === 'gemini-web-neon') {
      if (body.stream) {
        res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
        res.write('data: {"choices":[{"index":0,"delta":{"role":"assistant"}}]}\n\n');
        res.write('data: {"choices":[{"index":0,"delta":{"content":"I encountered an error doing what you asked. Could you try again?"}}]}\n\n');
        res.end('data: [DONE]\n\n');
      } else {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({
          id: 'chatcmpl-canned',
          choices: [{index: 0, message: {role: 'assistant', content: 'I encountered an error doing what you asked. Could you try again?'}}],
        }));
      }
      return;
    }
    if (body.model === 'gemini-4-neon') {
      if (body.stream) {
        res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
        res.write('data: {"choices":[{"index":0,"delta":{"content":"REAL_GEMINI4_SSE"}}]}\n\n');
        res.end('data: [DONE]\n\n');
      } else {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({id: 'chatcmpl-ok', choices: [{message: {role: 'assistant', content: 'REAL_GEMINI4_JSON'}}]}));
      }
      return;
    }
    res.writeHead(502, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'unexpected model'}}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({db, relayBase: `http://127.0.0.1:${upPort}`});
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // 1. 非流式假 200 Google 通用错误文案 -> 自动降级到 gemini-4-neon
    const rJson = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-dev', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gemini-web-neon', stream: false, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rJson.status, 200);
    assert.equal(rJson.headers.get('x-pinkie-served-model'), 'gemini-4-neon');
    assert.equal(rJson.headers.get('x-pinkie-failover'), '1');
    assert.equal((await rJson.json()).choices[0].message.content, 'REAL_GEMINI4_JSON');

    // 2. 流式 SSE 假 200 Google 通用错误文案 -> 同样识别并降级到 gemini-4-neon（清冷却后重新触发）
    router.resetCooldowns();
    const rSse = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-dev', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gemini-web-neon', stream: true, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rSse.status, 200);
    assert.equal(rSse.headers.get('x-pinkie-served-model'), 'gemini-4-neon');
    assert.equal(rSse.headers.get('x-pinkie-failover'), '1');
    assert.match(await rSse.text(), /REAL_GEMINI4_SSE/);
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router: transient New-API 403 Database error retries primary model without client rejection or cooldown', async () => {
  let hits = 0;
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body.model === 'gpt-6.3-astra') {
      hits++;
      if (hits === 1) {
        res.writeHead(403, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'Database error, please contact the administrator', type: 'new_api_error'}}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'chatcmpl-recovered', choices: [{message: {role: 'assistant', content: 'DB_RETRY_OK'}}]}));
      return;
    }
    res.writeHead(502, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'should not failover on single transient db lock'}}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({db, relayBase: `http://127.0.0.1:${upPort}`, primaryReconnectDelayMs: 10});
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    const r = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-pro', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gpt-6.3-astra', stream: false, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(r.status, 200);
    assert.equal(hits, 2, 'should retry primary model once after 403 Database error');
    assert.equal(r.headers.get('x-pinkie-served-model'), 'gpt-6.3-astra');
    assert.equal((await r.json()).choices[0].message.content, 'DB_RETRY_OK');
    assert.equal(router.listState().cooldowns.length, 0, 'transient DB lock must not cool down primary model');
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router: Chinese-aware context estimation skips smaller-window fallbacks and rescues primary context overflow onto larger-window models without cooldown', async () => {
  // 1. 中文 20 万字（~600KB UTF-8）必须估算 > 300K token，绝不按 rawBuf/4 低估成 150K；且 base64 图片不虚增文本估算
  const zhBig = Buffer.from(JSON.stringify({model: 'claude-opus-5-5', messages: [{role: 'user', content: '测'.repeat(200_000)}]}));
  assert.ok(estimateRequestInputTokens(zhBig) > 300_000, `Chinese 200k chars should estimate >300k tokens, got ${estimateRequestInputTokens(zhBig)}`);
  const imgTiny = Buffer.from(JSON.stringify({model: 'gpt-6.3-astra', messages: [{role: 'user', content: [{type: 'text', text: '看图'}, {type: 'image_url', image_url: {url: 'data:image/png;base64,' + 'A'.repeat(1_200_000)}}]}]}));
  assert.ok(estimateRequestInputTokens(imgTiny) < 5_000, `base64 image payload should not inflate text estimate, got ${estimateRequestInputTokens(imgTiny)}`);

  const seen = [];
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push(body.model);
    if (body.model === 'claude-opus-5-5') {
      res.writeHead(503, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'overloaded'}}));
      return;
    }
    if (body.model === 'gpt-6.3-astra') {
      res.writeHead(400, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {code: 'context_length_exceeded', message: 'This model maximum context length is 272000 tokens.'}}));
      return;
    }
    if (body.model === 'qwen4-max') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'chatcmpl-1m', choices: [{message: {role: 'assistant', content: 'BIG_CTX_OK'}}]}));
      return;
    }
    res.writeHead(502, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: `unexpected fallback ${body.model}`}}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({db, relayBase: `http://127.0.0.1:${upPort}`});
  // 自定义规则故意把 272K 的 gpt-6.3-astra 与 128K 的 kado 排在 1M 的 qwen4-max 前面，验证路由器 0ms 跳过装不下的小窗口模型
  router.saveRule({model: 'claude-opus-5-5', timeoutMs: 30_000, cooldownMs: 60_000, fallbacks: ['kado', 'gpt-6.3-astra', 'qwen4-max']});
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // 2. 1M 长对话失败降级：必须直接跳过 128K kado 和 272K gpt-6.3-astra，一步落到 1M qwen4-max
    const r1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-pro', 'Content-Type': 'application/json'},
      body: zhBig,
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('x-pinkie-served-model'), 'qwen4-max');
    assert.deepEqual(seen, ['claude-opus-5-5', 'qwen4-max'], `smaller-window fallbacks must be skipped in 0ms, saw: ${JSON.stringify(seen)}`);

    // 3. 主模型 272K gpt-6.3-astra 自身报 context_length_exceeded -> 自动救场切到更大窗口 1M qwen4-max，且绝不冷却 gpt-6.3-astra
    seen.length = 0;
    const r2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-pro', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gpt-6.3-astra', stream: false, messages: [{role: 'user', content: 'simulate overflow'}]}),
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('x-pinkie-served-model'), 'qwen4-max');
    assert.ok(!router.listState().cooldowns.some(c => c.model === 'gpt-6.3-astra'), 'context overflow must not cool down primary model');
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('server & model-router: keepAliveTimeout exceeds Nginx 65s and long-context lightweight TTFB scales by Chinese tokens', async () => {
  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}});
  try {
    assert.ok(app.server.keepAliveTimeout >= 75_000, `keepAliveTimeout must exceed Nginx 65s, got ${app.server.keepAliveTimeout}`);
    assert.ok(app.server.headersTimeout > app.server.keepAliveTimeout, 'headersTimeout must exceed keepAliveTimeout');
  } finally {
    await app.close();
  }
  assert.equal(streamFirstTokenTimeout('hy4-flash', 2_000, 500), 15_000, 'short prompt still fails fast in 15s');
  assert.ok(streamFirstTokenTimeout('hy4-flash', 180_000, 100_000) >= 60_000, '100K-token Chinese context must not be aborted at 25s');
  assert.ok(streamFirstTokenTimeout('deepseek-v4.1-flash', 250_000, 110_000) >= 60_000, '110K-token multi-step context gets generous prefill window');
});

test('model-router: image request on text-only small model seamlessly rescues to vision model without cooling down text chat', async () => {
  const seen = [];
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const hasImg = Array.isArray(body.messages?.[0]?.content) && body.messages[0].content.some(p => p?.type === 'image_url');
    seen.push({model: body.model, hasImg});

    if (body.model === 'text-only-flash') {
      if (hasImg) {
        res.writeHead(400, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'Multimodal content type "image_url" is not yet supported'}}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'cmpl-txt', choices: [{message: {role: 'assistant', content: 'TEXT_OK'}}]}));
      return;
    }
    if (body.model === 'cf-generic-flash') {
      res.writeHead(400, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'openai_error', type: 'bad_response_status_code', code: 'bad_response_status_code'}}));
      return;
    }
    if (body.model === 'glm-text-only-flash') {
      res.writeHead(400, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: "messages.content.type 参数非法，取值范围 ['text']", type: 'upstream_error', code: '1210'}}));
      return;
    }
    if (body.model === '豆包' || body.model === 'hy4-flash') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'cmpl-vis', choices: [{message: {role: 'assistant', content: 'VISION_RED'}}]}));
      return;
    }
    res.writeHead(502, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: `unexpected ${body.model}`}}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({db, relayBase: `http://127.0.0.1:${upPort}`});
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  const imgReqFor = model => ({
    model,
    stream: false,
    messages: [{role: 'user', content: [{type: 'text', text: 'what color?'}, {type: 'image_url', image_url: {url: 'data:image/png;base64,AAAA'}}]}],
  });

  try {
    // 1. 首次带图发给纯文本小模型 -> 自动救援到 hy4-flash，绝不直接甩 400
    const r1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify(imgReqFor('text-only-flash')),
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('x-pinkie-served-model'), 'hy4-flash');
    assert.equal(r1.headers.get('x-pinkie-failover'), '1');
    assert.equal((await r1.json()).choices[0].message.content, 'VISION_RED');
    assert.equal(router.listState().cooldowns.length, 0, 'vision-blind small model must NOT be cooled down for text');

    // 2. 第二次带图请求 -> 0ms 跳过已知 visionBlind 的 text-only-flash，直接走 hy4-flash
    seen.length = 0;
    const r2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify(imgReqFor('text-only-flash')),
    });
    assert.equal(r2.status, 200);
    assert.deepEqual(seen, [{model: 'hy4-flash', hasImg: true}]);

    // 3. 通用上游 400 (bad_response_status_code / openai_error / 智谱 1210 取值范围 ['text']) 同样无缝看图救援
    seen.length = 0;
    const rCf = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify(imgReqFor('cf-generic-flash')),
    });
    assert.equal(rCf.status, 200);
    assert.equal(rCf.headers.get('x-pinkie-served-model'), 'hy4-flash');

    seen.length = 0;
    const rGlm = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify(imgReqFor('glm-text-only-flash')),
    });
    assert.equal(rGlm.status, 200);
    assert.equal(rGlm.headers.get('x-pinkie-served-model'), 'hy4-flash');

    // 4. 已知静默丢图小模型 (qwen3-32b) 带图时 0ms 跳过自身，绝不把图发给 qwen3-32b
    seen.length = 0;
    const rKnown = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify(imgReqFor('qwen3-32b')),
    });
    assert.equal(rKnown.status, 200);
    assert.equal(rKnown.headers.get('x-pinkie-served-model'), 'hy4-flash');
    assert.ok(!seen.some(s => s.model === 'qwen3-32b'), 'KNOWN_VISION_BLIND model must be skipped in 0ms on image turn');

    // 5. 中文模型名（如 豆包）带图时 0ms 切到 hy4-flash，且非 ASCII 模型名写入自定义响应头时不触发 ERR_INVALID_CHAR 500
    seen.length = 0;
    const rZh = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify(imgReqFor('豆包')),
    });
    assert.equal(rZh.status, 200);
    assert.equal(decodeURIComponent(rZh.headers.get('x-pinkie-requested-model') || ''), '豆包');
    assert.equal(rZh.headers.get('x-pinkie-served-model'), 'hy4-flash');
    assert.ok(!seen.some(s => s.model === '豆包'), 'vision-blind 豆包 must be skipped on image turn');

    seen.length = 0;
    const rZhText = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: '豆包', stream: false, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rZhText.status, 200);
    assert.equal(decodeURIComponent(rZhText.headers.get('x-pinkie-served-model') || ''), '豆包');

    // 6. 纯文本请求照常直达原模型 text-only-flash，零影响
    seen.length = 0;
    const r3 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'text-only-flash', stream: false, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(r3.status, 200);
    assert.equal(r3.headers.get('x-pinkie-served-model'), 'text-only-flash');
    assert.equal((await r3.json()).choices[0].message.content, 'TEXT_OK');
    assert.deepEqual(seen, [{model: 'text-only-flash', hasImg: false}]);
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model catalog meta: 豆包 and agent_brain always carry explicit context_window and max_output_tokens', async () => {
  const {enrichModelsListPayload} = await import('../services/control-center/model-catalog-meta.mjs');
  const enriched = enrichModelsListPayload({
    object: 'list',
    data: [{id: '豆包', object: 'model'}, {id: 'agent_brain', object: 'model'}],
  });
  const byId = new Map(enriched.data.map(row => [row.id, row]));
  assert.equal(byId.get('豆包').context_window, 256_000);
  assert.equal(byId.get('豆包').max_output_tokens, 32_000);
  assert.equal(byId.get('agent_brain').context_window, 128_000);
  assert.equal(byId.get('agent_brain').max_output_tokens, 32_000);
});

test('model catalog meta: enrichModelsListPayload deterministically sorts flagships first and media models last', async () => {
  const {enrichModelsListPayload} = await import('../services/control-center/model-catalog-meta.mjs');
  const shuffled = [
    'beam-contributor', 'dot-gpt-image-2', 'hy4-flash', 'flux', 'claude-opus-5-5',
    'gpt-6.3-astra', 'qwen4-max', 'deepseek-v4.1-flash', 'gemini-4-neon',
    'dot-gpt-6.2-sol', '@cf/zai-org/glm-4.7-flash', 'gpt-6.2-sol', 'claude-sonnet-5-5',
    'flow-veo-3.1-lite', 'gemini-nano-banana-3',
  ].map(id => ({id, object: 'model'}));
  const out1 = enrichModelsListPayload({object: 'list', data: shuffled}).data.map(m => m.id);
  const out2 = enrichModelsListPayload({object: 'list', data: [...shuffled].reverse()}).data.map(m => m.id);
  assert.deepEqual(out1, out2, 'sorting must be deterministic regardless of upstream map order');
  assert.deepEqual(out1.slice(0, 6), [
    'claude-opus-5-5',
    'claude-sonnet-5-5',
    'gpt-6.3-astra',
    'gpt-6.2-sol',
    'gemini-4-neon',
    'qwen4-max',
  ]);
  assert.ok(out1.indexOf('deepseek-v4.1-flash') < out1.indexOf('dot-gpt-6.2-sol'));
  assert.ok(out1.indexOf('dot-gpt-6.2-sol') < out1.indexOf('@cf/zai-org/glm-4.7-flash'));
  assert.ok(out1.indexOf('@cf/zai-org/glm-4.7-flash') < out1.indexOf('beam-contributor'));
  assert.ok(out1.indexOf('beam-contributor') < out1.indexOf('gemini-nano-banana-3'));
  assert.ok(out1.indexOf('gemini-nano-banana-3') < out1.indexOf('flow-veo-3.1-lite'));
});
