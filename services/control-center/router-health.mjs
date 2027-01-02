// 路由层实时健康态、全局上游熔断、单飞半开探测、能力盲区缓存（看图/工具/developer 角色）与在线模型目录同步。
// 与 model-router.mjs 解耦，保持单文件清晰可控且便于独立单测。

const CAPABILITY_TTL_MS = 10 * 60_000;
const DEV_ROLE_TTL_MS = 30 * 60_000;
const TIER_DENIED_TTL_MS = 5 * 60_000;
const LIVE_CATALOG_TTL_MS = 60_000;
const STATS_WINDOW_MS = 15 * 60_000;
const EWMA_ALPHA = 0.35;

// 上游实测不支持看图（报 400 或静默丢图）的小模型名单：纯文本直连，带图 0ms 切走
export const KNOWN_VISION_BLIND = new Set([
  'deepseek-v4-flash',
  'deepseek-v4-flash-0731',
  'auto-lite',
  'auto-fast',
  'raon-1-mini',
  'typhoon-v2.5-30b-a3b-instruct',
  'nemotron-3.5-lightning',
  'glm-4.5-flash',
  'glm-4.7-flash',
  'glm-4.7-flash:free',
  'omni-cohere',
  'omni-glm-flash',
  'beam-contributor',
  'qwen2.5-1.5b-instruct',
  'qwen3-32b',
  'gpt-oss-20b',
  'gpt-oss-20b:free',
  'lfm-3-1.7b',
  'agent_brain',
  'spark-x2.6',
  'ling-3.1-flash',
  'mimo-v2.6-flash',
  '豆包',
  '@cf/zai-org/glm-4.7-flash',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/qwen/qwen3-30b-a3b-fp8',
  '@cf/moonshotai/kimi-k2.5',
  '@cf/openai/gpt-oss-120b',
]);

// 上游实测明确不支持 tool calls（带 tools 必报 400 tools_unsupported）的模型名单：
// 无工具纯聊天直连，带工具 0ms 切至支持工具的同级备模，绝不把 400 甩给用户。
export const KNOWN_TOOL_BLIND = new Set([
  'muse-ember-1.1',
]);

// 上游实测拒绝 OpenAI `role: "developer"`（只认 system/user/assistant/tool）的模型名单：
// 发上游前直接把 developer 映射为 system，首跳直接 200 无需降级。
export const KNOWN_NO_DEVELOPER_ROLE = new Set([
  'auto-lite',
]);

// 检测请求体中是否携带有效工具定义（OpenAI tools/functions 或 Anthropic tools）
export function requestHasTools(bodyObj) {
  if (!bodyObj || typeof bodyObj !== 'object') return false;
  if (Array.isArray(bodyObj.tools) && bodyObj.tools.length > 0) return true;
  if (Array.isArray(bodyObj.functions) && bodyObj.functions.length > 0) return true;
  return false;
}

// 检测请求体中是否包含 `role: "developer"` 消息
export function requestHasDeveloperRole(bodyObj) {
  if (!bodyObj || typeof bodyObj !== 'object') return false;
  if (Array.isArray(bodyObj.messages)) {
    for (const m of bodyObj.messages) {
      if (m && typeof m === 'object' && m.role === 'developer') return true;
    }
  }
  if (Array.isArray(bodyObj.input)) {
    for (const item of bodyObj.input) {
      if (item && typeof item === 'object' && item.role === 'developer') return true;
    }
  }
  return false;
}

// 纯字节级读取/替换 multipart/form-data 中的 model 字段，完全不动二进制音频文件内容
function findMultipartBoundary(contentType) {
  const m = String(contentType || '').match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  return m ? (m[1] || m[2] || '').trim() : '';
}

