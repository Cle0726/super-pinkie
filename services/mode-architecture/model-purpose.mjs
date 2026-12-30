// 同 laolao-model-kinds.js，输入能看图不代表输出能生图。
// 词的两头要是分隔符或数字，免得把 "video" 认进别的单词里（veo3、wan2.2-t2v 这类也能认出）。
const word = (list) => new RegExp(`(?:^|[-_.:@/\\s])(?:${list})(?=$|[-_.:@/\\s\\d])`, "i");
// 顺序就是优先级：先认检索类和「视频」字样，再认图片，最后认厂商的视频型号名（kling-image 仍算图片）。
const RULES = [
  ["other", word("embed|embedding|embeddings|rerank|reranker|moderation|ocr"), /向量|重排|审核/],
  ["video", word("video|videos|t2v|i2v|text2video|image2video|veo|sora"), /视频/],
  ["image", word("image|images|img|imagine|imagen|dall-?e|flux|sd|sdxl|stable-diffusion|seedream|seededit|midjourney|mj|ideogram|recraft|cogview|kolors|jimeng|nano-banana|t2i|text2image"), /生图|绘图|画图|图片|图像/],
  ["video", word("kling|seedance|vidu|hailuo|runway|pika|pixverse|ltx|cogvideox?"), null],
  ["voice", word("tts|stt|asr|speech|voice|audio|whisper|transcribe|realtime|cosyvoice|sovits"), /语音|配音/],
  ["music", word("music|suno|udio|lyria"), /音乐|作曲/],
  ["video", word("flow|cue|muse"), null],
];
/* ref 是 `服务商/模型 ID`，服务商名不参与判断。认不出的一律当对话模型。 */
export function modelKind(ref, name = "") {
  const text = String(ref || ""), id = text.slice(text.indexOf("/") + 1);
  for (const [kind, pattern, named] of RULES) if (pattern.test(id) || pattern.test(name) || named?.test(String(name))) return kind;
  return "chat";
}

import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {runtimeDist} from './session-titles.mjs';
import {resolveGatewayCliEntry} from './mode-constants.mjs';

export const chatModel = (model, provider = '') => model?.available !== false &&
  modelKind(provider + '/' + model?.id, model?.name) === 'chat';
export const fields = {image: 'imageGenerationModel', video: 'videoGenerationModel', voice: 'voiceModel'};
const plugin = 'pinkie-mode-architecture';
const primary = value => typeof value === 'string' ? value : value?.primary || '';
const directory = cfg => cfg.plugins?.entries?.[plugin]?.config?.generationModels || {};
export const generationIds = (cfg, provider) => directory(cfg)[provider] || [];
export function mediaIds(provider, rows) {
  return [...new Set(rows.filter(row => {
    const kind = modelKind(provider + '/' + row.id);
    return row.available !== false && (kind === 'image' || kind === 'video' || (kind === 'voice' && provider !== 'official'));
  }).map(row => row.id))].sort();
}

// Keep generation IDs out of the kernel's chat catalog. Update them in the same
// transaction as the provider so switching accounts cannot retain old choices.
export function replaceGeneration(cfg, provider, ids) {
  if (ids.length) {
    cfg.plugins ??= {};
    cfg.plugins.entries ??= {};
    const entry = cfg.plugins.entries[plugin] ??= {};
    entry.config ??= {};
    (entry.config.generationModels ??= {})[provider] = ids;
  } else delete directory(cfg)[provider];
  const defaults = cfg.agents?.defaults;
  for (const field of Object.values(fields)) {
    const ref = primary(defaults?.[field]);
    if (ref.startsWith(provider + '/') && !ids.includes(ref.slice(provider.length + 1))) delete defaults[field];
  }
}

export function cleanChatDefaults(cfg, provider, models) {
  const prefix = provider + '/';
  const valid = ref => !ref || (modelKind(ref) === 'chat' &&
    (!ref.startsWith(prefix) || models.some(m => prefix + m.id === ref)));
  for (const owner of [cfg.agents?.defaults, ...(cfg.agents?.list || [])]) {
    const value = owner?.model;
    if (!value) continue;
    if (Array.isArray(value.fallbacks)) value.fallbacks = value.fallbacks.filter(valid);
    if (!valid(primary(value))) {
      const next = value.fallbacks?.[0] || (models.length && prefix + models[0].id);
      if (!next) delete owner.model;
      else if (typeof value === 'string') owner.model = next;
      else value.primary = next;
    }
  }
}

