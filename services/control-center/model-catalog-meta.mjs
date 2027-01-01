// 为 /v1/models 补全每个模型的真实最大上下文窗口（context_window / context_length）、
// 最大输出长度（max_output_tokens / max_tokens）、视觉输入能力与思考挡位（supported_reasoning_efforts）。
//
// New-API、CPA 与 gemini-web2api 的 /v1/models 默认不返回上下文窗口字段，导致桌面客户端
// （model-sync.mjs / official-service.mjs）把大量 1M / 512K / 256K 模型兜底成 128K。
// 在 control-center 统一注入精确上限后，已安装的桌面端在下次 /v1/models 同步时即自动恢复真实上限。

const HIGH_ONLY = Object.freeze(['high']);
const CLAUDE_EFFORTS = Object.freeze(['low', 'medium', 'high']);
const GEMINI_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh']);
const GPT_ALL_EFFORTS = Object.freeze(['none', 'low', 'medium', 'high', 'xhigh', 'max']);
const GPT_THINK_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
const CODEX_EFFORTS = Object.freeze(['none', 'low', 'medium', 'high', 'xhigh']);
const VISION_INPUT = Object.freeze(['text', 'image']);

const NON_CHAT_MEDIA_RE = /(?:^|[-_/.])(?:image|imagine|banana|imagen|video|veo|dall-e|flux|lyria|music|audio|tts|stt|speech|whisper|transcribe|deepgram|sarvam|murf|gladia|bulbul|solaria|embed(?:ding)?s?|rerank|moderation)(?:[-_/.]|$)|^flow-gemini-flow-|^fish-s\d/i;

