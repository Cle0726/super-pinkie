// 统一生图/修图/生视频适配桥（/media/v1/*）：
// 接通主内核（CLIProxyAPI :8317）里的 GPT 生图、Antigravity (Nano Banana / Gemini Image)、Grok 生图/视频，
// 以及免 Key 可用的免费 Flux 生图，解决各家接口不统一的问题：
// - GPT / Grok：原生只认 /v1/images/generations 与 /v1/images/edits，本桥同时打通 /v1/chat/completions（纯文生图 & 带图修图）+ 别名映射（gpt-image-1 -> gpt-image-1.5、dall-e-3 -> gpt-image-2）+ 401/429 自动重试
// - Antigravity（gemini-3.1-flash-image / gemini-nano-banana-3）：双向打通 /v1/images/generations、/v1/images/edits 与 /v1/chat/completions，并把 message.images 自动补进 Markdown content 防止聊天客户端空白
// - free/flux：基于 Pollinations 免 Key 生图，全档位立即可用。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';

export const GPT_IMAGE_MODELS = Object.freeze([
  'gpt-image-1',
  'gpt-image-1.5',
  'gpt-image-2',
  'gpt-image-2.5',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.6',
  'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst',
  'dall-e-3',
]);

export const ANTIGRAVITY_IMAGE_MODELS = Object.freeze([
  'gemini-3.1-flash-image',
  'gemini-nano-banana-3',
]);

export const GROK_MEDIA_MODELS = Object.freeze([
  'grok-imagine-image',
  'grok-imagine-image-2.0',
  'grok-imagine-image-quality',
  'grok-imagine-video',
  'grok-imagine-video-1.5',
  'grok-imagine-video-1.5-lite',
  'grok-imagine-video-1.5-preview',
]);

export const FREE_IMAGE_MODELS = Object.freeze([
  'free/flux',
]);

export const MEDIA_MODELS = Object.freeze([
  ...GPT_IMAGE_MODELS,
  ...ANTIGRAVITY_IMAGE_MODELS,
  ...GROK_MEDIA_MODELS,
  ...FREE_IMAGE_MODELS,
]);

const WIRE_ALIAS = new Map([
  ['gpt-image-1', 'gpt-image-1.5'],
  ['dall-e-3', 'gpt-image-2'],
]);

const CHAT_ONLY_IMAGE_MODELS = new Set(['gemini-nano-banana-3']);
const IMAGES_ONLY_CPA_MODELS = new Set([
  ...GPT_IMAGE_MODELS,
  'grok-imagine-image',
  'grok-imagine-image-2.0',
  'grok-imagine-image-quality',
]);

export function resolveMediaWireModel(model) {
  const clean = String(model || '').trim();
  return WIRE_ALIAS.get(clean.toLowerCase()) || clean || 'gpt-image-2';
}

function parseDataUrl(url) {
  const m = /^data:([^;,]+);base64,(.+)$/is.exec(String(url || '').trim());
  if (!m) return null;
  return {mime: m[1].toLowerCase(), b64: m[2].replace(/\s+/g, '')};
}

function extractChatPromptAndImages(messages) {
  const texts = [];
  const images = [];
  const list = Array.isArray(messages) ? messages : [];
  // 优先取最后一条 user 消息作为本次生成指令；没有时拼接所有文本
  const lastUser = [...list].reverse().find(m => m?.role === 'user');
  const source = lastUser ? [lastUser] : list;
  for (const m of source) {
    if (!m) continue;
    if (typeof m.content === 'string') {
      if (m.content.trim()) texts.push(m.content.trim());
    } else if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (!p) continue;
        if ((p.type === 'text' || p.type === 'input_text') && typeof p.text === 'string' && p.text.trim()) {
          texts.push(p.text.trim());
        } else if (p.type === 'image_url' || p.type === 'input_image') {
          const u = typeof p.image_url === 'string' ? p.image_url : p.image_url?.url;
          if (u) images.push(u);
        }
      }
    }
  }
  return {prompt: texts.join('\n').trim(), images};
}

