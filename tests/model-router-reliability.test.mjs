// 模型路由链路增强回归测试：
// 覆盖 developer->system 原模型自愈、toolBlind / 工具节点超限 400 无感切线、
// 空 tools 清洗、全员共享熔断与单飞半开探测、在线模型目录 0ms 跳过死备模、
// EWMA 慢模降权、流式中途卡死熔断与紧凑首字超时档位。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {createConsole} from '../services/control-center/server.mjs';
import {
  createModelRouter,
  streamFirstTokenTimeout,
  sanitizeRequestBody,
  extractMultipartModel,
  replaceMultipartModel,
  defaultFallbacksForModel,
} from '../services/control-center/model-router.mjs';
import {enrichModelsListPayload} from '../services/control-center/model-catalog-meta.mjs';
import {summarizeFailureReason} from '../services/control-center/router-metrics.mjs';

const fakeRelay = {
  members: async () => [],
  usage: async () => [],
  byDay: () => [{requests: 0, tokens: 0, cost: 0}],
  byModel: () => [],
};

test('model-router reliability: developer->system self-heal, empty tools sanitize, and tool-unsupported / schema-limit 400 failover', async () => {
  const seen = [];
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push({
      model: body.model,
      firstRole: body.messages?.[0]?.role || '',
      hasTools: Array.isArray(body.tools) && body.tools.length > 0,
      rawToolsProp: 'tools' in body,
      rawToolChoiceProp: 'tool_choice' in body,
    });

    // 1. 模拟拒绝 role: developer 的上游（如 anonrouter）
    if (body.model === 'dev-strict-flash' || body.model === 'auto-lite') {
      if (body.messages?.[0]?.role === 'developer') {
        res.writeHead(400, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'Invalid request: messages[0].role must be one of: system, user, assistant, tool', type: 'invalid_request_error'}}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'ok-dev', choices: [{message: {role: 'assistant', content: `HEALED:${body.model}`}}]}));
      return;
    }
    // 2. 模拟不支持工具调用的模型（muse-ember-1.1 已知 + 动态发现 dynamic-notool-flash）
    if (body.model === 'muse-ember-1.1' || body.model === 'dynamic-notool-flash') {
      if (Array.isArray(body.tools) && body.tools.length > 0) {
        res.writeHead(400, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: `${body.model} does not support tool calls`, type: 'invalid_request_error', code: 'tools_unsupported'}}));
        return;
      }
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'ok-notool', choices: [{message: {role: 'assistant', content: `NOTOOL_OK:${body.model}`}}]}));
      return;
    }
    // 3. 模拟 Gonka 工具节点数超限 400
    if (body.model === 'gonka-strict-flash') {
      res.writeHead(400, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'tools[26].function.parameters: node count exceeded: limit 256'}}));
      return;
    }
    // 4. 真实客户端缺失 messages 错仍原样 400（绝不误救）
    if (body.model === 'strict-validate-flash' && !Array.isArray(body.messages)) {
      res.writeHead(400, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'messages is required', type: 'invalid_request_error'}}));
      return;
    }
    // 5. 健康兜底模型
    if (body.model === 'deepseek-v4.1-flash' || body.model === 'hy4-flash') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'ok-fb', choices: [{message: {role: 'assistant', content: `RESCUED:${body.model}`}}]}));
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
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  const tools = [{type: 'function', function: {name: 'read_file', parameters: {type: 'object', properties: {path: {type: 'string'}}}}}];

  try {
    // 1. 静态清洗：空 tools: [] 与残留 tool_choice 自动剥离
    const clean = sanitizeRequestBody('/v1/chat/completions', {
      model: 'hy4-flash',
      messages: [{role: 'developer', content: 'sys'}, {role: 'user', content: 'hi'}],
      tools: [],
      tool_choice: 'auto',
    }, {normalizeDeveloper: true});
    assert.equal('tools' in clean, false);
    assert.equal('tool_choice' in clean, false);
    assert.equal(clean.messages[0].role, 'system');

    // 2. 已知 auto-lite 首次带 developer 角色即预清洗为 system，一跳 200 无 400
    seen.length = 0;
    const rAuto = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'auto-lite', messages: [{role: 'developer', content: 'sys'}, {role: 'user', content: 'hi'}], tools: [], tool_choice: 'auto'}),
    });
    assert.equal(rAuto.status, 200);
    assert.equal(rAuto.headers.get('x-pinkie-served-model'), 'auto-lite');
    assert.equal(rAuto.headers.get('x-pinkie-failover'), null);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].firstRole, 'system');
    assert.equal(seen[0].rawToolsProp, false);
    assert.equal(seen[0].rawToolChoiceProp, false);

    // 3. 未知模型首次遇 developer 400 -> 0ms 同模型改 system 重试成功并记住，第二次直接一跳 200
    seen.length = 0;
    const rDev1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'dev-strict-flash', messages: [{role: 'developer', content: 'sys'}, {role: 'user', content: 'hi'}]}),
    });
    assert.equal(rDev1.status, 200);
    assert.equal(rDev1.headers.get('x-pinkie-served-model'), 'dev-strict-flash');
    assert.equal(rDev1.headers.get('x-pinkie-failover'), null);
    assert.deepEqual(seen.map(s => s.firstRole), ['developer', 'system']);

    seen.length = 0;
    const rDev2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'dev-strict-flash', messages: [{role: 'developer', content: 'sys'}, {role: 'user', content: 'hi2'}]}),
    });
    assert.equal(rDev2.status, 200);
    assert.equal(seen.length, 1, 'cached noDeveloperRole should skip 400 on second call');
    assert.equal(seen[0].firstRole, 'system');

    // 4. 已知 muse-ember-1.1 带工具 0ms 切去 deepseek-v4.1-flash；无工具纯聊仍直达 muse-ember-1.1
    seen.length = 0;
    const rMuseTool = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'muse-ember-1.1', messages: [{role: 'user', content: 'run'}], tools}),
    });
    assert.equal(rMuseTool.status, 200);
    assert.equal(rMuseTool.headers.get('x-pinkie-served-model'), 'deepseek-v4.1-flash');
    assert.ok(!seen.some(s => s.model === 'muse-ember-1.1'), 'known toolBlind must skip in 0ms');

    seen.length = 0;
    const rMuseText = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'muse-ember-1.1', messages: [{role: 'user', content: 'chat'}]}),
    });
    assert.equal(rMuseText.status, 200);
    assert.equal(rMuseText.headers.get('x-pinkie-served-model'), 'muse-ember-1.1');

    // 5. 动态捕获 tools_unsupported 400 -> 自动降级，不冷却无工具纯聊；二次带工具 0ms 跳过
    seen.length = 0;
    const rDyn1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'dynamic-notool-flash', messages: [{role: 'user', content: 'run'}], tools}),
    });
    assert.equal(rDyn1.status, 200);
    assert.equal(rDyn1.headers.get('x-pinkie-served-model'), 'hy4-flash');
    assert.equal(router.listState().cooldowns.length, 0, 'toolUnsupported must not cool down non-tool chat');

    seen.length = 0;
    const rDynText = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'dynamic-notool-flash', messages: [{role: 'user', content: 'plain'}]}),
    });
    assert.equal(rDynText.status, 200);
    assert.equal(rDynText.headers.get('x-pinkie-served-model'), 'dynamic-notool-flash');

    // 6. Gonka 工具节点数超限 400 -> 自动切去健康备模，不把 400 甩给用户
    const rGonka = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gonka-strict-flash', messages: [{role: 'user', content: 'run'}], tools}),
    });
    assert.equal(rGonka.status, 200);
    assert.equal(rGonka.headers.get('x-pinkie-served-model'), 'hy4-flash');

    // 7. 真实参数错（缺少 messages）仍然原样返回 400
    const rBad = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'strict-validate-flash'}),
    });
    assert.equal(rBad.status, 400);
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router reliability: global circuit breaker across users, single-flight half-open probe, and live catalog skip', async () => {
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const hits = [];
  let primaryState = 'down'; // 'down' | 'slow-recover' | 'ok'
  let releaseProbe = null;

  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    hits.push({model: body.model, auth: req.headers.authorization});

    if (body.model === 'hy4-flash') {
      if (primaryState === 'down') {
        res.writeHead(503, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'upstream overloaded'}}));
        return;
      }
      if (primaryState === 'slow-recover') {
        await new Promise(r => { releaseProbe = r; });
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({id: 'rec', choices: [{message: {role: 'assistant', content: 'RECOVERED'}}]}));
        return;
      }
    }
    if (body.model === 'glm-5.3-flash') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'fb', choices: [{message: {role: 'assistant', content: 'FROM_GLM53'}}]}));
      return;
    }
    res.writeHead(502, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: `dead model ${body.model} should have been skipped!`}}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  // 在线目录里只有 hy4-flash 与 glm-5.3-flash 启用，deepseek-v4-flash 已停用 -> 降级必须 0ms 跳过 deepseek-v4-flash
  const liveRelay = {
    ...fakeRelay,
    channels: async () => [
      {id: 1, enabled: true, models: ['hy4-flash', 'glm-5.3-flash']},
      {id: 2, enabled: false, models: ['deepseek-v4-flash']},
    ],
  };

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({db, relay: liveRelay, relayBase: `http://127.0.0.1:${upPort}`, now, defaultCooldownMs: 30_000});
  await new Promise(r => setTimeout(r, 30)); // 等待启动目录同步完成
  const app = createConsole({db, links, relay: liveRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // 1. 用户 A 触发 hy4-flash 503 -> 在线目录过滤 0ms 跳过已停用的 deepseek-v4-flash，直达 glm-5.3-flash
    const rA = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-user-A', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rA.status, 200);
    assert.equal(rA.headers.get('x-pinkie-served-model'), 'glm-5.3-flash');
    assert.deepEqual(hits.map(h => h.model), ['hy4-flash', 'glm-5.3-flash'], 'disabled fallback must be skipped in 0ms');

    // 2. 用户 B（不同账号）紧接着调用 hy4-flash -> 全员共享全局冷却，0ms 直接走 glm-5.3-flash 不再撞墙
    hits.length = 0;
    const rB = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-user-B', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(rB.status, 200);
    assert.equal(rB.headers.get('x-pinkie-served-model'), 'glm-5.3-flash');
    assert.deepEqual(hits.map(h => h.model), ['glm-5.3-flash'], 'User B must inherit global cooldown from User A');

    // 3. 冷却到期后单飞半开探测：2 个并发请求只有第 1 个探测 hy4-flash，第 2 个直接走 glm-5.3-flash
    primaryState = 'slow-recover';
    clock += 35_000;
    hits.length = 0;
    const p1 = fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-user-A', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', messages: [{role: 'user', content: 'probe'}]}),
    });
    await new Promise(r => setTimeout(r, 40)); // 让 p1 抢到半开探针并在上游挂起
    const rConcurrent = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-user-C', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'hy4-flash', messages: [{role: 'user', content: 'concurrent'}]}),
    });
    assert.equal(rConcurrent.status, 200);
    assert.equal(rConcurrent.headers.get('x-pinkie-served-model'), 'glm-5.3-flash', 'concurrent request during half-open probe must go straight to healthy fallback');
    releaseProbe();
    const rProbe = await p1;
    assert.equal(rProbe.status, 200);
    assert.equal(rProbe.headers.get('x-pinkie-served-model'), 'hy4-flash');
    assert.equal(router.listState().health.liveCatalogCount, 2);
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router reliability: mid-stream idle freeze cools model globally and tighter stream TTFB bounds', async () => {
  const hits = [];
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    hits.push(body.model);
    if (body.model === 'freeze-flash') {
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
      res.write('data: {"choices":[{"delta":{"content":"HALF"}}]}\n\n');
      // 吐了首包后彻底卡死不结束
      req.on('close', () => { if (!res.writableEnded) res.end(); });
      return;
    }
    if (body.model === 'hy4-flash') {
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
      res.end('data: {"choices":[{"delta":{"content":"FAST_OK"}}]}\n\ndata: [DONE]\n\n');
      return;
    }
    res.writeHead(502).end();
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({
    db,
    relayBase: `http://127.0.0.1:${upPort}`,
    idleStreamTimeoutMs: 120,
    keepaliveMs: 0,
  });
  router.saveRule({model: 'freeze-flash', timeoutMs: 2000, cooldownMs: 30_000, fallbacks: ['hy4-flash']});
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // 1. 流式中途卡死 -> 120ms 触发 idle_timeout，客户端收到断线提示，且 freeze-flash 进入全局冷却
    const r1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-u1', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'freeze-flash', stream: true, messages: [{role: 'user', content: 'hi'}]}),
    });
    const txt1 = await r1.text();
    assert.match(txt1, /router_stream_interrupted/);
    assert.ok(router.listState().cooldowns.some(c => c.model === 'freeze-flash'), 'mid-stream freeze must cool down the model');

    // 2. 下一个用户调用 freeze-flash -> 0ms 直接切走去 hy4-flash
    hits.length = 0;
    const r2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-u2', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'freeze-flash', stream: true, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('x-pinkie-served-model'), 'hy4-flash');
    assert.deepEqual(hits, ['hy4-flash']);

    // 3. 验证收紧后的流式首字超时上限（不再 90s/180s 干等）与中文失败原因摘要
    assert.ok(streamFirstTokenTimeout('gemini-4-neon', 2_000, 500) <= 40_000);
    assert.ok(streamFirstTokenTimeout('gemini-web-argon', 2_000, 500) <= 45_000);
    assert.ok(streamFirstTokenTimeout('gpt-6.2-sol', 2_000, 500) <= 50_000);
    assert.ok(streamFirstTokenTimeout('glm-5.3', 2_000, 500) <= 30_000);
    assert.ok(streamFirstTokenTimeout('hy4-flash', 2_000, 500, {isFallback: true}) < streamFirstTokenTimeout('hy4-flash', 2_000, 500));
    assert.match(summarizeFailureReason({reason: 'primary_cooldown'}), /冷却中/);
    assert.match(summarizeFailureReason({reason: 'HTTP 400 (tool_unsupported)'}), /不支持工具/);
    assert.match(summarizeFailureReason({reason: 'HTTP 400 (developer_role)'}), /developer/);
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router reliability: EWMA slow fallback is automatically deprioritized behind fast healthy fallback', async () => {
  let clock = 1_700_000_000_000;
  const now = () => clock;
  const hits = [];
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    hits.push(body.model);
    if (body.model === 'slow-fb-flash') {
      // 模拟慢模型：首字耗时 14s（未超时但明显卡顿）
      clock += 14_000;
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'slow', choices: [{message: {role: 'assistant', content: 'SLOW_OK'}}]}));
      return;
    }
    if (body.model === 'fast-fb-flash') {
      clock += 500;
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({id: 'fast', choices: [{message: {role: 'assistant', content: 'FAST_OK'}}]}));
      return;
    }
    res.writeHead(503, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'primary busy'}}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({db, relayBase: `http://127.0.0.1:${upPort}`, now});
  router.saveRule({model: 'broken-flash', timeoutMs: 2000, cooldownMs: 60_000, fallbacks: ['slow-fb-flash', 'fast-fb-flash']});
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // 第 1 次降级按静态顺序先试 slow-fb-flash（记录 EWMA TTFB = 14s > 10s 阈值）
    const r1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-u1', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'broken-flash', messages: [{role: 'user', content: '1'}]}),
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('x-pinkie-served-model'), 'slow-fb-flash');

    // 第 2 次降级：slow-fb-flash 已被 EWMA 识别为偏慢备模，自动降权到 fast-fb-flash 之后
    hits.length = 0;
    const r2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-u2', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'broken-flash', messages: [{role: 'user', content: '2'}]}),
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('x-pinkie-served-model'), 'fast-fb-flash');
    assert.deepEqual(hits, ['fast-fb-flash']);
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router reliability: early SSE keepalive prevents CDN 15s 524 timeout while preserving failover and SSE error framing', async () => {
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body.model === 'slow-primary') {
      // 模拟超过 earlySseKeepaliveMs 后正常返回 SSE
      await new Promise(r => setTimeout(r, 140));
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
      res.end('data: {"choices":[{"delta":{"content":"SLOW_PRIMARY_OK"}}]}\n\ndata: [DONE]\n\n');
      return;
    }
    if (body.model === 'slow-fail-primary') {
      // 模拟超过 earlySseKeepaliveMs 后失败 503，由备模在已开启的 SSE 流上无缝接管
      await new Promise(r => setTimeout(r, 120));
      res.writeHead(503, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'upstream busy'}}));
      return;
    }
    if (body.model === 'fast-backup') {
      res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
      res.end('data: {"choices":[{"delta":{"content":"SEAMLESS_SSE_BACKUP"}}]}\n\ndata: [DONE]\n\n');
      return;
    }
    // 全部耗尽场景
    await new Promise(r => setTimeout(r, 120));
    res.writeHead(503, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'all down'}}));
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({
    db,
    relayBase: `http://127.0.0.1:${upPort}`,
    earlySseKeepaliveMs: 50,
    keepaliveMs: 40,
  });
  router.saveRule({model: 'slow-primary', timeoutMs: 2000, cooldownMs: 30_000, fallbacks: ['fast-backup']});
  router.saveRule({model: 'slow-fail-primary', timeoutMs: 2000, cooldownMs: 30_000, fallbacks: ['fast-backup']});
  router.saveRule({model: 'slow-all-down', timeoutMs: 2000, cooldownMs: 30_000, fallbacks: []});
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // 1. 慢主模超过 50ms -> 提前发 200 SSE + `: ping\n\n` 保活，随后无缝续传主模正文
    const r1 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-u1', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'slow-primary', stream: true, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('x-pinkie-early-keepalive'), '1');
    const txt1 = await r1.text();
    assert.match(txt1, /: ping\n\n/);
    assert.match(txt1, /SLOW_PRIMARY_OK/);

    // 2. 慢主模超过 50ms 后 503 -> 同一条已保活的 SSE 流上无缝切换备模输出正文，绝不 524
    const r2 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-u1', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'slow-fail-primary', stream: true, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('x-pinkie-early-keepalive'), '1');
    const txt2 = await r2.text();
    assert.match(txt2, /: ping\n\n/);
    assert.match(txt2, /SEAMLESS_SSE_BACKUP/);

    // 3. 提前保活后所有候选耗尽 -> 正确输出 SSE error 帧 + [DONE]，绝不挂死
    const r3 = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-u1', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'slow-all-down', stream: true, messages: [{role: 'user', content: 'hi'}]}),
    });
    assert.equal(r3.status, 200);
    const txt3 = await r3.text();
    assert.match(txt3, /"error"/);
    assert.match(txt3, /\[DONE\]/);
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});