// 精确覆盖表（优先于正则家族匹配；所有 1M 均取整 1_000_000，前端模型选择器与设置页统一展示为「1M」）
const EXACT_MODEL_SPECS = Object.freeze({
  // ── Gemini Web（gemini-web2api 原生 MaxContextTokens = 1_000_000） ──
  'gemini-web-neon': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},
  'gemini-web-helium': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},
  'gemini-web-hydrogen': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},
  'gemini-web-argon': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},

  // ── Gemini 4 / 3.8 / 3（Antigravity & API 均 1M） ──
  'gemini-4-neon': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},
  'gemini-4-hydrogen': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},
  'gemini-4-carbon': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},
  'gemini-helium': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},
  'gemini-3.8-flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},
  'gemini-3-flash-preview': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS},

  // ── Claude 5.5（Antigravity Pro / Max 1M） ──
  'claude-opus-5-5': {contextWindow: 1_000_000, maxOutputTokens: 128_000, efforts: CLAUDE_EFFORTS},
  'claude-sonnet-5-5': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: CLAUDE_EFFORTS},

  // ── GPT-6 / GPT-5.6 / ChatGPT·Dot（按 OpenAI Codex/订阅通道真实下发窗口：6.3/6.2-astra/6/5.6 为 272K，6.2-sol/6.1-sol/6.1-terra 为 500K） ──
  'gpt-6.3-astra': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_THINK_EFFORTS},
  'gpt-6.2-sol': {contextWindow: 500_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'gpt-6.2-astra': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_THINK_EFFORTS},
  'gpt-6.1-sol': {contextWindow: 500_000, maxOutputTokens: 128_000, efforts: GPT_THINK_EFFORTS},
  'gpt-6.1-terra': {contextWindow: 500_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'gpt-6-astra': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_THINK_EFFORTS},
  'gpt-6-sol': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'gpt-6-luna': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'gpt-5.6-sol': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'gpt-5.6-terra': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'gpt-5.6-luna': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'dot-agent': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'dot-gpt-6.3-astra': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_THINK_EFFORTS},
  'dot-gpt-6.2-sol': {contextWindow: 500_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'dot-gpt-6.2-astra': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_THINK_EFFORTS},
  'dot-gpt-6.1-sol': {contextWindow: 500_000, maxOutputTokens: 128_000, efforts: GPT_THINK_EFFORTS},
  'dot-gpt-6.1-terra': {contextWindow: 500_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'dot-gpt-6-astra': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_THINK_EFFORTS},
  'dot-gpt-6-sol': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'dot-gpt-6-luna': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'dot-gpt-5.6-luna': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: GPT_ALL_EFFORTS},
  'codex-auto-review': {contextWindow: 272_000, maxOutputTokens: 128_000, efforts: CODEX_EFFORTS},

  // ── 腾讯 Hy4（wb_catalog: hy4-preview 1M / 64K 输出） ──
  'hy4': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'hy4-flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'hy4.1-flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},

  // ── DeepSeek V4 / V4.1（wb_catalog / AMD / Inferaft: 1M；100milionseek 实测 198K，Quotum 实测 256K） ──
  'deepseek-v4.1-flash': {contextWindow: 1_000_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY},
  'deepseek-v4.1-flash-1017': {contextWindow: 1_000_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY},
  'deepseek-v4.1-flash-1214': {contextWindow: 1_000_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY},
  'deepseek-v4.1-flash-batch': {contextWindow: 200_000, maxOutputTokens: 65_536, efforts: HIGH_ONLY},
  'deepseek-v4.1-flash-free': {contextWindow: 198_000, maxOutputTokens: 65_536, efforts: HIGH_ONLY},
  'openhands/deepseek-v4.1-flash': {contextWindow: 1_000_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY},
  'officina-deepseek-v4-1-flash-1214-uncensored': {contextWindow: 262_144, maxOutputTokens: 32_768, efforts: HIGH_ONLY},
  'deepseek-v4-pro': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'deepseek-v4-flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'deepseek-v4-flash-0731': {contextWindow: 262_144, maxOutputTokens: 131_072, efforts: HIGH_ONLY},
  'deepseek-flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},

  // ── 智谱 GLM 5.x（wb_catalog / 千问办公: 1M；NaraRouter 轻量线: 256K） & GLM 4.x（Cloudflare Workers AI 实测 131K，BigModel 官方 200K） ──
  'glm-5.4': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'glm-5.3': {contextWindow: 1_000_000, maxOutputTokens: 48_000, efforts: HIGH_ONLY},
  'glm-5.3-flash': {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'glm-5.3-flash-lite': {contextWindow: 256_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'glm-5.3-flash-uncensored': {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'glm-5.2': {contextWindow: 1_000_000, maxOutputTokens: 48_000, efforts: HIGH_ONLY},
  '@cf/zai-org/glm-4.7-flash': {contextWindow: 131_072, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'glm-4.7-flash:free': {contextWindow: 200_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'glm-4.6v-flash:free': {contextWindow: 128_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'glm-4.7-flash': {contextWindow: 200_000, maxOutputTokens: 131_072, efforts: HIGH_ONLY},
  'glm-4.5-flash': {contextWindow: 128_000, maxOutputTokens: 98_304, efforts: HIGH_ONLY},
  'glm-4.5-flash:free': {contextWindow: 128_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},

  // ── 千问 Qwen 4 / 3.8 / 3.7 / QwenWork（1M） & 单渠道实测上限（AMD 256K / Quotum 128K / Synap 128K / OVH 32K） ──
  'qwen4-max': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'pro': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'qwen3.8-max': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'qwen3.8-max-preview': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'qwen3.8-flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'qwen3.8-flash-next': {contextWindow: 262_144, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'qwen3.7-flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'officina-qwen4-35b-a3b-uncensored': {contextWindow: 131_072, maxOutputTokens: 8_192, efforts: HIGH_ONLY},
  'qwen3.5-397b': {contextWindow: 262_144, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'qwen3-coder-plus': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'qwen3-coder-30b': {contextWindow: 131_072, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  '@cf/qwen/qwen3-30b-a3b-fp8': {contextWindow: 128_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'qwen3-vl-30b': {contextWindow: 32_768, maxOutputTokens: 16_384},
  'qwen3-32b': {contextWindow: 20_000, maxOutputTokens: 8_000},
  'qwen3.5-9b': {contextWindow: 262_144, maxOutputTokens: 65_536},
  'qwen2.5-vl-72b': {contextWindow: 32_768, maxOutputTokens: 32_768},
  'qwen2.5-1.5b-instruct': {contextWindow: 32_768, maxOutputTokens: 16_000},

  // ── Kimi K3 / K2.8（WorkBuddy 实测 1M） & K2.7 / K2.6 / K2.5（256K） ──
  'kimi-k3': {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'kimi-k3-1': {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'kimi-k3.1-pro': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'kimi-k3.2-flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'kimi-k2.8-preview': {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'kimi-k2.7': {contextWindow: 256_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'kimi-k2.6': {contextWindow: 256_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  '@cf/moonshotai/kimi-k2.5': {contextWindow: 256_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},

  // ── MiniMax M3.1（1M） / M3（WorkBuddy国内版实测 512K） / M4（千问办公实测 500K） / M2.7（200K） ──
  'minimax-m4': {contextWindow: 500_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY},
  'minimax-m3.1-flash': {contextWindow: 1_000_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY},
  'minimax-m3': {contextWindow: 512_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY},
  'minimax-m2.7': {contextWindow: 204_800, maxOutputTokens: 48_000, efforts: HIGH_ONLY},

  // ── NVIDIA Nemotron（Kilo 实测 3.5 Lightning/Super VL 为 1M；OVH/Kilo 实测 3 Nano 为 256K、3 Omni 为 128K） ──
  'nemotron-3.5-lightning': {contextWindow: 1_000_000, maxOutputTokens: 65_000, efforts: HIGH_ONLY},
  'nemotron-3.5-super-vl': {contextWindow: 1_000_000, maxOutputTokens: 131_072, efforts: HIGH_ONLY},
  'nemotron-3-nano-30b': {contextWindow: 262_144, maxOutputTokens: 65_536, efforts: HIGH_ONLY},
  'nemotron-3-nano-reasoning': {contextWindow: 256_000, maxOutputTokens: 65_536, efforts: HIGH_ONLY},
  'nemotron-3-omni-30b': {contextWindow: 131_072, maxOutputTokens: 65_536, efforts: HIGH_ONLY},

  // ── 讯飞星火 / 小米 MiMo / 阶跃 / 灵 / Kilo 1M 开源 / 免费聚合 / OmniRoute ──
  'spark-x2.6': {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'mimo-v2.6-flash': {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'step-5': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'ling-3.1-flash': {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'intellect-4': {contextWindow: 1_000_000, maxOutputTokens: 131_072, efforts: HIGH_ONLY},
  'particle-1': {contextWindow: 1_000_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY},
  'beam-contributor': {contextWindow: 1_000_000, maxOutputTokens: 131_072, efforts: HIGH_ONLY},
  'scaledown-toolcall': {contextWindow: 1_000_000, maxOutputTokens: 32_000},
  'omni-best-free': {contextWindow: 1_000_000, maxOutputTokens: 8_192, efforts: HIGH_ONLY},
  'solar-mini-4.5': {contextWindow: 524_288, maxOutputTokens: 131_072},
  'doubao-xiaodou': {contextWindow: 256_000, maxOutputTokens: 32_000},
  'doubao-xiaodou-think': {contextWindow: 256_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  '豆包': {contextWindow: 256_000, maxOutputTokens: 32_000},
  'agent_brain': {contextWindow: 128_000, maxOutputTokens: 32_000},
  'gemma-4-26b': {contextWindow: 262_144, maxOutputTokens: 65_536},
  'agnes-3.0-flash': {contextWindow: 262_144, maxOutputTokens: 65_536},
  'agnes-2.5-flash': {contextWindow: 262_144, maxOutputTokens: 65_536},
  'arka-1.2-max': {contextWindow: 262_144, maxOutputTokens: 32_000},
  'nex-n2.6': {contextWindow: 262_144, maxOutputTokens: 131_072},
  'flint-v1.1': {contextWindow: 262_144, maxOutputTokens: 131_072},
  'lfm-3-1.7b': {contextWindow: 262_144, maxOutputTokens: 8_192},
  'plugsky-lite': {contextWindow: 262_144, maxOutputTokens: 8_192},
  'raon-1-mini': {contextWindow: 262_144, maxOutputTokens: 16_000},
  'glyph-cluster': {contextWindow: 256_000, maxOutputTokens: 64_000},
  'auto': {contextWindow: 256_000, maxOutputTokens: 32_000},
  'auto-fast': {contextWindow: 256_000, maxOutputTokens: 32_000},
  'auto-code': {contextWindow: 256_000, maxOutputTokens: 32_000},
  'auto-lite': {contextWindow: 65_536, maxOutputTokens: 8_192},
  'auto-reasoning': {contextWindow: 256_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'subq-savant-1.5': {contextWindow: 4_000_000, maxOutputTokens: 64_000},
  'mistral-medium': {contextWindow: 256_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},

  // ── Muse（Meta 原生 1M / InferDex Muse Ember 1.1 实测 1M） & AWS Quick / Cue / Hark（200K 级） ──
  'muse-spark': {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'muse-ember-1.1': {contextWindow: 1_000_000, maxOutputTokens: 65_536, efforts: HIGH_ONLY},
  'aws-smart': {contextWindow: 200_000, maxOutputTokens: 64_000, efforts: CLAUDE_EFFORTS},
  'aws-balanced': {contextWindow: 200_000, maxOutputTokens: 64_000, efforts: CLAUDE_EFFORTS},
  'aws-fast': {contextWindow: 200_000, maxOutputTokens: 32_000},
  'cue-manus': {contextWindow: 200_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'cue-agent': {contextWindow: 200_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'hark-agent': {contextWindow: 200_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},

  // ── 128K 及以下轻量与开源模型（按 OVH / Cloudflare / OmniRoute / Adaption / Sydear / NovAI 实测校准） ──
  'gemma-4-31b-it': {contextWindow: 262_144, maxOutputTokens: 65_536},
  'gemma-4-26b-a4b-it': {contextWindow: 262_144, maxOutputTokens: 65_536},
  'qwen4-35b-a3b': {contextWindow: 262_144, maxOutputTokens: 65_536, efforts: HIGH_ONLY},
  'nemotron-SEA-LION-v4.8-120b-a12b': {contextWindow: 262_144, maxOutputTokens: 65_536, efforts: HIGH_ONLY},
  'qwen-SEA-LION-v5-397b-a17b-plus': {contextWindow: 262_144, maxOutputTokens: 65_536, efforts: HIGH_ONLY},
  'qwen3.5-9b-abliterated:free': {contextWindow: 131_072, maxOutputTokens: 32_000},
  'glm-4.6v-flash': {contextWindow: 128_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'glm-4.1v-thinking-flash': {contextWindow: 128_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'qwen-plus': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'doubao-seed-evolving': {contextWindow: 256_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'step-5-preview': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'mimo-v2.6-pro': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'qwen3-coder-flash': {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY},
  'llama-3.3-70b': {contextWindow: 131_072, maxOutputTokens: 32_000},
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': {contextWindow: 24_000, maxOutputTokens: 16_000},
  'gpt-oss-120b': {contextWindow: 131_072, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  '@cf/openai/gpt-oss-120b': {contextWindow: 128_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'gpt-oss-20b': {contextWindow: 131_072, maxOutputTokens: 32_000},
  'gpt-oss-20b:free': {contextWindow: 128_000, maxOutputTokens: 16_000},
  'mistral-small-3.2': {contextWindow: 131_072, maxOutputTokens: 32_000},
  'laguna-xs-2.1': {contextWindow: 131_072, maxOutputTokens: 65_536},
  'typhoon-v2.5-30b-a3b-instruct': {contextWindow: 128_000, maxOutputTokens: 16_000},
  'omni-glm-flash': {contextWindow: 128_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY},
  'omni-cohere': {contextWindow: 128_000, maxOutputTokens: 16_000},
  'openai': {contextWindow: 128_000, maxOutputTokens: 16_000},
  'openai-fast': {contextWindow: 128_000, maxOutputTokens: 16_000},
  'kado': {contextWindow: 128_000, maxOutputTokens: 16_000},
  'olala-mini': {contextWindow: 32_768, maxOutputTokens: 16_384},
  'olala-summarise': {contextWindow: 32_768, maxOutputTokens: 16_384},
  'clef-flash': {contextWindow: 16_384, maxOutputTokens: 8_192},
  'olala-translate': {contextWindow: 8_192, maxOutputTokens: 8_192},
  'solaria-3': {contextWindow: 128_000, maxOutputTokens: 16_000},
});

// 家族规则兜底（覆盖带渠道前缀如 workbuddy/、带思考后缀如 -high / -xhigh 或新上线的同代变体）
export function resolveModelSpec(id) {
  const raw = String(id || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (NON_CHAT_MEDIA_RE.test(lower)) return null;

  const exact = EXACT_MODEL_SPECS[raw] || EXACT_MODEL_SPECS[lower];
  if (exact) return {...exact, inputModalities: VISION_INPUT};

  const leaf = lower.includes('/') ? lower.split('/').at(-1) : lower;
  const leafNoEffort = leaf.replace(/-(?:extra-low|non-reasoning|reasoning|thinking|tiered|adaptive|xhigh|high|medium|low)$/i, '');
  const exactLeaf = EXACT_MODEL_SPECS[leaf] || EXACT_MODEL_SPECS[leafNoEffort];
  if (exactLeaf) return {...exactLeaf, inputModalities: VISION_INPUT};

  // 1M 家族：全部 Gemini / Gemini Web、Claude 5.x、GPT-6 / 5.6 / 5.5 / Dot、DeepSeek V4*、GLM 5.2+、Hy4、Qwen 3.7+/4、Kimi K3/K2.8、MiniMax M4
  if (/^gemini(?:[-_.]|$)/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: GEMINI_EFFORTS, inputModalities: VISION_INPUT};
  }
  if (/^claude-(?:opus|sonnet|haiku)-(?:5|4-[789])(?:[-_.]|$)/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: leaf.includes('opus') ? 128_000 : 64_000, efforts: CLAUDE_EFFORTS, inputModalities: VISION_INPUT};
  }
  if (/^(?:dot-)?gpt-(?:6(?:\.\d+)?|5\.[56])(?:[-_.]|$)/.test(leaf)) {
    const thinkOnly = /astra|6\.1-sol/.test(leaf);
    const contextWindow = /(?:6\.2-sol|6\.1-(?:sol|terra))(?:[-_.]|$)/.test(leaf) ? 500_000 : 272_000;
    return {contextWindow, maxOutputTokens: 128_000, efforts: thinkOnly ? GPT_THINK_EFFORTS : GPT_ALL_EFFORTS, inputModalities: VISION_INPUT};
  }
  if (/^deepseek-(?:v4|flash)/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: leaf.includes('v4.1') ? 128_000 : 64_000, efforts: HIGH_ONLY, inputModalities: VISION_INPUT};
  }
  if (/^glm-5\.[2-9]/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: 48_000, efforts: HIGH_ONLY, inputModalities: VISION_INPUT};
  }
  if (/^hy4(?:[-_.]|$)/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY, inputModalities: VISION_INPUT};
  }
  if (/^qwen(?:4|3\.[789])(?:[-_.]|$)/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY, inputModalities: VISION_INPUT};
  }
  if (/^kimi-(?:k3|k2\.[89])(?:[-_.]|$)/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: HIGH_ONLY, inputModalities: VISION_INPUT};
  }
  if (/^minimax-(?:m4|m3\.1)(?:[-_.]|$)/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY, inputModalities: VISION_INPUT};
  }
  if (/^nemotron-?3\.5(?:[-_.]|$)/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: 65_000, efforts: HIGH_ONLY, inputModalities: VISION_INPUT};
  }
  if (/^(?:spark-x2\.[6-9]|mimo-v2\.[6-9]|muse-spark)(?:[-_.]|$)/.test(leaf)) {
    return {contextWindow: 1_000_000, maxOutputTokens: 32_000, efforts: HIGH_ONLY, inputModalities: VISION_INPUT};
  }
  if (/^minimax-m3(?:[-_.]|$)/.test(leaf)) {
    return {contextWindow: 512_000, maxOutputTokens: 128_000, efforts: HIGH_ONLY, inputModalities: VISION_INPUT};
  }
  if (/^gpt-5\.[34](?:[-_.]|$)|^codex/.test(leaf)) {
    return {contextWindow: 272_000, maxOutputTokens: 72_000, efforts: CODEX_EFFORTS, inputModalities: VISION_INPUT};
  }
  if (/^(?:qwen3(?:\.[0-6])?|kimi-k2\.[567]|doubao|step-5|gemma-4|nemotron-?3-nano)/.test(leaf)) {
    return {contextWindow: 256_000, maxOutputTokens: 32_000, inputModalities: VISION_INPUT};
  }
  if (/^(?:claude-|grok-|glm-4\.7|glm-5\.[01]|minimax-m2)/.test(leaf)) {
    return {contextWindow: 200_000, maxOutputTokens: 64_000, inputModalities: VISION_INPUT};
  }
  return null;
}

// /v1/models 固定展示排序：旗舰对话模型 → 国产主力与快模 → 免费精选与开源 → Dot 专线 → Cloudflare/实验模型 → 生图/视频/音乐多模态。
// 避免 New-API Go map 随机遍历导致每次 /v1/models 顺序乱跳，或把生图/冷门小模型顶到最前面。
const CURATED_MODEL_ORDER = Object.freeze([
  // 1. 顶级旗舰（Claude / GPT / Gemini）
  'claude-opus-5-5', 'claude-sonnet-5-5',
  'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-sol', 'gpt-6.1-terra',
  'gpt-6-sol', 'gpt-6-astra', 'gpt-6-luna', 'gpt-5.6-luna', 'codex-auto-review',
  'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-helium',
  'gemini-4-argon', 'gemini-4-argon-thinking',
  'gemini-web-neon', 'gemini-web-hydrogen', 'gemini-web-helium', 'gemini-web-argon',
  'gemini-3.8-flash', 'gemini-3.8-flash-thinking',
  'gemini-3.7-flash', 'gemini-3.7-flash-thinking',
  'gemini-3.6-flash', 'gemini-3.6-flash-thinking',
  'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite-thinking', 'gemini-3-flash-preview',

  // 2. 国产主力旗舰与高速日常模型（Qwen / DeepSeek / GLM / Kimi / MiniMax / 混元 / 阶跃 / 讯飞 / 灵 / 小米）
  'qwen4-max', 'pro', 'qwen3.8-max', 'qwen3.8-max-preview', 'qwen3-coder-plus', 'qwen3.5-397b',
  'qwen3.8-flash', 'qwen3.7-flash', 'flash', 'qwen3.8-flash-next', 'qwen4-35b-a3b', 'qwen-plus',
  'qwen3-coder-flash', 'qwen3-coder-30b', 'qwen3-32b', 'qwen3-vl-30b', 'qwen3.5-9b',
  'deepseek-v4-pro', 'deepseek-v4.1-flash', 'deepseek-v4-flash', 'deepseek-flash',
  'deepseek-v4.1-flash-1017', 'deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash-batch',
  'deepseek-v4.1-flash-free', 'deepseek-v4-flash-0731',
  'glm-5.4', 'glm-5.3', 'glm-5.3-flash', 'glm-5.2', 'glm-4.7-flash', 'glm-4.5-flash',
  'glm-5.3-flash-lite', 'glm-5.3-flash-uncensored', 'glm-4.7-flash:free', 'glm-4.6v-flash:free',
  'glm-4.5-flash:free', 'glm-4.6v-flash', 'glm-4.1v-thinking-flash',
  'kimi-k3.1-pro', 'kimi-k3', 'kimi-k3-1', 'kimi-k3.2-flash', 'kimi-k2.8-preview', 'kimi-k2.7', 'kimi-k2.6',
  'minimax-m4', 'minimax-m3.1-flash', 'minimax-m3', 'minimax-m2.7',
  'hy4', 'hy4-flash', 'hy4.1-flash',
  'step-5', 'step-5-preview', 'spark-x2.6', 'ling-3.1-flash', 'mimo-v2.6-pro', 'mimo-v2.6-flash',

  // 3. 精选免费与开源强模
  'muse-ember-1.1', 'subq-savant-1.5', 'mistral-medium', 'arka-1.2-max', 'nex-n2.6',
  'agnes-3.0-flash', 'agnes-2.5-flash',
  'gemma-4-31b-it', 'gemma-4-26b-a4b-it', 'gemma-4-26b',
  'gpt-oss-120b', 'gpt-oss-20b', 'gpt-oss-20b:free',
  'llama-3.3-70b', 'qwen2.5-vl-72b',
  'nemotron-3.5-super-vl', 'nemotron-3.5-lightning', 'nemotron-3-nano-reasoning',
  'nemotron-3-nano-30b', 'nemotron-3-omni-30b',
  'nemotron-SEA-LION-v4.8-120b-a12b', 'qwen-SEA-LION-v5-397b-a17b-plus',
  'auto', 'auto-fast', 'auto-reasoning', 'auto-code', 'auto-lite',

  // 4. Dot 专线镜像
  'dot-gpt-6.3-astra', 'dot-gpt-6.2-sol', 'dot-gpt-6.2-astra', 'dot-gpt-6.1-sol', 'dot-gpt-6.1-terra',
  'dot-gpt-6-sol', 'dot-gpt-6-astra', 'dot-gpt-6-luna', 'dot-gpt-5.6-luna', 'dot-agent',

  // 5. Cloudflare / Omni / 特色与小众免费模型
  '@cf/zai-org/glm-4.7-flash', '@cf/openai/gpt-oss-120b', '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  'omni-best-free', 'omni-cohere',
  'mistral-small-3.2', 'solar-mini-4.5', 'typhoon-v2.5-30b-a3b-instruct',
  'raon-1-mini', 'plugsky-lite', 'lfm-3-1.7b', 'laguna-xs-2.1',
  'officina-deepseek-v4-1-flash-1214-uncensored', 'officina-qwen4-35b-a3b-uncensored',
  'qwen3.5-9b-abliterated:free', 'olala-mini', 'olala-summarise', 'olala-translate',
  'beam-contributor', 'glyph-cluster', 'particle-1', 'openai', 'openai-fast',
  'qwen2.5-1.5b-instruct', 'doubao-seed-evolving', '豆包', 'agent_brain',

  // 6. 生图 / 视频 / 语音 / 音乐多模态专用模型（统一收尾）
  'gemini-nano-banana-3', 'gemini-3.1-flash-image',
  'gpt-image-2.6', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst',
  'gpt-image-2.5', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst',
  'gpt-image-2', 'gpt-image-1.5', 'gpt-image-1', 'dall-e-3', 'dot-gpt-image-2',
  'flux', 'gemini-image',
  'grok-imagine-image-2.0', 'grok-imagine-image-quality', 'grok-imagine-image',
  'flow-nano-banana-3', 'flow-gemini-3.1-flash-image', 'flow-gemini-3.1-flash-lite-image',
  'flow-gemini-3.0-pro-image', 'flow-gemini-flow-svg', 'flow-gemini-flow-layers', 'flow-gemini-flow-segments',
  'flow-veo-3.1-lite', 'flow-omni-1.2-flash', 'flow-omni-1.2-flash-extend',
  'grok-imagine-video-1.5', 'grok-imagine-video-1.5-lite', 'grok-imagine-video-1.5-preview', 'grok-imagine-video',
  'gemini-video',
  'murf-gen2', 'deepgram-aura-2', 'sarvam-bulbul-v3', 'deepgram-nova-3', 'gladia-solaria',
  'gemini-music', 'gemini-canvas', 'lyria-4', 'lyria-3-pro',
]);

const CURATED_MODEL_RANK = new Map(CURATED_MODEL_ORDER.map((id, idx) => [id.toLowerCase(), idx]));
const MODEL_ID_COLLATOR = new Intl.Collator('en', {numeric: true, sensitivity: 'base'});

function modelSortTuple(id) {
  const raw = String(id || '').trim();
  const lower = raw.toLowerCase();
  const exactRank = CURATED_MODEL_RANK.get(lower);
  if (exactRank !== undefined) {
    const isMedia = NON_CHAT_MEDIA_RE.test(lower) || lower === 'gemini-music' || lower === 'gemini-canvas';
    return [isMedia ? 8 : 0, exactRank, lower];
  }
  if (NON_CHAT_MEDIA_RE.test(lower) || lower === 'gemini-music' || lower === 'gemini-canvas') return [9, 0, lower];
  if (/^claude-/.test(lower)) return [1, 0, lower];
  if (/^gpt-|^codex/.test(lower)) return [1, 1, lower];
  if (/^gemini-/.test(lower)) return [1, 2, lower];
  if (/^(?:qwen|deepseek|glm|kimi|minimax|hy4|step-|spark-|ling-|mimo-)/.test(lower)) return [2, 0, lower];
  if (/^dot-/.test(lower)) return [4, 0, lower];
  if (/^@cf\/|^omni-|^officina-|^olala-/.test(lower)) return [6, 0, lower];
  return [5, 0, lower];
}

export function sortModelsList(models) {
  if (!Array.isArray(models) || models.length <= 1) return models;
  return [...models].sort((a, b) => {
    const ta = modelSortTuple(a?.id);
    const tb = modelSortTuple(b?.id);
    if (ta[0] !== tb[0]) return ta[0] - tb[0];
    if (ta[1] !== tb[1]) return ta[1] - tb[1];
    return MODEL_ID_COLLATOR.compare(ta[2], tb[2]);
  });
}

function positiveInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : 0;
}

export function enrichModelsListPayload(payload) {
  if (!payload || !Array.isArray(payload.data)) return payload;
  const data = sortModelsList(payload.data.map(row => {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string') return row;
    const rawId = row.id.trim();
    if (!rawId || NON_CHAT_MEDIA_RE.test(rawId.toLowerCase())) return row;

    const spec = resolveModelSpec(rawId);
    const hasImageMod = Array.isArray(row.input_modalities) && row.input_modalities.includes('image');
    const nextModalities = hasImageMod
      ? row.input_modalities
      : Array.isArray(row.input_modalities)
        ? [...new Set(['text', ...row.input_modalities, 'image'])]
        : [...VISION_INPUT];

    if (!spec) {
      return {...row, input_modalities: nextModalities};
    }

    const existingWindow = Math.max(
      positiveInt(row.context_window),
      positiveInt(row.context_length),
      positiveInt(row.contextWindow),
      positiveInt(row.contextLength),
    );
    const contextWindow = Math.max(existingWindow, spec.contextWindow);
    const existingOutput = Math.max(positiveInt(row.max_output_tokens), positiveInt(row.max_tokens));
    const maxOutputTokens = Math.max(existingOutput, spec.maxOutputTokens || 0);

    return {
      ...row,
      context_window: contextWindow,
      context_length: contextWindow,
      ...(maxOutputTokens > 0 ? {max_output_tokens: maxOutputTokens, max_tokens: maxOutputTokens} : {}),
      input_modalities: nextModalities,
      ...(spec.efforts && !Array.isArray(row.supported_reasoning_efforts) ? {supported_reasoning_efforts: [...spec.efforts]} : {}),
    };
  }));
  return {...payload, data};
}
