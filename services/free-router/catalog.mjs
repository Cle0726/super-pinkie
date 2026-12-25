// 1 + 2 免费模型聚合目录：
// - Tier 1 (byok)：官方永久免费层（填免费 Key 即可高优先轮询，强锁定只收免费模型，绝不碰收费额度）
// - Tier 2 (keyless)：免 Key 零配置通道（无需注册/无需 Key 开箱即用，自动作为兜底层）
// 所有上游均为 OpenAI 兼容 /v1 接口，对外聚合成同一条线路。

export const VIRTUAL_MODELS = Object.freeze([
  {id: 'free/auto', name: '智能最优', tag: 'auto', desc: '官方免费 Key 优先，限流自动切下一家，最终由免 Key 通道无缝兜底'},
  {id: 'free/fast', name: '极速响应', tag: 'fast', desc: '优先 Groq / Cerebras / Flash 等低延迟免费模型'},
  {id: 'free/reasoning', name: '深度推理', tag: 'reasoning', desc: '优先 DeepSeek-R1 / Nemotron / QwQ / GLM-Z1 等推理模型'},
  {id: 'free/code', name: '代码助手', tag: 'code', desc: '优先 Coder / DeepSeek / Qwen / GLM 等编程强模型'},
]);

const NON_CHAT = /whisper|embed|embedding|tts|audio|speech|rerank|moderation|guard|dall-e|imagen|flux|stable-diffusion|sora|veo|transcribe|realtime|bge-|e5-|nomic-embed/i;

// 严锁免费过滤：避免把 OpenRouter / 硅基流动 / 智谱 / Vaaya 的付费模型误拉进免费池。
const SILICONFLOW_FREE = new Set([
  'Qwen/Qwen2.5-7B-Instruct', 'Qwen/Qwen2.5-Coder-7B-Instruct', 'Qwen/Qwen3-8B',
  'THUDM/GLM-4-9B-0414', 'THUDM/glm-4-9b-chat', 'THUDM/GLM-Z1-9B-0414',
  'deepseek-ai/DeepSeek-R1-Distill-Qwen-7B', 'deepseek-ai/DeepSeek-R1-0528-Qwen3-8B',
  'internlm/internlm2_5-7b-chat',
]);
const ZHIPU_FREE = new Set(['glm-4.5-flash', 'glm-4-flash-250414', 'glm-4-flash', 'glm-4v-flash', 'glm-z1-flash']);
const GITHUB_FREE = ['gpt-4o-mini', 'gpt-4.1-mini', 'DeepSeek-R1', 'DeepSeek-V3', 'Meta-Llama-3.3-70B-Instruct', 'Phi-4', 'Mistral-Small-2503'];
const COHERE_FREE = ['command-a-03-2025', 'command-r-plus-08-2024', 'command-r-08-2024', 'command-r7b-12-2024'];

const zeroPrice = item => {
  const p = item?.pricing;
  if (!p || typeof p !== 'object') return false;
  const a = Number(p.prompt), b = Number(p.completion);
  return Number.isFinite(a) && Number.isFinite(b) && a === 0 && b === 0;
};

