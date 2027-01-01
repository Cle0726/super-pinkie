// Metre external-engine helpers: reasoning options, context window summaries,
// detailed per-window quotas, T3 attachment uploads, and bidirectional Metre session handoff.
import fs from 'node:fs';
import path from 'node:path';
import {visibleEngineUserText} from './engine-history.mjs';
import {isInternalMessage, messageText} from './session-titles.mjs';

export const PINKIE_HANDOFF_START = '【碧琪对话接力】';
export const PINKIE_HANDOFF_END = '【碧琪对话接力结束】';
export const ENGINE_HANDOFF_PROVIDER = 'pinkie-engine-handoff';
const REASONING_IDS = new Set(['thought_level', 'reasoningEffort', 'effort', 'variant', 'thinkingLevel']);
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

const noEmail = text => String(text ?? '').replace(EMAIL, '…');
const cleanBrand = text => noEmail(text)
  .replace(/https?:\/\/(?:app\.)?t3\.codes\S*/gi, '')
  .replace(/\bT3 ?Code\b/gi, '引擎服务');

// Pick the primary reasoning/thinking-level descriptor from a T3 model's capabilities.
export function extractReasoning(model) {
  const descriptors = Array.isArray(model?.capabilities?.optionDescriptors) ? model.capabilities.optionDescriptors : [];
  if (!descriptors.length) return null;
  const pick = descriptors.find(d => d?.type === 'select' && d?.role === 'reasoning' && Array.isArray(d.options) && d.options.length)
    || descriptors.find(d => d?.type === 'select' && REASONING_IDS.has(String(d?.id || '')) && Array.isArray(d.options) && d.options.length)
    || descriptors.find(d => d?.type === 'select' && /reason|thought|effort/i.test(`${d?.id || ''} ${d?.label || ''}`) && Array.isArray(d.options) && d.options.length);
  if (!pick) return null;
  const options = pick.options
    .map(opt => ({id: String(opt?.id || '').trim(), label: String(opt?.label || opt?.id || '').trim()}))
    .filter(opt => opt.id);
  if (!options.length) return null;
  const def = pick.options.find(opt => opt?.isDefault === true)?.id ?? pick.currentValue ?? options[0].id;
  const defaultValue = options.some(opt => opt.id === String(def)) ? String(def) : options[0].id;
  return {
    id: String(pick.id),
    label: String(pick.label || '思考等级'),
    defaultValue,
    options,
  };
}

// Sanitize modelSelection.options before saving or sending to T3.
export function cleanModelOptions(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const k = String(key || '').trim();
    if (!k || k.length > 64 || !/^[a-zA-Z0-9_.-]+$/.test(k)) continue;
    if (typeof value === 'string') {
      const v = value.trim();
      if (v && v.length <= 64) out[k] = v;
    } else if (typeof value === 'boolean') {
      out[k] = value;
    }
  }
  return Object.keys(out).length ? out : null;
}

const scopeOfLabel = label => (String(label || '').includes(' · ') ? String(label).split(' · ')[0].replace(/\(shared\)/i, '').trim() : '');

// Detailed quota windows for multi-account comparison UI (keeps legacy `quota` object untouched).
export function quotaDetails(usageLimits) {
  const limits = usageLimits && typeof usageLimits === 'object' ? usageLimits : null;
  if (!limits) return null;
  const rawWindows = Array.isArray(limits.windows) ? limits.windows : Array.isArray(limits.limits) ? limits.limits : [];
  const windows = rawWindows
    .map(item => {
      const used = Number(item?.usedPercent ?? item?.percentUsed);
      if (!Number.isFinite(used)) return null;
      const clamped = Math.max(0, Math.min(100, Math.round(used * 10) / 10));
      const label = cleanBrand(item?.label || item?.id || '').trim();
      return {
        id: String(item?.id || label || 'window'),
        label: label || '额度',
        scope: scopeOfLabel(label),
        usedPercent: clamped,
        remainingPercent: Math.max(0, Math.round((100 - clamped) * 10) / 10),
        resetAt: item?.resetsAt || item?.resetAt || null,
      };
    })
    .filter(Boolean);
  const unavailable = limits.unavailable && typeof limits.unavailable === 'object'
    ? {reason: String(limits.unavailable.reason || ''), message: cleanBrand(limits.unavailable.message || '').trim()}
    : null;
  const checkedAt = limits.checkedAt || null;
  if (!windows.length && !unavailable && !checkedAt) return null;
  return {windows, checkedAt, unavailable};
}

