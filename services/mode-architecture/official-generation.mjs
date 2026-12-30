// The account catalog grants access. Pricing only describes the wire format.
import {setTimeout as delay} from 'node:timers/promises';
import {generationIds, registerGenerationChoices} from './model-purpose.mjs';

const TIMEOUT = {image: 180_000, video: 600_000};
const DENIED = '这个账号暂时用不了该模型，请换一个再试。';
const TIMEOUT_TEXT = '这次生成等得太久了，请稍后再试。';
const UNAVAILABLE = '这次没能生成作品，请稍后再试。';
// 官方生图/生视频默认优先级：用户未在设置里手动固定时，优先选画质和稳定性最好的可用官方模型，
// 避免按字母顺序把 dall-e-3 等旧模型排在 gemini-nano-banana-3 / gpt-image-2 前面。
export const PREFERRED_OFFICIAL_GENERATION = Object.freeze({
  image: Object.freeze([
    'gemini-nano-banana-3',
    'gemini-3.1-flash-image',
    'gpt-image-2.6',
    'gpt-image-2.6-flare',
    'gpt-image-2',
    'gpt-image-1.5',
    'muse-image',
    'doubao-image',
    'flux',
    'dall-e-3',
  ]),
  video: Object.freeze([
    'flow-veo-3.1-fast',
    'flow-veo-3.1-lite',
    'grok-imagine-video-1.5',
    'grok-imagine-video',
    'doubao-video',
    'muse-video',
    'veo-3.1',
  ]),
});

export function orderOfficialGenerationIds(ids, kind) {
  const list = [...new Set(Array.isArray(ids) ? ids : [])];
  const preferred = PREFERRED_OFFICIAL_GENERATION[kind] || [];
  const rank = new Map(preferred.map((id, i) => [id.toLowerCase(), i]));
  return list.sort((a, b) => {
    const ra = rank.has(a.toLowerCase()) ? rank.get(a.toLowerCase()) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(b.toLowerCase()) ? rank.get(b.toLowerCase()) : Number.MAX_SAFE_INTEGER;
    return ra !== rb ? ra - rb : a.localeCompare(b);
  });
}
const limit = 32 * 1024 * 1024;
const denied = new Set([401, 402, 403]);
const fail = status => { throw new Error(denied.has(status) ? DENIED : UNAVAILABLE); };

async function read(response, maxBytes = limit) {
  if (!response.ok || !response.body) { await response.body?.cancel(); fail(response.status); }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) fail();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function json(response, maxBytes) {
  const body = JSON.parse((await read(response, maxBytes)).toString());
  if (!body || body.error || body.success === false) fail(body?.error?.code);
  return body;
}

function endpoint(types, kind) {
  if (!Array.isArray(types)) return;
  if (kind === 'image' && types.includes('image-generation')) return 'images/generations';
  if (types.includes('openai')) return 'chat/completions';
}

// A pricing outage can reuse a prior declaration. On a cold start consult
// /models, then try the compatible route. Never retry an accepted generation.
function pricing(fetchImpl) {
  const cache = new Map();
  return async (base, id, kind, signal, declared) => {
    let entry = cache.get(base.origin);
    if (!entry || Date.now() - entry.at > 300_000) {
      try {
        const response = await fetchImpl(new URL('/api/pricing', base), {
          redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
        });
        const {data} = await json(response, 4_000_000);
        if (!Array.isArray(data)) throw Error();
        const routes = new Map(data.map(row => [row.model_name || row.id, row.supported_endpoint_types]));
        entry = {routes, at: Date.now()};
        cache.set(base.origin, entry);
      } catch { signal.throwIfAborted(); }
    }
    const types = entry?.routes.get(id) || declared;
    const route = endpoint(types, kind);
    if (!route && types?.length) fail();
    return route;
  };
}

