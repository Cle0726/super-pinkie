import path from 'node:path';
import {pathToFileURL} from 'node:url';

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

// Store only the id and purpose, including aliases whose ID alone is ambiguous.
function purpose(model, provider) {
  if (model?.supported_endpoint_types?.includes?.('image-generation')) return 'image';
  return modelKind(provider + '/' + model?.id, model?.display_name || model?.displayName || model?.name);
}
export const chatModel = (model, provider = '') => model?.available !== false && purpose(model, provider) === 'chat';
export const fields = {image: 'imageGenerationModel', video: 'videoGenerationModel', voice: 'voiceModel'};
const plugin = 'pinkie-mode-architecture';
const primary = value => typeof value === 'string' ? value : value?.primary || '';
const directory = cfg => cfg.plugins?.entries?.[plugin]?.config?.generationModels || {};
export const generationEntries = (cfg, provider) => directory(cfg)[provider] || [];
export const generationIds = (cfg, provider, kind) => generationEntries(cfg, provider)
  .filter(entry => entry.kind === kind).map(entry => entry.id);
export function mediaEntries(provider, rows) {
  const byId = new Map();
  for (const row of rows) {
    if (row.available === false) continue;
    const kind = purpose(row, provider);
    if (kind === 'image' || kind === 'video' || (kind === 'voice' && provider !== 'official')) byId.set(row.id, kind);
  }
  return [...byId.keys()].sort().map(id => ({id, kind: byId.get(id)}));
}

// Keep generation IDs out of the kernel's chat catalog. Update them in the same
// transaction as the provider so switching accounts cannot retain old choices.
export function replaceGeneration(cfg, provider, entries) {
  if (entries.length) {
    cfg.plugins ??= {};
    cfg.plugins.entries ??= {};
    const entry = cfg.plugins.entries[plugin] ??= {};
    entry.config ??= {};
    (entry.config.generationModels ??= {})[provider] = entries;
  } else delete directory(cfg)[provider];
  const defaults = cfg.agents?.defaults;
  const allowed = new Map(entries.map(({id, kind}) => [provider + '/' + id, kind]));
  for (const [kind, field] of Object.entries(fields)) {
    const value = defaults?.[field];
    if (!value) continue;
    const keep = ref => !ref.startsWith(provider + '/') || allowed.get(ref) === kind;
    if (Array.isArray(value.fallbacks)) value.fallbacks = value.fallbacks.filter(keep);
    if (!keep(primary(value))) {
      if (value.fallbacks?.length) value.primary = value.fallbacks.shift();
      else delete defaults[field];
    }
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
      const next = value.fallbacks?.shift() || (models.length && prefix + models[0].id);
      if (!next) delete owner.model;
      else if (typeof value === 'string') owner.model = next;
      else value.primary = next;
    }
  }
}

async function coreProvider(kind, id, cfg) {
  // Chat-only callers (including the standalone workbench) need no gateway runtime.
  const {runtimeDist} = await import('./session-titles.mjs');
  const {resolveGatewayCliEntry} = await import('./mode-constants.mjs');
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
  for (const provider of Object.keys(directory(cfg))) {
    const account = cfg.models?.providers?.[provider];
    if (!account?.apiKey) continue;
    for (const kind of Object.keys(fields)) {
      const candidates = generationIds(cfg, provider, kind);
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
        if (!draft.models?.providers?.[row.provider] || !generationIds(draft, row.provider, row.kind).includes(row.id)) throw Error();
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