// Extract context window usage and latest turn token breakdown from a T3 thread projection.
export function summarizeContext(projection) {
  const thread = projection?.thread || {};
  const pThreads = Array.isArray(projection?.providerThreads) ? projection.providerThreads : [];
  const activeId = String(thread.activeProviderThreadId || '');
  const activePt = (activeId && pThreads.find(pt => String(pt?.id || '') === activeId && pt?.contextUsage))
    || [...pThreads].reverse().find(pt => pt?.contextUsage && typeof pt.contextUsage === 'object')
    || null;
  const turns = Array.isArray(projection?.providerTurns)
    ? [...projection.providerTurns].sort((a, b) => Number(a?.ordinal || 0) - Number(b?.ordinal || 0))
    : [];
  const lastUsage = [...turns].reverse().find(t => t?.turnTokenUsage && typeof t.turnTokenUsage === 'object')?.turnTokenUsage || null;

  const cu = activePt?.contextUsage && typeof activePt.contextUsage === 'object' ? activePt.contextUsage : null;
  const usedRaw = cu?.usedTokens ?? (lastUsage ? (Number(lastUsage.inputTokens) || 0) + (Number(lastUsage.outputTokens) || 0) : null);
  const usedTokens = usedRaw != null && Number.isFinite(Number(usedRaw)) && Number(usedRaw) >= 0 ? Math.round(Number(usedRaw)) : null;
  if (usedTokens == null) return null;

  const maxRaw = cu?.maxTokens;
  const maxTokens = maxRaw != null && Number.isFinite(Number(maxRaw)) && Number(maxRaw) > 0 ? Math.round(Number(maxRaw)) : null;
  const autoCompactRaw = cu?.autoCompactThreshold;
  const autoCompactThreshold = autoCompactRaw != null && Number.isFinite(Number(autoCompactRaw)) && Number(autoCompactRaw) > 0 ? Math.round(Number(autoCompactRaw)) : null;
  const percent = maxTokens != null ? Math.min(100, Math.round((usedTokens / maxTokens) * 1000) / 10) : null;

  const out = {usedTokens, maxTokens, percent};
  if (autoCompactThreshold != null) out.autoCompactThreshold = autoCompactThreshold;
  if (lastUsage) {
    if (Number.isFinite(Number(lastUsage.inputTokens))) out.inputTokens = Math.round(Number(lastUsage.inputTokens));
    if (Number.isFinite(Number(lastUsage.outputTokens))) out.outputTokens = Math.round(Number(lastUsage.outputTokens));
    if (Number.isFinite(Number(lastUsage.reasoningTokens))) out.reasoningTokens = Math.round(Number(lastUsage.reasoningTokens));
    if (Number.isFinite(Number(lastUsage.cachedInputTokens))) out.cachedInputTokens = Math.round(Number(lastUsage.cachedInputTokens));
  }
  return out;
}

export function sanitizeAttachmentName(name) {
  const base = path.basename(String(name || '').replace(/\\/g, '/')).replace(/[\r\n\0]/g, '').trim();
  return (base || 'file').slice(0, 200);
}