function extractImagesFromChatReply(json) {
  const out = [];
  const seen = new Set();
  const push = (urlOrB64, mime = 'image/png') => {
    const raw = String(urlOrB64 || '').trim();
    if (!raw || seen.has(raw)) return;
    seen.add(raw);
    const parsed = parseDataUrl(raw);
    if (parsed) {
      out.push({url: raw, b64: parsed.b64, mime: parsed.mime});
    } else if (/^https?:\/\//i.test(raw)) {
      out.push({url: raw, b64: null, mime});
    } else if (/^[A-Za-z0-9+/=]{100,}$/.test(raw)) {
      out.push({url: `data:${mime};base64,${raw}`, b64: raw, mime});
    }
  };
  const msg = json?.choices?.[0]?.message;
  if (Array.isArray(msg?.images)) {
    for (const img of msg.images) {
      const u = typeof img === 'string' ? img : (img?.image_url?.url || img?.url || img?.b64_json);
      if (u) push(u);
    }
  }
  if (Array.isArray(msg?.content)) {
    for (const part of msg.content) {
      if (part?.type === 'image_url') push(typeof part.image_url === 'string' ? part.image_url : part.image_url?.url);
      else if (part?.inline_data?.data) push(part.inline_data.data, part.inline_data.mime_type || 'image/png');
    }
  } else if (typeof msg?.content === 'string') {
    for (const m of msg.content.matchAll(/!\[[^\]]*\]\((data:image\/[^)\s]+|https?:\/\/[^)\s]+)\)/gi)) push(m[1]);
    for (const m of msg.content.matchAll(/(data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+)/gi)) push(m[1]);
  }
  return out;
}

function normalizeSize(size) {
  const m = /^(\d{2,4})x(\d{2,4})$/i.exec(String(size || '').trim());
  if (!m) return {width: 1024, height: 1024};
  const clamp = n => Math.max(256, Math.min(1536, Math.round(n / 64) * 64));
  return {width: clamp(Number(m[1])), height: clamp(Number(m[2]))};
}

function imageResponseToChat(model, imgResp, prompt, now) {
  const items = Array.isArray(imgResp?.data) ? imgResp.data : [];
  const md = [];
  const images = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const url = it?.url || (it?.b64_json ? `data:image/png;base64,${it.b64_json}` : '');
    if (!url) continue;
    md.push(`![Generated Image${items.length > 1 ? ` ${i + 1}` : ''}](${url})`);
    images.push({type: 'image_url', image_url: {url}});
  }
  const content = md.join('\n\n') || '未返回图片。';
  return {
    id: `chatcmpl-media-${crypto.randomBytes(8).toString('hex')}`,
    object: 'chat.completion',
    created: Math.floor(now() / 1000),
    model,
    choices: [{
      index: 0,
      message: {role: 'assistant', content, ...(images.length ? {images} : {})},
      finish_reason: 'stop',
    }],
    usage: {prompt_tokens: prompt.length, completion_tokens: content.length, total_tokens: prompt.length + content.length},
  };
}

function normalizeUpstreamError(status, rawText, fallback) {
  let msg = '';
  try {
    const j = JSON.parse(rawText);
    msg = j?.error?.message || j?.message || j?.error || '';
  } catch {}
  msg = String(msg || rawText || fallback).trim().slice(0, 260);
  const st = status === 400 || status === 401 || status === 403 || status === 404 || status === 429 ? status : 502;
  return new HttpError(st, 'MEDIA_UPSTREAM', msg);
}

