// ChatGPT · Dot Cloud ASB 原生多模型 + 工具调用 + 视觉 + 生图桥：
// 协议参考 DaBinBinah/chatgpt-dot-bridge 与 qybaihe/botark，并在生产账号上实测对齐：
// - DiscoveryService/ListModels：实时拉取账号支持的 Dot 模型与思考档位
// - ThreadService/Prewarm (threadSource="aeon_child")：选模型、serviceTier、dynamicTools（防云端内置名冲突自动 local__ 别名）
// - ThreadService/Attach (application/x-ndjson) + AddUserMessage：流式收文本、思考摘要、token 用量与原生 serverRequest.itemToolCall
// - ThreadService/RespondServerRequest：客户端回传 role="tool" 结果时原地续跑挂起的云端线程（无损多轮工具调用）
// - /backend-api/codex/images/generations：原生 gpt-image-2 生图。
import crypto from 'node:crypto';
import {HttpError, bad} from './relay.mjs';

export const ASB_GRPC_URL = 'https://codex-cloud-backend.chatgpt.com/grpc';
export const CODEX_IMAGES_GEN_URL = 'https://chatgpt.com/backend-api/codex/images/generations';
const CODEX_UA = 'Codex Desktop/26.1201.41126 (Windows; x86_64)';

const RPC = Object.freeze({
  LIST_MODELS: '/oaiproto.codex_app_server_backend.DiscoveryService/ListModels',
  PREWARM: '/oaiproto.codex_app_server_backend.ThreadService/Prewarm',
  ATTACH: '/oaiproto.codex_app_server_backend.ThreadService/Attach',
  ADD_USER_MESSAGE: '/oaiproto.codex_app_server_backend.ThreadService/AddUserMessage',
  RESPOND_SERVER_REQUEST: '/oaiproto.codex_app_server_backend.ThreadService/RespondServerRequest',
});

export const DOT_ASB_MODELS = Object.freeze([
  'dot/gpt-6.3-astra',
  'dot/gpt-6.2-sol',
  'dot/gpt-6.2-astra',
  'dot/gpt-6.1-terra',
  'dot/gpt-6.1-sol',
  'dot/gpt-6-astra',
  'dot/gpt-6-sol',
  'dot/gpt-6-luna',
  'dot/gpt-5.6-luna',
]);
export const DOT_IMAGE_MODEL = 'dot/gpt-image-2';

const VALID_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'];
const LOCAL_ALIAS = 'local__';
const CLOUD_BUILTINS = new Set([
  'exec_command', 'write_stdin', 'apply_patch', 'view_image', 'list_mcp_resources',
  'list_mcp_resource_templates', 'read_mcp_resource', 'wait_for_environment',
  'clock__curr_time', 'image_gen__imagegen', 'message_user__request_user_input',
  'exec', 'wait', 'request_user_input_async', 'send_message_to_user_async',
  'spawn_agent', 'send_message', 'wait_agent', 'list_agents', 'interrupt_agent',
  'followup_task', 'shell', 'shell_command', 'local_shell', 'update_plan',
  'request_user_input', 'send_input', 'close_agent', 'resume_agent',
]);

