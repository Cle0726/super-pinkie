import fs from 'node:fs';
import path from 'node:path';
import {MODEL_CATALOG_LIMIT, OFFICIAL_ID, officialModelId, withVisionInput, workingContext} from './model-setup.mjs';

const POLL_MS = 5 * 60_000;
const MIN_REQUEST_GAP_MS = 30_000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const MODEL_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9_.:-]*)*$/;
import {chatModel, cleanChatDefaults, generationEntries, mediaEntries, replaceGeneration} from './model-purpose.mjs';
// Keep the default's scope consistent with the startup migration in setup.py.
const NON_CHAT_VISION_ID = /imagine|image|video|veo-|embed|tts|whisper|speech|audio|transcri|rerank|moderation|search/i;
// 从 ID 认出它是哪个模型（和 ui/injections/laolao-model-picker.js 的 idBrand 同一套规则，测试守着两边一致）。
// 仅第三方自动发现依赖名字识别；官方目录的别名可以没有品牌或版本号。
const KNOWN_MODEL = /^(?:(?:gemini|gemma|veo|claude|codex|gpt|o1|o3|o4|grok|groq|deepseek|mistral|kimi|moonshot|glm|zai|llama|ollama|minimax|doubao|perplexity|hunyuan|spark|space-bunny|tab)|(?:qwen|qwq)\d*|hy\d+[a-z]*)(?:[-_.:]|$)|^(?:mimo|step)[-_.]|^generalv\d|^4\.0ultra$/i;
// 名单里没有的牌子，只要名字带版本号（typhoon-v2.5、phi-4、yi-34b）就是个真模型，照样收，归在「其他模型」。
// 12-23 用户加了讯飞 Spark，因为不在名单里被悄悄跳过。没有版本号的（auto、smart、copilot-search-a）和上游的备用线路仍然不收。
const VERSIONED_MODEL = /^[a-z][a-z0-9.]*(?:[-_][a-z0-9.]+)*?[-_][a-z]{0,2}\d+(?:\.\d+)*[a-z]?(?=[-_.:]|$)/i;
const BACKUP_ROUTE = /[-_](?:secondary|internal|fallback)$/i;
const DOUBAO_WEB = /^doubao-web\/(auto|expert|fast|think)$/i;
export function doubaoWebName(id, configuredName) {
  const match = DOUBAO_WEB.exec(String(id || ''));
  if (!match) return '';
  const mode = match[1].toLowerCase();
  const name = String(configuredName || '').trim();
  if (name && name.toLowerCase() !== match[0].toLowerCase()
    && !/^(?:auto|expert|fast|think)\s*[·•]\s*doubao-web$/i.test(name)) return name;
  return `豆包对话（${{auto: '自动', expert: '专家', fast: '快速', think: '深度思考'}[mode]}）`;
}
export function recognizedModelId(id) {
  const value = String(id || '');
  const model = value.split('/').at(-1);
  return DOUBAO_WEB.test(value) || KNOWN_MODEL.test(model) || VERSIONED_MODEL.test(model) && !BACKUP_ROUTE.test(model);
}
const EFFORT_SUFFIX = /-(?:extra-low|non-reasoning|reasoning|thinking|tiered|adaptive|xhigh|high|medium|low)$/i;
const VERIFIED_GPT6 = /^(?:gpt-6-(?:astra|sol|luna)|gpt-6\.1-sol)$/;
const GPT6_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
const CLEKK_NATIVE_EFFORTS=new Map([
  ...['gpt-5.4','gpt-5.4-mini','gpt-5.5'].map(id=>[id,['none','low','medium','high','xhigh']]),
  ...['gpt-6-astra','gpt-6.1-sol'].map(id=>[id,[...GPT6_EFFORTS]]),
  ...['gpt-6-sol','gpt-6-luna','gpt-5.6-sol','gpt-5.6-terra','gpt-5.6-luna'].map(id=>[id,['none',...GPT6_EFFORTS]]),
]);
// WorkBuddy's OpenAI-compatible route streams reasoning_content. Opt new
// catalog entries in by default instead of maintaining a model-ID allowlist.
// Existing user-customized entries are never rewritten by this migration.
const workBuddyThinkingCompat = () => ({supportsReasoningEffort: true, supportedReasoningEfforts: ['high']});
const noReasoningCompat = entry => !entry.compat || (Object.keys(entry.compat).length === 1 && Object.hasOwn(entry.compat, 'supportsPromptCacheKey'));
// The loopback vision default (setup.py and discovery) turns ['text'] into ['text','image'];
// such an entry is still untouched, so it must still recover reasoning (11-21: 63 stuck off).
function isAutoDiscoveredPlaceholder(entry) {
  return entry?.name === modelName(entry.id)
    && entry.reasoning === false && noReasoningCompat(entry) && Array.isArray(entry.input)
    && entry.input[0] === 'text' && (entry.input.length === 1 || entry.input.length === 2 && entry.input[1] === 'image');
}
function isAutoDiscoveredWorkBuddy(entry) {
  return entry?.id?.startsWith('workbuddy/') && isAutoDiscoveredPlaceholder(entry);
}