export const FREE_PROVIDERS = Object.freeze([
  // ── Tier 1：官方免费 Key 层（优先级高，更稳定、额度更大）──
  {
    id: 'openrouter', name: 'OpenRouter 免费层', tier: 'byok', priority: 90,
    baseUrl: 'https://openrouter.ai/api/v1', modelsPath: '/models',
    signupUrl: 'https://openrouter.ai/keys', hint: '免卡注册 · 自动只拉取 :free 与 $0 模型（约 50–1000 次/天）',
    headers: {'HTTP-Referer': 'https://cle0726.cv', 'X-Title': 'Super Pinkie Free Router'},
    filter: m => {
      const id = String(m?.id ?? '');
      if (!id || NON_CHAT.test(id)) return false;
      return id.endsWith(':free') || id === 'openrouter/free' || zeroPrice(m);
    },
    seeds: ['openrouter/free', 'deepseek/deepseek-r1:free', 'z-ai/glm-5.3:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'meta-llama/llama-3.3-70b-instruct:free'],
  },
  {
    id: 'groq', name: 'Groq 免费层', tier: 'byok', priority: 88,
    baseUrl: 'https://api.groq.com/openai/v1', modelsPath: '/models',
    signupUrl: 'https://console.groq.com/keys', hint: '免卡注册 · 极速推理（约 1,000–14,400 次/天）',
    filter: m => { const id = String(m?.id ?? ''); return Boolean(id && !NON_CHAT.test(id) && m?.active !== false); },
    seeds: ['llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'llama-3.1-8b-instant'],
  },
  {
    id: 'cerebras', name: 'Cerebras 免费层', tier: 'byok', priority: 86,
    baseUrl: 'https://api.cerebras.ai/v1', modelsPath: '/models',
    signupUrl: 'https://cloud.cerebras.ai/', hint: '免卡注册 · 超高速（约 100 万 token/天）',
    filter: m => { const id = String(m?.id ?? ''); return Boolean(id && !NON_CHAT.test(id)); },
    seeds: ['llama-3.3-70b', 'qwen-3-32b', 'llama3.1-8b'],
  },
  {
    id: 'nvidia', name: 'NVIDIA NIM 免费层', tier: 'byok', priority: 84,
    baseUrl: 'https://integrate.api.nvidia.com/v1', modelsPath: '/models',
    signupUrl: 'https://build.nvidia.com/', hint: '免卡注册 · 40 RPM，含 DeepSeek / Qwen / Llama / Nemotron',
    filter: m => {
      const id = String(m?.id ?? '');
      if (!id || NON_CHAT.test(id)) return false;
      return /deepseek|qwen|llama-3\.[123]|nemotron|mistral|gemma|glm|kimi|minimax|gpt-oss/i.test(id);
    },
    maxModels: 30,
    seeds: ['deepseek-ai/deepseek-r1', 'meta/llama-3.3-70b-instruct', 'qwen/qwen3-235b-a22b', 'nvidia/llama-3.3-nemotron-super-49b-v1'],
  },
  {
    id: 'gemini', name: 'Google AI Studio 免费层', tier: 'byok', priority: 82,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', modelsPath: '/models',
    signupUrl: 'https://aistudio.google.com/apikey', hint: '免卡注册 · Gemini Flash / Pro 免费配额',
    filter: m => {
      const id = String(m?.id ?? '').replace(/^models\//, '');
      return /^gemini-/i.test(id) && !NON_CHAT.test(id) && !/vision|1\.0|exp-0827/i.test(id);
    },
    normalizeId: id => String(id).replace(/^models\//, ''),
    seeds: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'],
  },
  {
    id: 'github', name: 'GitHub Models 免费层', tier: 'byok', priority: 80,
    baseUrl: 'https://models.inference.ai.azure.com', modelsPath: null,
    signupUrl: 'https://github.com/settings/tokens', hint: 'GitHub PAT 即可用 · GPT-4o-mini / DeepSeek-R1 / Llama',
    seeds: GITHUB_FREE,
  },
  {
    id: 'siliconflow', name: 'SiliconFlow 硅基流动免费模型', tier: 'byok', priority: 78,
    baseUrl: 'https://api.siliconflow.cn/v1', modelsPath: '/models?type=text&sub_type=chat',
    signupUrl: 'https://cloud.siliconflow.cn/account/ak', hint: '国内直连低延迟 · 强锁定仅永久免费模型（不扣余额）',
    filter: m => SILICONFLOW_FREE.has(String(m?.id ?? '')),
    seeds: [...SILICONFLOW_FREE],
  },
  {
    id: 'zhipu', name: '智谱 BigModel 免费模型', tier: 'byok', priority: 76,
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4', modelsPath: null,
    signupUrl: 'https://open.bigmodel.cn/usercenter/apikeys', hint: '国内直连 · 强锁定仅 GLM Flash / Z1-Flash 永久免费模型',
    seeds: [...ZHIPU_FREE],
  },
  {
    id: 'sambanova', name: 'SambaNova 免费层', tier: 'byok', priority: 74,
    baseUrl: 'https://api.sambanova.ai/v1', modelsPath: '/models',
    signupUrl: 'https://cloud.sambanova.ai/apis', hint: '免卡注册 · 高速 DeepSeek / Llama / Qwen',
    filter: m => { const id = String(m?.id ?? ''); return Boolean(id && !NON_CHAT.test(id)); },
    seeds: ['DeepSeek-R1', 'DeepSeek-V3-0324', 'Meta-Llama-3.3-70B-Instruct'],
  },
  {
    id: 'mistral', name: 'Mistral 免费层', tier: 'byok', priority: 72,
    baseUrl: 'https://api.mistral.ai/v1', modelsPath: '/models',
    signupUrl: 'https://console.mistral.ai/api-keys', hint: '免费实验层 · Mistral Large / Small / Codestral',
    filter: m => { const id = String(m?.id ?? ''); return Boolean(id && !NON_CHAT.test(id) && /mistral|codestral|ministral|pixtral|devstral/i.test(id)); },
    maxModels: 15,
    seeds: ['mistral-small-latest', 'codestral-latest', 'mistral-large-latest'],
  },
  {
    id: 'cohere', name: 'Cohere 免费层', tier: 'byok', priority: 70,
    baseUrl: 'https://api.cohere.ai/compatibility/v1', modelsPath: null,
    signupUrl: 'https://dashboard.cohere.com/api-keys', hint: '免卡 Trial Key · 1,000 次/月 Command A / R+',
    seeds: COHERE_FREE,
  },
  {
    id: 'vaaya', name: 'Vaaya 免费层', tier: 'byok', priority: 68,
    baseUrl: 'https://vaaya.ai/api/llm/v1', modelsPath: '/models',
    signupUrl: 'https://vaaya.ai/free-llm-api', hint: '免卡 · 20 万 token/天，强锁定 :free 模型',
    filter: m => { const id = String(m?.id ?? ''); return id.endsWith(':free') && !NON_CHAT.test(id); },
    seeds: ['openai/gpt-oss-120b:free', 'deepseek/deepseek-v4-flash:free', 'google/gemma-4-26b-a4b-it:free', 'openai/gpt-oss-20b:free'],
  },
  {
    id: 'requesty', name: 'Requesty 免费层', tier: 'byok', priority: 66,
    baseUrl: 'https://router.requesty.ai/v1', modelsPath: '/models',
    signupUrl: 'https://app.requesty.ai/', hint: '免卡 · 仅拉取实时 :free / $0 模型，绝不碰付费额度',
    filter: m => { const id = String(m?.id ?? ''); return Boolean(id && !NON_CHAT.test(id) && (id.includes(':free') || zeroPrice(m))); },
    seeds: [],
  },

  // ── Tier 2：免 Key 零配置通道（无需账号、无需 API Key，默认开启作兜底）──
  {
    id: 'kilo', name: 'Kilo Gateway（免 Key）', tier: 'keyless', priority: 30,
    baseUrl: 'https://api.kilo.ai/api/gateway', modelsPath: '/models',
    signupUrl: 'https://kilo.ai/', hint: '无需注册、无需 Key · 自动发现 isFree 免费模型（约 200 次/小时）',
    filter: m => {
      const id = String(m?.id ?? '');
      if (!id || NON_CHAT.test(id)) return false;
      return m?.isFree === true || id.endsWith(':free') || id.endsWith('-free') || id === 'kilo-auto/free' || id === 'openrouter/free' || zeroPrice(m);
    },
    maxModels: 24,
    seeds: ['z-ai/glm-5.3:free', 'upstage/solar-mini-4-5-free', 'nvidia/nemotron-3.5-super-vl:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'kilo-auto/free', 'openrouter/free'],
  },
  {
    id: 'ovh', name: 'OVHcloud AI（免 Key）', tier: 'keyless', priority: 26,
    baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1', modelsPath: '/models',
    signupUrl: 'https://endpoints.ai.cloud.ovh.net/', hint: '无需注册、无需 Key · 欧盟免费端点（支持工具调用与流式）',
    filter: m => { const id = String(m?.id ?? ''); return Boolean(id && !NON_CHAT.test(id)); },
    maxModels: 18,
    seeds: ['Llama-3.3-70B-Instruct', 'Qwen2.5-Coder-32B-Instruct', 'Mistral-Small-3.2-24B-Instruct-2506'],
  },
  {
    id: 'pollinations', name: 'Pollinations（免 Key）', tier: 'keyless', priority: 20,
    baseUrl: 'https://text.pollinations.ai/openai', modelsPath: '/models',
    signupUrl: 'https://pollinations.ai/', hint: '无需注册、无需 Key · 开源免费文本兜底网关',
    filter: m => { const id = String(m?.id ?? ''); return Boolean(id && !NON_CHAT.test(id)); },
    maxModels: 12,
    seeds: ['openai', 'openai-fast', 'mistral', 'deepseek'],
  },
  {
    id: 'llm7', name: 'LLM7（免 Key）', tier: 'keyless', priority: 18,
    baseUrl: 'https://api.llm7.io/v1', modelsPath: '/models',
    signupUrl: 'https://llm7.io/', hint: '无需注册、无需 Key · 免费公共 OpenAI 兼容端点',
    filter: m => { const id = String(m?.id ?? ''); return Boolean(id && !NON_CHAT.test(id)); },
    maxModels: 15,
    seeds: ['default', 'fast'],
  },
]);

export const PROVIDER_BY_ID = new Map(FREE_PROVIDERS.map(p => [p.id, p]));
export const VIRTUAL_BY_ID = new Map(VIRTUAL_MODELS.map(m => [m.id, m]));

// 自动按模型名打能力标签，供 free/fast、free/reasoning、free/code 智能路由筛选
export function classifyTags(modelId) {
  const id = String(modelId ?? '').toLowerCase();
  const tags = ['auto'];
  if (/flash|lite|mini|instant|8b|7b|9b|fast|small|nano|haiku|lightning|cerebras/i.test(id)) tags.push('fast');
  if (/r1|qwq|reason|think|z1|o1|o3|o4|nemotron.*(ultra|super|reason)/i.test(id)) tags.push('reasoning');
  if (/coder|codestral|devstral|code|deepseek|qwen3|qwen2\.5|glm-5|glm-4\.5|70b|235b|120b|gpt-oss/i.test(id)) tags.push('code');
  return [...new Set(tags)];
}

// 质量启发式打分：同一层级里优先选大模型/旗舰免费模型，避免先路由到极小玩具模型
export function qualityScore(provider, modelId) {
  const id = String(modelId ?? '').toLowerCase();
  let score = provider.priority;
  if (/deepseek-r1|deepseek-v[34]|glm-5|qwen3-235b|nemotron-3-ultra|gpt-oss-120b|llama-3\.3-70b|gemini-2\.5-pro|command-a/i.test(id)) score += 20;
  else if (/gemini-2\.5-flash|qwen3-32b|coder-32b|mistral-large|codestral|nemotron.*super|solar-mini|glm-4\.5/i.test(id)) score += 12;
  else if (/7b|8b|9b|mini|small|lite|3b|2\.6b/i.test(id)) score -= 4;
  if (/openrouter\/free|kilo-auto\/free|default/i.test(id)) score -= 2;
  return score;
}
