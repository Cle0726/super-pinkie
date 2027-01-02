import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FAST_LIGHT_ALIAS,
  WhiteboardFormatter,
  cleanFormattedMarkdown,
  registerWhiteboardFormat,
} from '../services/mode-architecture/whiteboard-format.mjs';

function sseResponse(chunks, {servedModel = '', status = 200} = {}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const line of chunks) controller.enqueue(encoder.encode(line));
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      ...(servedModel ? {'X-Pinkie-Served-Model': servedModel} : {}),
    },
  });
}

test('cleanFormattedMarkdown strips outer fences, chat preambles, and rejects truncated junk', () => {
  const orig = '为什么塞进一个软件就不行？改一处牵全身：如果全塞在一起，您要换相机，应用层也要动。';
  const fenced = '```markdown\n## 为什么塞进一个软件就不行？\n\n### 改一处牵全身\n- 如果全塞在一起，您要换相机，应用层也要动。\n```';
  assert.equal(
    cleanFormattedMarkdown(fenced, orig),
    '## 为什么塞进一个软件就不行？\n\n### 改一处牵全身\n- 如果全塞在一起，您要换相机，应用层也要动。',
  );
  assert.equal(cleanFormattedMarkdown('好的，以下是为您整理的内容：\n\n## 为什么塞进一个软件就不行？\n\n- 如果全塞在一起，您要换相机，应用层也要动。', orig),
    '## 为什么塞进一个软件就不行？\n\n- 如果全塞在一起，您要换相机，应用层也要动。');
  assert.equal(cleanFormattedMarkdown('太短', orig), '');
});

test('WhiteboardFormatter routes official relay through pinkie-fast-light and reports served model', async () => {
  const calls = [];
  const formatter = new WhiteboardFormatter({
    base: 'https://api.cle0726.cv',
    config: () => ({
      models: {
        providers: {
          official: {
            apiKey: 'sk-test-key',
            baseUrl: 'https://api.cle0726.cv/v1',
            models: [
              {id: 'gpt-6.3-astra', name: 'GPT 6.3 Astra'},
              {id: 'hy4-flash', name: 'Hy4 Flash'},
              {id: 'kimi-k3.2-flash', name: 'Kimi K3.2 Flash'},
            ],
          },
        },
      },
    }),
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({url, model: body.model, reasoning: body.reasoning_effort});
      return sseResponse([
        'data: {"model":"kimi-k3.2-flash","choices":[{"delta":{"content":"## 核心问题\\n\\n"}}]}\n\n',
        'data: {"model":"kimi-k3.2-flash","choices":[{"delta":{"content":"### 改一处牵全身\\n- 完整说明内容，绝不按逗号乱切。"},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n',
      ], {servedModel: 'kimi-k3.2-flash'});
    },
  });

  const res = await formatter.formatOne('核心问题：改一处牵全身，这里是一段待整理的完整说明内容。');
  assert.equal(res.ok, true);
  assert.equal(res.source, 'ai');
  assert.equal(res.model, 'kimi-k3.2-flash');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, FAST_LIGHT_ALIAS);
  assert.equal(calls[0].reasoning, 'none');
  assert.match(res.text, /## 核心问题/);
});

test('WhiteboardFormatter falls back to fastest light model in user package when alias is unsupported', async () => {
  const seenModels = [];
  const formatter = new WhiteboardFormatter({
    base: 'https://api.cle0726.cv',
    config: () => ({
      models: {
        providers: {
          official: {
            apiKey: 'sk-pkg',
            baseUrl: 'https://api.cle0726.cv/v1',
            models: [
              {id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro'},
              {id: 'hy4-flash', name: 'Hy4 Flash'},
              {id: 'kimi-k3.2-flash', name: 'Kimi K3.2 Flash'},
            ],
          },
        },
      },
    }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      seenModels.push(body.model);
      if (body.model === FAST_LIGHT_ALIAS) {
        return new Response(JSON.stringify({error: {message: 'unknown model'}}), {status: 404});
      }
      return new Response(JSON.stringify({
        model: body.model,
        choices: [{message: {content: '## 整理结果\n\n- 保持完整句子并清楚分点。'}}],
      }), {status: 200, headers: {'Content-Type': 'application/json'}});
    },
  });

  const res = await formatter.formatOne('这是一段需要整理的便签内容，要保持完整句子并清楚分点。');
  assert.equal(res.ok, true);
  assert.equal(seenModels[0], FAST_LIGHT_ALIAS);
  // kimi-k3.2-flash ranks ahead of hy4-flash in SPEED_ORDER and skips mid/top deepseek-v4-pro
  assert.equal(seenModels[1], 'kimi-k3.2-flash');
  assert.equal(res.model, 'kimi-k3.2-flash');
});

test('WhiteboardFormatter picks fastest measured light model for custom non-official providers', async () => {
  const seen = [];
  let nowMs = 1000;
  const formatter = new WhiteboardFormatter({
    now: () => nowMs,
    config: () => ({
      models: {
        providers: {
          custom: {
            apiKey: 'sk-custom',
            baseUrl: 'https://custom.example/v1',
            models: [
              {id: 'gpt-4o', name: 'GPT-4o'},
              {id: 'gpt-4o-mini', name: 'GPT-4o Mini'},
              {id: 'gemini-3-flash', name: 'Gemini 3 Flash'},
            ],
          },
        },
      },
    }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      seen.push(body.model);
      nowMs += body.model === 'gpt-4o-mini' ? 300 : 1200;
      return new Response(JSON.stringify({
        model: body.model,
        choices: [{message: {content: '## 要点整理\n\n- 完整保留语义与结构。'}}],
      }), {status: 200, headers: {'Content-Type': 'application/json'}});
    },
  });
  // Pre-seed gpt-4o-mini as faster than gemini-3-flash
  formatter.recordLatency('https://custom.example/v1::gpt-4o-mini', 300);
  formatter.recordLatency('https://custom.example/v1::gemini-3-flash', 2900);

  const batch = await formatter.formatBatch([
    {id: 'n1', text: '要点整理：这里需要完整保留语义与结构。'},
  ]);
  assert.equal(batch.ok, true);
  assert.equal(batch.results.length, 1);
  assert.equal(batch.results[0].ok, true);
  assert.equal(seen[0], 'gpt-4o-mini');
});

test('registerWhiteboardFormat registers pinkie.whiteboard.format gateway method', async () => {
  const methods = new Map();
  registerWhiteboardFormat(
    {registerGatewayMethod: (name, fn) => methods.set(name, fn)},
    {config: () => ({models: {providers: {}}})},
  );
  assert.equal(methods.has('pinkie.whiteboard.format'), true);
  let reply;
  await methods.get('pinkie.whiteboard.format')({
    params: {items: [{id: 'n1', text: '测试便签文字内容'}]},
    respond: (ok, payload) => { reply = {ok, payload}; },
  });
  assert.equal(reply.ok, true);
  assert.equal(reply.payload.results[0].ok, false);
  assert.equal(reply.payload.results[0].reason, 'no-light-model');
});