// 版本号常写成「5-5」这样用 - 分隔的一两位数字段（代表 5.5）：拼名字前先把这种相邻的数字段
// 合并成带点的版本号，不然会拆成两个独立单词（「Claude Opus 5 5」而不是「Claude Opus 5.5」）。
// 只合并 1-2 位的数字对，像日期尾巴（claude-opus-4-20250514）那样的长数字不会被误合并。
function joinVersionDigits(parts) {
  const merged = [];
  for (const part of parts) {
    const prev = merged.at(-1);
    if (prev !== undefined && /^\d{1,2}$/.test(prev) && /^\d{1,2}$/.test(part)) merged[merged.length - 1] = `${prev}.${part}`;
    else merged.push(part);
  }
  return merged;
}

function modelName(id) {
  const doubao = doubaoWebName(id);
  if (doubao) return doubao;
  const parts = id.split('/');
  const model = parts.pop();
  const words = {gpt: 'GPT', glm: 'GLM', deepseek: 'DeepSeek', minimax: 'MiniMax',
    kimi: 'Kimi', qwen: 'Qwen', zai: 'Z.AI', workbuddy: 'WorkBuddy', spark: '讯飞星火'};
  const label = joinVersionDigits(model.split(/[-_]/)).map((part) => words[part.toLowerCase()]
    || (/^hy\d/i.test(part) ? part.toUpperCase()
      : part ? part[0].toUpperCase() + part.slice(1) : part)).join(' ').replace(/^GPT (?=\d)/, 'GPT-');
  const route = parts.map((part) => words[part.toLowerCase()] || part).join('/');
  if (route === 'WorkBuddy') return /^deepseek[-_]/i.test(model) ? `${label} · WB` : label;
  return route ? `${label} · ${route}` : label;
}


function isAutoDiscoveredGpt6(entry) {
  return entry && VERIFIED_GPT6.test(entry.id) && entry.name === modelName(entry.id)
    && entry.reasoning === false && entry.contextWindow === 128000
    && entry.contextTokens === 128000 && !entry.compat
    && Array.isArray(entry.input) && entry.input.length === 1 && entry.input[0] === 'text';
}