function locateMultipartModelField(rawBuf, contentType) {
  if (!Buffer.isBuffer(rawBuf) || rawBuf.length === 0) return null;
  const boundary = findMultipartBoundary(contentType);
  if (!boundary) return null;
  const delim = Buffer.from(`--${boundary}`, 'latin1');
  const sep = Buffer.from('\r\n\r\n', 'latin1');
  let pos = rawBuf.indexOf(delim, 0);
  while (pos >= 0) {
    const afterDelim = pos + delim.length;
    if (rawBuf[afterDelim] === 0x2d && rawBuf[afterDelim + 1] === 0x2d) break; // closing --
    const nextPos = rawBuf.indexOf(delim, afterDelim);
    if (nextPos < 0) break;
    const partStart = rawBuf[afterDelim] === 0x0d && rawBuf[afterDelim + 1] === 0x0a ? afterDelim + 2 : afterDelim;
    const headEnd = rawBuf.indexOf(sep, partStart);
    if (headEnd >= 0 && headEnd < nextPos) {
      const head = rawBuf.subarray(partStart, headEnd).toString('latin1');
      if (/\bname="model"/i.test(head) && !/\bfilename=/i.test(head)) {
        const valStart = headEnd + 4;
        let valEnd = nextPos;
        if (valEnd >= valStart + 2 && rawBuf[valEnd - 2] === 0x0d && rawBuf[valEnd - 1] === 0x0a) valEnd -= 2;
        return {valStart, valEnd, value: rawBuf.subarray(valStart, valEnd).toString('utf8').trim()};
      }
    }
    pos = nextPos;
  }
  return null;
}

export function extractMultipartModel(rawBuf, contentType) {
  return locateMultipartModelField(rawBuf, contentType)?.value || '';
}

