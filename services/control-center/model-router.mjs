// 按「模型」粒度的免费优先链路与全场景自动降级路由代理（挂载在 /v1/chat/completions、/v1/responses、/v1/messages、/v1/images/generations）：
// - 与 New-API 渠道优先级（免费外部 API -> 限免桥 -> 自有池 -> 高价值配额）协同，实现「同模型免费渠道优先 + 跨模型平滑降级兜底」
// - 严格以「模型」而非「渠道」为单位做首字超时（TTFB）检测、冷却与故障转移：单个模型超时/429/5xx/上游鉴权失效绝不影响同渠道上的其他模型
// - 严格区分「用户自身鉴权/套餐无权/余额不足/请求体错」（原样返回，绝不越权）与「上游渠道故障」（含上游 401/402/403/404、假 200 报错、流式卡死）
// - 跳过当前套餐无权的候选模型不消耗重试额度，并自动以多供应商免费保底网收尾，保证只要存在任一可用线路就不会让用户调用失败
// - 支持 SQLite 持久化自定义每模型超时时间、兜底模型链与冷却时长，并在冷却结束后自动半开探测恢复主模型。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';
import {enrichModelsListPayload, resolveModelSpec} from './model-catalog-meta.mjs';
import {createRouterMetrics} from './router-metrics.mjs';
import {
  createRouterHealth,
  requestHasTools,
  requestHasDeveloperRole,
  sanitizeRequestBody,
  extractMultipartModel,
  replaceMultipartModel,
  looksLikeErrorPayload,
  inspectSseLines,
  writeSseErrorFrame,
  writeJsonAsSse,
} from './router-health.mjs';

export {requestHasTools, requestHasDeveloperRole, sanitizeRequestBody, extractMultipartModel, replaceMultipartModel};

export const ROUTED_V1_PATHS = new Set([
  '/v1/models',
  '/v1/chat/completions',
  '/v1/responses',
  '/v1/messages',
  '/v1/images/generations',
  '/v1/audio/speech',
  '/v1/audio/transcriptions',
]);

// 全档位（free/plus/pro/max/dev）均已开放的多供应商「轻量级日常 & 通用保底」链：
// 严格只放轻量级免费快模（绝不混入重型/付费旗舰），按实测延迟、工具兼容性与多厂商容灾排序：
// 腾讯 WorkBuddy -> Gonka/a2agent -> 智谱/千问办公限免 -> MiniMax -> Bazaarlink ->
// Cloudflare Workers AI -> 免费聚合(1+2) -> 讯飞10亿 -> Pollinations
export const LIGHTWEIGHT_SAFETY_CHAIN = Object.freeze([
  'hy4-flash',
  'deepseek-v4-flash',
  'glm-5.3-flash',
  'qwen3.8-flash',
  'flash',
  'minimax-m3.1-flash',
  'deepseek-v4.1-flash',
  'kimi-k3.2-flash',
  'minimax-m3',
  'deepseek-flash',
  'qwen3.7-flash',
  '@cf/zai-org/glm-4.7-flash',
  'auto-fast',
  'spark-x2.6',
  'openai',
]);

// 全档位实测可用看图且支持工具调用的免费轻量级快模链：当用户给纯文本小模型发图片被上游拒绝时，
// 仅把这一轮带图请求无缝切到以下已验证能看图的免费轻量模型（不冷却原模型的纯文本对话，也不越级扣付费模型）。
export const LIGHTWEIGHT_VISION_CHAIN = Object.freeze([
  'hy4-flash',
  'deepseek-v4.1-flash',
  'glm-5.3-flash',
  'qwen3.8-flash',
  'flash',
  'kimi-k3.2-flash',
  'minimax-m3.1-flash',
  'minimax-m3',
  'qwen3.7-flash',
  'subq-savant-1.5',
  'mistral-medium',
  'agnes-3.0-flash',
]);

// 手机端 / 日常轻量入口虚拟别名（映射到 LIGHTWEIGHT_SAFETY_CHAIN 首选与全链兜底）
export const LIGHTWEIGHT_ALIAS_MODELS = new Set([
  'phone-default',
  'pinkie-light',
  'pinkie-fast-light',
  'light-default',
]);

// 实时最速轻量别名：按当前套餐可用权限 + 实时 EWMA 首字延迟动态选最快的轻量模型（如白板整理）
export const FASTEST_LIGHT_ALIAS_MODELS = new Set([
  'pinkie-fast-light',
]);

// 所有文本模型的通用保底网，直接复用轻量级免费链（保证日常与兜底都不消耗重型付费额度）
export const UNIVERSAL_CHAT_SAFETY_NET = LIGHTWEIGHT_SAFETY_CHAIN;

const LIGHTWEIGHT_SET = new Set(LIGHTWEIGHT_SAFETY_CHAIN.map(m => m.toLowerCase()));
const HEAVY_MODEL_RE = /opus|sonnet|claude-|gpt-5\.|gpt-6|6\.3|6\.2|6\.1|qwen4-max|qwen3\.8-max|qwen3\.5-397b|deepseek-v4-pro|glm-5\.[234]$|glm-5\.3$|kimi-k3$|kimi-k3\.1|kimi-k2\.[678]|minimax-m4|gemini-4-|gemini-3\.8|gemini-helium|gemini-web-|dot-|cue-|muse-|hark-|aws-smart|aws-balanced|step-5|llama-3\.3-70b|qwen2\.5-vl-72b|gpt-oss-120b|auto-reasoning|pro$|image|banana|imagen|dall-e|flux|video|veo|omni-1\.2/i;

export function isLightweightModel(model) {
  const clean = String(model || '').trim().toLowerCase();
  if (!clean) return false;
  if (LIGHTWEIGHT_SET.has(clean) || LIGHTWEIGHT_ALIAS_MODELS.has(clean)) return true;
  if (HEAVY_MODEL_RE.test(clean)) return false;
  return /flash|mini|lite|nano|fast|1\.5b|1\.7b|9b|20b|26b|30b|spark|kado|plugsky|raon|typhoon|^auto$|^openai$/i.test(clean);
}

// 生图全档位保底网（覆盖 Antigravity 生图与 100% 免费 Flux）
export const UNIVERSAL_IMAGE_SAFETY_NET = Object.freeze([
  'gemini-nano-banana-3',
  'gemini-3.1-flash-image',
  'flux',
]);

// 视频模型独立保底链（绝不降级成文本）
export const UNIVERSAL_VIDEO_SAFETY_NET = Object.freeze([
  'doubao-video',
  'flow-veo-3.1-fast',
  'grok-imagine-video-1.5',
  'muse-video',
]);

// 语音合成（TTS）与语音转文字（STT）独立保底链（绝不降级成文本模型）
export const UNIVERSAL_TTS_SAFETY_NET = Object.freeze([
  'murf-gen2',
  'deepgram-aura-2',
  'sarvam-bulbul-v3',
]);
export const UNIVERSAL_STT_SAFETY_NET = Object.freeze([
  'deepgram-nova-3',
  'gladia-solaria',
]);
const TTS_MODEL_RE = /^(?:murf-|deepgram-aura|sarvam-bulbul|fish-s\d|tts-)/i;
const STT_MODEL_RE = /^(?:deepgram-nova|gladia-|whisper)/i;

