// 按「模型」粒度的超时路由与自动故障转移代理（挂载在 /v1/chat/completions、/v1/responses、/v1/messages、/v1/images/generations）：
// - 严格以「模型」而非「渠道」为单位做首字超时（TTFB）检测、冷却与故障转移：单个模型超时/5xx/429 绝不影响同渠道上的其他模型
// - 透传用户原始 Authorization / x-api-key 到 New-API，保持完整的会员套餐鉴权与计费（401/403/404/400 原样返回，绝不越权）
// - 流式请求先等首个真实数据块再向客户端提交响应头，上游假 200 卡死也能无感切走，首块到达后零拷贝流式转发并切到空闲看门狗
// - 支持 SQLite 持久化自定义每模型超时时间、兜底模型链与冷却时长，并在冷却结束后自动半开探测恢复主模型。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';

export const ROUTED_V1_PATHS = new Set([
  '/v1/chat/completions',
  '/v1/responses',
  '/v1/messages',
  '/v1/images/generations',
]);

// 按模型级别内置的智能默认兜底链（运行时仍受用户自身 New-API 套餐鉴权约束，遇无权模型自动跳过试下一个）
export const DEFAULT_MODEL_FALLBACKS = Object.freeze({
  // ── 免费 / Flash 轻量档 ──
  'hy4-flash': ['deepseek-v4.1-flash', 'glm-5.3-flash', 'flash', 'auto-fast'],
  'deepseek-v4.1-flash': ['deepseek-v4.1-flash-free', 'deepseek-flash', 'hy4-flash', 'glm-5.3-flash', 'auto-fast'],
  'deepseek-v4.1-flash-free': ['deepseek-v4.1-flash', 'deepseek-flash', 'hy4-flash', 'auto-fast'],
  'deepseek-v4.1-flash-1214': ['deepseek-v4.1-flash', 'deepseek-flash', 'hy4-flash', 'auto-fast'],
  'deepseek-v4.1-flash-1017': ['deepseek-v4.1-flash', 'deepseek-flash', 'hy4-flash', 'auto-fast'],
  'deepseek-v4-flash': ['deepseek-v4.1-flash', 'deepseek-flash', 'hy4-flash', 'auto-fast'],
  'deepseek-flash': ['deepseek-v4.1-flash', 'hy4-flash', 'glm-5.3-flash', 'auto-fast'],
  'glm-4.5-flash': ['glm-5.3-flash', 'deepseek-v4.1-flash', 'flash', 'auto-fast'],
  'glm-5.3-flash': ['glm-4.5-flash', 'deepseek-v4.1-flash', 'hy4-flash', 'flash', 'auto-fast'],
  'glm-5.3-flash-uncensored': ['glm-5.3-flash', 'deepseek-v4.1-flash', 'auto-fast'],
  'minimax-m3': ['minimax-m3.1-flash', 'glm-5.3-flash', 'hy4-flash', 'auto-fast'],
  'flash': ['qwen3.8-flash', 'glm-5.3-flash', 'hy4-flash', 'deepseek-v4.1-flash', 'auto-fast'],
  'gemini-3-flash-preview': ['gemini-3.8-flash', 'flash', 'deepseek-v4.1-flash', 'auto-fast'],
  'auto': ['auto-fast', 'hy4-flash', 'deepseek-v4.1-flash', 'glm-5.3-flash'],
  'auto-fast': ['hy4-flash', 'deepseek-v4.1-flash', 'glm-5.3-flash', 'flash'],
  'auto-code': ['qwen3-coder-30b', 'deepseek-v4.1-flash', 'auto-fast'],

  // ── Plus 进阶主力档 ──
  'deepseek-v4-pro': ['pro', 'glm-5.3', 'kimi-k3', 'qwen3.8-max', 'auto-reasoning'],
  'glm-5.3': ['deepseek-v4-pro', 'kimi-k3', 'pro', 'glm-5.3-flash'],
  'kimi-k3': ['kimi-k3.1-pro', 'deepseek-v4-pro', 'glm-5.3', 'pro'],
  'gpt-6-luna': ['dot-gpt-6-luna', 'deepseek-v4-pro', 'glm-5.3', 'kimi-k3'],
  'qwen3.8-max': ['qwen3.8-max-preview', 'qwen4-max', 'deepseek-v4-pro', 'glm-5.3'],
  'qwen3-coder-plus': ['deepseek-v4-pro', 'glm-5.3', 'kimi-k3'],
  'llama-3.3-70b': ['gpt-oss-120b', 'deepseek-v4-pro', 'glm-5.3', 'auto-reasoning'],
  'qwen2.5-vl-72b': ['llama-3.3-70b', 'deepseek-v4-pro', 'glm-5.3'],
  'gpt-oss-120b': ['llama-3.3-70b', 'deepseek-v4-pro', 'glm-5.3'],
  'auto-reasoning': ['deepseek-v4-pro', 'glm-5.3', 'kimi-k3', 'pro'],
  'doubao-xiaodou': ['deepseek-v4-pro', 'glm-5.3', 'hy4-flash'],
  'doubao-xiaodou-think': ['deepseek-v4-pro', 'glm-5.3', 'auto-reasoning'],

  // ── Pro 旗舰主力档 ──
  'gpt-6.2-sol': ['dot-gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-sol', 'claude-sonnet-5-5', 'gemini-4-carbon'],
  'gpt-6.1-terra': ['dot-gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6-sol', 'claude-sonnet-5-5'],
  'gpt-6-sol': ['dot-gpt-6-sol', 'gpt-6.2-sol', 'gpt-6.1-terra', 'claude-sonnet-5-5'],
  'claude-sonnet-5-5': ['gemini-4-carbon', 'gpt-6.2-sol', 'gpt-6.1-terra', 'qwen3.5-397b'],
  'gemini-4-carbon': ['claude-sonnet-5-5', 'gpt-6.2-sol', 'gemini-3.8-flash'],
  'gemini-3.8-flash': ['gemini-4-carbon', 'flash', 'deepseek-v4.1-flash'],
  'qwen3.5-397b': ['glm-5.4', 'claude-sonnet-5-5', 'gpt-6.2-sol', 'deepseek-v4-pro'],
  'glm-5.4': ['qwen3.5-397b', 'claude-sonnet-5-5', 'gpt-6.2-sol', 'glm-5.3'],
  'dot-agent': ['dot-gpt-6.2-sol', 'gpt-6.2-sol', 'claude-sonnet-5-5'],
  'dot-gpt-6.2-sol': ['gpt-6.2-sol', 'dot-agent', 'claude-sonnet-5-5'],
  'dot-gpt-6.1-terra': ['gpt-6.1-terra', 'gpt-6.2-sol', 'dot-agent'],
  'dot-gpt-6-sol': ['gpt-6-sol', 'gpt-6.2-sol', 'dot-agent'],
  'dot-gpt-6-luna': ['gpt-6-luna', 'dot-agent', 'deepseek-v4-pro'],
  'aws-smart': ['claude-sonnet-5-5', 'gpt-6.2-sol', 'aws-balanced'],
  'aws-balanced': ['aws-fast', 'deepseek-v4-pro', 'glm-5.3'],
  'aws-fast': ['deepseek-v4.1-flash', 'hy4-flash', 'auto-fast'],
  'muse-spark': ['claude-sonnet-5-5', 'gpt-6.2-sol', 'deepseek-v4-pro'],

  // ── Max 顶级旗舰档 ──
  'gpt-6.3-astra': ['dot-gpt-6.3-astra', 'claude-opus-5-5', 'gemini-4-neon', 'gpt-6.2-sol'],
  'dot-gpt-6.3-astra': ['gpt-6.3-astra', 'claude-opus-5-5', 'dot-gpt-6.2-sol'],
  'claude-opus-5-5': ['gemini-4-neon', 'gpt-6.3-astra', 'claude-sonnet-5-5'],
  'gemini-4-neon': ['claude-opus-5-5', 'gemini-4-hydrogen', 'gpt-6.3-astra', 'gemini-4-carbon'],
  'gemini-4-hydrogen': ['gemini-4-neon', 'claude-opus-5-5', 'gemini-helium'],
  'gemini-helium': ['gemini-4-neon', 'gemini-4-hydrogen', 'claude-opus-5-5'],
  'cue-manus': ['claude-opus-5-5', 'gpt-6.3-astra', 'claude-sonnet-5-5'],
  'cue-agent': ['cue-manus', 'claude-sonnet-5-5', 'gpt-6.2-sol'],
  'hark-agent': ['claude-sonnet-5-5', 'gpt-6.2-sol', 'deepseek-v4-pro'],

  // ── 生图 / 修图模型链 ──
  'gpt-image-2': ['dot-gpt-image-2', 'gpt-image-2.6', 'gpt-image-1.5', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-1': ['gpt-image-1.5', 'gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-1.5': ['gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.5': ['gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.5-flare': ['gpt-image-2.5', 'gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.5-sunburst': ['gpt-image-2.5', 'gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.6': ['gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.6-flare': ['gpt-image-2.6', 'gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gpt-image-2.6-sunburst': ['gpt-image-2.6', 'gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'dall-e-3': ['gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'dot-gpt-image-2': ['gpt-image-2', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'gemini-nano-banana-3': ['gemini-3.1-flash-image', 'gpt-image-2', 'flux'],
  'gemini-3.1-flash-image': ['gemini-nano-banana-3', 'flux'],
  'grok-imagine-image': ['grok-imagine-image-2.0', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'grok-imagine-image-2.0': ['grok-imagine-image', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'grok-imagine-image-quality': ['grok-imagine-image-2.0', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'flow-imagen-4': ['flow-nano-banana-pro', 'gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'flow-nano-banana': ['gemini-3.1-flash-image', 'flux'],
  'flow-nano-banana-pro': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'doubao-image': ['gemini-3.1-flash-image', 'flux'],
  'muse-image': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
  'cue-image': ['gemini-nano-banana-3', 'gemini-3.1-flash-image', 'flux'],
});

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);

export function defaultTimeoutForModel(model, isImagePath = false) {
  const m = String(model || '').toLowerCase();
  if (isImagePath || /image|banana|imagen|dall-e|flux|video|veo/i.test(m)) return 90_000;
  if (/opus|6\.3-astra|6\.2-sol|gemini-4-(?:neon|hydrogen|carbon)|helium|dot-|cue-|muse-|hark-|aws-smart|qwen4-max|reasoning|397b|5\.4|step-5/i.test(m)) return 60_000;
  if (/flash|mini|lite|nano|fast|1\.7b|9b|20b|26b|30b|spark|kado|auto$/i.test(m)) return 18_000;
  return 35_000;
}

export function defaultFallbacksForModel(model, isImagePath = false) {
  const clean = String(model || '').trim();
  const exact = DEFAULT_MODEL_FALLBACKS[clean] || DEFAULT_MODEL_FALLBACKS[clean.toLowerCase()];
  if (exact) return [...exact];
  const lower = clean.toLowerCase();
  if (isImagePath || /image|banana|imagen|dall-e|flux/i.test(lower)) {
    return ['gemini-3.1-flash-image', 'flux'].filter(x => x !== lower);
  }
  if (/video|veo/i.test(lower)) return [];
  if (/flash|mini|lite|nano|fast/i.test(lower)) {
    return ['hy4-flash', 'deepseek-v4.1-flash', 'glm-5.3-flash', 'auto-fast'].filter(x => x !== lower);
  }
  return ['deepseek-v4-pro', 'glm-5.3', 'hy4-flash', 'auto-fast'].filter(x => x !== lower);
}

function tokenScopeOf(headers) {
  const raw = String(headers?.authorization || headers?.['x-api-key'] || '').trim();
  if (!raw) return 'anon';
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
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

function looksLikeErrorPayload(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (s.startsWith('{')) {
    try { const j = JSON.parse(s); return Boolean(j?.error); } catch {}
  }
  if (s.startsWith('event: error')) return true;
  if (s.startsWith('data:')) {
    const first = s.split('\n').find(l => l.startsWith('data:'))?.slice(5).trim();
    if (first && first.startsWith('{')) {
      try { const j = JSON.parse(first); return Boolean(j?.error && !j?.choices && !j?.content && !j?.type); } catch {}
    }
  }
  return false;
}

function applyModelPrompt(pathname, bodyObj, promptRule) {
  if (!promptRule?.text || pathname === '/v1/images/generations') return {body: bodyObj, applied: false};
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
  relayBase = 'http://10.88.0.1:3000',
  fetchImpl = globalThis.fetch,
  now = Date.now,
  defaultCooldownMs = 60_000,
  maxCooldownMs = 300_000,
  idleStreamTimeoutMs = 60_000,
  maxAttempts = 4,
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

  // 按 (tokenScope, model) 隔离的冷却表，绝不误伤同渠道的其他模型或不同账号/套餐
  const cooldowns = new Map(); // key -> {until, strikes, reason, lastFailAt, model}
  const recentEvents = [];     // 最近 50 条故障转移记录（脱敏，不含密钥）

  function pruneCooldowns() {
    const t = now();
    for (const [k, v] of cooldowns) if (v.until <= t) cooldowns.delete(k);
    while (cooldowns.size > 2000) cooldowns.delete(cooldowns.keys().next().value);
  }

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
        timeoutMs: Math.max(2000, Math.min(300_000, Number(row.timeout_ms) || defaultTimeoutForModel(model, isImagePath))),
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

  function markFailed(scope, model, cooldownMs, reason) {
    const key = `${scope}::${model}`;
    const prev = cooldowns.get(key);
    const strikes = Math.min(4, (prev?.strikes || 0) + 1);
    const dur = Math.min(maxCooldownMs, cooldownMs * strikes);
    cooldowns.set(key, {model, strikes, reason: String(reason || '').slice(0, 120), lastFailAt: now(), until: now() + dur});
  }

  function markHealthy(scope, model) {
    cooldowns.delete(`${scope}::${model}`);
  }

  function isCooling(scope, model) {
    const entry = cooldowns.get(`${scope}::${model}`);
    if (!entry) return false;
    if (entry.until <= now()) { cooldowns.delete(`${scope}::${model}`); return false; }
    return true;
  }

  async function tryOneAttempt({pathname, headers, bodyObj, candidateModel, requestedModel, timeoutMs, isStream}) {
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    const promptRule = lookupModelPrompt(candidateModel, requestedModel);
    const {body: promptInjected, applied: modelPromptApplied} = applyModelPrompt(pathname, bodyObj, promptRule);
    const payload = JSON.stringify({...promptInjected, model: candidateModel});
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
        status: timedOut ? 504 : 502,
        reason: timedOut ? `首字超时 (${timeoutMs}ms)` : (err?.message || '上游连接失败'),
        body: JSON.stringify({error: {message: timedOut ? `模型 ${candidateModel} 首字超时 (${timeoutMs}ms)` : (err?.message || '上游连接失败'), type: 'router_timeout'}}),
        contentType: 'application/json; charset=utf-8',
      };
    }

    const ct = String(res.headers.get('content-type') || 'application/json; charset=utf-8');

    // 非 2xx：读取错误体并判定是否可故障转移
    if (!res.ok) {
      let text = '';
      try { text = await res.text(); } catch {}
      clearTimeout(timer);
      return {
        ok: false,
        retryable: RETRYABLE_STATUS.has(res.status),
        status: res.status,
        reason: `HTTP ${res.status}`,
        body: text,
        contentType: ct,
      };
    }

    // 流式响应：在向客户端发送任何响应头前，先等待首个非空数据块，抓出“假 200 卡死”或“首包即报错”
    if (isStream && res.body && /text\/event-stream/i.test(ct)) {
      const reader = res.body.getReader();
      const dec = new TextDecoder('utf-8');
      const buffered = [];
      let textPreview = '';
      try {
        while (true) {
          const {done, value} = await reader.read();
          if (done) break;
          if (value && value.length) {
            buffered.push(Buffer.from(value));
            textPreview += dec.decode(value, {stream: true});
            if (textPreview.trim().length > 0) break;
          }
        }
      } catch (err) {
        clearTimeout(timer);
        try { await reader.cancel(); } catch {}
        return {
          ok: false,
          retryable: true,
          status: timedOut ? 504 : 502,
          reason: timedOut ? `流式首字超时 (${timeoutMs}ms)` : (err?.message || '流式读取中断'),
          body: JSON.stringify({error: {message: timedOut ? `模型 ${candidateModel} 流式首字超时 (${timeoutMs}ms)` : (err?.message || '流式读取中断'), type: 'router_timeout'}}),
          contentType: 'application/json; charset=utf-8',
        };
      }
      clearTimeout(timer);
      if (!buffered.length || looksLikeErrorPayload(textPreview)) {
        try { await reader.cancel(); } catch {}
        return {
          ok: false,
          retryable: true,
          status: 502,
          reason: !buffered.length ? '上游流式空返回' : '上游流式首包返回错误',
          body: textPreview || JSON.stringify({error: {message: `模型 ${candidateModel} 返回空流`, type: 'router_empty_stream'}}),
          contentType: 'application/json; charset=utf-8',
        };
      }
      return {ok: true, status: res.status, contentType: ct, stream: true, reader, buffered, ctl, modelPromptApplied};
    }

    // 非流式（或非 SSE 响应）：在超时窗内读完响应体
    try {
      const buf = Buffer.from(await res.arrayBuffer());
      clearTimeout(timer);
      return {ok: true, status: res.status, contentType: ct, stream: false, body: buf, modelPromptApplied};
    } catch (err) {
      clearTimeout(timer);
      return {
        ok: false,
        retryable: true,
        status: timedOut ? 504 : 502,
        reason: timedOut ? `响应超时 (${timeoutMs}ms)` : (err?.message || '响应读取中断'),
        body: JSON.stringify({error: {message: timedOut ? `模型 ${candidateModel} 响应超时 (${timeoutMs}ms)` : (err?.message || '响应读取中断'), type: 'router_timeout'}}),
        contentType: 'application/json; charset=utf-8',
      };
    }
  }

  async function handle(req, res, pathname) {
    if (req.method !== 'POST') {
      const hdrs = forwardHeaders(req.headers);
      if (req.headers.origin) hdrs.origin = String(req.headers.origin);
      if (req.headers['access-control-request-method']) hdrs['access-control-request-method'] = String(req.headers['access-control-request-method']);
      if (req.headers['access-control-request-headers']) hdrs['access-control-request-headers'] = String(req.headers['access-control-request-headers']);
      const up = await fetchImpl(`${upstreamBase}${pathname}`, {method: req.method, headers: hdrs, signal: AbortSignal.timeout(15_000)});
      const outHdrs = {};
      for (const [k, v] of up.headers) if (!/^(connection|transfer-encoding|keep-alive)$/i.test(k)) outHdrs[k] = v;
      res.writeHead(up.status, outHdrs);
      res.end(Buffer.from(await up.arrayBuffer()));
      return;
    }
    pruneCooldowns();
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

    // 非 JSON（如 multipart/form-data）直接透传给 New-API
    let bodyObj = null;
    if (/application\/json/i.test(ctIn)) {
      try { bodyObj = JSON.parse(rawBuf.toString('utf8')); } catch {}
    }
    const requestedModel = typeof bodyObj?.model === 'string' ? bodyObj.model.trim() : '';
    if (!bodyObj || !requestedModel) {
      const upstream = await fetchImpl(`${upstreamBase}${pathname}`, {method: 'POST', headers, body: rawBuf, signal: AbortSignal.timeout(120_000)});
      const outBuf = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8'});
      res.end(outBuf);
      return;
    }

    const isImagePath = pathname === '/v1/images/generations';
    const isStream = bodyObj.stream === true;
    const rule = getRule(requestedModel, isImagePath);
    const scope = tokenScopeOf(req.headers);

    // 构造本次尝试顺序：若主模型正在按模型冷却中，优先跳到健康兜底模型，把主模型放到最后兜底，避免每次都傻等超时
    const dedup = list => [...new Set(list.filter(Boolean))];
    const fallbacks = rule.enabled ? rule.fallbacks.filter(m => m !== requestedModel) : [];
    let ordered;
    if (fallbacks.length && isCooling(scope, requestedModel)) {
      const healthyFb = fallbacks.filter(m => !isCooling(scope, m));
      const coolingFb = fallbacks.filter(m => isCooling(scope, m));
      ordered = dedup([...healthyFb, ...coolingFb, requestedModel]);
    } else {
      const healthyFb = fallbacks.filter(m => !isCooling(scope, m));
      const coolingFb = fallbacks.filter(m => isCooling(scope, m));
      ordered = dedup([requestedModel, ...healthyFb, ...coolingFb]);
    }
    ordered = ordered.slice(0, Math.max(1, maxAttempts));

    let lastFail = null;
    for (let i = 0; i < ordered.length; i++) {
      const candidate = ordered[i];
      const isPrimary = candidate === requestedModel;
      const candRule = isPrimary ? rule : getRule(candidate, isImagePath);
      const attempt = await tryOneAttempt({
        pathname, headers, bodyObj, candidateModel: candidate, requestedModel,
        timeoutMs: candRule.timeoutMs, isStream,
      });

      if (attempt.ok) {
        markHealthy(scope, candidate);
        const didFailover = candidate !== requestedModel;
        if (didFailover) {
          recordEvent({requested: requestedModel, served: candidate, path: pathname, reason: lastFail?.reason || 'primary_cooldown'});
        }
        const respHeaders = {
          'Content-Type': attempt.contentType,
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
          'X-Pinkie-Requested-Model': requestedModel,
          'X-Pinkie-Served-Model': candidate,
          ...(didFailover ? {'X-Pinkie-Failover': '1'} : {}),
          ...(attempt.modelPromptApplied ? {'X-Pinkie-Model-Prompt': '1'} : {}),
        };
        if (attempt.stream) {
          respHeaders.Connection = 'keep-alive';
          respHeaders['X-Accel-Buffering'] = 'no';
          res.writeHead(attempt.status, respHeaders);
          for (const b of attempt.buffered) res.write(b);
          const onClientClose = () => { try { attempt.ctl.abort(); } catch {} };
          req.on('close', onClientClose);
          let idleTimer = null;
          const resetIdle = () => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => { try { attempt.ctl.abort(); } catch {} }, idleStreamTimeoutMs);
          };
          resetIdle();
          try {
            while (true) {
              const {done, value} = await attempt.reader.read();
              if (done) break;
              resetIdle();
              if (value && value.length) res.write(Buffer.from(value));
            }
          } catch {} finally {
            if (idleTimer) clearTimeout(idleTimer);
            req.off('close', onClientClose);
            try { await attempt.reader.cancel(); } catch {}
            if (!res.writableEnded) res.end();
          }
          return;
        }
        res.writeHead(attempt.status, respHeaders);
        res.end(attempt.body);
        return;
      }

      lastFail = attempt;
      // 主模型若返回 401/403/404/400（无效密钥、余额不足、无权访问该档位模型、参数错误），立刻原样返回，绝不越权兜底
      if (isPrimary && !attempt.retryable) {
        res.writeHead(attempt.status, {'Content-Type': attempt.contentType, 'Cache-Control': 'no-store'});
        res.end(attempt.body);
        return;
      }
      // 仅对可重试的超时/429/5xx 记该模型的独立冷却；兜底模型若对当前套餐无权（403/404）直接跳过试下一个，不记冷却
      if (attempt.retryable) {
        markFailed(scope, candidate, candRule.cooldownMs, attempt.reason);
      }
    }

    res.writeHead(lastFail?.status || 504, {
      'Content-Type': lastFail?.contentType || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Pinkie-Requested-Model': requestedModel,
    });
    res.end(lastFail?.body || JSON.stringify({error: {message: `模型 ${requestedModel} 及其备用路由均暂不可用。`, type: 'router_exhausted'}}));
  }

  function listState() {
    pruneCooldowns();
    const customRows = db.prepare('SELECT * FROM model_failover_rules ORDER BY model').all().map(r => {
      let fallbacks = []; try { fallbacks = JSON.parse(r.fallbacks_json || '[]'); } catch {}
      return {model: r.model, timeoutMs: r.timeout_ms, cooldownMs: r.cooldown_ms, fallbacks, enabled: r.enabled === 1, updatedAt: r.updated_at};
    });
    const activeCooldowns = [...cooldowns.values()].map(v => ({
      model: v.model, strikes: v.strikes, reason: v.reason, until: v.until, remainSec: Math.max(0, Math.ceil((v.until - now()) / 1000)),
    }));
    return {
      defaults: Object.entries(DEFAULT_MODEL_FALLBACKS).map(([model, fallbacks]) => ({
        model, timeoutMs: defaultTimeoutForModel(model), cooldownMs: defaultCooldownMs, fallbacks,
      })),
      custom: customRows,
      cooldowns: activeCooldowns,
      recentFailovers: [...recentEvents],
    };
  }

  function saveRule({model, timeoutMs, cooldownMs, fallbacks, enabled = true}) {
    const cleanModel = String(model || '').trim();
    if (!cleanModel || cleanModel.length > 120) throw bad('模型名称不对。');
    const tMs = Math.round(Number(timeoutMs ?? defaultTimeoutForModel(cleanModel)));
    if (!Number.isFinite(tMs) || tMs < 2000 || tMs > 300_000) throw bad('超时时间必须在 2000 到 300000 毫秒之间。');
    const cMs = Math.round(Number(cooldownMs ?? defaultCooldownMs));
    if (!Number.isFinite(cMs) || cMs < 5000 || cMs > 600_000) throw bad('冷却时间必须在 5000 到 600000 毫秒之间。');
    if (!Array.isArray(fallbacks) || fallbacks.length > 12) throw bad('备用模型列表不对。');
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
    const target = String(model || '').trim();
    if (!target) { cooldowns.clear(); return; }
    for (const [k, v] of cooldowns) if (v.model === target) cooldowns.delete(k);
  }

  return {handle, listState, saveRule, deleteRule, resetCooldowns, getRule};
}
