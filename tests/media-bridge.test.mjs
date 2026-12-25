// 统一生图/修图/生视频桥接（/media/v1/*）回归测试：
// 覆盖 GPT 生图别名与 401 重试、chat->images/generations & images/edits 自动互转、
// Antigravity (gemini-nano-banana-3 / gemini-3.1-flash-image) 双向兼容、Grok 生图与免费 Flux。
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createConsole} from '../services/control-center/server.mjs';
import {createMediaBridge, MEDIA_MODELS} from '../services/control-center/media-bridge.mjs';

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b8AAAAASUVORK5CYII=';

test('media-bridge: GPT aliases + 401 retry, multipart edits, Antigravity dual-mode, Grok chat->image, and free/flux', async () => {
  let gptImgAttempts = 0;
  const seenCalls = [];

  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    seenCalls.push({url: u, method: init.method || 'GET', bodyType: init.body?.constructor?.name || typeof init.body});

    if (u.endsWith('/v0/management/config')) {
      return new Response(JSON.stringify({'api-keys': ['cpa-test-key']}), {status: 200, headers: {'Content-Type': 'application/json'}});
    }

    if (u.endsWith('/v1/images/generations')) {
      const body = JSON.parse(init.body);
      if (body.model === 'gpt-image-1.5') {
        gptImgAttempts++;
        if (gptImgAttempts === 1) {
          return new Response(JSON.stringify({error: {message: 'Encountered invalidated oauth token'}}), {status: 401});
        }
        return new Response(JSON.stringify({created: 1700000000, data: [{b64_json: TINY_PNG_B64, revised_prompt: `wire:${body.model}`}]}), {status: 200});
      }
      if (body.model === 'gpt-image-2' || body.model === 'grok-imagine-image') {
        return new Response(JSON.stringify({created: 1700000000, data: [{b64_json: TINY_PNG_B64, revised_prompt: `wire:${body.model}`}]}), {status: 200});
      }
      return new Response(JSON.stringify({error: {message: `unexpected model ${body.model}`}}), {status: 400});
    }

    if (u.endsWith('/v1/images/edits')) {
      assert.ok(init.body instanceof FormData, 'edits should send multipart FormData');
      const model = init.body.get('model');
      const prompt = init.body.get('prompt');
      const file = init.body.get('image');
      assert.ok(file && typeof file.arrayBuffer === 'function', 'edits should include uploaded image file');
      return new Response(JSON.stringify({created: 1700000001, data: [{b64_json: TINY_PNG_B64, revised_prompt: `edited:${model}:${prompt}`}]}), {status: 200});
    }

    if (u.endsWith('/v1/chat/completions')) {
      const body = JSON.parse(init.body);
      if (body.model === 'gemini-nano-banana-3' || body.model === 'gemini-3.1-flash-image') {
        return new Response(JSON.stringify({
          id: 'chatcmpl-ag',
          object: 'chat.completion',
          created: 1700000002,
          model: body.model,
          choices: [{
            index: 0,
            message: {
              role: 'assistant',
              content: null,
              images: [{type: 'image_url', image_url: {url: `data:image/png;base64,${TINY_PNG_B64}`}}],
            },
            finish_reason: 'stop',
          }],
        }), {status: 200});
      }
      return new Response(JSON.stringify({error: {message: 'unsupported chat model'}}), {status: 503});
    }

    if (u.startsWith('https://mock-pollinations.local/prompt/')) {
      assert.match(u, /model=flux/);
      return new Response(Buffer.from(TINY_PNG_B64, 'base64'), {status: 200, headers: {'Content-Type': 'image/jpeg'}});
    }

    return new Response('not found', {status: 404});
  };

  const media = createMediaBridge({
    coreBase: 'http://mock-cpa.local',
    corePassword: 'mgmt-secret',
    pollinationsBase: 'https://mock-pollinations.local',
    fetchImpl: mockFetch,
    now: () => 1700000000_000,
  });

  const db = new DatabaseSync(':memory:');
  const links = new DatabaseSync(':memory:');
  const fakeRelay = {members: async () => [], usage: async () => [], byDay: () => [{requests: 0, tokens: 0, cost: 0}], byModel: () => []};
  const app = createConsole({
    db, links, relay: fakeRelay, pools: {all: async () => []},
    media, mediaProxyKey: 'media-secret-key',
  });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const auth = {Authorization: 'Bearer media-secret-key'};

  try {
    // 1. /media/v1/models lists all 20 models
    const mRes = await fetch(`http://127.0.0.1:${port}/media/v1/models`, {headers: auth});
    assert.equal(mRes.status, 200);
    const mJson = await mRes.json();
    assert.equal(mJson.data.length, MEDIA_MODELS.length);
    assert.ok(mJson.data.some(m => m.id === 'gpt-image-2'));
    assert.ok(mJson.data.some(m => m.id === 'gemini-nano-banana-3'));
    assert.ok(mJson.data.some(m => m.id === 'grok-imagine-image'));
    assert.ok(mJson.data.some(m => m.id === 'free/flux'));

    // 2. gpt-image-1 -> gpt-image-1.5 alias + automatic 401 retry
    const g1 = await fetch(`http://127.0.0.1:${port}/media/v1/images/generations`, {
      method: 'POST', headers: {...auth, 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gpt-image-1', prompt: 'a cute cat'}),
    });
    assert.equal(g1.status, 200);
    const g1Json = await g1.json();
    assert.equal(gptImgAttempts, 2, 'should retry once after 401');
    assert.equal(g1Json.data[0].b64_json, TINY_PNG_B64);
    assert.equal(g1Json.data[0].revised_prompt, 'wire:gpt-image-1.5');

    // 3. dall-e-3 via /chat/completions SSE -> bridges to gpt-image-2 and emits Markdown + images delta
    const g2 = await fetch(`http://127.0.0.1:${port}/media/v1/chat/completions`, {
      method: 'POST', headers: {...auth, 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'dall-e-3', stream: true, messages: [{role: 'user', content: 'draw a star'}]}),
    });
    assert.equal(g2.status, 200);
    const sse = await g2.text();
    assert.match(sse, /!\[Generated Image\]\(data:image\/png;base64,/);
    assert.match(sse, /data: \[DONE\]/);

    // 4. gpt-image-2 chat with attached image_url -> routes to /v1/images/edits
    const gEditChat = await fetch(`http://127.0.0.1:${port}/media/v1/chat/completions`, {
      method: 'POST', headers: {...auth, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        model: 'gpt-image-2',
        messages: [{role: 'user', content: [{type: 'text', text: 'make it blue'}, {type: 'image_url', image_url: {url: `data:image/png;base64,${TINY_PNG_B64}`}}]}],
      }),
    });
    assert.equal(gEditChat.status, 200);
    const gEditJson = await gEditChat.json();
    assert.match(gEditJson.choices[0].message.content, /!\[Generated Image\]\(data:image\/png;base64,/);

    // 5. Direct multipart POST /media/v1/images/edits with model=gpt-image-1 -> rewrites to gpt-image-1.5
    const form = new FormData();
    form.append('model', 'gpt-image-1');
    form.append('prompt', 'add sunglasses');
    form.append('image', new Blob([Buffer.from(TINY_PNG_B64, 'base64')], {type: 'image/png'}), 'cat.png');
    const mp = await fetch(`http://127.0.0.1:${port}/media/v1/images/edits`, {method: 'POST', headers: auth, body: form});
    assert.equal(mp.status, 200);
    const mpJson = await mp.json();
    assert.equal(mpJson.data[0].revised_prompt, 'edited:gpt-image-1.5:add sunglasses');

    // 6. gemini-nano-banana-3 via /v1/images/generations -> bridges to chat/completions & extracts b64_json
    const nb = await fetch(`http://127.0.0.1:${port}/media/v1/images/generations`, {
      method: 'POST', headers: {...auth, 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gemini-nano-banana-3', prompt: 'neon banana'}),
    });
    assert.equal(nb.status, 200);
    const nbJson = await nb.json();
    assert.equal(nbJson.data[0].b64_json, TINY_PNG_B64);

    // 7. gemini-3.1-flash-image via /v1/chat/completions with null content -> injects Markdown into content
    const gf = await fetch(`http://127.0.0.1:${port}/media/v1/chat/completions`, {
      method: 'POST', headers: {...auth, 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'gemini-3.1-flash-image', messages: [{role: 'user', content: 'sunset'}]}),
    });
    assert.equal(gf.status, 200);
    const gfJson = await gf.json();
    assert.match(gfJson.choices[0].message.content, /!\[Generated Image\]\(data:image\/png;base64,/);
    assert.equal(gfJson.choices[0].message.images.length, 1);

    // 8. grok-imagine-image via /v1/chat/completions -> bridges to /v1/images/generations
    const grk = await fetch(`http://127.0.0.1:${port}/media/v1/chat/completions`, {
      method: 'POST', headers: {...auth, 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'grok-imagine-image', messages: [{role: 'user', content: 'cyberpunk car'}]}),
    });
    assert.equal(grk.status, 200);
    const grkJson = await grk.json();
    assert.match(grkJson.choices[0].message.content, /!\[Generated Image\]/);

    // 9. free/flux via /v1/images/generations & /v1/chat/completions
    const fx = await fetch(`http://127.0.0.1:${port}/media/v1/images/generations`, {
      method: 'POST', headers: {...auth, 'Content-Type': 'application/json'},
      body: JSON.stringify({model: 'free/flux', prompt: 'minimal red dot', size: '512x512'}),
    });
    assert.equal(fx.status, 200);
    const fxJson = await fx.json();
    assert.equal(fxJson.data[0].b64_json, TINY_PNG_B64);
  } finally {
    await app.close();
  }
});