export function replaceMultipartModel(rawBuf, contentType, nextModel) {
  const clean = String(nextModel || '').trim();
  if (!clean || !Buffer.isBuffer(rawBuf)) return rawBuf;
  const loc = locateMultipartModelField(rawBuf, contentType);
  if (loc) {
    if (loc.value === clean) return rawBuf;
    return Buffer.concat([rawBuf.subarray(0, loc.valStart), Buffer.from(clean, 'utf8'), rawBuf.subarray(loc.valEnd)]);
  }
  const boundary = findMultipartBoundary(contentType);
  if (!boundary) return rawBuf;
  const delim = Buffer.from(`--${boundary}`, 'latin1');
  const first = rawBuf.indexOf(delim, 0);
  if (first < 0) return rawBuf;
  const injected = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${clean}\r\n`, 'utf8');
  return Buffer.concat([rawBuf.subarray(0, first), injected, rawBuf.subarray(first)]);
}

// 请求发往上游前的安全清洗：
// - 去掉空 tools: [] 以及无 tools 时残留的 tool_choice（不少兼容上游会对空 tools 报 400）
// - 当模型不支持 developer 角色时，把 developer 透明映射为 system（绝不修改原入参对象）
export function sanitizeRequestBody(pathname, bodyObj, {normalizeDeveloper = false} = {}) {
  if (!bodyObj || typeof bodyObj !== 'object' || pathname === '/v1/images/generations') return bodyObj;
  let out = bodyObj;
  const cloneOnce = () => { if (out === bodyObj) out = {...bodyObj}; return out; };

  if (Array.isArray(bodyObj.tools) && bodyObj.tools.length === 0) {
    const c = cloneOnce();
    delete c.tools;
    if (c.tool_choice !== undefined) delete c.tool_choice;
  } else if (!bodyObj.tools && !bodyObj.functions && bodyObj.tool_choice !== undefined) {
    const c = cloneOnce();
    delete c.tool_choice;
  }

  if (normalizeDeveloper) {
    if (Array.isArray(bodyObj.messages) && bodyObj.messages.some(m => m?.role === 'developer')) {
      cloneOnce().messages = bodyObj.messages.map(m => (m && m.role === 'developer' ? {...m, role: 'system'} : m));
    }
    if (Array.isArray(bodyObj.input) && bodyObj.input.some(m => m?.role === 'developer')) {
      cloneOnce().input = bodyObj.input.map(m => (m && m.role === 'developer' ? {...m, role: 'system'} : m));
    }
  }

  return out;
}

// 上游网页桥（如 Gemini Web）偶发把后端报错文案当成正常 HTTP 200 正文吐出，识别后按假 200 故障无缝降级
const CANNED_UPSTREAM_ERROR_RE = /^\s*(?:I encountered an error doing what you asked\.?\s*(?:Could you try again\??)?|Something went wrong(?: and I couldn't|[\s,!.]+please try again)[^.\n]*\.?|There was an error generating a response\.?|An error occurred while generating[^.\n]*\.?|I'?m sorry,?\s*I encountered an error[^.\n]*\.?)\s*$/i;

export function isCannedUpstreamErrorText(text) {
  const s = String(text || '').trim();
  return s.length > 0 && s.length <= 240 && CANNED_UPSTREAM_ERROR_RE.test(s);
}

export function looksLikeErrorPayload(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (s.startsWith('{')) {
    try {
      const j = JSON.parse(s);
      if (j?.error) return true;
      const msgContent = j?.choices?.[0]?.message?.content;
      if (typeof msgContent === 'string' && isCannedUpstreamErrorText(msgContent)) return true;
    } catch {}
  }
  if (/^event:\s*error\b/m.test(s)) return true;
  let sseContent = '';
  let sawSseData = false;
  for (const line of s.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]' || !payload.startsWith('{')) continue;
    sawSseData = true;
    try {
      const j = JSON.parse(payload);
      if (j?.error && !j?.choices && !j?.content) return true;
      if (j?.type === 'error' || j?.type === 'response.failed') return true;
      const d = j?.choices?.[0]?.delta?.content;
      if (typeof d === 'string') sseContent += d;
    } catch {}
  }
  if (sawSseData && isCannedUpstreamErrorText(sseContent)) return true;
  return false;
}

// 检查已收到的完整 SSE 行中是否包含「实质内容」（思考/正文/工具调用）；纯 role 占位帧或心跳不算实质输出
export function inspectSseLines(lines) {
  let hasSubstantive = false;
  let hasError = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith(':')) continue;
    if (/^event:\s*error\b/i.test(line)) { hasError = true; break; }
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    if (!payload.startsWith('{')) { hasSubstantive = true; continue; }
    let j;
    try { j = JSON.parse(payload); } catch { continue; }
    if ((j?.error && !j?.choices && !j?.content) || j?.type === 'error' || j?.type === 'response.failed') {
      hasError = true;
      break;
    }
    if (Array.isArray(j?.choices)) {
      for (const ch of j.choices) {
        const d = ch?.delta || ch?.message || {};
        const hasStr = v => typeof v === 'string' && v.length > 0;
        const hasArr = v => Array.isArray(v) && v.length > 0;
        if (hasStr(d.content) || hasArr(d.content) || hasStr(d.reasoning_content) || hasStr(d.reasoning) ||
            hasStr(d.thinking) || hasStr(d.refusal) || hasArr(d.tool_calls) || Boolean(d.function_call) ||
            hasStr(ch?.text)) {
          hasSubstantive = true;
          break;
        }
      }
      continue;
    }
    if (typeof j?.type === 'string') {
      if (j.type === 'content_block_delta') {
        const d = j.delta || {};
        if ((typeof d.text === 'string' && d.text.length > 0) ||
            (typeof d.thinking === 'string' && d.thinking.length > 0) ||
            (typeof d.partial_json === 'string' && d.partial_json.length > 0)) {
          hasSubstantive = true;
        }
        continue;
      }
      if (j.type === 'content_block_start') {
        const blk = j.content_block || {};
        if (blk.type === 'tool_use' || (typeof blk.text === 'string' && blk.text.length > 0) ||
            (typeof blk.thinking === 'string' && blk.thinking.length > 0)) {
          hasSubstantive = true;
        }
        continue;
      }
      if (/\.delta$/i.test(j.type)) {
        if ((typeof j.delta === 'string' && j.delta.length > 0) ||
            (j.delta && typeof j.delta === 'object' && Object.keys(j.delta).length > 0)) {
          hasSubstantive = true;
        }
        continue;
      }
      if (j.type === 'response.completed' && Array.isArray(j.response?.output) && j.response.output.length > 0) {
        hasSubstantive = true;
        continue;
      }
      continue;
    }
    hasSubstantive = true;
  }
  return {hasSubstantive, hasError};
}

export function writeSseErrorFrame(res, pathname, errObj, fallbackMsg) {
  if (res.writableEnded || res.destroyed) return;
  const err = errObj || {message: fallbackMsg || '模型及备用路由均暂不可用，请重试。', type: 'router_exhausted'};
  try {
    if (pathname === '/v1/messages') {
      res.write(`event: error\ndata: ${JSON.stringify({type: 'error', error: err})}\n\n`);
    } else if (pathname === '/v1/responses') {
      res.write(`event: response.failed\ndata: ${JSON.stringify({type: 'response.failed', response: {status: 'failed', error: err}})}\n\n`);
    } else {
      res.write(`data: ${JSON.stringify({error: err})}\n\ndata: [DONE]\n\n`);
    }
  } catch {}
}

export function writeJsonAsSse(res, buf, now = Date.now) {
  if (res.writableEnded || res.destroyed) return;
  try {
    const j = JSON.parse(buf.toString('utf8'));
    const msg = j?.choices?.[0]?.message;
    if (msg) {
      const chunk = {
        id: j.id || `chatcmpl-${now()}`,
        object: 'chat.completion.chunk',
        created: j.created || Math.floor(now() / 1000),
        model: j.model || '',
        choices: [{
          index: 0,
          delta: {
            role: msg.role || 'assistant',
            ...(msg.content !== undefined ? {content: msg.content} : {}),
            ...(msg.tool_calls ? {tool_calls: msg.tool_calls} : {}),
          },
          finish_reason: j.choices[0].finish_reason || 'stop',
        }],
        ...(j.usage ? {usage: j.usage} : {}),
      };
      res.write(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
      return;
    }
    res.write(`data: ${JSON.stringify(j)}\n\ndata: [DONE]\n\n`);
  } catch {
    res.write('data: [DONE]\n\n');
  }
}

export function createRouterHealth({
  now = Date.now,
  maxCooldownMs = 300_000,
  relay = null,
  liveCatalogTtlMs = LIVE_CATALOG_TTL_MS,
} = {}) {
  // 全局上游故障冷却表（按模型小写索引）：一人踩坑全员立享秒切，避免 N 个用户重复撞墙
  const cooldowns = new Map();       // modelLower -> {model, until, strikes, reason, lastFailAt}
  // 单飞半开探测锁：冷却刚到期时仅放行 1 个请求探活，其余并发直接走健康备模，杜绝惊群超时
  const halfOpenProbing = new Set(); // modelLower
  // 按 (tokenScope, modelLower) 隔离的套餐无权缓存（5 分钟）：避免每次降级都重复试探当前档位无权的付费备模
  const tierDenied = new Map();      // `${scope}::${modelLower}` -> untilMs
  // 按模型能力盲区缓存（绝不影响该模型的正常文本/无工具对话）
  const visionBlind = new Map();     // modelLower -> untilMs
  const toolBlind = new Map();       // modelLower -> untilMs
  const noDeveloperRole = new Map(); // modelLower -> untilMs
  // 实时延迟与成功率滚动统计（EWMA TTFB + 近 15 分钟成功/失败计数）
  const stats = new Map();           // modelLower -> {model, ewmaTtfbMs, ok, fail, slowStrikes, lastOkAt, lastFailAt, windowAt}

  // 在线已启用模型目录（仅来自 relay.channels() 管理员全量视图，绝不用单用户 /v1/models 覆盖）
  let liveEnabledModels = null; // Set<string> (lowercase) | null
  let liveCatalogAt = 0;
  let liveCatalogInFlight = null;

  const keyOf = model => String(model || '').trim().toLowerCase();

  function refreshLiveCatalog(force = false) {
    if (!relay || typeof relay.channels !== 'function') return null;
    const t = now();
    if (!force && liveCatalogAt > 0 && (t - liveCatalogAt) < liveCatalogTtlMs) return liveCatalogInFlight;
    if (liveCatalogInFlight) return liveCatalogInFlight;
    liveCatalogInFlight = Promise.resolve()
      .then(() => relay.channels())
      .then(list => {
        if (!Array.isArray(list)) return;
        const set = new Set();
        for (const ch of list) {
          if (!ch || ch.enabled === false) continue;
          const models = Array.isArray(ch.models) ? ch.models : [];
          for (const m of models) {
            const k = keyOf(m);
            if (k) set.add(k);
          }
        }
        // fail-open：仅当确实读到在线模型时启用过滤，避免中转站瞬断误杀所有备模
        if (set.size > 0) {
          liveEnabledModels = set;
          liveCatalogAt = now();
        }
      })
      .catch(() => {})
      .finally(() => { liveCatalogInFlight = null; });
    return liveCatalogInFlight;
  }

  function isLiveModelAvailable(model) {
    if (!liveEnabledModels || liveEnabledModels.size === 0) return true;
    const k = keyOf(model);
    if (!k) return false;
    return liveEnabledModels.has(k);
  }

  function prune() {
    const t = now();
    for (const [k, v] of cooldowns) {
      // 保留刚到期但尚未半开探活的条目（最长 5 分钟），保证冷却到期后的首个请求能抢到单飞半开锁
      if (v.until + 300_000 <= t && !halfOpenProbing.has(k)) cooldowns.delete(k);
    }
    while (cooldowns.size > 2000) cooldowns.delete(cooldowns.keys().next().value);
    for (const [k, until] of tierDenied) if (until <= t) tierDenied.delete(k);
    while (tierDenied.size > 4000) tierDenied.delete(tierDenied.keys().next().value);
    for (const [k, until] of visionBlind) if (until <= t) visionBlind.delete(k);
    for (const [k, until] of toolBlind) if (until <= t) toolBlind.delete(k);
    for (const [k, until] of noDeveloperRole) if (until <= t) noDeveloperRole.delete(k);
    for (const [k, s] of stats) {
      if (t - Math.max(s.lastOkAt || 0, s.lastFailAt || 0) > STATS_WINDOW_MS * 2) stats.delete(k);
    }
    while (stats.size > 1000) stats.delete(stats.keys().next().value);
  }

  function touchStat(model) {
    const k = keyOf(model);
    const t = now();
    let s = stats.get(k);
    if (!s || (t - s.windowAt) > STATS_WINDOW_MS) {
      s = {model, ewmaTtfbMs: s?.ewmaTtfbMs || 0, ok: 0, fail: 0, slowStrikes: 0, lastOkAt: s?.lastOkAt || 0, lastFailAt: s?.lastFailAt || 0, windowAt: t};
      stats.set(k, s);
    }
    return s;
  }

  function recordSuccess(model, ttfbMs, {slowThresholdMs = 15_000} = {}) {
    const k = keyOf(model);
    if (!k) return;
    cooldowns.delete(k);
    halfOpenProbing.delete(k);
    const s = touchStat(model);
    const ms = Math.max(1, Math.round(Number(ttfbMs) || 1));
    s.ewmaTtfbMs = s.ewmaTtfbMs > 0 ? Math.round(s.ewmaTtfbMs * (1 - EWMA_ALPHA) + ms * EWMA_ALPHA) : ms;
    s.ok++;
    s.lastOkAt = now();
    s.slowStrikes = ms > slowThresholdMs ? Math.min(5, s.slowStrikes + 1) : 0;
  }

  function markFailed(model, cooldownMs, reason, {cool = true} = {}) {
    const k = keyOf(model);
    if (!k) return;
    halfOpenProbing.delete(k);
    const s = touchStat(model);
    s.fail++;
    s.lastFailAt = now();
    if (!cool) return;
    const prev = cooldowns.get(k);
    const strikes = Math.min(4, (prev?.strikes || 0) + 1);
    const dur = Math.min(maxCooldownMs, Math.max(1000, Number(cooldownMs) || 60_000) * strikes);
    cooldowns.set(k, {
      model,
      strikes,
      reason: String(reason || '').slice(0, 120),
      lastFailAt: now(),
      until: now() + dur,
    });
  }

  function isCooling(model) {
    const k = keyOf(model);
    if (!k) return false;
    if (halfOpenProbing.has(k)) return true;
    const entry = cooldowns.get(k);
    if (!entry) return false;
    if (entry.until <= now()) return false;
    return true;
  }

  // 当冷却恰好到期时，仅放行 1 个并发请求进入半开探测；探测结束必须调用 releaseHalfOpenProbe
  function tryAcquireHalfOpenProbe(model) {
    const k = keyOf(model);
    if (!k) return false;
    const entry = cooldowns.get(k);
    if (!entry || entry.until > now()) return false;
    if (halfOpenProbing.has(k)) return false;
    halfOpenProbing.add(k);
    return true;
  }

  function releaseHalfOpenProbe(model) {
    const k = keyOf(model);
    if (!k) return;
    halfOpenProbing.delete(k);
    const entry = cooldowns.get(k);
    if (entry && entry.until <= now()) cooldowns.delete(k);
  }

  function isTierDenied(scope, model) {
    const k = `${scope}::${keyOf(model)}`;
    const until = tierDenied.get(k);
    if (!until) return false;
    if (until <= now()) { tierDenied.delete(k); return false; }
    return true;
  }
  function markTierDenied(scope, model) {
    const k = `${scope}::${keyOf(model)}`;
    if (scope && model) tierDenied.set(k, now() + TIER_DENIED_TTL_MS);
  }
  function clearTierDenied(scope, model) {
    if (scope && model) tierDenied.delete(`${scope}::${keyOf(model)}`);
  }

  const checkBlind = (map, knownSet, model) => {
    const k = keyOf(model);
    if (!k) return false;
    if (knownSet && knownSet.has(k)) return true;
    const until = map.get(k);
    if (!until) return false;
    if (until <= now()) { map.delete(k); return false; }
    return true;
  };
  const isVisionBlind = model => checkBlind(visionBlind, KNOWN_VISION_BLIND, model);
  const markVisionBlind = model => { const k = keyOf(model); if (k) visionBlind.set(k, now() + CAPABILITY_TTL_MS); };
  const clearVisionBlind = model => { const k = keyOf(model); if (k) visionBlind.delete(k); };

  const isToolBlind = model => checkBlind(toolBlind, KNOWN_TOOL_BLIND, model);
  const markToolBlind = (model, ttlMs = CAPABILITY_TTL_MS) => { const k = keyOf(model); if (k) toolBlind.set(k, now() + ttlMs); };
  const clearToolBlind = model => { const k = keyOf(model); if (k) toolBlind.delete(k); };

  const isNoDeveloperRole = model => checkBlind(noDeveloperRole, KNOWN_NO_DEVELOPER_ROLE, model);
  const markNoDeveloperRole = model => { const k = keyOf(model); if (k) noDeveloperRole.set(k, now() + DEV_ROLE_TTL_MS); };

  // 稳定三桶排序备选模型（保留同桶内原有免费优先/分级顺序）：
  // 0: 健康且快（或尚未采样） -> 1: 未冷却但近期偏慢或高报错 -> 2: 冷却中/半开探测中
  function isDegraded(model, {isLight = false} = {}) {
    const s = stats.get(keyOf(model));
    if (!s) return false;
    const slowCap = isLight ? 10_000 : 25_000;
    if (s.ewmaTtfbMs > slowCap && s.ok >= 1) return true;
    const total = s.ok + s.fail;
    if (total >= 3 && (s.fail / total) >= 0.4) return true;
    return false;
  }

  function rankFallbacks(list, {scope = '', isLight = false, hasImages = false, hasTools = false, filterLive = true, fastestFirst = false} = {}) {
    const bucket0 = [];
    const bucket1 = [];
    const bucket2 = [];
    for (const m of list) {
      if (!m) continue;
      if (filterLive && !isLiveModelAvailable(m)) continue;
      if (scope && isTierDenied(scope, m)) continue;
      if (hasImages && isVisionBlind(m)) continue;
      if (hasTools && isToolBlind(m)) continue;
      if (isCooling(m)) bucket2.push(m);
      else if (isDegraded(m, {isLight})) bucket1.push(m);
      else bucket0.push(m);
    }
    if (fastestFirst && bucket0.length > 1) {
      // 未采样模型给 2600ms 中性基线：已实测更快（<2.6s）的模型优先命中，偏慢模型（>2.6s）自动让位于未采样候选。
      const UNMEASURED_TTFB_MS = 2600;
      const speedOf = m => {
        const s = stats.get(keyOf(m));
        return (s && s.ok >= 1 && s.ewmaTtfbMs > 0) ? s.ewmaTtfbMs : UNMEASURED_TTFB_MS;
      };
      bucket0.sort((a, b) => speedOf(a) - speedOf(b));
    }
    return [...bucket0, ...bucket1, ...bucket2];
  }

  function reset(model = '') {
    const k = keyOf(model);
    if (!k) {
      cooldowns.clear();
      halfOpenProbing.clear();
      tierDenied.clear();
      visionBlind.clear();
      toolBlind.clear();
      noDeveloperRole.clear();
      stats.clear();
      return;
    }
    cooldowns.delete(k);
    halfOpenProbing.delete(k);
    visionBlind.delete(k);
    toolBlind.delete(k);
    noDeveloperRole.delete(k);
    stats.delete(k);
    for (const tk of tierDenied.keys()) if (tk.endsWith(`::${k}`)) tierDenied.delete(tk);
  }

  function listCooldowns() {
    prune();
    const t = now();
    return [...cooldowns.values()]
      .filter(v => v.until > t)
      .map(v => ({
        model: v.model,
        strikes: v.strikes,
        reason: v.reason,
        until: v.until,
        remainSec: Math.max(0, Math.ceil((v.until - t) / 1000)),
      }));
  }

  function listHealth() {
    prune();
    const models = [...stats.values()]
      .sort((a, b) => (b.fail - a.fail) || (b.ewmaTtfbMs - a.ewmaTtfbMs))
      .slice(0, 40)
      .map(s => ({
        model: s.model,
        ewmaTtfbMs: s.ewmaTtfbMs,
        ok: s.ok,
        fail: s.fail,
        slowStrikes: s.slowStrikes,
        degraded: isDegraded(s.model),
      }));
    return {
      liveCatalogCount: liveEnabledModels ? liveEnabledModels.size : null,
      halfOpenCount: halfOpenProbing.size,
      toolBlind: [...new Set([...KNOWN_TOOL_BLIND, ...toolBlind.keys()])],
      noDeveloperRole: [...new Set([...KNOWN_NO_DEVELOPER_ROLE, ...noDeveloperRole.keys()])],
      models,
    };
  }

  return {
    prune,
    refreshLiveCatalog,
    isLiveModelAvailable,
    recordSuccess,
    markFailed,
    isCooling,
    tryAcquireHalfOpenProbe,
    releaseHalfOpenProbe,
    isTierDenied,
    markTierDenied,
    clearTierDenied,
    isVisionBlind,
    markVisionBlind,
    clearVisionBlind,
    isToolBlind,
    markToolBlind,
    clearToolBlind,
    isNoDeveloperRole,
    markNoDeveloperRole,
    isDegraded,
    rankFallbacks,
    reset,
    listCooldowns,
    listHealth,
  };
}