test('model-router audio: TTS/STT failover preserves binary multipart audio, avoids chat fallback, and sorts audio models in media section', async () => {
  // 1. /v1/models 归类校验：5 个语音模型与 gemini-music 不注入假 context_window / input_modalities，且排在聊天模型之后
  const enriched = enrichModelsListPayload({
    object: 'list',
    data: [
      {id: 'deepgram-aura-2', object: 'model'},
      {id: 'deepgram-nova-3', object: 'model'},
      {id: 'gladia-solaria', object: 'model'},
      {id: 'murf-gen2', object: 'model'},
      {id: 'sarvam-bulbul-v3', object: 'model'},
      {id: 'gemini-music', object: 'model'},
      {id: 'qwen4-max', object: 'model'},
      {id: 'hy4-flash', object: 'model'},
    ],
  });
  const ids = enriched.data.map(m => m.id);
  const byId = Object.fromEntries(enriched.data.map(m => [m.id, m]));
  for (const id of ['murf-gen2', 'deepgram-aura-2', 'sarvam-bulbul-v3', 'deepgram-nova-3', 'gladia-solaria', 'gemini-music']) {
    assert.equal(byId[id].context_window, undefined, `${id} must not receive chat context_window`);
    assert.equal(byId[id].input_modalities, undefined, `${id} must not receive vision input_modalities`);
    assert.ok(ids.indexOf('hy4-flash') < ids.indexOf(id), `${id} must sort after chat models`);
  }
  assert.deepEqual(defaultFallbacksForModel('murf-gen2'), ['deepgram-aura-2', 'sarvam-bulbul-v3']);
  assert.deepEqual(defaultFallbacksForModel('deepgram-nova-3'), ['gladia-solaria']);

  // 2. 纯字节级 multipart/form-data model 替换必须零损保留二进制音频字节
  const fakeBinaryAudio = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0xff, 0xfb, 0x90, 0x00, 0xde, 0xad, 0xbe, 0xef]);
  const bnd = '----pinkieAudioBoundary99';
  const ct = `multipart/form-data; boundary=${bnd}`;
  const mpBuf = Buffer.concat([
    Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="model"\r\n\r\ndeepgram-nova-3\r\n`, 'utf8'),
    Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="file"; filename="clip.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n`, 'utf8'),
    fakeBinaryAudio,
    Buffer.from(`\r\n--${bnd}--\r\n`, 'utf8'),
  ]);
  assert.equal(extractMultipartModel(mpBuf, ct), 'deepgram-nova-3');
  const swapped = replaceMultipartModel(mpBuf, ct, 'gladia-solaria');
  assert.equal(extractMultipartModel(swapped, ct), 'gladia-solaria');
  assert.ok(swapped.includes(fakeBinaryAudio), 'binary audio bytes must survive model replacement intact');

  // 3. 端到端测试：/v1/audio/speech (murf-gen2 503 -> deepgram-aura-2 200 MP3) & /v1/audio/transcriptions (deepgram-nova-3 503 -> gladia-solaria 200)
  const seen = [];
  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    if (req.url === '/v1/audio/speech') {
      const body = JSON.parse(raw.toString('utf8'));
      seen.push({path: req.url, model: body.model});
      if (body.model === 'murf-gen2') {
        res.writeHead(503, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'murf overloaded'}}));
        return;
      }
      if (body.model === 'deepgram-aura-2') {
        res.writeHead(200, {'Content-Type': 'audio/mpeg'});
        res.end(fakeBinaryAudio);
        return;
      }
    }
    if (req.url === '/v1/audio/transcriptions') {
      const m = extractMultipartModel(raw, req.headers['content-type']);
      seen.push({path: req.url, model: m, intact: raw.includes(fakeBinaryAudio)});
      if (m === 'deepgram-nova-3') {
        res.writeHead(503, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({error: {message: 'deepgram rate limited'}}));
        return;
      }
      if (m === 'gladia-solaria') {
        res.writeHead(200, {'Content-Type': 'application/json'});
        res.end(JSON.stringify({text: '你好，超级碧琪'}));
        return;
      }
    }
    res.writeHead(502).end();
  });
  await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
  const upPort = mockUpstream.address().port;

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const router = createModelRouter({db, relayBase: `http://127.0.0.1:${upPort}`});
  const app = createConsole({db, links, relay: fakeRelay, pools: {all: async () => []}, modelRouter: router});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // TTS failover
    const rTts = await fetch(`http://127.0.0.1:${port}/v1/audio/speech`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'murf-gen2', input: '你好，碧琪'}),
    });
    assert.equal(rTts.status, 200);
    assert.equal(rTts.headers.get('content-type'), 'audio/mpeg');
    assert.equal(rTts.headers.get('x-pinkie-served-model'), 'deepgram-aura-2');
    assert.equal(rTts.headers.get('x-pinkie-failover'), '1');
    assert.deepEqual(Buffer.from(await rTts.arrayBuffer()), fakeBinaryAudio);

    // STT multipart failover
    const rStt = await fetch(`http://127.0.0.1:${port}/v1/audio/transcriptions`, {
      method: 'POST',
      headers: {Authorization: 'Bearer sk-free', 'Content-Type': ct},
      body: mpBuf,
    });
    assert.equal(rStt.status, 200);
    assert.equal(rStt.headers.get('x-pinkie-served-model'), 'gladia-solaria');
    assert.equal(rStt.headers.get('x-pinkie-failover'), '1');
    assert.deepEqual(await rStt.json(), {text: '你好，超级碧琪'});
    assert.equal(seen.find(s => s.model === 'gladia-solaria')?.intact, true);
  } finally {
    await app.close();
    await new Promise(r => mockUpstream.close(r));
  }
});