// Explicit upstream capabilities are authoritative; missing fields stay unknown.
export function upstreamReasoningCapabilities(payload, ids = new Set(chatModelIds(payload))) {
  const result = new Map();
  const allowed = new Set(['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'adaptive', 'max', 'ultra']);
  for (const entry of payload.data) {
    if (!ids.has(entry?.id) || entry.available === false) continue;
    const raw = entry.supported_reasoning_efforts ?? entry.reasoning_efforts
      ?? entry.compat?.supportedReasoningEfforts ?? entry.capabilities?.reasoning?.efforts;
    if (!Array.isArray(raw) || !raw.length || raw.length > 10
      || raw.some(level => typeof level !== 'string' || !allowed.has(level.toLowerCase()))) continue;
    result.set(entry.id, [...new Set(raw.map(level => level.toLowerCase()))]);
  }
  return result;
}

function isLegacyAutoDiscoveredGpt6(entry) {
  return entry && VERIFIED_GPT6.test(entry.id)
    && isAutoDiscoveredGpt6({...entry, name: modelName(entry.id)})
    && entry.name === modelName(entry.id).replace(/^GPT-/, 'GPT ');
}

function isVerifiedTextOnlyGpt6(entry) {
  return entry && VERIFIED_GPT6.test(entry.id) && entry.name === modelName(entry.id)
    && entry.reasoning === true && entry.contextWindow === 128000
    && entry.contextTokens === 128000 && Array.isArray(entry.input)
    && entry.input.length === 1 && entry.input[0] === 'text'
    && [JSON.stringify(GPT6_EFFORTS),JSON.stringify(GPT6_EFFORTS.slice(0,-1))].includes(JSON.stringify(entry.compat?.supportedReasoningEfforts));
}

function validChatId(id, providerId) {
  return (providerId === OFFICIAL_ID ? officialModelId(id) : typeof id === 'string' && id.length <= 128 && MODEL_ID.test(id))
    && chatModel({id}, providerId);
}

export function chatModelIds(payload, providerId) {
  if (!Array.isArray(payload?.data) || payload.data.length > MODEL_CATALOG_LIMIT) throw new Error('上游模型列表格式不正确');
  return [...new Set(payload.data.filter(entry => validChatId(entry?.id, providerId) && chatModel(entry, providerId))
    .map(entry => entry.id))];
}

// A label is presentation only. Never replace the route, a curated name, or a user edit.
function officialLabels(payload, ids) {
  const labels = new Map();
  for (const row of payload.data) {
    if (!ids.has(row?.id) || row.available === false || labels.has(row.id)) continue;
    for (const raw of [row.display_name, row.displayName, row.name]) {
      const label = typeof raw === 'string' ? raw.trim() : '';
      if (label && label !== row.id && label.length <= 160 && !/[<>\p{Cc}\p{Bidi_Control}]/u.test(label)) {
        labels.set(row.id, label);
        break;
      }
    }
  }
  return labels;
}

// Read total-window metadata only. Output limits and input limits are separate
// budgets, and an ID advertised without a window must keep its local settings.
export function upstreamContextWindows(payload, ids = new Set(chatModelIds(payload))) {
  const windows = new Map();
  for (const entry of payload.data) {
    if (!ids.has(entry?.id) || entry.available === false) continue;
    const values = ['context_window', 'context_length', 'contextWindow', 'contextLength']
      .map((key) => entry[key]).filter((value) => typeof value === 'number'
        && Number.isSafeInteger(value) && value > 0 && value <= 100_000_000);
    if (!values.length) continue;
    // Conflicting aliases or duplicate rows never inflate the declared window.
    const window = Math.min(...values, windows.get(entry.id) ?? Infinity);
    windows.set(entry.id, window);
  }
  return windows;
}

export function newModelEntries(current, ids, {verifiedGpt6 = false, verifiedWorkBuddy = false, contextWindows = new Map(), explicitId, providerId, labels} = {}) {
  const known = new Set(current.map((entry) => entry.id));
  const official = providerId === OFFICIAL_ID;
  return ids.filter((id) => chatModel({id}, providerId) && !known.has(id) && (official || recognizedModelId(id) || id === explicitId)).map((id) => {
    const name = official ? labels?.get(id) || id : modelName(id);
    const base = id.replace(EFFORT_SUFFIX, '');
    const sibling = current.find((entry) => entry.id === base)
      || current.find((entry) => entry.id !== id && entry.id.replace(EFFORT_SUFFIX, '') === base);
    const context = contextWindows.get(id);
    const contextFields = context ? {contextWindow: context, contextTokens: context} : {};
    if (sibling) return {...structuredClone(sibling), id, name, reasoning: true,
      contextTokens: sibling.contextWindow || sibling.contextTokens, ...contextFields};
    // Reasoning is a transport capability: always pass it through. Providers
    // that do not return reasoning simply produce no thinking block; guessing
    // "false" from an unfamiliar ID would hide real reasoning_content.
    const verified = verifiedGpt6 && VERIFIED_GPT6.test(id);
    const workBuddy = verifiedWorkBuddy && id.startsWith('workbuddy/');
    return {
      id, name, reasoning: true,
      input: ['text', 'image'], contextWindow: 128000, contextTokens: 128000, ...contextFields,
      ...(verified ? {compat: {supportedReasoningEfforts: [...GPT6_EFFORTS]}} : workBuddy ? {compat: workBuddyThinkingCompat()} : {}),
    };
  });
}

async function readLimitedJson(response) {
  if (!response.ok) throw new Error(`上游模型列表请求失败 (${response.status})`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('上游模型列表为空');
  let size = 0;
  const chunks = [];
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2_000_000) {
      await reader.cancel();
      throw new Error('上游模型列表过大');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function capabilityOverrides(api) {
  try {
    const dir = api?.runtime?.state?.resolveStateDir?.();
    if (!dir) return {};
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'pinkie-model-setup.json'), 'utf8'));
    const caps = raw?.capabilities;
    return caps && typeof caps === 'object' ? caps : {};
  } catch { return {}; }
}

export function createModelSynchronizer(api, {fetchImpl = fetch, now = Date.now} = {}) {
  let pending;
  let lastChecked = 0;
  let lastResult = {added: 0, available: 0, checkedAt: 0};

  async function run({providerId, explicitId, chat=false}={}) {
    const snapshot = api.runtime.config.current();
    const providers = snapshot?.models?.providers || {};
    const configured = Object.entries(providers).filter(([name, provider]) => (!providerId || providerId === name) &&
      provider?.baseUrl && typeof provider.apiKey === 'string' && provider.apiKey.trim());
    if (!configured.length) {
      throw new Error('模型上游地址或密钥未配置');
    }
    const capOverrides = capabilityOverrides(api);
    const hasCustomContext = (providerName, modelId) => typeof capOverrides[`${providerName}/${modelId}`]?.contextWindow === 'number';
    const disabledVision = (providerName, modelId) => capOverrides[`${providerName}/${modelId}`]?.vision === false;
    const disabledReasoning = (providerName, modelId) => capOverrides[`${providerName}/${modelId}`]?.reasoning === false;
    const results = await Promise.allSettled(configured.map(async ([name, provider]) => {
      const base = new URL(provider.baseUrl.endsWith('/') ? provider.baseUrl : `${provider.baseUrl}/`);
      const loopback = LOOPBACK_HOSTS.has(base.hostname);
      if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password ||
          (base.protocol === 'http:' && !loopback)) {
        throw new Error(`${name} 模型上游地址不安全`);
      }
      const response = await fetchImpl(new URL('models', base), {
        headers: {...provider.headers, Authorization: `Bearer ${provider.apiKey}`},
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      const revoked = name === OFFICIAL_ID && [401, 403].includes(response.status);
      const payload = revoked ? {data: []} : await readLimitedJson(response);
      if (revoked) await response.body?.cancel();
      const catalog = chatModelIds(payload, name);
      if (explicitId && !catalog.includes(explicitId)) throw Error('该上游未返回指定的聊天模型。');
      const ids = explicitId ? [explicitId] : catalog;
      const allowed = new Set(ids);
      const contextWindows = upstreamContextWindows(payload, allowed);
      const declaredEfforts = upstreamReasoningCapabilities(payload, allowed);
      const labels = name === OFFICIAL_ID ? officialLabels(payload, allowed) : new Map();
      const nameUpdates = (explicitId ? [] : provider.models || []).filter(entry =>
        (!entry.name || entry.name === entry.id) && labels.has(entry.id)
      ).map(entry => ({id: entry.id, before: entry.name, label: labels.get(entry.id)}));
      const reasoningPending = (provider.models || []).flatMap(entry => {
        if (!noReasoningCompat(entry) || !ids.includes(entry.id) || disabledReasoning(name, entry.id)) return [];
        const generated=[modelName(entry.id),modelName(entry.id).replace(/^GPT-/, 'GPT ')].includes(entry.name);
        const efforts = declaredEfforts.get(entry.id)
          || (name === 'clekk' && (generated || entry.reasoning===true) ? CLEKK_NATIVE_EFFORTS.get(entry.id) : null);
        return efforts ? [{id: entry.id, before: JSON.stringify(entry), efforts}] : [];
      });
      const contextUpdates = (explicitId ? [] : provider.models || []).flatMap((entry) => {
        const window = contextWindows.get(entry.id);
        // 自定义窗口只能往小调：比上游真实窗口还大时，请求会超出上游单帧上限，压缩后仍反复越线。
        const custom = hasCustomContext(name, entry.id) ? capOverrides[`${name}/${entry.id}`].contextWindow : undefined;
        if (custom !== undefined && !(window && window < custom)) return [];
        const tokens = workingContext(window, capOverrides[`${name}/${entry.id}`]?.contextLimit);
        return window && (entry.contextWindow !== window || entry.contextTokens !== tokens)
          ? [{id: entry.id, window, tokens, beforeWindow: entry.contextWindow, beforeTokens: entry.contextTokens, customWindow: custom}] : [];
      });
      // This account's clekk GPT-6 endpoints were verified with reasoning_effort.
      // A different provider advertising the same ID is not proof its key can invoke it.
      const verifiedGpt6 = name === 'clekk';
      const verifiedWorkBuddy = name === 'mm';
      const workBuddyPending = verifiedWorkBuddy ? (provider.models || [])
        .filter((entry) => ids.includes(entry.id) && isAutoDiscoveredWorkBuddy(entry) && !disabledReasoning(name, entry.id)) : [];
      const autoThinkingPending = (provider.models || []).filter((entry) =>
        ids.includes(entry.id) && isAutoDiscoveredPlaceholder(entry) && !disabledReasoning(name, entry.id)
        && !workBuddyPending.includes(entry)
        && !reasoningPending.some((change) => change.id === entry.id));
      const legacy = verifiedGpt6 ? (provider.models || [])
        .filter((entry) => ids.includes(entry.id) && isLegacyAutoDiscoveredGpt6(entry) && !disabledVision(name, entry.id) && !disabledReasoning(name, entry.id)) : [];
      // Official GPT-6 modality specs include image input. Also auto-upgrade previously synced
      // official-service text-only chat models so every official model supports vision by default
      // unless explicitly turned off (vision: false) in pinkie-model-setup.json.
      const imagePending = [
        ...(verifiedGpt6 ? (provider.models || [])
          .filter((entry) => ids.includes(entry.id) && isVerifiedTextOnlyGpt6(entry) && !disabledVision(name, entry.id)) : []),
        ...(name === OFFICIAL_ID ? (provider.models || [])
          .filter((entry) => ids.includes(entry.id) && !NON_CHAT_VISION_ID.test(entry.id)
            && !(Array.isArray(entry.input) && entry.input.includes('image')) && !disabledVision(name, entry.id)) : []),
      ];
      const known = new Set((provider.models || []).map((entry) => entry.id));
      const additions = newModelEntries(provider.models || [], ids, {providerId: name, labels, explicitId, verifiedGpt6, verifiedWorkBuddy, contextWindows}).map(entry => {
        if (entry.contextWindow) entry.contextTokens = workingContext(entry.contextWindow, capOverrides[`${name}/${entry.id}`]?.contextLimit);
        if (name === 'mm') entry.compat = {supportsPromptCacheKey: true, ...entry.compat};
        const vision = capOverrides[`${name}/${entry.id}`]?.vision;
        // 默认所有新发现聊天模型均支持视觉（能看图片），仅用户显式关闭（vision: false）时按关闭处理。
        if (typeof vision === 'boolean') entry.input = withVisionInput(entry.input, vision);
        else if (!NON_CHAT_VISION_ID.test(entry.id)) entry.input = withVisionInput(entry.input, true);
        const efforts = declaredEfforts.get(entry.id);
        return efforts ? {...entry, reasoning: true, compat: {...entry.compat, supportsReasoningEffort: true, supportedReasoningEfforts: efforts}} : entry;
      });
      if (explicitId) {
        return {name,available:1, additions,legacy:[],imagePending:[],workBuddyPending:[],autoThinkingPending:[],
          reasoningPending:[],contextUpdates:[],contextUpdated:0,contextCapped:[],unnamed:0,baseUrl:provider.baseUrl};
      }
      const media = mediaEntries(name, payload.data.filter(row => officialModelId(row?.id)));
      const mediaChanged = JSON.stringify(media) !== JSON.stringify(generationEntries(snapshot, name));
      const removed = (provider.models || []).filter(m => name === OFFICIAL_ID ? !allowed.has(m.id) : !chatModel(m, name)).map(m => m.id);
      return {name, media, mediaChanged, removed, baseUrl:provider.baseUrl, available: ids.length, unnamed: name === OFFICIAL_ID ? 0 : ids.filter((id) => !known.has(id) && !recognizedModelId(id)).length,
        additions, nameUpdates,
        legacy, imagePending, workBuddyPending, autoThinkingPending, reasoningPending, contextUpdates, contextUpdated: 0, contextCapped: []};
    }));
    const successes = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
    if (!successes.length) throw results[0].reason;
    const changes = successes.filter((result) => result.mediaChanged || result.removed?.length || result.additions.length || result.nameUpdates?.length || result.legacy.length || result.imagePending.length || result.workBuddyPending.length || result.autoThinkingPending.length || result.reasoningPending.length || result.contextUpdates.length);
    if (changes.length) {
      await api.runtime.config.mutateConfigFile({
        base: 'source', afterWrite: {mode: 'auto'},
        mutate(draft) {
          for (const result of changes) {
            const {name, additions: entries, legacy, imagePending, workBuddyPending, contextUpdates} = result;
            const provider = draft.models?.providers?.[name];
            if (provider?.baseUrl !== result.baseUrl || provider?.apiKey !== providers[name].apiKey) throw Error('模型上游已变更，请重新同步。');
            const models = provider?.models;
            if (!Array.isArray(models)) throw new Error(`${name} 模型配置已改变，稍后重试`);
            if (result.mediaChanged) replaceGeneration(draft, name, result.media);
            if (result.removed?.length) {
              const removed = new Set(result.removed);
              for (let i = models.length - 1; i >= 0; i--) if (removed.has(models[i].id)) models.splice(i, 1);
            }
            const live = new Set(models.map((model) => model.id));
            result.inserted = [];
            for (const entry of entries) if (!live.has(entry.id)) {
              models.push(entry); live.add(entry.id); result.inserted.push(entry.id);
            }
            if (result.removed?.length) cleanChatDefaults(draft, name, models);
            for (const old of legacy) {
              const entry = models.find((model) => model.id === old.id);
              if (!isLegacyAutoDiscoveredGpt6(entry)) continue;
              entry.name = modelName(entry.id);
              entry.reasoning = true;
              entry.input = ['text', 'image'];
              entry.compat = {supportedReasoningEfforts: [...GPT6_EFFORTS]};
            }
            for (const old of imagePending) {
              const entry = models.find((model) => model.id === old.id);
              if (entry && (isVerifiedTextOnlyGpt6(entry) || name === OFFICIAL_ID)) entry.input = withVisionInput(entry.input, true);
            }
            for (const old of workBuddyPending) {
              const entry = models.find((model) => model.id === old.id);
              if (!isAutoDiscoveredWorkBuddy(entry)) continue;
              entry.reasoning = true;
              entry.compat = {...entry.compat, ...workBuddyThinkingCompat()};
            }
            for (const old of result.autoThinkingPending) {
              const entry = models.find((model) => model.id === old.id);
              if (isAutoDiscoveredPlaceholder(entry)) entry.reasoning = true;
            }
            for (const change of result.reasoningPending) {
              const entry = models.find(model => model.id === change.id);
              if (!entry || JSON.stringify(entry) !== change.before) continue;
              entry.reasoning = true;
              entry.compat = {...entry.compat, supportsReasoningEffort: true, supportedReasoningEfforts: change.efforts};
            }
            for (const update of result.nameUpdates || []) {
              const entry = models.find(model => model.id === update.id);
              if (entry && entry.name === update.before) entry.name = update.label;
            }
            result.contextUpdated = 0;
            result.contextCapped = [];
            for (const update of contextUpdates) {
              const entry = models.find((model) => model.id === update.id);
              // A concurrent configuration edit wins; the next poll can reconcile it.
              if (!entry || entry.contextWindow !== update.beforeWindow || entry.contextTokens !== update.beforeTokens) continue;
              entry.contextWindow = update.window;
              entry.contextTokens = update.tokens;
              result.contextUpdated++;
              if (update.customWindow !== undefined) {
                const notice = `${name}/${update.id} 自定义上下文窗口 ${update.customWindow} 超过上游声明的 ${update.window}，已按上游取 ${update.window}`;
                result.contextCapped.push(notice);
                api.logger?.warn?.(`[model-sync] ${notice}`);
              }
            }
          }
        },
      });
    }
    if (chat) {
      const addedModels = successes.flatMap(r=>(r.inserted || []).map(id=>r.name+'/'+id));
      const failedProviders = configured.filter((_,i)=>results[i].status==='rejected').map(([name])=>name);
      lastChecked = 0;
      return {ok:!failedProviders.length, added:addedModels.length, addedModels:addedModels.slice(0,80),
        ...(explicitId?{model:providerId+'/'+explicitId,alreadyPresent:!addedModels.length}:{}),
        failedProviders, providers:successes.map(r=>({id:r.name,available:r.available,unnamed:r.unnamed}))};
    }
    lastChecked = now();
    lastResult = {
      added: successes.reduce((sum, result) => sum + result.additions.length, 0),
      upgraded: successes.reduce((sum, result) => sum + new Set([...result.legacy,...result.imagePending,...result.workBuddyPending,...result.autoThinkingPending,...result.reasoningPending].map(row=>row.id)).size, 0),
      contextUpdated: successes.reduce((sum, result) => sum + result.contextUpdated, 0),
      contextCapped: successes.flatMap((result) => result.contextCapped),
      available: successes.reduce((sum, result) => sum + result.available, 0),
      checkedAt: lastChecked,
      providers: Object.fromEntries(successes.map(({name, available, additions, legacy, imagePending, workBuddyPending, autoThinkingPending, reasoningPending, contextUpdated}) =>
        [name, {available, added: additions.length, upgraded: new Set([...legacy,...imagePending,...workBuddyPending,...autoThinkingPending,...reasoningPending].map(row=>row.id)).size, contextUpdated}])),
      unnamed: successes.reduce((sum, result) => sum + result.unnamed, 0),
      failed: results.filter((result) => result.status === 'rejected').length,
    };
    return lastResult;
  }

  return {
    async catalog({providerId,explicitId}={}) {
      if (providerId!==undefined && (typeof providerId!=='string' || !providerId.trim() || providerId!==providerId.trim()))
        throw Error('请提供已配置的服务商标识。');
      if (explicitId!==undefined && (!providerId || !validChatId(explicitId, providerId)))
        throw Error('添加时必须指定已配置的服务商和准确的聊天模型 ID。');
      // Never reuse a cached count as evidence of a user-requested write.
      try { return await run({providerId, explicitId, chat:true}); }
      catch { throw Error(explicitId ? '添加未确认：请核对服务商和上游实际返回的聊天模型 ID。' :
        '未能确认同步结果，请检查已配置的服务商及连接。'); }
    },
    sync({force = false} = {}) {
      if (pending) return pending;
      if (!force && lastChecked && now() - lastChecked < MIN_REQUEST_GAP_MS) return Promise.resolve(lastResult);
      pending = run().finally(() => { pending = undefined; });
      return pending;
    },
  };
}

export function registerModelSync(api) {
  const synchronizer = createModelSynchronizer(api);
  let timer;
  let stopped = false;
  api.registerService?.({
    id: 'pinkie-model-sync',
    start(ctx) {
      stopped = false;
      const poll = () => {
        if (stopped) return;
        void synchronizer.sync().catch((error) => ctx.logger.warn(`模型同步暂时失败：${error.message}`));
      };
      poll();
      timer = setInterval(poll, POLL_MS);
      timer.unref?.();
    },
    stop() { stopped = true; if (timer) clearInterval(timer); timer = undefined; },
  });
  api.registerGatewayMethod('pinkie.models.sync', async ({respond}) => {
    try { respond(true, await synchronizer.sync()); }
    catch (error) { respond(false, undefined, {code: 'UNAVAILABLE', message: error.message}); }
  }, {scope: 'operator.admin'});
  return synchronizer;
}