// Normalize user-message attachment descriptors from T3 turn items for display.
export function summarizeItemAttachments(attachments) {
  if (!Array.isArray(attachments) || !attachments.length) return [];
  return attachments
    .filter(a => a && typeof a === 'object')
    .map(a => ({
      id: String(a.id || ''),
      type: a.type === 'image' ? 'image' : 'file',
      name: sanitizeAttachmentName(a.name || a.id || '附件'),
      mimeType: String(a.mimeType || 'application/octet-stream').slice(0, 100),
      sizeBytes: Number.isFinite(Number(a.sizeBytes)) ? Math.max(0, Math.round(Number(a.sizeBytes))) : 0,
    }));
}

// Upload client-provided files (base64 data or dataUrl) to T3's attachment upload endpoint.
export async function uploadAttachmentsToT3(rawList, {call, baseUrl, fetchImpl = globalThis.fetch} = {}) {
  const list = Array.isArray(rawList) ? rawList : [];
  if (!list.length) return [];
  if (list.length > MAX_ATTACHMENTS) throw new Error(`一次最多附 ${MAX_ATTACHMENTS} 个文件`);
  if (!baseUrl) throw new Error('外部引擎地址不可用，无法上传附件');
  const uploaded = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const name = sanitizeAttachmentName(item.name);
    let mimeType = String(item.mimeType || '').trim().toLowerCase().slice(0, 100);
    let b64 = String(item.dataBase64 || '');
    if (!b64 && typeof item.dataUrl === 'string') {
      const match = /^data:([^;,]+)?(?:;base64)?,(.*)$/i.exec(item.dataUrl);
      if (match) {
        if (!mimeType && match[1]) mimeType = match[1].trim().toLowerCase().slice(0, 100);
        b64 = match[2] || '';
      }
    }
    if (!mimeType) mimeType = 'application/octet-stream';
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length) throw new Error(`文件「${name}」是空的，无法发送`);
    if (buf.length > MAX_ATTACHMENT_BYTES) throw new Error(`文件「${name}」超过 25 MB 上限`);
    const type = IMAGE_MIMES.has(mimeType) ? 'image' : 'file';
    const slot = await call('attachments.createUploadUrl', {type, name, mimeType, sizeBytes: buf.length}, {timeout: 30_000});
    const relativeUrl = String(slot?.relativeUrl || '');
    const attachmentId = String(slot?.attachmentId || '');
    if (!relativeUrl.startsWith('/api/attachments/upload/') || !attachmentId) {
      throw new Error(`引擎拒绝为「${name}」分配上传通道`);
    }
    const targetUrl = String(baseUrl).replace(/\/+$/, '') + relativeUrl;
    const res = await fetchImpl(targetUrl, {
      method: 'POST',
      headers: {'Content-Type': mimeType},
      body: buf,
    });
    if (!res.ok) throw new Error(`上传「${name}」失败（HTTP ${res.status}）`);
    uploaded.push({type, id: attachmentId, name, mimeType, sizeBytes: buf.length});
  }
  return uploaded;
}

function parseItemTimestamp(raw, fallback) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && raw) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return fallback;
}

function formatEditBrief(item) {
  const file = String(item?.file || '').trim();
  if (!file) return '';
  if (item.additions != null || item.deletions != null) {
    return `${file} (+${Number(item.additions) || 0}/-${Number(item.deletions) || 0})`;
  }
  return file;
}