function result(body, kind) {
  const data = Array.isArray(body.data) ? body.data[0] : body.data;
  const message = body.choices?.[0]?.message;
  const parts = Array.isArray(message?.content) ? message.content : [message?.content];
  // Some video replies put a poster in images and the actual clip in content.
  const media = message?.[kind + 's']?.[0];
  for (const part of [data, body, message, media, ...parts, typeof body.output === 'string' ? body.output : body.output?.[0], body.result, data?.result]) {
    if (!part) continue;
    if (part.b64_json) return {base64: part.b64_json};
    const value = typeof part === 'string' ? part : part[kind + '_url'] || part[kind] || part.url || part.text;
    const text = value?.url || value;
    if (typeof text !== 'string') continue;
    const encoded = text.match(/data:(image\/(?:png|jpeg|webp)|video\/(?:mp4|webm));base64,([a-z0-9+/=]+)/i);
    if (encoded && encoded[1].toLowerCase().startsWith(kind + '/')) return {base64: encoded[2]};
    const links = text.match(/https?:\/\/[^\s<>"'()\]]+/gi);
    if (links?.length) return {url: links.find(link => kind === 'video' && /\.(mp4|webm)(\?|$)/i.test(link)) || links[0]};
  }
}

function checkedAsset(buffer, kind) {
  let mimeType;
  if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) mimeType = 'image/png';
  else if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) mimeType = 'image/jpeg';
  else if (buffer.toString('ascii', 8, 12) === 'WEBP') mimeType = 'image/webp';
  else if (buffer.toString('ascii', 4, 8) === 'ftyp') mimeType = 'video/mp4';
  else if (buffer.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'))) mimeType = 'video/webm';
  if (!mimeType?.startsWith(kind + '/')) fail();
  return {buffer, mimeType};
}

export function registerOfficialGeneration(api, {fetchImpl = fetch, pollMs = 3000} = {}) {
  registerGenerationChoices(api);
  const resolveEndpoint = pricing(fetchImpl);
  async function generate(kind, req) {
    const timeout = Math.floor(Math.max(1, Math.min(req.timeoutMs || TIMEOUT[kind], 1_800_000)));
    const signal = AbortSignal.timeout(timeout);
    const end = Date.now() + timeout;
    try {
      const cfg = req.cfg || api.runtime.config.current?.();
      const account = cfg?.models?.providers?.official;
      const model = req.model;
      if (!account?.apiKey || !generationIds(cfg, 'official', kind).includes(model)) fail(403);
      const base = new URL(account.baseUrl.replace(/\/+$/, '') + '/');
      if (base.username || base.password || (base.protocol !== 'https:' &&
        !(base.protocol === 'http:' && base.hostname === '127.0.0.1'))) fail();
      const call = (route, body) => {
        const url = new URL(route, base);
        if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) fail();
        return fetchImpl(url, {
          redirect: 'error', signal, method: body ? 'POST' : 'GET',
          headers: {Authorization: 'Bearer ' + account.apiKey, ...(body ? {'Content-Type': 'application/json'} : {})},
          ...(body ? {body: JSON.stringify(body)} : {}),
        });
      };
      const catalog = await json(await call('models'), 2_000_000);
      const row = catalog.data?.find(m => m.id === model && m.available !== false);
      if (!row) fail(403);
      const route = await resolveEndpoint(base, model, kind, signal, row.supported_endpoint_types);
      const submit = path => call(path, path === 'images/generations'
        ? {model, prompt: req.prompt, n: 1, ...(req.size ? {size: req.size} : {})}
        : {model, messages: [{role: 'user', content: req.prompt}], stream: false});
      let response = await submit(route || 'chat/completions');
      if (!route && kind === 'image' && [404, 405].includes(response.status)) {
        await response.body?.cancel();
        response = await submit('images/generations');
      }
      let body = await json(response);
      let jobUrl;
      for (;;) {
        const job = body.data && !Array.isArray(body.data) ? body.data : body;
        const status = String(job.status || body.status || '').toLowerCase();
        if (/^(failed|failure|error|cancelled|canceled|expired|rejected)$/.test(status)) fail();
        const pending = /^(queued|pending|running|processing|in_progress|submitted)$/.test(status);
        const asset = !pending && result(body, kind);
        if (asset) {
          if (asset.base64) return checkedAsset(Buffer.from(asset.base64, 'base64'), kind);
          const url = new URL(asset.url);
          if (url.username || url.password || url.href.includes(account.apiKey)) fail();
          if (url.origin === base.origin) {
            const remote = await fetchImpl(url, {signal, redirect: 'error'});
            return checkedAsset(await read(remote, kind === 'video' ? 128 * 1024 * 1024 : limit), kind);
          }
          if (url.protocol !== 'https:') fail();
          // Deliver video links directly. Use the kernel's guarded downloader for remote images.
          if (kind === 'video') return {url: url.href, mimeType: /\.webm$/i.test(url.pathname) ? 'video/webm' : 'video/mp4'};
          const {buffer} = await api.runtime.channel.media.fetchRemoteMedia({
            url: url.href, maxBytes: limit, timeoutMs: Math.max(1, end - Date.now()), requestInit: {signal},
          });
          return checkedAsset(buffer, kind);
        }
        if (kind !== 'video') fail();
        const id = job.task_id || job.taskId || job.id || body.id;
        jobUrl ||= job.status_url || job.poll_url || job.urls?.get || body.status_url ||
          (typeof id === 'string' && /^[\w-]{1,200}$/.test(id) && !id.startsWith('chatcmpl-') ? 'videos/' + id : '');
        if (!jobUrl) fail();
        if (/^(completed|succeeded|success|done)$/.test(status)) {
          const content = new URL(jobUrl, base);
          content.pathname = content.pathname.replace(/\/$/, '') + '/content';
          return checkedAsset(await read(await call(content), 128 * 1024 * 1024), kind);
        }
        await delay(pollMs, undefined, {signal});
        body = await json(await call(jobUrl));
      }
    } catch (error) {
      throw new Error(signal.aborted ? TIMEOUT_TEXT : error.message === DENIED ? DENIED : UNAVAILABLE);
    }
  }

  function provider(kind, extra) {
    const ids = cfg => orderOfficialGenerationIds(generationIds(cfg || {}, 'official', kind), kind);
    const liveIds = () => ids(api.runtime.config.current?.() || api.config);
    // 用动态 getter 直接挂在注册对象上（不可再经 {...obj} 展开），确保登录后或升档后无需重启即可拿到最新默认模型。
    return {
      id: 'official',
      label: '官方模型',
      get models() { return liveIds(); },
      get defaultModel() { return liveIds()[0]; },
      defaultTimeoutMs: TIMEOUT[kind],
      isConfigured: ({cfg}) => Boolean(cfg?.models?.providers?.official?.apiKey && ids(cfg).length),
      ...extra,
    };
  }
  api.registerImageGenerationProvider?.(provider('image', {
    capabilities: {generate: {maxCount: 1}, edit: {enabled: false}},
    generateImage: async req => ({model: req.model, images: [await generate('image', req)]}),
  }));
  api.registerVideoGenerationProvider?.(provider('video', {
    capabilities: {generate: {maxVideos: 1}, imageToVideo: {enabled: false}, videoToVideo: {enabled: false}},
    generateVideo: async req => ({model: req.model, videos: [await generate('video', req)]}),
  }));
}