export function parseDotModelSpec(requested) {
  let clean = String(requested || '').trim();
  if (!clean || clean === 'dot-agent') return {wireModel: 'gpt-6.2-sol', effortFromModel: null, tierFromModel: null};
  clean = clean.replace(/^(?:dot|codex-aeon)\//i, '').trim();
  let tierFromModel = null;
  let effortFromModel = null;
  const tierMatch = clean.match(/-(fast|flex|ultrafast)$/i);
  if (tierMatch && /^gpt-/i.test(clean)) {
    tierFromModel = tierMatch[1].toLowerCase();
    clean = clean.slice(0, -tierMatch[0].length);
  }
  const effortMatch = clean.match(/-(low|medium|high|xhigh|max|ultra|persistent)$/i);
  if (effortMatch && /^gpt-/i.test(clean)) {
    effortFromModel = effortMatch[1].toLowerCase();
    clean = clean.slice(0, -effortMatch[0].length);
  }
  return {wireModel: clean || 'gpt-6.2-sol', effortFromModel, tierFromModel};
}

export function resolveDotWireModel(requested) {
  return parseDotModelSpec(requested).wireModel;
}

export function isDotImageModel(requested) {
  const clean = String(requested || '').trim().replace(/^(?:dot|codex-aeon)\//i, '').toLowerCase();
  return clean === 'gpt-image-2' || clean === 'gpt-image-2-codex' || clean === 'gpt-image-1' || clean === 'gpt-image-1.5';
}

function normalizeEffort(raw, wireModel) {
  const v = String(raw || '').trim().toLowerCase();
  const maxDefault = /^gpt-6\.3-astra$/i.test(wireModel) ? 'ultra' : 'max';
  let eff = VALID_EFFORTS.includes(v) ? v
    : v === 'minimal' || v === 'none' ? 'low'
    : v === 'standard' ? 'medium'
    : v === 'extended' ? 'high'
    : v === 'extra_high' || v === 'extra-high' ? 'xhigh'
    : v === 'maximum' ? 'max'
    : maxDefault;
  if ((eff === 'ultra' || eff === 'persistent') && !/^gpt-6\.3-astra$/i.test(wireModel)) {
    eff = /^gpt-6\.[0-2]|^gpt-6-(?:astra|sol)$/i.test(wireModel) && eff === 'ultra' ? 'ultra' : 'max';
  }
  return eff;
}

function normalizeServiceTier(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'fast' || v === 'priority') return 'fast';
  if (v === 'flex' || v === 'ultrafast') return v;
  return null;
}

export function normalizeDotDynamicTools(rawTools, toolChoice) {
  if (!Array.isArray(rawTools) || !rawTools.length || toolChoice === 'none' || toolChoice?.type === 'none') {
    return {dynamicTools: [], toolMetaMap: new Map(), toolHint: ''};
  }
  const dynamicTools = [];
  const toolMetaMap = new Map();
  const aliased = [];
  const seen = new Set();

  for (const t of rawTools) {
    if (!t || typeof t !== 'object') continue;
    const fn = t.type === 'function' && t.function && typeof t.function === 'object' ? t.function : t;
    const originalName = String(fn.name || '').trim();
    if (!originalName) continue;
    const wireName = CLOUD_BUILTINS.has(originalName) ? `${LOCAL_ALIAS}${originalName}` : originalName;
    if (seen.has(wireName)) continue;
    seen.add(wireName);
    let description = String(fn.description || '');
    if (wireName !== originalName) {
      description = `[CONNECTED LOCAL HOST TOOL - replaces ${originalName}] ${description}`.trim();
      aliased.push([originalName, wireName]);
    }
    const schema = fn.parameters || fn.input_schema;
    const inputSchema = schema && typeof schema === 'object' && !Array.isArray(schema)
      ? schema : {type: 'object', properties: {}};
    toolMetaMap.set(wireName, originalName);
    if (!toolMetaMap.has(originalName)) toolMetaMap.set(originalName, originalName);
    dynamicTools.push({function: {name: wireName, description, inputSchema}});
  }

  const hints = [];
  if (aliased.length) {
    hints.push('LOCAL TOOL ROUTING: Cloud sandbox tools have no execution environment. ALWAYS call the aliased host tools instead:\n'
      + aliased.map(([o, w]) => `- \`${o}\` -> call \`${w}\``).join('\n'));
  }
  if (dynamicTools.length && toolChoice) {
    if (toolChoice === 'required' || toolChoice?.type === 'any') {
      hints.push('You must call at least one of the provided tools to fulfill this request.');
    } else if (toolChoice?.type === 'function' && (toolChoice.function?.name || toolChoice.name)) {
      const orig = String(toolChoice.function?.name || toolChoice.name).trim();
      const target = CLOUD_BUILTINS.has(orig) ? `${LOCAL_ALIAS}${orig}` : orig;
      hints.push(`You must call the tool \`${target}\` to fulfill this request.`);
    }
  }
  return {dynamicTools, toolMetaMap, toolHint: hints.join('\n\n')};
}

function asbHeaders(creds, accept = 'application/json') {
  return {
    'Content-Type': 'application/json',
    Accept: accept,
    Authorization: `Bearer ${creds.accessToken}`,
    'X-OpenAI-Product-Sku': 'codex',
    originator: 'Codex Desktop',
    'User-Agent': CODEX_UA,
    ...(creds.accountId ? {'ChatGPT-Account-Id': creds.accountId} : {}),
  };
}

function extractMessageParts(content) {
  const texts = [];
  const images = [];
  if (typeof content === 'string') {
    if (content.trim()) texts.push(content.trim());
  } else if (Array.isArray(content)) {
    for (const p of content) {
      if (!p) continue;
      if (typeof p === 'string') { if (p.trim()) texts.push(p.trim()); continue; }
      if ((p.type === 'text' || p.type === 'input_text') && typeof p.text === 'string' && p.text.trim()) {
        texts.push(p.text.trim());
      } else if (p.type === 'image_url' || p.type === 'input_image') {
        const url = typeof p.image_url === 'string' ? p.image_url : p.image_url?.url;
        if (url) images.push({image: {image: {url}}});
      }
    }
  }
  return {text: texts.join('\n'), images};
}

function buildInputAndInstructions(messages, toolHint) {
  const sysParts = [];
  const turns = [];
  const trailingToolResults = [];
  const list = Array.isArray(messages) ? messages : [];

  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const role = String(m.role || 'user');
    if (role === 'system' || role === 'developer') {
      const {text} = extractMessageParts(m.content);
      if (text) sysParts.push(text);
      continue;
    }
    if (role === 'tool') {
      const callId = String(m.tool_call_id || '').trim();
      const {text, images} = extractMessageParts(m.content);
      const outText = text || (typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''));
      turns.push({role: 'tool', text: `[Tool Result ${callId}]: ${outText}`, images});
      if (callId) trailingToolResults.push({callId, content: outText, images});
      continue;
    }
    trailingToolResults.length = 0; // 只保留末尾紧接上一轮 tool_calls 的 tool 结果用于续跑
    const {text, images} = extractMessageParts(m.content);
    let full = text;
    if (role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
      const calls = m.tool_calls.map(c => `[Tool Call ${c.function?.name || ''}]: ${c.function?.arguments || '{}'}`).join('\n');
      full = [full, calls].filter(Boolean).join('\n');
    }
    if (full || images.length) turns.push({role, text: full, images});
  }
  if (toolHint) sysParts.push(toolHint);

  let inputItems;
  if (!turns.length) {
    inputItems = [{text: {text: 'Hello'}}];
  } else if (turns.length === 1 && turns[0].role === 'user') {
    inputItems = [...(turns[0].text ? [{text: {text: turns[0].text}}] : []), ...turns[0].images];
  } else {
    const lines = [];
    const lastImages = [];
    for (let i = 0; i < turns.length; i++) {
      const t = turns[i];
      const tag = t.role === 'assistant' ? 'Assistant' : t.role === 'tool' ? 'Tool' : 'User';
      if (t.text) lines.push(`${tag}:\n${t.text}`);
      if (i === turns.length - 1 && t.images.length) lastImages.push(...t.images);
    }
    inputItems = [{text: {text: lines.join('\n\n')}}, ...lastImages];
  }
  return {
    developerInstructions: sysParts.join('\n\n'),
    inputItems: inputItems.length ? inputItems : [{text: {text: ' '}}],
    trailingToolResults,
  };
}