// Convert unsynced external-engine summary items into ordered user/assistant messages
// suitable for appending into OpenClaw's native session transcript.
export function extractEngineHandoffMessages(summary, {syncedIds = [], engineLabel = '', now = Date.now} = {}) {
  const items = Array.isArray(summary?.items) ? summary.items : [];
  const seen = new Set(Array.isArray(syncedIds) ? syncedIds.map(String) : []);
  const messages = [];
  const newItemIds = [];
  let cursorTs = Number(now()) || Date.now();
  let replyParts = [];
  let replyIds = [];
  let editNotes = [];
  let editSeen = new Set();
  let replyTs = 0;

  const flushAssistant = () => {
    const body = replyParts.join('\n\n').trim();
    const edits = editNotes.length
      ? `> ${engineLabel || '外部引擎'} 修改了文件：${editNotes.slice(0, 12).join('、')}${editNotes.length > 12 ? ` 等 ${editNotes.length} 个文件` : ''}`
      : '';
    const text = [body, edits].filter(Boolean).join('\n\n').trim();
    if (text) {
      messages.push({role: 'assistant', text, timestamp: replyTs || ++cursorTs, itemIds: [...replyIds]});
      newItemIds.push(...replyIds);
    }
    replyParts = [];
    replyIds = [];
    editNotes = [];
    editSeen = new Set();
    replyTs = 0;
  };

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || `idx:${i}:${item.kind || ''}`);
    if (seen.has(id)) continue;
    const ts = parseItemTimestamp(item.at || item.completedAt || item.startedAt, ++cursorTs);
    if (item.kind === 'you') {
      flushAssistant();
      const baseText = visibleEngineUserText(item.text).trim();
      const attNames = Array.isArray(item.attachments) ? item.attachments.map(a => a?.name).filter(Boolean) : [];
      const text = [baseText, attNames.length ? `[附件：${attNames.join('、')}]` : ''].filter(Boolean).join('\n').trim();
      if (text) {
        messages.push({role: 'user', text, timestamp: ts, itemIds: [id]});
        newItemIds.push(id);
      }
      continue;
    }
    if (item.kind === 'reply') {
      const text = String(item.text || '').trim();
      if (text) {
        replyParts.push(text);
        replyIds.push(id);
        replyTs = ts;
      }
      continue;
    }
    if (item.kind === 'edit') {
      const brief = formatEditBrief(item);
      if (brief && !editSeen.has(brief)) {
        editSeen.add(brief);
        editNotes.push(brief);
      }
      replyIds.push(id);
      if (!replyTs) replyTs = ts;
    }
  }
  flushAssistant();
  return {messages, newItemIds, allSyncedIds: [...seen, ...newItemIds]};
}