export function createMediaBridge({
  coreBase = 'http://10.88.0.1:8317',
  corePassword = '',
  cpaKey = '',
  pollinationsBase = 'https://image.pollinations.ai',
  fetchImpl = globalThis.fetch,
  now = Date.now,
  maxRetries = 3,
} = {}) {
  const base = String(coreBase || '').replace(/\/+$/, '');
  const pollBase = String(pollinationsBase || '').replace(/\/+$/, '');
  let keyCache = {key: String(cpaKey || '').trim(), at: cpaKey ? Infinity : 0};

  async function resolveCpaKey() {
    if (keyCache.key && (keyCache.at === Infinity || now() - keyCache.at < 300_000)) return keyCache.key;
    if (!corePassword) throw new HttpError(503, 'CORE_OFF', '平台内核未配置管理口令，无法调用生图通道。');
    const res = await fetchImpl(`${base}/v0/management/config`, {
      headers: {Authorization: `Bearer ${corePassword}`},
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    const cfg = res?.ok ? await res.json().catch(() => null) : null;
    const found = Array.isArray(cfg?.['api-keys']) ? String(cfg['api-keys'].find(Boolean) || '').trim() : '';
    if (!found) throw new HttpError(503, 'CPA_NO_KEY', '平台内核未配置 API Key，无法调用生图通道。');
    keyCache = {key: found, at: now()};
    return found;
  }

  async function callCpaJson(endpoint, payload, {timeoutMs = 120_000, retries = maxRetries} = {}) {
    const key = await resolveCpaKey();
    let lastStatus = 502;
    let lastText = '';
    for (let attempt = 0; attempt < Math.max(1, retries); attempt++) {
      const res = await fetchImpl(`${base}${endpoint}`, {
        method: 'POST',
        headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      }).catch(e => ({ok: false, status: 502, text: async () => e?.message || '连接平台内核失败'}));
      const text = await res.text().catch(() => '');
      if (res.ok) {
        try { return JSON.parse(text); } catch { throw new HttpError(502, 'CPA_BAD_JSON', '平台内核返回了无法解析的 JSON。'); }
      }
      lastStatus = res.status;
      lastText = text;
      // 遇到 401（坏号）或 429（单号限流）自动重试以轮换到下一个健康账号
      if ((res.status === 401 || res.status === 429) && attempt + 1 < retries) continue;
      break;
    }
    throw normalizeUpstreamError(lastStatus, lastText, `生图上游返回 HTTP ${lastStatus}`);
  }

  async function callCpaMultipart(endpoint, formData, {timeoutMs = 120_000, retries = maxRetries} = {}) {
    const key = await resolveCpaKey();
    let lastStatus = 502;
    let lastText = '';
    for (let attempt = 0; attempt < Math.max(1, retries); attempt++) {
      const res = await fetchImpl(`${base}${endpoint}`, {
        method: 'POST',
        headers: {Authorization: `Bearer ${key}`},
        body: formData,
        signal: AbortSignal.timeout(timeoutMs),
      }).catch(e => ({ok: false, status: 502, text: async () => e?.message || '连接平台内核失败'}));
      const text = await res.text().catch(() => '');
      if (res.ok) {
        try { return JSON.parse(text); } catch { throw new HttpError(502, 'CPA_BAD_JSON', '平台内核返回了无法解析的 JSON。'); }
      }
      lastStatus = res.status;
      lastText = text;
      if ((res.status === 401 || res.status === 429) && attempt + 1 < retries) continue;
      break;
    }
    throw normalizeUpstreamError(lastStatus, lastText, `修图上游返回 HTTP ${lastStatus}`);
  }

  async function generateFreeFlux(body) {
    const prompt = String(body?.prompt || '').trim();
    if (!prompt) throw bad('prompt 不能为空。');
    const {width, height} = normalizeSize(body?.size);
    const seed = Number.isInteger(body?.seed) ? body.seed : crypto.randomInt(1, 2_000_000_000);
    const url = `${pollBase}/prompt/${encodeURIComponent(prompt)}?model=flux&width=${width}&height=${height}&seed=${seed}&nologo=true`;
    if (String(body?.response_format || '').toLowerCase() === 'url') {
      return {created: Math.floor(now() / 1000), data: [{url, revised_prompt: prompt}]};
    }
    const res = await fetchImpl(url, {signal: AbortSignal.timeout(45_000)})
      .catch(e => ({ok: false, status: 502, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0), text: async () => e?.message || '免费生图请求失败'}));
    if (!res.ok) {
      const errTxt = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
      throw normalizeUpstreamError(res.status, errTxt, `免费 Flux 生图返回 HTTP ${res.status}`);
    }
    const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || (ct && !ct.startsWith('image/'))) {
      throw new HttpError(502, 'FREE_IMG_INVALID', '免费生图接口未返回有效图片。');
    }
    return {
      created: Math.floor(now() / 1000),
      data: [{b64_json: buf.toString('base64'), revised_prompt: prompt}],
    };
  }

  async function generateImageOpenAI(body) {
    const prompt = String(body?.prompt || '').trim();
    if (!prompt) throw bad('prompt 不能为空。');
    const reqModel = String(body?.model || 'gpt-image-2').trim();
    const lower = reqModel.toLowerCase();

    if (lower === 'free/flux' || lower === 'flux') return generateFreeFlux(body);

    const wireModel = resolveMediaWireModel(reqModel);
    // gemini-nano-banana-3 在 CPA 仅支持 chat/completions，自动桥接并提取 b64_json
    if (CHAT_ONLY_IMAGE_MODELS.has(wireModel.toLowerCase())) {
      const chatOut = await callCpaJson('/v1/chat/completions', {
        model: wireModel,
        messages: [{role: 'user', content: prompt}],
      });
      const imgs = extractImagesFromChatReply(chatOut);
      if (!imgs.length) throw new HttpError(502, 'MEDIA_NO_IMAGE', `${reqModel} 未返回图片结果。`);
      const wantUrl = String(body?.response_format || '').toLowerCase() === 'url';
      return {
        created: Math.floor(now() / 1000),
        data: imgs.map(it => (wantUrl && !it.b64 ? {url: it.url, revised_prompt: prompt} : (it.b64 ? {b64_json: it.b64, revised_prompt: prompt} : {url: it.url, revised_prompt: prompt}))),
      };
    }

    const payload = {...body, model: wireModel, prompt};
    return callCpaJson('/v1/images/generations', payload);
  }

  async function editImageOpenAI({buffer, contentType, jsonBody}) {
    // 1. JSON 格式修图（兼容部分 OpenAI SDK / 自定义客户端）
    if (jsonBody) {
      const reqModel = String(jsonBody.model || 'gpt-image-2').trim();
      const wireModel = resolveMediaWireModel(reqModel);
      if (CHAT_ONLY_IMAGE_MODELS.has(wireModel.toLowerCase())) {
        const parts = [{type: 'text', text: String(jsonBody.prompt || 'Edit this image')}];
        if (jsonBody.image) parts.push({type: 'image_url', image_url: {url: String(jsonBody.image)}});
        const chatOut = await callCpaJson('/v1/chat/completions', {model: wireModel, messages: [{role: 'user', content: parts}]});
        const imgs = extractImagesFromChatReply(chatOut);
        if (!imgs.length) throw new HttpError(502, 'MEDIA_NO_IMAGE', `${reqModel} 修图未返回图片。`);
        return {created: Math.floor(now() / 1000), data: imgs.map(it => (it.b64 ? {b64_json: it.b64} : {url: it.url}))};
      }
      return callCpaJson('/v1/images/edits', {...jsonBody, model: wireModel});
    }

    // 2. 标准 multipart/form-data 修图（New-API / OpenAI SDK / Cherry Studio）
    const fakeReq = new Request('http://local/v1/images/edits', {
      method: 'POST',
      headers: {'content-type': contentType},
      body: buffer,
    });
    const form = await fakeReq.formData().catch(() => null);
    if (!form) throw bad('无法解析 multipart/form-data 修图请求。');
    const reqModel = String(form.get('model') || 'gpt-image-2').trim();
    const wireModel = resolveMediaWireModel(reqModel);

    if (CHAT_ONLY_IMAGE_MODELS.has(wireModel.toLowerCase())) {
      const prompt = String(form.get('prompt') || 'Edit this image').trim();
      const parts = [{type: 'text', text: prompt}];
      for (const field of ['image', 'image[]']) {
        for (const entry of form.getAll(field)) {
          if (entry && typeof entry.arrayBuffer === 'function') {
            const b = Buffer.from(await entry.arrayBuffer());
            const mime = entry.type || 'image/png';
            parts.push({type: 'image_url', image_url: {url: `data:${mime};base64,${b.toString('base64')}`}});
          }
        }
      }
      const chatOut = await callCpaJson('/v1/chat/completions', {model: wireModel, messages: [{role: 'user', content: parts}]});
      const imgs = extractImagesFromChatReply(chatOut);
      if (!imgs.length) throw new HttpError(502, 'MEDIA_NO_IMAGE', `${reqModel} 修图未返回图片。`);
      return {created: Math.floor(now() / 1000), data: imgs.map(it => (it.b64 ? {b64_json: it.b64} : {url: it.url}))};
    }

    const outForm = new FormData();
    let hasModel = false;
    for (const [k, v] of form.entries()) {
      if (k === 'model') { outForm.append('model', wireModel); hasModel = true; }
      else outForm.append(k, v);
    }
    if (!hasModel) outForm.append('model', wireModel);
    return callCpaMultipart('/v1/images/edits', outForm);
  }

  async function chatOpenAI(body) {
    const reqModel = String(body?.model || 'gpt-image-2').trim();
    const lower = reqModel.toLowerCase();
    const wireModel = resolveMediaWireModel(reqModel);
    const {prompt, images: inputImages} = extractChatPromptAndImages(body?.messages);

    // 1. 免费 Flux
    if (lower === 'free/flux' || lower === 'flux') {
      const imgResp = await generateFreeFlux({prompt: prompt || 'a minimal artwork', size: body?.size});
      return imageResponseToChat(reqModel, imgResp, prompt, now);
    }

    // 2. GPT / Grok 纯 /v1/images 模型：从聊天消息自动转调用生图（或带图转修图），返回 Markdown 图片 + images 字段
    if (IMAGES_ONLY_CPA_MODELS.has(lower) || IMAGES_ONLY_CPA_MODELS.has(wireModel.toLowerCase())) {
      if (!prompt) throw bad('消息内容不能为空。');
      const firstDataImg = inputImages.map(parseDataUrl).find(Boolean);
      let imgResp;
      if (firstDataImg) {
        const form = new FormData();
        form.append('model', wireModel);
        form.append('prompt', prompt);
        const blob = new Blob([Buffer.from(firstDataImg.b64, 'base64')], {type: firstDataImg.mime});
        const ext = firstDataImg.mime.includes('jpeg') ? 'jpg' : firstDataImg.mime.includes('webp') ? 'webp' : 'png';
        form.append('image', blob, `input.${ext}`);
        imgResp = await callCpaMultipart('/v1/images/edits', form);
      } else {
        imgResp = await callCpaJson('/v1/images/generations', {
          model: wireModel,
          prompt,
          n: 1,
          ...(body?.size ? {size: body.size} : {}),
        });
      }
      return imageResponseToChat(reqModel, imgResp, prompt, now);
    }

    // 3. Antigravity 生图 & Grok 视频等支持 /v1/chat/completions 的模型：透传并补全 Markdown 图片内容
    const out = await callCpaJson('/v1/chat/completions', {...body, model: wireModel, stream: false});
    const msg = out?.choices?.[0]?.message;
    if (msg) {
      const imgs = extractImagesFromChatReply(out);
      const curText = typeof msg.content === 'string' ? msg.content.trim() : '';
      if (imgs.length && !/!\[[^\]]*\]\(/.test(curText)) {
        const md = imgs.map((it, i) => `![Generated Image${imgs.length > 1 ? ` ${i + 1}` : ''}](${it.url})`).join('\n\n');
        msg.content = [curText, md].filter(Boolean).join('\n\n');
      }
    }
    return {...out, model: reqModel};
  }

  return {
    id: 'media',
    models: async () => [...MEDIA_MODELS],
    chatOpenAI,
    generateImageOpenAI,
    editImageOpenAI,
  };
}