// 按模型级别内置的「免费优先 + 能力匹配 + 逐级降级」默认兜底链（运行时仍受用户自身 New-API 套餐鉴权约束，遇无权候选自动秒跳过不耗次数）
export const DEFAULT_MODEL_FALLBACKS = Object.freeze({
  // ── 免费 / Flash / 手机日常与保底轻量档（严格只走轻量免费多厂商链，绝不升级到重型/付费旗舰） ──
  'hy4-flash': ['deepseek-v4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'minimax-m3.1-flash', 'deepseek-v4.1-flash', 'kimi-k3.2-flash', 'minimax-m3', 'deepseek-flash', 'qwen3.7-flash', '@cf/zai-org/glm-4.7-flash', 'auto-fast', 'spark-x2.6', 'openai'],
  'hy4.1-flash': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', 'minimax-m3.1-flash'],
  'phone-default': [...LIGHTWEIGHT_SAFETY_CHAIN],
  'pinkie-light': [...LIGHTWEIGHT_SAFETY_CHAIN],
  'pinkie-fast-light': [...LIGHTWEIGHT_SAFETY_CHAIN],
  'light-default': [...LIGHTWEIGHT_SAFETY_CHAIN],
  'hy4': ['hy4-flash', 'deepseek-v4-pro', 'glm-5.3', 'qwen4-max', 'flash', 'deepseek-v4-flash'],
  'deepseek-v4-flash': ['deepseek-v4.1-flash', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-flash', 'minimax-m3.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'deepseek-v4-flash-0731': ['deepseek-v4.1-flash', 'deepseek-v4-flash', 'hy4-flash', 'glm-5.3-flash', 'flash', 'auto-fast'],
  'deepseek-v4.1-flash': ['glm-5.3-flash', 'hy4-flash', 'qwen3.8-flash', 'flash', 'deepseek-flash', 'minimax-m3.1-flash', 'deepseek-v4-flash', '@cf/zai-org/glm-4.7-flash'],
  'deepseek-v4.1-flash-free': ['deepseek-v4.1-flash', 'deepseek-flash', 'hy4-flash', 'glm-5.3-flash', 'flash', 'deepseek-v4-flash'],
  'deepseek-v4.1-flash-1214': ['deepseek-v4.1-flash', 'deepseek-flash', 'hy4-flash', 'glm-5.3-flash', 'flash', 'deepseek-v4-flash'],
  'deepseek-v4.1-flash-batch': ['deepseek-v4.1-flash', 'deepseek-flash', 'hy4-flash', 'glm-5.3-flash', 'flash', 'deepseek-v4-flash'],
  'deepseek-v4.1-flash-1017': ['deepseek-v4.1-flash', 'deepseek-flash', 'hy4-flash', 'glm-5.3-flash', 'flash', 'deepseek-v4-flash'],
  'deepseek-flash': ['deepseek-v4.1-flash', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4-flash', '@cf/zai-org/glm-4.7-flash'],
  'glm-4.5-flash': ['glm-5.3-flash', 'hy4-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'glm-4.5-flash:free': ['glm-5.3-flash', 'hy4-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'glm-4.7-flash:free': ['glm-5.3-flash', '@cf/zai-org/glm-4.7-flash', 'hy4-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'glm-4.6v-flash:free': ['glm-5.3-flash', 'hy4-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'glm-5.3-flash': ['hy4-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', 'minimax-m3.1-flash', 'kimi-k3.2-flash', '@cf/zai-org/glm-4.7-flash'],
  'glm-5.3-flash-lite': ['glm-5.3-flash', 'hy4-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'glm-5.3-flash-uncensored': ['glm-5.3-flash', 'hy4-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'minimax-m2.7': ['minimax-m3.1-flash', 'minimax-m3', 'hy4-flash', 'glm-5.3-flash', 'flash'],
  'minimax-m3': ['minimax-m3.1-flash', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'minimax-m3.1-flash': ['minimax-m3', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'minimax-m4': ['qwen4-max', 'pro', 'minimax-m3', 'glm-5.3', 'flash', 'hy4-flash'],
  'flash': ['qwen3.8-flash', 'hy4-flash', 'glm-5.3-flash', 'minimax-m3.1-flash', 'deepseek-v4.1-flash', 'qwen3.7-flash', '@cf/zai-org/glm-4.7-flash'],
  'qwen3.8-flash': ['flash', 'hy4-flash', 'glm-5.3-flash', 'minimax-m3.1-flash', 'deepseek-v4.1-flash', 'qwen3.7-flash', '@cf/zai-org/glm-4.7-flash'],
  'qwen3.7-flash': ['qwen3.8-flash', 'flash', 'hy4-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'mimo-v2.6-flash': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'agnes-3.0-flash': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'agnes-2.5-flash': ['agnes-3.0-flash', 'hy4-flash', 'glm-5.3-flash', 'flash', 'deepseek-v4.1-flash'],
  'gemma-4-26b': ['gemma-4-26b-a4b-it', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'gemma-4-26b-a4b-it': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'gemma-4-31b-it': ['qwen4-35b-a3b', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash'],
  'qwen4-35b-a3b': ['qwen3.8-flash', 'flash', 'hy4-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash'],
  'tokenwatt-qwen3.8-27b': ['qwen3.8-flash', 'flash', 'hy4-flash', 'glm-5.3-flash'],
  'tokenwatt-qwen3.6-35b-a3b': ['qwen3.8-flash', 'flash', 'hy4-flash', 'glm-5.3-flash'],
  'ling-3.1-flash': ['flash', 'qwen3.8-flash', 'hy4-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash'],
  'gemini-3-flash-preview': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'gemini-3.5-flash-lite': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'gemini-3.6-flash': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'gemini-3.7-flash': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'gemini-3.8-flash-thinking': ['gemini-3.8-flash', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'qwen3.8-flash', 'hy4-flash'],
  'gemini-4-argon': ['gemini-4-carbon', 'gemini-web-argon', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'hy4-flash'],
  'gemini-4-argon-thinking': ['gemini-4-argon', 'gemini-4-carbon', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro'],
  'auto': ['auto-fast', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'auto-fast': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'auto-lite': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', 'auto-fast'],
  'auto-code': ['qwen3-coder-30b', 'glm-5.3-flash', 'deepseek-v4.1-flash', 'qwen3.8-flash', 'flash', 'hy4-flash'],
  'qwen3-coder-30b': ['auto-code', 'glm-5.3-flash', 'deepseek-v4.1-flash', 'qwen3.8-flash', 'flash', 'hy4-flash'],
  'qwen3-32b': ['qwen3.7-flash', 'flash', 'hy4-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash'],
  'mistral-medium': ['deepseek-v4.1-flash', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash'],
  'lfm-3-1.7b': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'muse-ember-1.1': ['deepseek-v4.1-flash', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash'],
  'subq-savant-1.5': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'subq-savant-1.4': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'officina-deepseek-v4-1-flash-1214-uncensored': ['deepseek-v4.1-flash', 'deepseek-flash', 'hy4-flash', 'glm-5.3-flash', 'flash'],
  'officina-qwen4-35b-a3b-uncensored': ['flash', 'qwen3.8-flash', 'hy4-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash'],
  'officina-gemma-4-31b-uncensored': ['gemma-4-31b-it', 'flash', 'hy4-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash'],
  'arka-1.2-max': ['qwen4-max', 'flash', 'hy4-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash'],
  'gpt-oss-20b': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'gpt-oss-20b:free': ['gpt-oss-20b', 'hy4-flash', 'glm-5.3-flash', 'flash', 'deepseek-v4.1-flash'],
  'spark-x2.6': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', '@cf/zai-org/glm-4.7-flash'],
  'kado': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'raon-1-mini': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'plugsky-lite': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'openai': ['openai-fast', 'hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  'typhoon-v2.5-30b-a3b-instruct': ['flash', 'hy4-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash'],
  'qwen2.5-1.5b-instruct': ['flash', 'hy4-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash'],
  '@cf/zai-org/glm-4.7-flash': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash', 'minimax-m3.1-flash'],
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': ['hy4-flash', 'glm-5.3-flash', 'qwen3.8-flash', 'flash', 'deepseek-v4.1-flash'],
  '@cf/qwen/qwen3-30b-a3b-fp8': ['qwen3-coder-30b', 'qwen3.8-flash', 'flash', 'hy4-flash', 'glm-5.3-flash'],
  '@cf/moonshotai/kimi-k2.5': ['kimi-k3.2-flash', 'hy4-flash', 'glm-5.3-flash', 'flash'],
  '@cf/openai/gpt-oss-120b': ['gpt-oss-20b', 'hy4-flash', 'glm-5.3-flash', 'flash', 'deepseek-v4.1-flash'],
  'qwen-SEA-LION-v5-397b-a17b-plus': ['qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'qwen3.8-flash', 'hy4-flash'],
  'nemotron-SEA-LION-v4.8-120b-a12b': ['qwen4-max', 'glm-5.3', 'deepseek-v4-pro', 'hy4-flash', 'flash'],

  // ── 千问限免主力 / Plus 进阶主力档（优先限免与免费渠道，再平稳降级） ──
  'qwen4-max': ['pro', 'qwen3.8-max-preview', 'glm-5.4', 'deepseek-v4-pro', 'glm-5.3', 'flash'],
  'pro': ['qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'flash', 'deepseek-v4.1-flash'],
  'qwen3.8-max-preview': ['qwen4-max', 'qwen3.8-max', 'pro', 'deepseek-v4-pro', 'flash'],
  'qwen3.8-max': ['qwen3.8-max-preview', 'qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'flash'],
  'qwen3-coder-plus': ['qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'qwen3-coder-30b', 'flash'],
  'step-5': ['qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'pro', 'flash'],
  'kimi-k3.2-flash': ['kimi-k3.1-pro', 'kimi-k3', 'flash', 'deepseek-v4.1-flash', 'hy4-flash'],
  'kimi-k3.1-pro': ['kimi-k3', 'qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'flash'],
  'kimi-k3': ['kimi-k3.1-pro', 'kimi-k3.2-flash', 'deepseek-v4-pro', 'glm-5.3', 'pro'],
  'kimi-k3-1': ['kimi-k3.1-pro', 'kimi-k3', 'deepseek-v4-pro', 'glm-5.3', 'pro'],
  'kimi-k2.8-preview': ['kimi-k3.1-pro', 'kimi-k3', 'deepseek-v4-pro', 'flash'],
  'kimi-k2.7': ['kimi-k3.2-flash', 'kimi-k3', 'deepseek-v4-pro', 'flash'],
  'kimi-k2.6': ['kimi-k3.2-flash', 'kimi-k3', 'deepseek-v4-pro', 'flash'],
  'deepseek-v4-pro': ['qwen4-max', 'pro', 'glm-5.3', 'kimi-k3.1-pro', 'kimi-k3', 'qwen3.8-max', 'auto-reasoning'],
  'glm-5.3': ['glm-5.4', 'deepseek-v4-pro', 'qwen4-max', 'kimi-k3', 'pro', 'glm-5.3-flash'],
  'glm-5.2': ['glm-5.3', 'glm-5.4', 'deepseek-v4-pro', 'qwen4-max', 'glm-5.3-flash'],
  'gpt-6-luna': ['dot-gpt-6-luna', 'qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'kimi-k3', 'flash'],
  'gpt-5.6-luna': ['dot-gpt-5.6-luna', 'gpt-6-luna', 'qwen4-max', 'deepseek-v4-pro', 'flash'],
  'gpt-5.6-sol': ['gpt-6-sol', 'dot-gpt-6-sol', 'qwen4-max', 'deepseek-v4-pro', 'flash'],
  'gpt-5.6-terra': ['gpt-6.1-terra', 'dot-gpt-6.1-terra', 'qwen4-max', 'deepseek-v4-pro', 'flash'],
  'llama-3.3-70b': ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', 'gpt-oss-120b', 'deepseek-v4-pro', 'glm-5.3', 'auto-reasoning'],
  'qwen2.5-vl-72b': ['llama-3.3-70b', 'qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'flash'],
  'gpt-oss-120b': ['@cf/openai/gpt-oss-120b', 'llama-3.3-70b', 'deepseek-v4-pro', 'glm-5.3', 'auto-reasoning'],
  'auto-reasoning': ['qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'kimi-k3', 'pro', 'deepseek-v4.1-flash'],
  'doubao-xiaodou': ['qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'hy4-flash', 'flash'],
  'doubao-xiaodou-think': ['qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'auto-reasoning', 'flash'],

  // ── Gemini Web（网页额度优先；故障或账号冷却时快速平滑降级到同级 Antigravity / 免费强模） ──
  'gemini-web-neon': ['gemini-4-neon', 'gemini-web-helium', 'gemini-4-carbon', 'qwen4-max', 'glm-5.4', 'gemini-3-flash-preview', 'flash', 'deepseek-v4.1-flash'],
  'gemini-web-hydrogen': ['gemini-4-hydrogen', 'gemini-helium', 'qwen4-max', 'glm-5.4', 'gemini-3-flash-preview', 'flash'],
  'gemini-web-helium': ['gemini-helium', 'gemini-4-carbon', 'qwen4-max', 'glm-5.4', 'gemini-3-flash-preview', 'flash', 'hy4-flash'],
  'gemini-web-argon': ['gemini-4-neon', 'gemini-helium', 'qwen4-max', 'glm-5.4', 'gemini-3-flash-preview', 'flash', 'hy4-flash'],

  // ── Pro 旗舰主力档（严格按：免费/限免 → Gemini Web / ChatGPT·Dot → 其他付费池 → 订阅 GPT 会员号最后） ──
  'gpt-6.2-sol': ['dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'gemini-web-helium', 'claude-sonnet-5-5', 'gemini-4-carbon', 'deepseek-v4-pro', 'gpt-6.1-terra', 'gpt-6-sol'],
  'gpt-6.2-astra': ['dot-gpt-6.2-astra', 'dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'claude-sonnet-5-5', 'deepseek-v4-pro', 'gpt-6.2-sol'],
  'gpt-6.1-terra': ['dot-gpt-6.1-terra', 'dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'claude-sonnet-5-5', 'deepseek-v4-pro', 'gpt-6.2-sol'],
  'gpt-6.1-sol': ['dot-gpt-6.1-sol', 'dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'claude-sonnet-5-5', 'deepseek-v4-pro', 'gpt-6.2-sol'],
  'gpt-6-sol': ['dot-gpt-6-sol', 'dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'claude-sonnet-5-5', 'deepseek-v4-pro', 'gpt-6.2-sol'],
  'gpt-6-astra': ['dot-gpt-6-astra', 'dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'claude-sonnet-5-5', 'deepseek-v4-pro'],
  'codex-auto-review': ['dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'claude-sonnet-5-5', 'deepseek-v4-pro', 'gpt-6.2-sol'],
  'claude-sonnet-5-5': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'dot-gpt-6.2-sol', 'gemini-4-carbon', 'deepseek-v4-pro', 'gpt-6.2-sol'],
  'gemini-4-carbon': ['gemini-web-helium', 'qwen4-max', 'glm-5.4', 'dot-gpt-6.2-sol', 'claude-sonnet-5-5', 'gemini-3.8-flash', 'deepseek-v4-pro'],
  'gemini-3.8-flash': ['gemini-3-flash-preview', 'gemini-web-helium', 'flash', 'deepseek-v4.1-flash', 'hy4-flash', 'gemini-4-carbon'],
  'qwen3.5-397b': ['qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'dot-gpt-6.2-sol', 'claude-sonnet-5-5'],
  'glm-5.4': ['qwen4-max', 'glm-5.3', 'deepseek-v4-pro', 'dot-gpt-6.2-sol', 'claude-sonnet-5-5'],
  'dot-agent': ['dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'claude-sonnet-5-5', 'gpt-6.2-sol'],
  'dot-gpt-6.2-sol': ['dot-agent', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'claude-sonnet-5-5', 'gpt-6.2-sol'],
  'dot-gpt-6.2-astra': ['dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'claude-sonnet-5-5', 'gpt-6.2-sol'],
  'dot-gpt-6.1-terra': ['dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'claude-sonnet-5-5', 'gpt-6.1-terra'],
  'dot-gpt-6.1-sol': ['dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'claude-sonnet-5-5', 'gpt-6.1-sol'],
  'dot-gpt-6-astra': ['dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'claude-sonnet-5-5'],
  'dot-gpt-6-sol': ['dot-gpt-6.2-sol', 'qwen4-max', 'glm-5.4', 'deepseek-v4-pro', 'claude-sonnet-5-5', 'gpt-6-sol'],
  'dot-gpt-6-luna': ['qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'dot-agent', 'gpt-6-luna'],
  'dot-gpt-5.6-luna': ['dot-gpt-6-luna', 'qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'gpt-6-luna'],
  'aws-smart': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'dot-gpt-6.2-sol', 'claude-sonnet-5-5', 'gemini-4-carbon', 'deepseek-v4-pro'],
  'aws-balanced': ['qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'claude-sonnet-5-5', 'flash'],
  'aws-fast': ['flash', 'deepseek-v4.1-flash', 'hy4-flash', 'glm-5.3-flash', 'auto-fast'],
  'muse-spark': ['qwen4-max', 'glm-5.4', 'dot-gpt-6.2-sol', 'claude-sonnet-5-5', 'deepseek-v4-pro'],

  // ── Max 顶级旗舰档（免费/限免 → Gemini Web / Dot 6.3 旗舰 → 非 GPT 付费池 → 订阅 GPT 会员号最后 → 全档免费保底网） ──
  'gpt-6.3-astra': ['dot-gpt-6.3-astra', 'qwen4-max', 'glm-5.4', 'gemini-web-helium', 'dot-gpt-6.2-sol', 'claude-opus-5-5', 'gemini-4-neon', 'claude-sonnet-5-5'],
  'dot-gpt-6.3-astra': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'dot-gpt-6.2-sol', 'claude-opus-5-5', 'gemini-4-neon', 'claude-sonnet-5-5', 'gpt-6.3-astra'],
  'claude-opus-5-5': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'dot-gpt-6.3-astra', 'gemini-4-neon', 'claude-sonnet-5-5', 'deepseek-v4-pro', 'gpt-6.3-astra'],
  'gemini-4-neon': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'dot-gpt-6.3-astra', 'claude-opus-5-5', 'gemini-4-hydrogen', 'gemini-4-carbon', 'gpt-6.3-astra'],
  'gemini-4-hydrogen': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'gemini-4-neon', 'claude-opus-5-5', 'gemini-helium', 'gemini-4-carbon'],
  'gemini-helium': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'gemini-4-neon', 'gemini-4-hydrogen', 'claude-opus-5-5', 'gemini-4-carbon'],
  'cue-manus': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'dot-gpt-6.3-astra', 'claude-opus-5-5', 'claude-sonnet-5-5', 'deepseek-v4-pro'],
  'cue-agent': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'dot-gpt-6.2-sol', 'claude-opus-5-5', 'claude-sonnet-5-5', 'deepseek-v4-pro'],
  'hark-agent': ['qwen4-max', 'glm-5.4', 'gemini-web-helium', 'dot-gpt-6.2-sol', 'claude-sonnet-5-5', 'deepseek-v4-pro'],

  // ── 生图 / 修图模型链（一律收敛至 Antigravity 生图 + 100% 免费 Flux） ──
  'gpt-image-2': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-1': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-1.5': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.5': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.5-flare': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.5-sunburst': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.6': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.6-flare': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.6-sunburst': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'dall-e-3': ['dot-gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'dot-gpt-image-2': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gemini-nano-banana-3': ['gemini-3.1-flash-image', 'flux'],
  'gemini-3.1-flash-image': ['gemini-nano-banana-3', 'flux'],
  'flux': ['gemini-3.1-flash-image', 'gemini-nano-banana-3'],
  'grok-imagine-image': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'grok-imagine-image-2.0': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'grok-imagine-image-quality': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'flow-imagen-4': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'flow-nano-banana': ['gemini-3.1-flash-image', 'flux'],
  'flow-nano-banana-pro': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'doubao-image': ['gemini-3.1-flash-image', 'flux'],
  'muse-image': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'cue-image': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],

  // ── 视频生成模型链 ──
  'doubao-video': ['flow-veo-3.1-fast', 'grok-imagine-video-1.5', 'muse-video'],
  'flow-veo-3.1-lite': ['flow-veo-3.1-fast', 'doubao-video', 'grok-imagine-video-1.5'],
  'flow-veo-3.1-fast': ['flow-veo-3.1-lite', 'doubao-video', 'grok-imagine-video-1.5'],
  'flow-veo-3.1-quality': ['flow-veo-3.1-fast', 'doubao-video', 'grok-imagine-video-1.5'],
  'flow-omni-1.2-flash': ['flow-veo-3.1-fast', 'doubao-video', 'grok-imagine-video-1.5'],
  'grok-imagine-video': ['grok-imagine-video-1.5', 'doubao-video', 'flow-veo-3.1-fast'],
  'grok-imagine-video-1.5': ['grok-imagine-video', 'doubao-video', 'flow-veo-3.1-fast'],
  'grok-imagine-video-1.5-lite': ['grok-imagine-video-1.5', 'doubao-video', 'flow-veo-3.1-fast'],
  'grok-imagine-video-1.5-preview': ['grok-imagine-video-1.5', 'doubao-video', 'flow-veo-3.1-fast'],
  'muse-video': ['doubao-video', 'flow-veo-3.1-fast', 'grok-imagine-video-1.5'],
  'cue-video': ['doubao-video', 'flow-veo-3.1-fast', 'grok-imagine-video-1.5'],

  // ── 语音合成（TTS）与语音识别（STT）模型链 ──
  'murf-gen2': ['deepgram-aura-2', 'sarvam-bulbul-v3'],
  'deepgram-aura-2': ['murf-gen2', 'sarvam-bulbul-v3'],
  'sarvam-bulbul-v3': ['murf-gen2', 'deepgram-aura-2'],
  'deepgram-nova-3': ['gladia-solaria'],
  'gladia-solaria': ['deepgram-nova-3'],
});

const RETRYABLE_STATUS = new Set([408, 410, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 530]);

export function defaultTimeoutForModel(model, isImagePath = false) {
  const m = String(model || '').toLowerCase();
  if (isImagePath || /image|banana|imagen|dall-e|flux|video|veo/i.test(m)) return 240_000;
  if (TTS_MODEL_RE.test(m)) return 45_000;
  if (STT_MODEL_RE.test(m)) return 90_000;
  // Gemini Web 正常大上下文响应在 20-80s；超过 95s 基本是上游卡死或死循环重试，需及时触发降级
  if (/^gemini-web-/i.test(m)) return 95_000;
  if (/opus|6\.3-astra|6\.2-sol|gemini-4-(?:neon|hydrogen|carbon)|helium|dot-|cue-|muse-|hark-|aws-smart|qwen4-max|reasoning|397b|5\.4|step-5/i.test(m)) return 180_000;
  if (LIGHTWEIGHT_ALIAS_MODELS.has(m) || /flash|mini|lite|nano|fast|1\.5b|1\.7b|9b|20b|26b|30b|spark|kado|auto$|minimax-m3$/i.test(m)) return 90_000;
  return 120_000;
}

// 流式请求的首字等待（TTFB）：
// - 轻量快模短对话 15s 首字切走，大上下文按字节与中文估算 token 自动放宽，绝不误杀长任务
// - 国产旗舰 28s、海外旗舰 45s、Gemini 4 35s、Gemini Web 40s（不再干等 90–180s 让用户失去耐心直接断连）
// - 备选降级跳（attemptIndex > 0）进一步收紧，保证切线后能秒级出字
export function streamFirstTokenTimeout(model, bodyBytes = 0, estimatedTokens = 0, {isFallback = false} = {}) {
  const m = String(model || '').toLowerCase();
  const scaleUnits = Math.max(Math.floor(bodyBytes / 100_000), Math.floor(estimatedTokens / 30_000));
  const extra = Math.min(60_000, scaleUnits * 15_000);
  if (isLightweightModel(m)) {
    const base = isFallback ? 12_000 : 15_000;
    return base + extra;
  }
  if (/^gemini-web-/.test(m)) return (isFallback ? 25_000 : 40_000) + Math.min(45_000, extra);
  if (/^gemini-(?:4|helium)/.test(m)) return (isFallback ? 25_000 : 35_000) + Math.min(45_000, extra);
  if (/opus|sonnet|gpt-5\.|gpt-6|dot-|cue-|hark-|muse-|aws-smart|reasoning|codex/.test(m)) {
    return (isFallback ? 28_000 : 45_000) + Math.min(50_000, extra);
  }
  return (isFallback ? 20_000 : 28_000) + Math.min(45_000, extra);
}

// 客户端可以放心要最大输出：超过这个模型真实上限的压到上限，不让上游报参数错。
export function clampOutput(body, model) {
  const max = resolveModelSpec(model)?.maxOutputTokens;
  if (!max) return body;
  const out = {...body};
  for (const k of ['max_tokens', 'max_completion_tokens', 'max_output_tokens']) if (Number(out[k]) > max) out[k] = max;
  return out;
}

// 占用订阅账号额度的模型：兜底时排在免费额度的同级模型后面。
const SUBSCRIPTION_MODEL_RE = /^(?:gpt-[56]|dot-|claude-|gemini-(?:web|4|helium|3\.8)|aws-|cue-|hark-|muse-|codex|doubao)/i;
function freeFirst(list) {
  const rank = m => (SUBSCRIPTION_MODEL_RE.test(m) ? 1 : isLightweightModel(m) ? 2 : 0);
  return [0, 1, 2].flatMap(level => list.filter(m => rank(m) === level));
}

// 账号额度用完或登录失效，几十秒内不会自己好，冷却久一点，免得每次都先撞一遍。
const EXHAUSTED_RE = /out of credits|usage_limit|usage limit|auth_unavailable|no auth available|refused the sign-in|invalid_grant|insufficient balance|credentials.*cooling down|accounts are cooling down|没有可用|账号均请求失败|has ended/i;

// 上下文超长报错特征：在降级候选上命中时绝不计冷却/重试次数，直接跳去更大窗口模型；
// 在主模型上命中时，仅允许切向严格更大窗口的备模（绝不平级或往小窗口盲试）。
const CONTEXT_OVERFLOW_RE = /context_length_exceeded|maximum context length|context window|too many tokens|prompt is too long|input is too long|exceeds.*(?:context|token|max)|token limit|上下文.*超|超出.*上下文/i;

// 上游纯文本模型拒收图片报错特征
const VISION_UNSUPPORTED_RE = /image_url|input_image|supports?\s+(?:image|vision|multi-?modal)|image\s+input|does\s+not\s+support\s+(?:image|vision|multi-?modal|this\s+(?:input|content))|multi-?modal\s+content|unsupported\s+(?:content|media|image|part)|unsupported_content|vision\s+(?:is\s+)?not\s+supported|not\s+(?:a\s+)?vision|cannot\s+(?:read|process|accept)\s+image|only\s+text|takes?\s+text\s+only|text\s+input\s+only|allowed\s+values:\s*\[\s*['"]text['"]\s*\]|取值范围\s*\[\s*['"]text['"]\s*\]|expected\s+(?:a\s+)?string.*(?:array|list)|不支持(?:图片|图像|视觉|多模态)/i;

// 上游拒绝 OpenAI `role: "developer"`（只认 system/user/assistant/tool）特征 -> 自动改为 system 原模型秒级重试
const DEVELOPER_ROLE_REJECT_RE = /role\s+must\s+be\s+one\s+of|invalid\s+role|unsupported\s+role|role.*developer|developer.*not\s+(?:supported|allowed|valid)|unknown\s+role|messages\[\d+\]\.role/i;

// 上游模型明确不支持工具调用特征 -> 标记 toolBlind 并无缝切至支持工具的同级备模（不冷却纯文字聊天）
const TOOL_UNSUPPORTED_RE = /tools?_unsupported|does\s+not\s+support\s+(?:tool|function)|tool\s*(?:calls?|use|calling)?\s*(?:is|are)?\s*not\s+supported|function\s*call(?:ing|s)?\s*(?:is|are)?\s*not\s+supported|cannot\s+use\s+tools|send\s+the\s+request\s+without\s+tools|不支持(?:工具|函数调用)/i;

// 上游第三方线路对合法 OpenAI 请求参数/工具 Schema 过严报错（如 Gonka 256 节点上限、不支持 stream_options/reasoning_effort/max_completion_tokens 等）-> 自动切去兼容备模
const UPSTREAM_COMPAT_400_RE = /node\s+count\s+exceeded|too\s+many\s+tools|tools\[\d+\]|function\.parameters|schema.*(?:limit|too\s+deep|invalid|unsupported)|unsupported\s+(?:parameter|field|option|value)|unknown\s+(?:parameter|field|argument)|unrecognized\s+(?:request\s+)?argument|extra_forbidden|extra\s+inputs\s+are\s+not\s+permitted|stream_options|reasoning_effort|reasoning_content|max_completion_tokens|parallel_tool_calls|prompt_cache_key|AI_APICallError|bad_response_status_code|provider\s+returned\s+error/i;

// 检测 OpenAI /v1/chat/completions、/v1/responses 与 Anthropic /v1/messages 请求体中是否带图片
export function requestHasImages(bodyObj) {
  if (!bodyObj || typeof bodyObj !== 'object') return false;
  const checkContent = content => {
    if (!Array.isArray(content)) return false;
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      const t = String(part.type || '').toLowerCase();
      if (t === 'image_url' || t === 'input_image' || t === 'image') return true;
      if (part.image_url) return true;
    }
    return false;
  };
  if (Array.isArray(bodyObj.messages)) {
    for (const m of bodyObj.messages) if (checkContent(m?.content)) return true;
  }
  if (Array.isArray(bodyObj.input)) {
    for (const item of bodyObj.input) {
      if (String(item?.type || '').toLowerCase() === 'input_image') return true;
      if (checkContent(item?.content)) return true;
    }
  }
  return false;
}

// 估算请求正文实际输入 token（区分 ASCII ~4B/tok 与中文等 UTF-8 多字节 ~2B/tok，剥离 base64 图片避免误判，留 10% 余量）
export function estimateRequestInputTokens(rawBuf) {
  if (!rawBuf || !rawBuf.length) return 0;
  let buf = rawBuf;
  if (rawBuf.includes(';base64,')) {
    const stripped = rawBuf.toString('utf8').replace(/;base64,[A-Za-z0-9+/=]{64,}/g, ';base64,');
    buf = Buffer.from(stripped, 'utf8');
  }
  let ascii = 0;
  let multi = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] < 0x80) ascii++;
    else multi++;
  }
  return Math.ceil((ascii / 4 + multi / 2) * 1.1);
}

// New-API SQLite 并发写锁瞬时报错（常以 HTTP 403/500 返回），属于中转库短暂拥堵，绝非用户权限拒绝或模型故障
const TRANSIENT_DB_ERROR_RE = /database error|database is locked|sqlite_busy|too many connections|deadlock/i;

export function defaultFallbacksForModel(model, isImagePath = false) {
  const clean = String(model || '').trim();
  const lower = clean.toLowerCase();
  const isTts = TTS_MODEL_RE.test(lower);
  const isStt = !isTts && STT_MODEL_RE.test(lower);
  if (isTts) return UNIVERSAL_TTS_SAFETY_NET.filter(m => m !== lower);
  if (isStt) return UNIVERSAL_STT_SAFETY_NET.filter(m => m !== lower);
  const isImage = isImagePath || /image|banana|imagen|dall-e|^flux$/i.test(lower);
  const isVideo = !isImage && /video|veo|omni-1\.2/i.test(lower);
  const isLight = !isImage && !isVideo && isLightweightModel(clean);
  const safetyNet = isImage ? UNIVERSAL_IMAGE_SAFETY_NET : isVideo ? UNIVERSAL_VIDEO_SAFETY_NET : UNIVERSAL_CHAT_SAFETY_NET;
  const exact = DEFAULT_MODEL_FALLBACKS[clean] || DEFAULT_MODEL_FALLBACKS[lower];
  let base;
  if (exact) {
    base = [...exact];
  } else if (isImage) {
    base = [...UNIVERSAL_IMAGE_SAFETY_NET];
  } else if (isVideo) {
    base = [...UNIVERSAL_VIDEO_SAFETY_NET];
  } else if (isLight) {
    base = [...LIGHTWEIGHT_SAFETY_CHAIN];
  } else {
    base = ['qwen4-max', 'deepseek-v4-pro', 'glm-5.3', 'flash', 'hy4-flash', 'deepseek-v4-flash', 'auto-fast'];
  }
  // 音乐模型不能降级成文字模型。
  if (/^lyria-/.test(lower)) return ['lyria-4', 'lyria-3-pro', 'lyria-3-clip'].filter(m => m !== lower);
  const seen = new Set([clean, lower]);
  const out = [];
  for (const cand of [...base, ...safetyNet]) {
    if (!cand || seen.has(cand) || seen.has(cand.toLowerCase())) continue;
    // 硬红线：轻量级日常模型只允许在轻量级免费链里降级，绝不越级消耗重型付费旗舰
    if (isLight && !isLightweightModel(cand)) continue;
    seen.add(cand);
    seen.add(cand.toLowerCase());
    out.push(cand);
  }
  // 免费旗舰 → 订阅账号 → 轻量免费。Gemini 系列保持原来的顺序。
  return isImage || isVideo || isLight || /^gemini-/.test(lower) ? out : freeFirst(out);
}

function parseErrorJson(text) {
  const s = String(text || '').trim();
  if (!s.startsWith('{')) return null;
  try {
    const j = JSON.parse(s);
    return j?.error && typeof j.error === 'object' ? j.error : null;
  } catch { return null; }
}

// 判断是否属于「用户自身鉴权/余额/套餐分组无权/客户端参数错」——命中后主模型绝不兜底越权；
// 在兜底候选中命中分组无权（403/404）时则直接跳过且不计入重试次数与冷却。
export function isClientAuthOrTierRejection(status, bodyText) {
  const err = parseErrorJson(bodyText);
  const type = String(err?.type || '').toLowerCase();
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || bodyText || '');

  // New-API 数据库锁/瞬时库错（常以 403 new_api_error 吐出）：严禁当成套餐无权直接甩给用户
  if (TRANSIENT_DB_ERROR_RE.test(msg)) {
    return {clientReject: false, fatalAuth: false, tierDenied: false};
  }

  // 用户令牌无效 / 用户余额用尽：无论主模型还是兜底，任何时候都必须立即停止并返回
  const fatalUserAuth =
    (status === 401 && (type === 'new_api_error' || type === 'one_api_error' || /invalid token|无效的令牌|未提供令牌|missing.*api.?key|token.*expired|unauthorized token/i.test(msg))) ||
    (code === 'insufficient_user_quota' || (/^(?:new_api_error|one_api_error)$/.test(type) && /用户额度|余额不足|quota.*exhausted|token.*quota|remain_quota/i.test(msg)));
  if (fatalUserAuth) return {clientReject: true, fatalAuth: true, tierDenied: false};

  // New-API 分组/套餐无权或模型未配置到该分组
  if ((type === 'new_api_error' || type === 'one_api_error') && (status === 401 || status === 402 || status === 403 || status === 404)) {
    return {clientReject: true, fatalAuth: false, tierDenied: status === 403 || status === 404};
  }
  if (status === 403 && /no permission|无权|not allowed|group|分组|quota|额度|balance|banned|禁用|subscription|订阅/i.test(msg)) {
    return {clientReject: true, fatalAuth: /quota|额度|balance|banned|禁用/i.test(msg), tierDenied: /no permission|无权|group|分组|not allowed|subscription/i.test(msg)};
  }
  if (status === 404 && /not configured for group|not in |无权|no permission|group/i.test(msg)) {
    return {clientReject: true, fatalAuth: false, tierDenied: true};
  }
  // 上下文超长（400 / 413）：在备模上免费跳过不记冷却；在主模型上允许切向严格更大窗口备模救场
  if ((status === 400 || status === 413) && (code === 'context_length_exceeded' || CONTEXT_OVERFLOW_RE.test(msg))) {
    return {clientReject: true, fatalAuth: false, tierDenied: false, contextOverflow: true};
  }
  // 真实请求参数错误（400 且并非上游账号/配额/限流封装的 400）
  if (status === 400 && !/upstream|上游|overloaded|cooling|capacity|rate.?limit|quota|credit|积分|打卡|sign.?in|refresh token|account|账号|has ended|deprecated|retired/i.test(msg)) {
    return {clientReject: true, fatalAuth: false, tierDenied: false, contextOverflow: false};
  }
  return {clientReject: false, fatalAuth: false, tierDenied: false, contextOverflow: false};
}

export function classifyAttemptFailure(status, bodyText, {hasImages = false, hasTools = false, hasDeveloperRole = false} = {}) {
  const errRaw = parseErrorJson(bodyText);
  const typeRaw = String(errRaw?.type || '').toLowerCase();
  const codeRaw = String(errRaw?.code || '').toLowerCase();
  const msgRaw = String(errRaw?.message || bodyText || '');
  const isRelayOwnError = typeRaw === 'new_api_error' || typeRaw === 'one_api_error';
  const isCtxOverflow = codeRaw === 'context_length_exceeded' || CONTEXT_OVERFLOW_RE.test(msgRaw);
  const base = {
    retryable: false,
    visionUnsupported: false,
    toolUnsupported: false,
    developerRoleUnsupported: false,
    upstreamCompat: false,
    clientReject: false,
    fatalAuth: false,
    tierDenied: false,
    contextOverflow: false,
  };

  // 1. 带图请求被上游纯文本模型拒收 -> 无缝切可看图备模，不冷却原模型纯文本对话
  if (hasImages && !isRelayOwnError && !isCtxOverflow &&
      (status === 400 || status === 415 || status === 422 || (status === 500 && VISION_UNSUPPORTED_RE.test(msgRaw)))) {
    return {...base, retryable: true, visionUnsupported: true};
  }
  // 2. 上游拒绝 `role: "developer"`（如 anonrouter 只认 system）-> 同模型立即转 system 重试
  if (!isRelayOwnError && !isCtxOverflow && hasDeveloperRole && (status === 400 || status === 422) &&
      DEVELOPER_ROLE_REJECT_RE.test(msgRaw)) {
    return {...base, retryable: true, developerRoleUnsupported: true};
  }
  // 3. 上游明确不支持 tool calls（如 inferdex muse-ember-1.1）-> 标记 toolBlind 无缝切支持工具的备模
  if (!isRelayOwnError && !isCtxOverflow && hasTools && (status === 400 || status === 422) &&
      (codeRaw === 'tools_unsupported' || TOOL_UNSUPPORTED_RE.test(msgRaw))) {
    return {...base, retryable: true, toolUnsupported: true};
  }
  // 4. 上游对合法客户端参数/工具 Schema 过严报 400/422（如 Gonka 256 节点上限）-> 自动切去兼容备模，绝不把上游 400 直接甩给用户
  if (!isRelayOwnError && !isCtxOverflow && (status === 400 || status === 422) &&
      UPSTREAM_COMPAT_400_RE.test(`${codeRaw} ${typeRaw} ${msgRaw}`)) {
    return {...base, retryable: true, upstreamCompat: true};
  }

  const reject = isClientAuthOrTierRejection(status, bodyText);
  if (reject.clientReject) return {...base, ...reject};
  if (TRANSIENT_DB_ERROR_RE.test(msgRaw)) {
    return {...base, retryable: true, transientRelayDb: true};
  }
  if (RETRYABLE_STATUS.has(status)) return {...base, retryable: true};
  // 上游渠道自身的 401/402/403/404/400（如 AWS Quick 登录过期 401、a6api 未打卡 403、zrouter 免费模型下线 404、上游欠费 402）
  if (status === 400 || status === 401 || status === 402 || status === 403 || status === 404) {
    if (typeRaw === 'upstream_error' || typeRaw === 'not_found_error' ||
      /upstream|上游|amazon quick|refused the sign-in|invalid_grant|打卡|has ended|cooling|no.?account|账号|积分|credit|provider|rate.?limit|capacity|temporarily|unavailable|deprecated|retired|overloaded/i.test(msgRaw)) {
      return {...base, retryable: true};
    }
  }
  return base;
}

function tokenScopeOf(headers) {
  const raw = String(headers?.authorization || headers?.['x-api-key'] || '').trim();
  if (!raw) return 'anon';
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
}

function safeHeaderVal(v) {
  const s = String(v || '');
  return /[^\x20-\x7e]/.test(s) ? encodeURIComponent(s) : s;
}

function forwardHeaders(reqHeaders) {
  const out = {};
  const allow = [
    'authorization', 'x-api-key', 'content-type', 'accept',
    'anthropic-version', 'anthropic-beta', 'openai-beta', 'openai-organization', 'openai-project',
    'user-agent', 'x-forwarded-for', 'x-real-ip',
  ];
  for (const k of allow) {
    if (reqHeaders[k] !== undefined) out[k] = String(reqHeaders[k]);
  }
  if (!out['content-type']) out['content-type'] = 'application/json';
  return out;
}

function applyModelPrompt(pathname, bodyObj, promptRule) {
  if (!promptRule?.text || pathname === '/v1/images/generations' || pathname.startsWith('/v1/audio/')) return {body: bodyObj, applied: false};
  const promptText = promptRule.text;
  const replace = promptRule.mode === 'replace';

  // 1. OpenAI /v1/chat/completions
  if (pathname === '/v1/chat/completions' && Array.isArray(bodyObj.messages)) {
    if (replace) {
      const rest = bodyObj.messages.filter(m => m && m.role !== 'system' && m.role !== 'developer');
      return {body: {...bodyObj, messages: [{role: 'system', content: promptText}, ...rest]}, applied: true};
    }
    const [first, ...tail] = bodyObj.messages;
    if (first?.role === 'system') {
      if (typeof first.content === 'string') {
        const cur = first.content.trim();
        if (cur === promptText || cur.startsWith(`${promptText}\n`)) return {body: bodyObj, applied: true};
        const merged = cur ? `${promptText}\n\n${first.content}` : promptText;
        return {body: {...bodyObj, messages: [{...first, content: merged}, ...tail]}, applied: true};
      }
      if (Array.isArray(first.content)) {
        const firstText = first.content[0]?.type === 'text' ? String(first.content[0].text || '').trim() : '';
        if (firstText === promptText) return {body: bodyObj, applied: true};
        return {body: {...bodyObj, messages: [{...first, content: [{type: 'text', text: promptText}, ...first.content]}, ...tail]}, applied: true};
      }
    }
    return {body: {...bodyObj, messages: [{role: 'system', content: promptText}, ...bodyObj.messages]}, applied: true};
  }

  // 2. OpenAI /v1/responses
  if (pathname === '/v1/responses') {
    const prev = typeof bodyObj.instructions === 'string' ? bodyObj.instructions.trim() : '';
    const next = replace || !prev ? promptText : (prev.startsWith(promptText) ? prev : `${promptText}\n\n${prev}`);
    const out = {...bodyObj, instructions: next};
    if (replace && Array.isArray(bodyObj.input)) {
      out.input = bodyObj.input.filter(item => !(item && typeof item === 'object' && (item.role === 'system' || item.role === 'developer')));
    }
    return {body: out, applied: true};
  }

  // 3. Anthropic /v1/messages
  if (pathname === '/v1/messages') {
    const prev = bodyObj.system;
    if (replace || !prev) return {body: {...bodyObj, system: promptText}, applied: true};
    if (typeof prev === 'string') {
      const next = prev.trim().startsWith(promptText) ? prev : `${promptText}\n\n${prev}`;
      return {body: {...bodyObj, system: next}, applied: true};
    }
    if (Array.isArray(prev)) {
      const firstText = prev[0]?.type === 'text' ? String(prev[0].text || '').trim() : '';
      if (firstText === promptText) return {body: bodyObj, applied: true};
      return {body: {...bodyObj, system: [{type: 'text', text: promptText}, ...prev]}, applied: true};
    }
  }
  return {body: bodyObj, applied: false};
}

export function createModelRouter({
  db,
  relay = null,
  relayBase = 'http://10.88.0.1:3000',
  fetchImpl = globalThis.fetch,
  now = Date.now,
  defaultCooldownMs = 60_000,
  maxCooldownMs = 300_000,
  idleStreamTimeoutMs = 50_000,
  keepaliveMs = 8_000,
  earlySseKeepaliveMs = 8_000,
  maxAttempts = 16,
  totalDeadlineMs = 420_000,
  streamDeadlineMs = 120_000,
  primaryReconnectDelayMs = 400,
  log = console.warn,
} = {}) {
  const upstreamBase = String(relayBase || '').replace(/\/+$/, '');
  db.exec(`CREATE TABLE IF NOT EXISTS model_failover_rules (
    model TEXT PRIMARY KEY,
    timeout_ms INTEGER NOT NULL,
    cooldown_ms INTEGER NOT NULL,
    fallbacks_json TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS kv (name TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  const metrics = createRouterMetrics(db, {now});
  const health = createRouterHealth({now, maxCooldownMs, relay});
  // 启动时异步预热一次在线可用模型目录（仅提供 relay 时生效，单测无 relay 则保持 fail-open）
  health.refreshLiveCatalog(true);

  function lookupModelPrompt(candidateModel, requestedModel) {
    try {
      const row = db.prepare("SELECT value FROM kv WHERE name = 'model.prompts'").get();
      if (!row?.value) return null;
      const map = JSON.parse(row.value);
      if (!map || typeof map !== 'object') return null;
      const pick = name => {
        const entry = map[name];
        if (entry && entry.enabled !== false && typeof entry.text === 'string' && entry.text.trim()) {
          return {text: entry.text.trim(), mode: entry.mode === 'replace' ? 'replace' : 'prepend'};
        }
        return null;
      };
      return pick(candidateModel) || (requestedModel && requestedModel !== candidateModel ? pick(requestedModel) : null);
    } catch { return null; }
  }

  const recentEvents = [];     // 最近 50 条故障转移记录（脱敏，不含密钥）

  function recordEvent(ev) {
    recentEvents.unshift({at: now(), ...ev});
    if (recentEvents.length > 50) recentEvents.length = 50;
  }

  function getRule(model, isImagePath = false) {
    const row = db.prepare('SELECT * FROM model_failover_rules WHERE model = ?').get(model);
    if (row) {
      let fallbacks = [];
      try { fallbacks = JSON.parse(row.fallbacks_json || '[]'); } catch {}
      return {
        model,
        custom: true,
        enabled: row.enabled === 1,
        timeoutMs: Math.max(2000, Math.min(600_000, Number(row.timeout_ms) || defaultTimeoutForModel(model, isImagePath))),
        cooldownMs: Math.max(5000, Math.min(600_000, Number(row.cooldown_ms) || defaultCooldownMs)),
        fallbacks: Array.isArray(fallbacks) ? fallbacks.map(x => String(x).trim()).filter(Boolean) : [],
      };
    }
    return {
      model,
      custom: false,
      enabled: true,
      timeoutMs: defaultTimeoutForModel(model, isImagePath),
      cooldownMs: defaultCooldownMs,
      fallbacks: defaultFallbacksForModel(model, isImagePath),
    };
  }

  async function tryOneAttempt({
    pathname, headers, bodyObj, multipartRawBuf = null, candidateModel, requestedModel, timeoutMs, isStream,
    hasImages = false, hasTools = false, hasDeveloperRole = false, normalizeDeveloper = false,
  }) {
    const attemptStart = now();
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    const isAudioPath = pathname.startsWith('/v1/audio/');
    let payload;
    let modelPromptApplied = false;
    let shouldNormDev = false;
    if (multipartRawBuf) {
      payload = replaceMultipartModel(multipartRawBuf, headers['content-type'], candidateModel);
    } else if (isAudioPath) {
      payload = JSON.stringify({...bodyObj, model: candidateModel});
    } else {
      shouldNormDev = normalizeDeveloper || (hasDeveloperRole && health.isNoDeveloperRole(candidateModel));
      const sanitized = sanitizeRequestBody(pathname, bodyObj, {normalizeDeveloper: shouldNormDev});
      const promptRule = lookupModelPrompt(candidateModel, requestedModel);
      const resPrompt = applyModelPrompt(pathname, sanitized, promptRule);
      modelPromptApplied = resPrompt.applied;
      payload = JSON.stringify({...clampOutput(resPrompt.body, candidateModel), model: candidateModel});
    }
    let res;
    try {
      res = await fetchImpl(`${upstreamBase}${pathname}`, {
        method: 'POST',
        headers,
        body: payload,
        signal: ctl.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      return {
        ok: false,
        retryable: true,
        transientNetwork: !timedOut,
        status: timedOut ? 504 : 502,
        reason: timedOut ? `首字超时 (${timeoutMs}ms)` : (err?.message || '上游连接失败'),
        body: JSON.stringify({error: {message: timedOut ? `模型 ${candidateModel} 首字超时 (${timeoutMs}ms)` : (err?.message || '上游连接失败'), type: 'router_timeout'}}),
        contentType: 'application/json; charset=utf-8',
      };
    }

    const ct = String(res.headers.get('content-type') || 'application/json; charset=utf-8');

    // 非 2xx：读取错误体并严格区分「用户自身鉴权/权限拒绝」与「上游渠道故障/兼容性拒绝」
    if (!res.ok) {
      let text = '';
      try { text = await res.text(); } catch {}
      clearTimeout(timer);
      const cls = classifyAttemptFailure(res.status, text, {
        hasImages,
        hasTools,
        hasDeveloperRole: hasDeveloperRole && !shouldNormDev,
      });
      return {
        ok: false,
        retryable: cls.retryable,
        transientRelayDb: Boolean(cls.transientRelayDb),
        visionUnsupported: Boolean(cls.visionUnsupported),
        toolUnsupported: Boolean(cls.toolUnsupported),
        developerRoleUnsupported: Boolean(cls.developerRoleUnsupported),
        upstreamCompat: Boolean(cls.upstreamCompat),
        normalizedDeveloper: shouldNormDev,
        fatalAuth: cls.fatalAuth,
        tierDenied: cls.tierDenied,
        contextOverflow: Boolean(cls.contextOverflow),
        status: res.status,
        reason: cls.transientRelayDb
          ? `HTTP ${res.status} (relay_db_busy)`
          : cls.visionUnsupported
            ? `HTTP ${res.status} (vision_unsupported)`
            : cls.developerRoleUnsupported
              ? `HTTP ${res.status} (developer_role)`
              : cls.toolUnsupported
                ? `HTTP ${res.status} (tool_unsupported)`
                : cls.upstreamCompat
                  ? `HTTP ${res.status} (upstream_compat)`
                  : cls.contextOverflow
                    ? `HTTP ${res.status} (context_overflow)`
                    : `HTTP ${res.status}`,
        body: text,
        contentType: ct,
      };
    }

    // 流式响应：在向客户端发送任何响应头前，先等到首个实质内容帧（含思考 reasoning_content / 正文 content / tool_calls），
    // 抓出“假 200 卡死”“只吐 role 帧后空结束”或“首包即报错”，同时完整保留思考流
    if (isStream && res.body && /text\/event-stream/i.test(ct)) {
      const reader = res.body.getReader();
      const dec = new TextDecoder('utf-8');
      const buffered = [];
      let bufferedBytes = 0;
      let textPreview = '';
      let lineBuf = '';
      let hasSubstantive = false;
      let hasError = false;
      let streamEof = false;
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) {
            streamEof = true;
            const tail = dec.decode();
            if (tail) { textPreview += tail; lineBuf += tail; }
            if (lineBuf.trim()) {
              const check = inspectSseLines([lineBuf]);
              if (check.hasError) hasError = true;
              if (check.hasSubstantive) hasSubstantive = true;
            }
            break;
          }
          if (value && value.length) {
            const buf = Buffer.from(value);
            buffered.push(buf);
            bufferedBytes += buf.length;
            const decoded = dec.decode(value, {stream: true});
            textPreview += decoded;
            lineBuf += decoded;
            const lines = lineBuf.split(/\r?\n/);
            lineBuf = lines.pop() ?? '';
            if (lines.length) {
              const check = inspectSseLines(lines);
              if (check.hasError) { hasError = true; break; }
              if (check.hasSubstantive) { hasSubstantive = true; break; }
            }
            if (bufferedBytes >= 262_144) { hasSubstantive = true; break; }
          }
        }
      } catch (err) {
        clearTimeout(timer);
        try { await reader.cancel(); } catch {}
        return {
          ok: false,
          retryable: true,
          transientNetwork: !timedOut,
          status: timedOut ? 504 : 502,
          reason: timedOut ? `流式首字超时 (${timeoutMs}ms)` : (err?.message || '流式读取中断'),
          body: JSON.stringify({error: {message: timedOut ? `模型 ${candidateModel} 流式首字超时 (${timeoutMs}ms)` : (err?.message || '流式读取中断'), type: 'router_timeout'}}),
          contentType: 'application/json; charset=utf-8',
        };
      }
      clearTimeout(timer);
      if (!buffered.length || hasError || looksLikeErrorPayload(textPreview) || !hasSubstantive) {
        try { await reader.cancel(); } catch {}
        const reason = !buffered.length
          ? '上游流式空返回'
          : (hasError || looksLikeErrorPayload(textPreview))
            ? '上游流式首包返回错误'
            : '上游流式空内容';
        return {
          ok: false,
          retryable: true,
          status: 502,
          reason,
          body: (hasError || looksLikeErrorPayload(textPreview))
            ? textPreview
            : JSON.stringify({error: {message: `模型 ${candidateModel} ${reason}`, type: 'router_empty_stream'}}),
          contentType: 'application/json; charset=utf-8',
        };
      }
      return {ok: true, status: res.status, contentType: ct, stream: true, streamEof, reader, buffered, ctl, modelPromptApplied, ttfbMs: now() - attemptStart};
    }

    // 非流式（或非 SSE 响应）：在超时窗内读完响应体，并拦截第三方免费中转常见的“假 200 JSON 报错”或音频空体
    try {
      const buf = Buffer.from(await res.arrayBuffer());
      clearTimeout(timer);
      if (pathname === '/v1/audio/speech' && buf.length === 0) {
        return {
          ok: false,
          retryable: true,
          fatalAuth: false,
          tierDenied: false,
          status: 502,
          reason: '上游返回空音频',
          body: JSON.stringify({error: {message: `模型 ${candidateModel} 返回空音频`, type: 'router_empty_audio'}}),
          contentType: 'application/json; charset=utf-8',
        };
      }
      if (/json/i.test(ct) && buf.length > 0 && buf.length < 32_768) {
        const preview = buf.toString('utf8');
        if (looksLikeErrorPayload(preview)) {
          return {
            ok: false,
            retryable: true,
            fatalAuth: false,
            tierDenied: false,
            status: 502,
            reason: '上游假 200 返回错误体',
            body: preview,
            contentType: ct,
          };
        }
      }
      return {ok: true, status: res.status, contentType: ct, stream: false, body: buf, modelPromptApplied, ttfbMs: now() - attemptStart};
    } catch (err) {
      clearTimeout(timer);
      return {
        ok: false,
        retryable: true,
        transientNetwork: !timedOut,
        status: timedOut ? 504 : 502,
        reason: timedOut ? `响应超时 (${timeoutMs}ms)` : (err?.message || '响应读取中断'),
        body: JSON.stringify({error: {message: timedOut ? `模型 ${candidateModel} 响应超时 (${timeoutMs}ms)` : (err?.message || '响应读取中断'), type: 'router_timeout'}}),
        contentType: 'application/json; charset=utf-8',
      };
    }
  }

  async function handle(req, res, pathname) {
    if (pathname === '/v1/models' && req.method === 'GET') {
      const hdrs = forwardHeaders(req.headers);
      delete hdrs['content-type'];
      const up = await fetchImpl(`${upstreamBase}/v1/models`, {method: 'GET', headers: hdrs, signal: AbortSignal.timeout(20_000)});
      const rawBuf = Buffer.from(await up.arrayBuffer());
      const ct = String(up.headers.get('content-type') || 'application/json; charset=utf-8');
      if (up.ok && /json/i.test(ct)) {
        try {
          const parsed = JSON.parse(rawBuf.toString('utf8'));
          if (Array.isArray(parsed?.data)) {
            const enriched = enrichModelsListPayload(parsed);
            res.writeHead(up.status, {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
              'Access-Control-Allow-Origin': '*',
              'X-Pinkie-Models-Enriched': '1',
            });
            res.end(JSON.stringify(enriched));
            return;
          }
        } catch {}
      }
      const outHdrs = {};
      for (const [k, v] of up.headers) if (!/^(connection|transfer-encoding|keep-alive|content-length|content-encoding)$/i.test(k)) outHdrs[k] = v;
      res.writeHead(up.status, outHdrs);
      res.end(rawBuf);
      return;
    }
    if (req.method !== 'POST') {
      const hdrs = forwardHeaders(req.headers);
      if (req.headers.origin) hdrs.origin = String(req.headers.origin);
      if (req.headers['access-control-request-method']) hdrs['access-control-request-method'] = String(req.headers['access-control-request-method']);
      if (req.headers['access-control-request-headers']) hdrs['access-control-request-headers'] = String(req.headers['access-control-request-headers']);
      const up = await fetchImpl(`${upstreamBase}${pathname}`, {method: req.method, headers: hdrs, signal: AbortSignal.timeout(15_000)});
      const outHdrs = {};
      for (const [k, v] of up.headers) if (!/^(connection|transfer-encoding|keep-alive|content-length|content-encoding)$/i.test(k)) outHdrs[k] = v;
      res.writeHead(up.status, outHdrs);
      res.end(Buffer.from(await up.arrayBuffer()));
      return;
    }
    health.prune();
    health.refreshLiveCatalog(false);
    const ctIn = String(req.headers['content-type'] || '');
    const chunks = [];
    let totalSize = 0;
    for await (const chunk of req) {
      totalSize += chunk.length;
      if (totalSize > 26_214_400) throw new HttpError(413, 'TOO_LARGE', '请求体过大。');
      chunks.push(chunk);
    }
    const rawBuf = Buffer.concat(chunks);
    const headers = forwardHeaders(req.headers);

    const isAudioSpeechPath = pathname === '/v1/audio/speech';
    const isAudioTranscribePath = pathname === '/v1/audio/transcriptions';
    const isAudioPath = isAudioSpeechPath || isAudioTranscribePath;
    const isMultipart = /multipart\/form-data/i.test(ctIn);

    // 解析 JSON 或语音转写的 multipart/form-data 中的 model 字段；其他无法识别的直接透传 New-API
    let bodyObj = null;
    let multipartRawBuf = null;
    let requestedModel = '';
    if (/application\/json/i.test(ctIn)) {
      try { bodyObj = JSON.parse(rawBuf.toString('utf8')); } catch {}
      requestedModel = typeof bodyObj?.model === 'string' ? bodyObj.model.trim() : '';
    } else if (isAudioTranscribePath && isMultipart) {
      multipartRawBuf = rawBuf;
      requestedModel = extractMultipartModel(rawBuf, ctIn) || UNIVERSAL_STT_SAFETY_NET[0];
    }
    if ((!bodyObj && !multipartRawBuf) || !requestedModel) {
      const upstream = await fetchImpl(`${upstreamBase}${pathname}`, {method: 'POST', headers, body: rawBuf, signal: AbortSignal.timeout(120_000)});
      const outBuf = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8'});
      res.end(outBuf);
      return;
    }

    const isImagePath = pathname === '/v1/images/generations';
    const isMediaPath = isImagePath || isAudioPath;
    const hasImages = !isMediaPath && requestHasImages(bodyObj);
    const hasTools = !isMediaPath && requestHasTools(bodyObj);
    const hasDeveloperRole = !isMediaPath && requestHasDeveloperRole(bodyObj);
    const isStream = !isAudioPath && bodyObj?.stream === true;
    const isLightAlias = !isMediaPath && LIGHTWEIGHT_ALIAS_MODELS.has(requestedModel.toLowerCase());
    const isFastestLightAlias = !isMediaPath && FASTEST_LIGHT_ALIAS_MODELS.has(requestedModel.toLowerCase());
    const effectiveModel = isLightAlias ? LIGHTWEIGHT_SAFETY_CHAIN[0] : requestedModel;
    const isLightPrimary = !isMediaPath && isLightweightModel(effectiveModel);
    const rule = getRule(isLightAlias ? requestedModel : effectiveModel, isImagePath);
    // 语音路径兜底保护：即使传了自定义/未登记模型名也只允许在同类 TTS/STT 链内切换，绝不降级成聊天模型
    if (isAudioPath && !rule.custom) {
      const audioNet = isAudioSpeechPath ? UNIVERSAL_TTS_SAFETY_NET : UNIVERSAL_STT_SAFETY_NET;
      rule.fallbacks = audioNet.filter(m => m !== effectiveModel.toLowerCase());
      rule.timeoutMs = isAudioSpeechPath ? 45_000 : 90_000;
    }
    const scope = tokenScopeOf(req.headers);

    // 构造本次尝试顺序：
    // - 在线模型目录过滤 0ms 跳过已停用/无渠道的死备模；per-scope tierDenied 0ms 跳过该用户无权备模
    // - 带图跳过 visionBlind、带工具跳过 toolBlind（均不影响纯文本对话）
    // - 全局冷却期内主模型 0ms 秒切健康快备模；冷却到期时仅放行 1 个单飞半开探针，避免惊群
    // - 备模按实时健康三桶排序：健康快模 -> 近期偏慢/偏抖 -> 冷却中兜底；pinkie-fast-light 在健康桶内按实时 TTFB 升序
    const dedup = list => [...new Set(list.filter(Boolean))];
    let heldHalfOpenProbe = false;
    let skipPrimaryReason = '';
    let ordered;
    if (isFastestLightAlias) {
      const fastPool = dedup([
        ...(rule.enabled ? rule.fallbacks : []),
        ...LIGHTWEIGHT_SAFETY_CHAIN,
        ...(hasImages ? LIGHTWEIGHT_VISION_CHAIN : []),
      ]).filter(m => !LIGHTWEIGHT_ALIAS_MODELS.has(m.toLowerCase()));
      const rankedFast = health.rankFallbacks(fastPool, {
        scope,
        isLight: true,
        hasImages,
        hasTools,
        filterLive: !rule.custom,
        fastestFirst: true,
      });
      ordered = rankedFast.length ? rankedFast : [effectiveModel];
    } else {
      const baseFallbacks = rule.enabled
        ? rule.fallbacks.filter(m => m !== effectiveModel && !LIGHTWEIGHT_ALIAS_MODELS.has(m.toLowerCase()))
        : [];
      const rawFallbacks = hasImages
        ? dedup([...baseFallbacks, ...LIGHTWEIGHT_VISION_CHAIN.filter(m => m !== effectiveModel)])
        : baseFallbacks;
      const rankedFallbacks = health.rankFallbacks(rawFallbacks, {
        scope,
        isLight: isLightPrimary,
        hasImages,
        hasTools,
        filterLive: !rule.custom,
      });

      const primaryVisionBlind = hasImages && health.isVisionBlind(effectiveModel);
      const primaryToolBlind = hasTools && health.isToolBlind(effectiveModel);
      const primaryCooling = health.isCooling(effectiveModel);
      if (!primaryCooling && !primaryVisionBlind && !primaryToolBlind) {
        // 若冷却恰好刚刚到期，抢占单飞半开探针锁；并发请求会看到 primaryCooling=true 直接走健康备模
        heldHalfOpenProbe = health.tryAcquireHalfOpenProbe(effectiveModel);
      }
      skipPrimaryReason = primaryVisionBlind
        ? 'vision_unsupported'
        : primaryToolBlind
          ? 'tool_unsupported'
          : primaryCooling
            ? 'primary_cooldown'
            : '';

      if ((primaryVisionBlind || primaryToolBlind || primaryCooling) && rankedFallbacks.length) {
        ordered = dedup([...rankedFallbacks, effectiveModel]);
      } else {
        ordered = dedup([effectiveModel, ...rankedFallbacks]);
      }
    }
    const maxCandidates = Math.max(ordered.length > 0 ? Math.min(ordered.length, 16) : 1, maxAttempts);
    ordered = ordered.slice(0, maxCandidates);

    const reqStart = now();
    const estimatedTokens = isMediaPath ? 0 : estimateRequestInputTokens(rawBuf);
    const primaryCtx = resolveModelSpec(effectiveModel)?.contextWindow || 0;
    let minRequiredCtx = estimatedTokens;
    const deadlineMs = isStream && !isImagePath ? Math.min(streamDeadlineMs, totalDeadlineMs) : totalDeadlineMs;
    const triedChain = [];
    let activeAttempts = 0;
    let upstreamFails = 0;
    let lastFail = null;

    // 针对 EdgeOne 免费版 ~15s 回源首包超时（524）：流式请求若等待超过 earlySseKeepaliveMs（默认 8s）仍未首字返回，
    // 提前下发 200 text/event-stream 头 + `: ping\n\n` 心跳保活（前 8s 内所有 401/403/404 鉴权错误与 95% 快模均已正常返回）；
    // 在任何 data 帧下发前仍可无缝完成多跳故障转移，彻底杜绝 EdgeOne 16s 断连 524 与 Nginx 499。
    let earlySseStarted = false;
    let earlySseTimer = null;
    let waitPingTimer = null;
    const stopEarlyKeepalive = () => {
      if (earlySseTimer) { clearTimeout(earlySseTimer); earlySseTimer = null; }
      if (waitPingTimer) { clearInterval(waitPingTimer); waitPingTimer = null; }
    };
    if (isStream && !isImagePath && earlySseKeepaliveMs > 0) {
      earlySseTimer = setTimeout(() => {
        earlySseTimer = null;
        if (earlySseStarted || res.headersSent || res.destroyed || res.writableEnded) return;
        earlySseStarted = true;
        try {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-store, no-transform',
            'Access-Control-Allow-Origin': '*',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
            'X-Pinkie-Requested-Model': safeHeaderVal(requestedModel),
            'X-Pinkie-Early-Keepalive': '1',
          });
          res.write(': ping\n\n');
          const pingEvery = keepaliveMs > 0 ? Math.min(keepaliveMs, 6_000) : 6_000;
          waitPingTimer = setInterval(() => {
            if (!res.writableEnded && !res.destroyed) { try { res.write(': ping\n\n'); } catch {} }
          }, pingEvery);
        } catch {}
      }, earlySseKeepaliveMs);
    }

    const sendErrorResponse = (status, contentType, bodyText, fallbackMsg = '') => {
      stopEarlyKeepalive();
      if (res.writableEnded || res.destroyed) return;
      if (earlySseStarted || res.headersSent) {
        writeSseErrorFrame(res, pathname, parseErrorJson(bodyText), fallbackMsg);
        if (!res.writableEnded) res.end();
        return;
      }
      res.writeHead(status, {
        'Content-Type': contentType || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Pinkie-Requested-Model': safeHeaderVal(requestedModel),
      });
      res.end(bodyText || JSON.stringify({error: {message: fallbackMsg || `模型 ${requestedModel} 及其备用路由均暂不可用。`, type: 'router_exhausted'}}));
    };

    try {
      for (let i = 0; i < ordered.length; i++) {
        if (res.destroyed || res.writableEnded) return;
        if (activeAttempts >= Math.max(1, maxAttempts)) break;
        const elapsed = now() - reqStart;
        if (i > 0 && elapsed >= deadlineMs) break;
        const candidate = ordered[i];
        const isPrimary = !isLightAlias && candidate === requestedModel;
        const candRule = isPrimary ? rule : getRule(candidate, isImagePath);
        const remainBudget = Math.max(3000, deadlineMs - elapsed);
        // 降级候选收紧超时，避免备模也卡死时拉长总等待
        const baseTimeout = isPrimary ? candRule.timeoutMs : Math.min(candRule.timeoutMs, isImagePath ? 180_000 : 90_000);
        // 中控台里手动设过超时的模型听手动的。
        const waitMs = isStream && !isImagePath && !candRule.custom
          ? Math.min(baseTimeout, streamFirstTokenTimeout(candidate, rawBuf.length, estimatedTokens, {isFallback: i > 0}))
          : baseTimeout;
        const attemptTimeout = i === 0 ? waitMs : Math.min(waitMs, remainBudget);
        // 备模窗口装不下当前上下文（含中文多字节估算或上一跳实测超长门槛）直接 0ms 跳过，绝不往小窗口模型硬塞
        const candCtx = resolveModelSpec(candidate)?.contextWindow || Infinity;
        if (i > 0 && !isPrimary && minRequiredCtx > 0 && candCtx < minRequiredCtx) continue;
        triedChain.push(candidate);
        let attempt = await tryOneAttempt({
          pathname, headers, bodyObj, multipartRawBuf, candidateModel: candidate, requestedModel,
          timeoutMs: attemptTimeout, isStream, hasImages, hasTools, hasDeveloperRole,
        });

        // 自愈 1：上游拒绝 `role: "developer"`（如 anonrouter 只认 system）-> 同模型 0ms 改用 system 重试，用户零感知直接 200
        if (!attempt.ok && attempt.developerRoleUnsupported && !attempt.normalizedDeveloper && !res.destroyed && !res.writableEnded) {
          health.markNoDeveloperRole(candidate);
          try { log(`[model-router] heal developer->system on ${candidate}`); } catch {}
          const retryBudget = Math.max(3000, deadlineMs - (now() - reqStart));
          attempt = await tryOneAttempt({
            pathname, headers, bodyObj, candidateModel: candidate, requestedModel,
            timeoutMs: Math.min(waitMs, retryBudget), isStream, hasImages, hasTools, hasDeveloperRole,
            normalizeDeveloper: true,
          });
        }

        // 自愈 2：主模型遇瞬时连接闪断或中转库写锁（非超时）-> 短退避重连 1 次同模型，仍失败再走链路降级
        if (!attempt.ok && i === 0 && (attempt.transientNetwork || attempt.transientRelayDb) && !res.destroyed && !res.writableEnded &&
            (now() - reqStart) + primaryReconnectDelayMs + 3000 < deadlineMs) {
          upstreamFails++;
          const retryWait = attempt.transientRelayDb ? Math.max(primaryReconnectDelayMs, 800) : primaryReconnectDelayMs;
          try { log(`[model-router] reconnect ${candidate} (${attempt.reason})`); } catch {}
          if (retryWait > 0) await new Promise(r => setTimeout(r, retryWait));
          if (res.destroyed || res.writableEnded) return;
          const retryBudget = Math.max(3000, deadlineMs - (now() - reqStart));
          attempt = await tryOneAttempt({
            pathname, headers, bodyObj, multipartRawBuf, candidateModel: candidate, requestedModel,
            timeoutMs: Math.min(waitMs, retryBudget), isStream, hasImages, hasTools, hasDeveloperRole,
          });
        }

        if (attempt.ok) {
          health.recordSuccess(candidate, attempt.ttfbMs, {slowThresholdMs: isLightweightModel(candidate) ? 10_000 : 25_000});
          health.clearTierDenied(scope, candidate);
          if (hasImages) health.clearVisionBlind(candidate);
          if (hasTools) health.clearToolBlind(candidate);
          if (isPrimary && heldHalfOpenProbe) {
            health.releaseHalfOpenProbe(effectiveModel);
            heldHalfOpenProbe = false;
          }
          const didFailover = candidate !== requestedModel;
          const foReason = lastFail?.reason || skipPrimaryReason || 'primary_cooldown';
          if (didFailover) {
            recordEvent({requested: requestedModel, served: candidate, chain: [...triedChain], path: pathname, reason: foReason});
            try { log(`[model-router] failover ${requestedModel} -> ${candidate} (${foReason}) chain=${triedChain.join('->')}`); } catch {}
          }
          const respHeaders = {
            'Content-Type': attempt.contentType,
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
            'X-Pinkie-Requested-Model': safeHeaderVal(requestedModel),
            'X-Pinkie-Served-Model': safeHeaderVal(candidate),
            ...(didFailover ? {'X-Pinkie-Failover': '1', 'X-Pinkie-Degraded-Chain': safeHeaderVal(triedChain.join('->'))} : {}),
            ...(attempt.modelPromptApplied ? {'X-Pinkie-Model-Prompt': '1'} : {}),
          };
          if (attempt.stream) {
            stopEarlyKeepalive();
            respHeaders['Cache-Control'] = 'no-cache, no-store, no-transform';
            respHeaders.Connection = 'keep-alive';
            respHeaders['X-Accel-Buffering'] = 'no';
            if (!earlySseStarted && !res.headersSent) res.writeHead(attempt.status, respHeaders);
            for (const b of attempt.buffered) res.write(b);
            if (attempt.streamEof) {
              metrics.recordSuccess({path: pathname, requestedModel, servedModel: candidate, failover: didFailover, status: attempt.status, latencyMs: now() - reqStart, attempts: triedChain.length, upstreamFails, tokenScope: scope, chain: triedChain, reason: didFailover ? foReason : ''});
              try { await attempt.reader.cancel(); } catch {}
              if (!res.writableEnded) res.end();
              return;
            }
            let clientAborted = false;
            let streamIdleTimedOut = false;
            let streamFailed = false;
            const onClientClose = () => {
              if (!res.writableEnded) {
                clientAborted = true;
                try { attempt.ctl.abort(); } catch {}
                try { attempt.reader.cancel().catch(() => {}); } catch {}
              }
            };
            res.on('close', onClientClose);
            let idleTimer = null;
            const resetIdle = () => {
              if (idleTimer) clearTimeout(idleTimer);
              idleTimer = setTimeout(() => {
                streamIdleTimedOut = true;
                try { attempt.ctl.abort(); } catch {}
              }, idleStreamTimeoutMs);
            };
            // 长思考静默期每 8s 发送 SSE 注释心跳，防止 EdgeOne/Cloudflare 与移动网络 NAT 中途掐断连接
            const pingTimer = keepaliveMs > 0
              ? setInterval(() => { if (!res.writableEnded && !res.destroyed) { try { res.write(': ping\n\n'); } catch {} } }, keepaliveMs)
              : null;
            resetIdle();
            try {
              while (true) {
                const {done, value} = await attempt.reader.read();
                if (done) break;
                resetIdle();
                if (value && value.length) res.write(Buffer.from(value));
              }
            } catch (err) {
              streamFailed = true;
              const abortKind = clientAborted ? 'client_abort' : streamIdleTimedOut ? 'idle_timeout' : `stream_error:${err?.message || 'aborted'}`;
              recordEvent({requested: requestedModel, served: candidate, chain: [...triedChain], path: pathname, reason: abortKind});
              metrics.recordFailure({path: pathname, requestedModel, servedModel: candidate, status: 502, latencyMs: now() - reqStart, attempts: triedChain.length, upstreamFails: upstreamFails + (clientAborted ? 0 : 1), tokenScope: scope, chain: triedChain, reason: abortKind, clientAbort: clientAborted});
              // 流式中途卡死/断流时立刻把该模型送入全局冷却，避免下一个用户继续踩同一个坑
              if (!clientAborted) {
                health.markFailed(candidate, candRule.cooldownMs, abortKind);
              }
              // 说到一半断了要告诉客户端，不能悄悄结束，看起来像已经说完。
              if (!clientAborted && !res.writableEnded && !res.destroyed && pathname === '/v1/chat/completions') {
                try { res.write(`\n\ndata: ${JSON.stringify({error: {message: '回答中途断线，请重试。', type: 'router_stream_interrupted'}})}\n\n`); } catch {}
              }
              try { log(`[model-router] stream_abort model=${candidate} reason=${abortKind} elapsed=${now() - reqStart}ms`); } catch {}
            } finally {
              if (!streamFailed) {
                metrics.recordSuccess({path: pathname, requestedModel, servedModel: candidate, failover: didFailover, status: attempt.status, latencyMs: now() - reqStart, attempts: triedChain.length, upstreamFails, tokenScope: scope, chain: triedChain, reason: didFailover ? foReason : ''});
              }
              if (idleTimer) clearTimeout(idleTimer);
              if (pingTimer) clearInterval(pingTimer);
              res.off('close', onClientClose);
              try { await attempt.reader.cancel(); } catch {}
              if (!res.writableEnded) res.end();
            }
            return;
          }
          stopEarlyKeepalive();
          metrics.recordSuccess({path: pathname, requestedModel, servedModel: candidate, failover: didFailover, status: attempt.status, latencyMs: now() - reqStart, attempts: triedChain.length, upstreamFails, tokenScope: scope, chain: triedChain, reason: didFailover ? foReason : ''});
          if (earlySseStarted || res.headersSent) {
            writeJsonAsSse(res, attempt.body, now);
            if (!res.writableEnded) res.end();
          } else {
            res.writeHead(attempt.status, respHeaders);
            res.end(attempt.body);
          }
          return;
        }

        lastFail = attempt;
        if (!attempt.tierDenied) upstreamFails++;
        // 用户令牌无效或用户自身额度用尽：无论在哪一跳都立即终止，绝不继续探测
        if (attempt.fatalAuth) {
          metrics.recordFailure({path: pathname, requestedModel, servedModel: candidate, status: attempt.status, latencyMs: now() - reqStart, attempts: triedChain.length, upstreamFails, tokenScope: scope, chain: triedChain, reason: attempt.reason, bodyText: attempt.body});
          sendErrorResponse(attempt.status, attempt.contentType, attempt.body);
          return;
        }
        // 主模型上下文超长：仅当后续存在严格更大窗口备模时救场（不记主模型冷却）；否则原样返回 400
        if (attempt.contextOverflow) {
          if (candCtx < Infinity) minRequiredCtx = Math.max(minRequiredCtx, candCtx + 1);
          const hasLarger = ordered.slice(i + 1).some(m => (resolveModelSpec(m)?.contextWindow || 0) >= Math.max(minRequiredCtx, primaryCtx + 1));
          if (isPrimary && !hasLarger) {
            metrics.recordFailure({path: pathname, requestedModel, servedModel: candidate, status: attempt.status, latencyMs: now() - reqStart, attempts: triedChain.length, upstreamFails, tokenScope: scope, chain: triedChain, reason: attempt.reason, bodyText: attempt.body});
            sendErrorResponse(attempt.status, attempt.contentType, attempt.body);
            return;
          }
          continue;
        }
        // 带图请求被上游纯文本模型拒收：仅标记 visionBlind（不冷却纯文本对话），无缝切下一个可看图备模
        if (attempt.visionUnsupported) {
          health.markVisionBlind(candidate);
          activeAttempts++;
          continue;
        }
        // 带工具请求被上游拒收（tools_unsupported）：仅标记 toolBlind（不冷却无工具纯聊），无缝切下一个支持工具的备模
        if (attempt.toolUnsupported) {
          health.markToolBlind(candidate);
          activeAttempts++;
          continue;
        }
        // 上游参数/工具 Schema 过严报 400/422（如 Gonka 256 节点上限）：无缝切去兼容备模
        if (attempt.upstreamCompat) {
          if (/tools\[\d+\]|node\s+count\s+exceeded|too\s+many\s+tools|function\.parameters/i.test(String(attempt.body || ''))) {
            health.markToolBlind(candidate, 5 * 60_000);
          } else {
            health.markFailed(candidate, Math.min(candRule.cooldownMs, 30_000), attempt.reason);
          }
          activeAttempts++;
          continue;
        }
        // 主模型返回用户鉴权/分组无权/真实参数错：原样返回，绝不越权兜底
        if (isPrimary && !attempt.retryable) {
          metrics.recordFailure({path: pathname, requestedModel, servedModel: candidate, status: attempt.status, latencyMs: now() - reqStart, attempts: triedChain.length, upstreamFails, tokenScope: scope, chain: triedChain, reason: attempt.reason, bodyText: attempt.body});
          sendErrorResponse(attempt.status, attempt.contentType, attempt.body);
          return;
        }
        // 兜底候选因当前套餐无权被跳过（403/404）：缓存 5 分钟免重复撞，不计入重试额度也不记全局冷却
        if (!isPrimary && attempt.tierDenied) {
          health.markTierDenied(scope, candidate);
          continue;
        }
        activeAttempts++;
        if (attempt.retryable && !attempt.transientRelayDb) {
          health.markFailed(candidate, EXHAUSTED_RE.test(String(attempt.body || '').slice(0, 2000)) ? maxCooldownMs : candRule.cooldownMs, attempt.reason);
        }
      }
    } finally {
      stopEarlyKeepalive();
      if (heldHalfOpenProbe) health.releaseHalfOpenProbe(effectiveModel);
    }

    metrics.recordFailure({path: pathname, requestedModel, status: lastFail?.status || 504, latencyMs: now() - reqStart, attempts: Math.max(1, triedChain.length), upstreamFails, tokenScope: scope, chain: triedChain, reason: lastFail?.reason || '模型及备用路由均暂不可用', bodyText: lastFail?.body || ''});
    try { log(`[model-router] exhausted requested=${requestedModel} attempts=${activeAttempts} last=${lastFail?.status || 504} reason=${lastFail?.reason || 'exhausted'} chain=${triedChain.join('->')}`); } catch {}
    sendErrorResponse(lastFail?.status || 504, lastFail?.contentType, lastFail?.body, `模型 ${requestedModel} 及其备用路由均暂不可用。`);
  }

  function listState() {
    health.prune();
    const customRows = db.prepare('SELECT * FROM model_failover_rules ORDER BY model').all().map(r => {
      let fallbacks = []; try { fallbacks = JSON.parse(r.fallbacks_json || '[]'); } catch {}
      return {model: r.model, timeoutMs: r.timeout_ms, cooldownMs: r.cooldown_ms, fallbacks, enabled: r.enabled === 1, updatedAt: r.updated_at};
    });
    return {
      defaults: Object.entries(DEFAULT_MODEL_FALLBACKS).map(([model, fallbacks]) => ({
        model, timeoutMs: defaultTimeoutForModel(model), cooldownMs: defaultCooldownMs, fallbacks,
      })),
      custom: customRows,
      cooldowns: health.listCooldowns(),
      health: health.listHealth(),
      recentFailovers: [...recentEvents],
    };
  }

  function saveRule({model, timeoutMs, cooldownMs, fallbacks, enabled = true}) {
    const cleanModel = String(model || '').trim();
    if (!cleanModel || cleanModel.length > 120) throw bad('模型名称不对。');
    const tMs = Math.round(Number(timeoutMs ?? defaultTimeoutForModel(cleanModel)));
    if (!Number.isFinite(tMs) || tMs < 2000 || tMs > 600_000) throw bad('超时时间必须在 2000 到 600000 毫秒之间。');
    const cMs = Math.round(Number(cooldownMs ?? defaultCooldownMs));
    if (!Number.isFinite(cMs) || cMs < 5000 || cMs > 600_000) throw bad('冷却时间必须在 5000 到 600000 毫秒之间。');
    if (!Array.isArray(fallbacks) || fallbacks.length > 16) throw bad('备用模型列表不对。');
    const cleanFb = [...new Set(fallbacks.map(x => String(x || '').trim()).filter(x => x && x !== cleanModel && x.length <= 120))];
    db.prepare(`INSERT INTO model_failover_rules (model, timeout_ms, cooldown_ms, fallbacks_json, enabled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(model) DO UPDATE SET timeout_ms=excluded.timeout_ms, cooldown_ms=excluded.cooldown_ms,
        fallbacks_json=excluded.fallbacks_json, enabled=excluded.enabled, updated_at=excluded.updated_at`)
      .run(cleanModel, tMs, cMs, JSON.stringify(cleanFb), enabled ? 1 : 0, now());
    return getRule(cleanModel);
  }

  function deleteRule(model) {
    db.prepare('DELETE FROM model_failover_rules WHERE model = ?').run(String(model || '').trim());
  }

  function resetCooldowns(model = '') {
    health.reset(model);
  }

  return {
    handle,
    listState,
    saveRule,
    deleteRule,
    resetCooldowns,
    getRule,
    metricsSummary: opts => metrics.summary(opts),
    metricsLogs: opts => metrics.logs(opts),
  };
}
