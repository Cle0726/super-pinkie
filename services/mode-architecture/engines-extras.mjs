// Metre external-engine helpers: reasoning options, context window summaries,
// detailed per-window quotas, and T3 attachment uploads.
import path from 'node:path';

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
