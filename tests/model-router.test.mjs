// 按「模型」粒度的超时路由与故障转移回归测试：
// 覆盖流式假 200 卡死首字超时切走、非流式 504/429 切走、按模型独立冷却与半开恢复、
// 401/403/404 鉴权保护绝不越权兜底、跳过当前套餐无权的备用模型、生图兜底与规则持久化。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {createConsole} from '../services/control-center/server.mjs';
import {createModelRouter} from '../services/control-center/model-router.mjs';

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