async function coreProvider(kind, id, cfg) {
  const dist = runtimeDist(resolveGatewayCliEntry());
  if (!dist) return;
  const [file, method] = {
    image: ['image-generation-core', 'getImageGenerationProvider'],
    video: ['video-generation-core', 'getVideoGenerationProvider'],
    voice: ['realtime-voice', 'getRealtimeVoiceProvider'],
  }[kind];
  const sdk = await import(pathToFileURL(path.join(dist, 'plugin-sdk', file + '.js')).href);
  return sdk[method](id, cfg);
}

export async function generationCatalog(cfg, lookup = coreProvider) {
  const models = [];
  for (const [provider, ids] of Object.entries(directory(cfg))) {
    const account = cfg.models?.providers?.[provider];
    if (!account?.apiKey) continue;
    for (const kind of Object.keys(fields)) {
      const candidates = ids.filter(id => modelKind(provider + '/' + id) === kind);
      if (!candidates.length) continue;
      let supported;
      if (provider !== 'official') {
        // Query the installed registry, including its activation rules, for this candidate.
        try {
          const defaults = {...cfg.agents?.defaults, [fields[kind]]: {primary: provider + '/' + candidates[0]}};
          const impl = await lookup(kind, provider, {...cfg, agents: {...cfg.agents, defaults}});
          if (!impl || typeof impl[{image:'generateImage', video:'generateVideo', voice:'createBridge'}[kind]] !== 'function') continue;
          const rawConfig = cfg.talk?.providers?.[provider] || {};
          const providerConfig = impl.resolveConfig?.({cfg, rawConfig}) || rawConfig;
          if (impl.isConfigured && !impl.isConfigured({cfg, providerConfig})) continue;
          supported = new Set([impl.defaultModel, ...(impl.models || [])]);
        } catch { continue; }
      } else if (kind === 'voice') continue;
      for (const id of candidates) {
        if (supported && !supported.has(id)) continue;
        models.push({provider, id, kind, name: id, selected: primary(cfg.agents?.defaults?.[fields[kind]]) === provider + '/' + id});
      }
    }
  }
  const official = cfg.models?.providers?.official;
  return {models, officialChat: (official?.models || []).filter(m => chatModel(m, 'official')).map(m => m.id)};
}

export function registerGenerationChoices(api) {
  const config = api.runtime.config;
  api.registerGatewayMethod('pinkie.models.generation', async ({respond}) => {
    try { respond(true, await generationCatalog(config.current())); }
    catch { respond(false, undefined, {code: 'UNAVAILABLE', message: '暂时读不到生成模型。'}); }
  }, {scope: 'operator.read'});
  api.registerGatewayMethod('pinkie.models.setGeneration', async ({params, respond}) => {
    try {
      const ref = params?.model;
      const {models} = await generationCatalog(config.current());
      const row = models.find(m => m.provider + '/' + m.id === ref);
      if (!row) throw Error();
      const field = fields[row.kind];
      await config.mutateConfigFile({base: 'source', afterWrite: {mode: 'auto'}, mutate(draft) {
        if (!draft.models?.providers?.[row.provider] || !generationIds(draft, row.provider).includes(row.id)) throw Error();
        draft.agents ??= {};
        const defaults = draft.agents.defaults ??= {};
        const tools = draft.tools;
        if (row.kind !== 'voice' && ['minimal', 'messaging'].includes(tools?.profile) && !tools.allow) {
          tools.alsoAllow = [...new Set([...(tools.alsoAllow || []), row.kind + '_generate'])];
        }
        const old = defaults[field];
        defaults[field] = {...(typeof old === 'object' ? old : {}), primary: ref};
      }});
      respond(true, {model: ref, kind: row.kind});
    } catch { respond(false, undefined, {code: 'INVALID_REQUEST', message: '没能切换生成模型，请刷新后再试。'}); }
  }, {scope: 'operator.admin'});
}