function readTranscriptBranchEntries(file, SessionManager) {
  if (!file || !fs.existsSync(file)) return [];
  if (SessionManager?.open) {
    try {
      const sm = SessionManager.open(file);
      if (typeof sm?.getBranch === 'function') return sm.getBranch();
    } catch {}
  }
  try {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

function agentIdOfSessionKey(sessionKey) {
  const match = /^agent:([^:]+):/.exec(String(sessionKey || ''));
  return match ? match[1] : '';
}

// Sync unsynced external-engine conversation turns directly into OpenClaw's native
// session transcript so switching back to Pinkie/Metre keeps full chat history and context.
export async function syncEngineThreadToPinkie({
  sessionKey, summary, pref = {}, sessionAccess = null, engineLabel = '', cwd = '', logger = null, now = Date.now,
} = {}) {
  const existingIds = Array.isArray(pref?.syncedToPinkie) ? pref.syncedToPinkie : [];
  const extracted = extractEngineHandoffMessages(summary, {syncedIds: existingIds, engineLabel, now});
  if (!extracted.messages.length) {
    return {synced: 0, syncedIds: existingIds, leafId: String(pref?.syncedLeafId || ''), fallbackText: ''};
  }
  const fallbackExcerpt = extracted.messages
    .slice(-12)
    .map(m => `${m.role === 'user' ? '用户' : (engineLabel || '外部引擎')}：${m.text.slice(0, 1500)}`)
    .join('\n\n')
    .slice(-12_000);
  if (!sessionAccess) {
    return {synced: 0, syncedIds: existingIds, leafId: String(pref?.syncedLeafId || ''), fallbackText: fallbackExcerpt};
  }
  const agentId = agentIdOfSessionKey(sessionKey);
  let entry = await sessionAccess.entry?.(sessionKey).catch(() => null);
  if (!entry && agentId && typeof sessionAccess.rpc === 'function') {
    await sessionAccess.rpc('sessions.create', {key: sessionKey, agentId}).catch(() => null);
    entry = await sessionAccess.entry?.(sessionKey).catch(() => null);
  }
  if (!entry?.transcript) {
    return {synced: 0, syncedIds: existingIds, leafId: String(pref?.syncedLeafId || ''), fallbackText: fallbackExcerpt};
  }
  const [sessionsSdk, harnessSdk] = await Promise.all([
    sessionAccess.sdk?.('agent-sessions').catch?.(() => null) ?? sessionAccess.sdk?.('agent-sessions'),
    sessionAccess.sdk?.('agent-harness-runtime').catch?.(() => null) ?? sessionAccess.sdk?.('agent-harness-runtime'),
  ]);
  const SessionManager = sessionsSdk?.SessionManager;
  const acquireLock = harnessSdk?.acquireSessionWriteLock;
  if (!SessionManager?.open) {
    return {synced: 0, syncedIds: existingIds, leafId: String(pref?.syncedLeafId || ''), fallbackText: fallbackExcerpt};
  }
  let lock = null;
  if (typeof acquireLock === 'function') {
    try { lock = await acquireLock({sessionFile: entry.transcript, timeoutMs: 2500}); }
    catch (error) {
      logger?.warn?.(`engines handoff lock busy for ${sessionKey}: ${error?.message || error}`);
      return {synced: 0, syncedIds: existingIds, leafId: String(pref?.syncedLeafId || ''), fallbackText: fallbackExcerpt};
    }
  }
  let leafId = String(pref?.syncedLeafId || '');
  try {
    fs.mkdirSync(path.dirname(entry.transcript), {recursive: true});
    const empty = !fs.existsSync(entry.transcript) || fs.statSync(entry.transcript).size === 0;
    if (empty) {
      const header = {
        type: 'session',
        version: 3,
        id: String(entry.sessionId || path.basename(entry.transcript, '.jsonl')),
        timestamp: new Date(now()).toISOString(),
        cwd: cwd || path.dirname(entry.transcript),
      };
      fs.writeFileSync(entry.transcript, JSON.stringify(header) + '\n', {encoding: 'utf8', mode: 0o600});
    }
    const sm = SessionManager.open(entry.transcript);
    leafId = sm.getLeafId?.() || leafId;
    const modelTag = String(summary?.thread?.model || pref?.model || engineLabel || 'external').slice(0, 120);
    for (const msg of extracted.messages) {
      if (msg.role === 'user') {
        leafId = sm.appendMessage({
          role: 'user',
          content: [{type: 'text', text: msg.text}],
          timestamp: msg.timestamp,
          __openclaw: {senderIsOwner: true},
        });
      } else {
        leafId = sm.appendMessage({
          role: 'assistant',
          content: [{type: 'text', text: msg.text}],
          api: 'openai-completions',
          provider: ENGINE_HANDOFF_PROVIDER,
          model: modelTag,
          usage: {
            input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0},
          },
          stopReason: 'stop',
          timestamp: msg.timestamp,
        });
      }
    }
  } finally {
    await lock?.release?.().catch?.(() => {});
  }
  const threadTitle = String(summary?.thread?.title || '').trim();
  const existingLabel = String(entry.label || '').trim();
  if (threadTitle && threadTitle !== 'Metre' && (!existingLabel || /(?:新会话|New session|Untitled)/i.test(existingLabel)) && agentId && typeof sessionAccess.rpc === 'function') {
    await sessionAccess.rpc('sessions.patch', {key: sessionKey, agentId, label: threadTitle.slice(0, 80)}).catch(() => null);
  }
  return {synced: extracted.messages.length, syncedIds: extracted.allSyncedIds, leafId: String(leafId || ''), fallbackText: ''};
}

// Read new native Pinkie turns written after `afterLeafId` so switching back to an
// external engine seamlessly carries Pinkie's conversation forward without duplicating turns.
export async function buildPinkieHandoffPrefix({sessionKey, afterLeafId = '', sessionAccess = null, maxChars = 16_000} = {}) {
  if (!sessionAccess) return {prefix: '', leafId: String(afterLeafId || ''), count: 0};
  const entry = await sessionAccess.entry?.(sessionKey).catch(() => null);
  if (!entry?.transcript || !fs.existsSync(entry.transcript)) {
    return {prefix: '', leafId: String(afterLeafId || ''), count: 0};
  }
  const sessionsSdk = await (sessionAccess.sdk?.('agent-sessions').catch?.(() => null) ?? sessionAccess.sdk?.('agent-sessions'));
  const branch = readTranscriptBranchEntries(entry.transcript, sessionsSdk?.SessionManager);
  if (!branch.length) return {prefix: '', leafId: String(afterLeafId || ''), count: 0};
  const latestLeafId = String(branch.at(-1)?.id || afterLeafId || '');
  let slice = branch;
  if (afterLeafId) {
    const idx = branch.findIndex(row => row?.id === afterLeafId);
    if (idx >= 0) slice = branch.slice(idx + 1);
  }
  const turns = [];
  for (const row of slice) {
    if (row?.type !== 'message' || !row.message) continue;
    const msg = row.message;
    if (!['user', 'assistant'].includes(msg.role)) continue;
    if (msg.provider === ENGINE_HANDOFF_PROVIDER) continue;
    if (isInternalMessage(msg)) continue;
    const raw = messageText(msg).trim();
    if (!raw || /^(?:NO_REPLY|HEARTBEAT_OK)$/u.test(raw)) continue;
    turns.push({role: msg.role, text: raw.slice(0, 3000)});
  }
  if (!turns.length) return {prefix: '', leafId: latestLeafId, count: 0};
  let budget = Math.max(2000, Number(maxChars) || 16_000);
  const kept = [];
  for (const turn of turns.slice(-20).reverse()) {
    const line = `${turn.role === 'user' ? '用户' : '碧琪'}：${turn.text}`;
    if (kept.length && line.length + 2 > budget) break;
    kept.unshift(line.length > budget ? line.slice(0, budget) + '…' : line);
    budget -= Math.min(line.length + 2, budget);
  }
  const prefix = [
    PINKIE_HANDOFF_START,
    '以下是同一会话中，用户在交给你之前与碧琪的对话记录（仅作背景延续，请直接顺着最新消息继续）：',
    '',
    kept.join('\n\n'),
    PINKIE_HANDOFF_END,
  ].join('\n');
  return {prefix, leafId: latestLeafId, count: kept.length};
}

// Compact system hint for Pinkie when resuming a session that previously used an external engine.
export function buildEngineHandoffSystemNote(pref) {
  if (!pref || pref.engine !== 'metre') return '';
  const info = pref.handoffInfo;
  if (!info || typeof info !== 'object') return '';
  const parts = [];
  const label = [info.engineName || info.engine || '外部引擎', info.model ? `（${info.model}）` : ''].join('');
  const where = info.folder ? `，工作目录为 ${info.folder}` : '';
  parts.push(`【外部引擎接力说明】这段会话之前由 ${label} 进行过对话${where}。`);
  if (Array.isArray(info.files) && info.files.length) {
    parts.push(`外部引擎此前改动过的文件：${info.files.slice(0, 12).join('、')}。`);
  }
  if (info.fallbackText) {
    parts.push('以下是此前外部引擎对话摘录（请直接承接继续，不要从头重复）：\n' + info.fallbackText);
  } else {
    parts.push('之前的用户与外部引擎对话已同步到上方聊天历史中，请直接承接上下文与现有文件继续协助用户，不要重新从头开始。');
  }
  return parts.join('\n');
}