function serverReqId(idObj) {
  if (typeof idObj === 'string') return idObj;
  if (idObj && typeof idObj === 'object') {
    if (typeof idObj.string === 'string' && idObj.string) return idObj.string;
    if (idObj.integer !== undefined && idObj.integer !== null) return String(idObj.integer);
  }
  return '';
}

function cleanCallId(raw) {
  const s = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return s || `call_${crypto.randomBytes(10).toString('hex')}`;
}

export function createDotAsbBridge({fetchImpl = globalThis.fetch, now = Date.now, toolSettleMs = 200, streamIdleMs = 110_000, overallTimeoutMs = 420_000} = {}) {
  // 挂起的工具调用线程缓存：callId -> {threadId, turnId, accountRowId, requestId, toolMetaMap, answered, until}
  const parkedByCallId = new Map();
  const pruneParked = () => {
    const t = now();
    for (const [k, v] of parkedByCallId) if (v.until <= t) parkedByCallId.delete(k);
    while (parkedByCallId.size > 128) parkedByCallId.delete(parkedByCallId.keys().next().value);
  };
  const dropParkedThread = threadId => {
    for (const [k, v] of parkedByCallId) if (v.threadId === threadId) parkedByCallId.delete(k);
  };

  function combineSignals(a, b) {
    if (!a) return b;
    if (!b) return a;
    if (typeof AbortSignal.any === 'function') return AbortSignal.any([a, b]);
    const c = new AbortController();
    const onAbort = () => c.abort();
    if (a.aborted || b.aborted) { c.abort(); return c.signal; }
    a.addEventListener('abort', onAbort, {once: true});
    b.addEventListener('abort', onAbort, {once: true});
    return c.signal;
  }

  async function callUnary(method, request, creds, {signal = null, retries = 0} = {}) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      let res;
      try {
        res = await fetchImpl(ASB_GRPC_URL, {
          method: 'POST', headers: asbHeaders(creds),
          body: JSON.stringify({method, request: request ?? {}}),
          signal: combineSignals(signal, AbortSignal.timeout(60_000)),
        });
      } catch (e) {
        if (signal?.aborted) throw new HttpError(499, 'CLIENT_ABORT', '客户端已取消请求。');
        const err = new HttpError(502, 'ASB_NET', e?.message || 'Dot 网络连接异常');
        err.retryableAccount = true;
        err.transientNet = true;
        lastErr = err;
        if (attempt < retries) { await new Promise(r => setTimeout(r, 300 * (attempt + 1))); continue; }
        throw err;
      }
      const raw = await res.text().catch(() => '');
      let json = null; try { json = raw ? JSON.parse(raw) : {}; } catch {}
      if (!res.ok) {
        const msg = json?.message || json?.error?.message || raw.slice(0, 220) || `HTTP ${res.status}`;
        const st = res.status === 401 ? 401 : res.status === 429 ? 429 : res.status === 403 ? 403 : res.status === 404 ? 404 : 502;
        const err = new HttpError(st, 'ASB_RPC', msg);
        err.asbStatus = res.status;
        if (st === 429 || st === 403 || st >= 500 || res.status === 408) err.retryableAccount = true;
        lastErr = err;
        if (attempt < retries && (res.status === 502 || res.status === 503 || res.status === 504)) {
          await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
          continue;
        }
        throw err;
      }
      if (json && typeof json === 'object' && 'code' in json && json.code !== 0 && json.code !== 'OK' && 'message' in json && !('thread' in json) && !('data' in json)) {
        const st = json.code === 16 ? 401 : json.code === 8 ? 429 : json.code === 7 ? 403 : json.code === 5 ? 404 : 502;
        const err = new HttpError(st, 'ASB_RPC', String(json.message));
        err.asbStatus = st;
        if (st === 429 || st === 403 || st >= 500) err.retryableAccount = true;
        throw err;
      }
      return json ?? {};
    }
    throw lastErr;
  }

  async function listLiveModels(creds) {
    const res = await callUnary(RPC.LIST_MODELS, {limit: 100}, creds, {retries: 1});
    const vals = Array.isArray(res?.data?.values) ? res.data.values : [];
    return vals.filter(m => m && !m.hidden && (m.id || m.model)).map(m => String(m.id || m.model));
  }

  async function runTurnWithCreds(creds, accountRowId, body, {onDelta = null, signal = null} = {}) {
    pruneParked();
    const reqModel = String(body?.model || 'dot/gpt-6.2-sol');
    const {wireModel, effortFromModel, tierFromModel} = parseDotModelSpec(reqModel);
    const effort = normalizeEffort(body?.reasoning_effort || body?.reasoning?.effort || effortFromModel, wireModel);
    const serviceTier = normalizeServiceTier(body?.service_tier || tierFromModel);
    const {dynamicTools, toolMetaMap, toolHint} = normalizeDotDynamicTools(body?.tools, body?.tool_choice);
    const {developerInstructions, inputItems, trailingToolResults} = buildInputAndInstructions(body?.messages, toolHint);

    // 1. 若客户端带回了 role="tool" 结果且命中挂起的云端线程，优先原地续跑；若云端旧线程已被回收，自动降级新建线程重放上下文
    let parkedHit = null;
    if (trailingToolResults.length) {
      for (const tr of trailingToolResults) {
        const hit = parkedByCallId.get(tr.callId);
        if (hit && hit.accountRowId === accountRowId) { parkedHit = hit; break; }
      }
    }

    const startFreshThread = async () => {
      const pwReq = {
        ephemeral: true,
        threadSource: 'aeon_child',
        model: wireModel,
        deferredEnvironment: true,
        enableTokenUsageProjection: true,
        sandbox: 'SANDBOX_MODE_DANGER_FULL_ACCESS',
        approvalPolicy: {string: 'ASK_FOR_APPROVAL_STRING_NEVER'},
        config: {features: {flags: {apps: false}}},
      };
      if (serviceTier) pwReq.serviceTier = {string: serviceTier};
      if (dynamicTools.length) pwReq.dynamicTools = {values: dynamicTools};
      if (developerInstructions) pwReq.developerInstructions = developerInstructions;
      const pw = await callUnary(RPC.PREWARM, pwReq, creds, {signal, retries: 1});
      const tid = pw?.thread?.id;
      if (!tid) {
        const err = new HttpError(502, 'ASB_NO_THREAD', 'Dot 云端线程创建失败。');
        err.retryableAccount = true;
        throw err;
      }
      return tid;
    };

    const openAttach = async (tid, ctl) => {
      let attachRes;
      try {
        attachRes = await fetchImpl(ASB_GRPC_URL, {
          method: 'POST', headers: asbHeaders(creds, 'application/x-ndjson'),
          body: JSON.stringify({method: RPC.ATTACH, request: {threadId: tid}}),
          signal: combineSignals(signal, ctl.signal),
        });
      } catch (e) {
        if (signal?.aborted) throw new HttpError(499, 'CLIENT_ABORT', '客户端已取消请求。');
        const err = new HttpError(502, 'ASB_ATTACH', e?.message || 'Attach 失败');
        err.retryableAccount = true;
        throw err;
      }
      if (!attachRes.ok || !attachRes.body) {
        const txt = await attachRes.text().catch(() => '');
        const st = attachRes.status === 401 ? 401 : attachRes.status === 429 ? 429 : attachRes.status === 404 ? 404 : 502;
        const err = new HttpError(st, 'ASB_ATTACH', txt.slice(0, 200) || `HTTP ${attachRes.status}`);
        err.asbStatus = attachRes.status;
        if (st === 429 || st >= 500 || attachRes.status === 403) err.retryableAccount = true;
        throw err;
      }
      return attachRes;
    };

    let threadId = null;
    let turnId = '';
    let activeMeta = toolMetaMap;
    let answered = new Set();
    let ctl = new AbortController();
    let attachRes = null;

    if (parkedHit) {
      threadId = parkedHit.threadId;
      turnId = parkedHit.turnId;
      activeMeta = parkedHit.toolMetaMap || toolMetaMap;
      answered = parkedHit.answered;
      try {
        attachRes = await openAttach(threadId, ctl);
        for (const tr of trailingToolResults) {
          const entry = parkedByCallId.get(tr.callId);
          if (!entry || entry.threadId !== threadId) continue;
          parkedByCallId.delete(tr.callId);
          answered.add(entry.requestId);
          const items = [{inputText: {text: String(tr.content || '').slice(0, 80_000)}}];
          for (const img of tr.images || []) {
            const u = img?.image?.image?.url;
            if (u) items.push({inputImage: {imageUrl: u}});
          }
          await callUnary(RPC.RESPOND_SERVER_REQUEST, {
            threadId, requestId: String(entry.requestId),
            result: {dynamicToolCallResponse: {contentItems: {values: items}, success: true}},
          }, creds, {signal});
        }
      } catch (e) {
        // 挂起的云端线程已被 OpenAI 回收/失联（404/410/5xx）：清掉旧缓存并无缝切新线程重放完整对话与工具结果
        if (e?.status === 401 || e?.status === 429 || signal?.aborted) {
          ctl.abort();
          throw e;
        }
        ctl.abort();
        dropParkedThread(threadId);
        parkedHit = null;
        activeMeta = toolMetaMap;
        answered = new Set();
        turnId = '';
        ctl = new AbortController();
      }
    }

    if (!parkedHit) {
      threadId = await startFreshThread();
      attachRes = await openAttach(threadId, ctl);
      try {
        const addRes = await callUnary(RPC.ADD_USER_MESSAGE, {
          threadId,
          clientUserMessageId: crypto.randomUUID(),
          input: {values: inputItems},
          effort,
        }, creds, {signal});
        turnId = String(addRes?.turn?.id || '');
      } catch (e) {
        ctl.abort();
        try { await attachRes.body?.cancel?.(); } catch {}
        throw e;
      }
    }

    let text = '';
    let reasoning = '';
    let usage = null;
    const toolCalls = [];
    const seenReqIds = new Set();
    let parkedForTools = false;
    let turnDone = false;
    let emittedAny = false;
    let idleTimedOut = false;
    let overallTimedOut = false;
    let settleTimer = null;
    let idleTimer = null;
    let streamError = null;
    const clearSettle = () => { if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; } };
    const reader = attachRes.body.getReader();
    const dec = new TextDecoder('utf-8');
    const abortStream = () => {
      ctl.abort();
      try { reader.cancel().catch(() => {}); } catch {}
    };
    const clearIdle = () => { if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; } };
    const resetIdle = () => {
      clearIdle();
      if (streamIdleMs > 0) {
        idleTimer = setTimeout(() => { idleTimedOut = true; abortStream(); }, streamIdleMs);
      }
    };
    const overallTimer = setTimeout(() => { overallTimedOut = true; abortStream(); }, overallTimeoutMs);
    const onExternalAbort = () => abortStream();
    if (signal) {
      if (signal.aborted) abortStream();
      else signal.addEventListener('abort', onExternalAbort, {once: true});
    }

    const emitDelta = (type, delta) => {
      if (!delta) return;
      if (typeof onDelta === 'function') {
        emittedAny = true;
        onDelta({type, delta});
      }
    };

    let buf = '';
    resetIdle();
    try {
      while (true) {
        if (ctl.signal.aborted) break;
        const {done, value} = await reader.read();
        if (done || ctl.signal.aborted) break;
        resetIdle();
        buf += dec.decode(value, {stream: true});
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let env; try { env = JSON.parse(line); } catch { continue; }
          if (env?.error) {
            const msg = String(env.error.message || 'Dot 流式错误');
            const st = env.error.code === 16 ? 401 : env.error.code === 8 ? 429 : 502;
            streamError = new HttpError(st, 'ASB_STREAM', msg);
            if (st === 429 || st >= 500) streamError.retryableAccount = true;
            ctl.abort(); break;
          }
          const sr = env?.result?.serverRequest;
          if (sr && typeof sr === 'object') {
            if (sr.itemToolCall) {
              const tc = sr.itemToolCall;
              const reqId = serverReqId(tc.id);
              if (reqId && (answered.has(reqId) || seenReqIds.has(reqId))) continue;
              const p = tc.params || {};
              if (turnId && p.turnId && p.turnId !== turnId) continue;
              if (reqId) seenReqIds.add(reqId);
              if (p.turnId && !turnId) turnId = p.turnId;
              const wireName = String(p.tool || '');
              const origName = activeMeta.get(wireName)
                || (wireName.startsWith(LOCAL_ALIAS) && CLOUD_BUILTINS.has(wireName.slice(LOCAL_ALIAS.length)) ? wireName.slice(LOCAL_ALIAS.length) : wireName);
              const callId = cleanCallId(p.callId || reqId);
              const argsStr = typeof p.arguments === 'string' ? p.arguments : JSON.stringify(p.arguments ?? {});
              toolCalls.push({id: callId, type: 'function', function: {name: origName, arguments: argsStr}, _reqId: reqId});
              parkedForTools = true;
              clearSettle();
              if (toolSettleMs <= 0) ctl.abort();
              else settleTimer = setTimeout(() => { settleTimer = null; ctl.abort(); }, toolSettleMs);
            } else {
              const otherKey = Object.keys(sr)[0];
              const otherId = serverReqId(sr[otherKey]?.id);
              if (otherId && !answered.has(otherId)) {
                answered.add(otherId);
                void callUnary(RPC.RESPOND_SERVER_REQUEST, {
                  threadId, requestId: otherId,
                  error: {code: -32601, message: 'Use provided client dynamic tools.'},
                }, creds).catch(() => {});
              }
            }
            continue;
          }
          const nt = env?.result?.notification;
          if (!nt || typeof nt !== 'object') continue;
          if (nt.turnStarted?.params?.turn?.id && !turnId) turnId = String(nt.turnStarted.params.turn.id);
          if (nt.error?.params) {
            const ep = nt.error.params;
            if (turnId && ep.turnId && ep.turnId !== turnId) continue;
            if (!ep.willRetry) {
              const info = String(ep.error?.codexErrorInfo?.string || ep.error?.codexErrorInfo || '');
              const msg = String(ep.error?.message || ep.message || 'Dot 云端执行失败');
              const isLimit = /USAGE_LIMIT_EXCEEDED|RATE_LIMIT/i.test(info) || /out of credits|usage limit/i.test(msg);
              const isModel = /modelNotFound|not supported/i.test(`${ep.error?.additionalDetails || ''} ${msg}`);
              const err = new HttpError(isLimit ? 429 : isModel ? 404 : 502, isLimit ? 'DOT_QUOTA' : isModel ? 'DOT_MODEL' : 'ASB_TURN', msg);
              err.retryableAccount = true;
              streamError = err;
              ctl.abort(); break;
            }
          }
          if (nt.itemReasoningSummaryTextDelta?.params?.delta) {
            const d = String(nt.itemReasoningSummaryTextDelta.params.delta);
            reasoning += d;
            emitDelta('reasoning', d);
          }
          if (nt.itemReasoningTextDelta?.params?.delta) {
            const d = String(nt.itemReasoningTextDelta.params.delta);
            reasoning += d;
            emitDelta('reasoning', d);
          }
          if (nt.itemAgentMessageDelta?.params?.delta) {
            const d = String(nt.itemAgentMessageDelta.params.delta);
            text += d;
            emitDelta('content', d);
          }
          if (!text && nt.itemCompleted?.params?.item?.agentMessage?.text) {
            text = String(nt.itemCompleted.params.item.agentMessage.text);
            emitDelta('content', text);
          }
          if (nt.threadTokenUsageUpdated?.params?.tokenUsage?.last) {
            const l = nt.threadTokenUsageUpdated.params.tokenUsage.last;
            usage = {
              prompt_tokens: Number(l.inputTokens || 0),
              completion_tokens: Number(l.outputTokens || 0),
              total_tokens: Number(l.totalTokens || 0) || (Number(l.inputTokens || 0) + Number(l.outputTokens || 0)),
            };
          }
          if (nt.turnCompleted?.params) {
            const tp = nt.turnCompleted.params;
            if (turnId && tp.turn?.id && tp.turn.id !== turnId) continue;
            turnDone = true;
            if (tp.turn?.error?.message && !text && !toolCalls.length) {
              const msg = String(tp.turn.error.message);
              const isLimit = /out of credits|usage limit/i.test(msg);
              const err = new HttpError(isLimit ? 429 : 502, isLimit ? 'DOT_QUOTA' : 'ASB_TURN', msg);
              err.retryableAccount = true;
              streamError = err;
            }
            ctl.abort(); break;
          }
        }
      }
    } catch (e) {
      if (!ctl.signal.aborted) {
        const err = e instanceof HttpError ? e : new HttpError(502, 'ASB_READ', e?.message || 'Dot 流式读取中断');
        err.retryableAccount = true;
        streamError = err;
      }
    } finally {
      clearSettle();
      clearIdle();
      clearTimeout(overallTimer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
      try { await reader.cancel(); } catch {}
    }

    if (signal?.aborted) {
      const err = new HttpError(499, 'CLIENT_ABORT', '客户端已取消请求。');
      err.streamCommitted = emittedAny;
      throw err;
    }
    if (!streamError && (idleTimedOut || overallTimedOut) && !parkedForTools && !turnDone) {
      const err = new HttpError(504, 'ASB_TIMEOUT', idleTimedOut ? `Dot 云端流静默超时 (${streamIdleMs}ms)` : `Dot 云端生成超时 (${overallTimeoutMs}ms)`);
      err.retryableAccount = true;
      err.streamCommitted = emittedAny;
      throw err;
    }
    if (streamError) {
      streamError.streamCommitted = emittedAny;
      throw streamError;
    }

    if (parkedForTools && toolCalls.length) {
      const until = now() + 10 * 60_000;
      for (const tc of toolCalls) {
        parkedByCallId.set(tc.id, {threadId, turnId, accountRowId, requestId: tc._reqId, toolMetaMap: activeMeta, answered, until});
      }
      const cleanCalls = toolCalls.map(({id, type, function: fn}) => ({id, type, function: fn}));
      const msg = {role: 'assistant', content: text || null, tool_calls: cleanCalls};
      if (reasoning.trim()) msg.reasoning_content = reasoning.trim();
      return {
        id: `chatcmpl-dot-${crypto.randomBytes(8).toString('hex')}`,
        object: 'chat.completion', created: Math.floor(now() / 1000), model: reqModel,
        choices: [{index: 0, message: msg, finish_reason: 'tool_calls'}],
        usage: usage || {prompt_tokens: 0, completion_tokens: 0, total_tokens: 0},
        _streamed: emittedAny,
      };
    }

    if (!text.trim() && !reasoning.trim()) {
      const err = new HttpError(502, 'ASB_EMPTY_TURN', turnDone ? 'Dot 本轮未返回正文内容。' : 'Dot 云端流提前断开且未输出内容。');
      err.retryableAccount = true;
      err.streamCommitted = emittedAny;
      throw err;
    }

    const msg = {role: 'assistant', content: text.trim()};
    if (reasoning.trim()) msg.reasoning_content = reasoning.trim();
    return {
      id: `chatcmpl-dot-${crypto.randomBytes(8).toString('hex')}`,
      object: 'chat.completion', created: Math.floor(now() / 1000), model: reqModel,
      choices: [{index: 0, message: msg, finish_reason: 'stop'}],
      usage: usage || {prompt_tokens: 0, completion_tokens: text.length, total_tokens: text.length},
      _streamed: emittedAny,
    };
  }

  async function generateImageWithCreds(creds, body) {
    const prompt = String(body?.prompt || '').trim();
    if (!prompt) throw bad('prompt 不能为空。');
    const payload = {prompt, model: 'gpt-image-2'};
    if (Number.isInteger(body?.n) && body.n >= 1 && body.n <= 4) payload.n = body.n;
    if (typeof body?.size === 'string' && body.size.trim()) payload.size = body.size.trim();
    if (typeof body?.quality === 'string' && ['low', 'medium', 'high', 'auto'].includes(body.quality.toLowerCase())) payload.quality = body.quality.toLowerCase();
    let res;
    try {
      res = await fetchImpl(CODEX_IMAGES_GEN_URL, {
        method: 'POST', headers: asbHeaders(creds), body: JSON.stringify(payload),
        signal: AbortSignal.timeout(180_000),
      });
    } catch (e) {
      const err = new HttpError(502, 'DOT_IMAGE_NET', e?.message || 'Dot 生图连接失败');
      err.retryableAccount = true;
      throw err;
    }
    const text = await res.text().catch(() => '');
    let json = null; try { json = JSON.parse(text); } catch {}
    if (!res.ok) {
      const msg = json?.error?.message || text.slice(0, 200) || `HTTP ${res.status}`;
      const err = new HttpError(res.status === 401 ? 401 : res.status === 429 ? 429 : 502, 'DOT_IMAGE', msg);
      err.retryableAccount = res.status === 401 || res.status === 429 || res.status === 403 || res.status >= 500;
      throw err;
    }
    return json;
  }

  return {listLiveModels, runTurnWithCreds, generateImageWithCreds, findParkedAccountId(messages) {
    pruneParked();
    const list = Array.isArray(messages) ? messages : [];
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]?.role !== 'tool') break;
      const hit = parkedByCallId.get(String(list[i].tool_call_id || '').trim());
      if (hit) return hit.accountRowId;
    }
    return null;
  }};
}
