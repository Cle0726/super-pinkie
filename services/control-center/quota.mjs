// 各平台实时额度查询：对齐 CLIProxyAPI v8 / CPAMC 及各开源插件最新上游接口与请求头。
// 所有令牌由内核 $TOKEN$ 代填或在内存里单次使用，绝不落盘、不进日志、不进返回值。
import {jwtClaims, openaiClaims} from './transfer-formats.mjs';

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const str = value => (typeof value === 'string' && value.trim() ? value.trim() : '');
const num = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) { const n = Number(value.trim()); return Number.isFinite(n) ? n : null; }
  return null;
};
const percent = value => Math.min(100, Math.max(0, Math.round(Number(value) || 0)));
const time = value => {
  if (value == null || value === '') return null;
  if (typeof value === 'number') {
    const ms = value > 1e12 ? value : value * 1000;
    return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
  }
  const raw = String(value).trim();
  if (/^\d+$/.test(raw)) return time(Number(raw));
  const at = Date.parse(raw.replace(/(\.\d{3})\d+/, '$1'));
  return Number.isFinite(at) && at > 0 ? at : null;
};
const parseBody = body => {
  if (isObject(body)) return body;
  if (typeof body !== 'string' || !body.trim()) return null;
  try { const parsed = JSON.parse(body); return isObject(parsed) ? parsed : null; } catch { return null; }
};
export const windowName = seconds => (
  seconds >= 27 * 86400 ? '每月'
    : seconds >= 6 * 86400 ? '每周'
      : seconds >= 86400 ? `${Math.round(seconds / 86400)} 天`
        : `${Math.max(1, Math.round((seconds || 18_000) / 3600))} 小时`
);
const dedupeQuota = list => list.filter((item, i, all) => all.findIndex(other => other.name === item.name) === i);

// 通过内核的 /v0/management/api-call 代理发起上游请求（支持 GET/POST 和 data 请求体）
async function apiCall(core, row, {method = 'GET', url, header, data}, options) {
  const payload = {auth_index: row.auth_index, method, url, header};
  if (data !== undefined) payload.data = typeof data === 'string' ? data : JSON.stringify(data);
  return core('POST', 'api-call', payload, options);
}

// ── 1. Codex (ChatGPT / OpenAI) ──
const CODEX_UA = 'codex-tui/0.149.1 (Mac OS 26.5.2; arm64) iTerm.app/3.6.11 (codex-tui; 0.149.1)';
function codexAccountId(row, file) {
  const fromRow = str(row.id_token?.chatgpt_account_id) || str(row.account_id) || str(row.metadata?.account_id) || str(row.attributes?.account_id)
    || str(openaiClaims(row.id_token)?.chatgpt_account_id);
  if (fromRow || !file) return fromRow;
  return str(file.account_id) || str(openaiClaims(file.id_token)?.chatgpt_account_id) || str(openaiClaims(file.access_token)?.chatgpt_account_id);
}
export async function fetchCodexQuota({core, row, download, now}) {
  let accountId = codexAccountId(row);
  if (!accountId && download) accountId = codexAccountId(row, await download(row.name).catch(() => null));
  const header = {Authorization: 'Bearer $TOKEN$', Accept: 'application/json', 'User-Agent': CODEX_UA, ...(accountId ? {'ChatGPT-Account-Id': accountId} : {})};
  const reply = await apiCall(core, row, {method: 'GET', url: 'https://chatgpt.com/backend-api/wham/usage', header});
  if (reply.status_code === 401 || reply.status_code === 403) return {dead: true, quota: []};
  const body = reply.status_code === 200 ? parseBody(reply.body) : null;
  if (!body) return null;
  const limit = body.rate_limit ?? body.rateLimit ?? {};
  const blocked = limit.limit_reached === true || limit.limitReached === true || limit.allowed === false;
  const toWin = (win, prefix = '', reached = blocked) => {
    if (!isObject(win)) return null;
    const sec = num(win.limit_window_seconds ?? win.limitWindowSeconds);
    const usedRaw = num(win.used_percent ?? win.usedPercent);
    const resetAt = time(win.reset_at ?? win.resetAt) ?? (num(win.reset_after_seconds ?? win.resetAfterSeconds) > 0 ? now + num(win.reset_after_seconds ?? win.resetAfterSeconds) * 1000 : null);
    if (usedRaw === null && !(reached && resetAt)) return null;
    return {name: prefix ? `${prefix} ${windowName(sec)}` : windowName(sec), usedPercent: percent(usedRaw ?? 100), resetsAt: resetAt};
  };
  const quota = [
    toWin(limit.primary_window ?? limit.primaryWindow),
    toWin(limit.secondary_window ?? limit.secondaryWindow),
  ];
  const review = body.code_review_rate_limit ?? body.codeReviewRateLimit;
  if (isObject(review)) {
    const revReached = review.limit_reached === true || review.allowed === false;
    quota.push(toWin(review.primary_window ?? review.primaryWindow, '审查', revReached));
    quota.push(toWin(review.secondary_window ?? review.secondaryWindow, '审查', revReached));
  }
  const extra = body.additional_rate_limits ?? body.additionalRateLimits;
  if (Array.isArray(extra)) {
    for (const item of extra.slice(0, 2)) {
      const info = item?.rate_limit ?? item?.rateLimit;
      const tag = str(item?.limit_name ?? item?.limitName ?? item?.metered_feature).slice(0, 10);
      if (isObject(info) && tag) {
        const hit = info.limit_reached === true || info.allowed === false;
        quota.push(toWin(info.primary_window ?? info.primaryWindow, tag, hit));
      }
    }
  }
  return {plan: str(body.plan_type ?? body.planType) || null, blocked, quota: dedupeQuota(quota.filter(Boolean))};
}

// ── 2. Claude (Anthropic OAuth) ──
const CLAUDE_HEADER = {
  Authorization: 'Bearer $TOKEN$',
  Accept: 'application/json',
  'Content-Type': 'application/json',
  'anthropic-beta': 'oauth-2025-04-20',
  'User-Agent': 'claude-cli/2.1.280 (external, cli)',
};
const CLAUDE_WINDOWS = [
  ['five_hour', '5 小时'],
  ['seven_day', '每周'],
  ['seven_day_opus', 'Opus 周'],
  ['seven_day_sonnet', 'Sonnet 周'],
  ['seven_day_oauth_apps', '应用周'],
  ['seven_day_cowork', '协作周'],
];
function claudePlanOf(profile) {
  if (!isObject(profile)) return null;
  const org = profile.organization ?? {}, acc = profile.account ?? {};
  if (str(org.organization_type).toLowerCase() === 'claude_team' && str(org.subscription_status).toLowerCase() === 'active') return 'Team';
  const tier = str(org.rate_limit_tier ?? org.rateLimitTier).toLowerCase();
  if (tier.endsWith('claude_max_20x')) return 'Max 20x';
  if (tier.endsWith('claude_max_5x')) return 'Max 5x';
  if (acc.has_claude_max === true) return 'Max';
  if (acc.has_claude_pro === true) return 'Pro';
  if (acc.has_claude_max === false && acc.has_claude_pro === false) return 'Free';
  return null;
}
export async function fetchClaudeQuota({core, row}) {
  const [usageReply, profileReply] = await Promise.all([
    apiCall(core, row, {method: 'GET', url: 'https://api.anthropic.com/api/oauth/usage', header: CLAUDE_HEADER}),
    apiCall(core, row, {method: 'GET', url: 'https://api.anthropic.com/api/oauth/profile', header: CLAUDE_HEADER}).catch(() => null),
  ]);
  if (usageReply.status_code === 401 || usageReply.status_code === 403) return {dead: true, quota: []};
  const body = usageReply.status_code === 200 ? parseBody(usageReply.body) : null;
  if (!body) return null;
  const quota = CLAUDE_WINDOWS
    .filter(([key]) => isObject(body[key]) && num(body[key].utilization) !== null)
    .map(([key, name]) => ({name, usedPercent: percent(body[key].utilization), resetsAt: time(body[key].resets_at)}));
  if (Array.isArray(body.limits)) {
    const fable = body.limits.find(item => str(item?.kind).toLowerCase() === 'weekly_scoped' && num(item?.percent) !== null);
    if (fable) quota.push({name: str(fable.scope?.model?.display_name) || '专属周', usedPercent: percent(fable.percent), resetsAt: time(fable.resets_at)});
  }
  const profile = profileReply?.status_code === 200 ? parseBody(profileReply.body) : null;
  return {plan: claudePlanOf(profile), blocked: false, quota: dedupeQuota(quota)};
}

// ── 3. Antigravity & Gemini CLI (Google Cloud Code Partner API) ──
const AG_URLS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuotaSummary',
  'https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
];
const AG_MODELS_URLS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
  'https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
];
const GEMINI_QUOTA_URLS = [
  'https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota',
  'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota',
];
const GEMINI_LOAD_URL = 'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist';
const AG_HEADER = {Authorization: 'Bearer $TOKEN$', 'Content-Type': 'application/json', 'User-Agent': 'antigravity/hub/2.23.0 darwin/arm64'};
const GEMINI_CLI_HEADER = {Authorization: 'Bearer $TOKEN$', 'Content-Type': 'application/json', 'User-Agent': 'GeminiCLI/0.30.0 (darwin; arm64)'};

async function resolveAgProject(row, download) {
  const direct = str(row.project_id ?? row.projectId ?? row.cloudaicompanionProject ?? row.metadata?.project_id ?? row.metadata?.projectId ?? row.attributes?.project_id ?? row.attributes?.gemini_virtual_project);
  if (direct) return direct;
  if (!download) return '';
  const file = await download(row.name).catch(() => null);
  return str(file?.project_id ?? file?.projectId ?? file?.cloudaicompanionProject ?? file?.installed?.project_id ?? file?.web?.project_id);
}
async function loadCodeAssistMeta(core, row, header) {
  const reply = await apiCall(core, row, {
    method: 'POST', url: GEMINI_LOAD_URL, header,
    data: {metadata: {ideType: 'IDE_UNSPECIFIED', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI'}},
  }).catch(() => null);
  if (!reply) return {dead: false, project: '', plan: null};
  if (reply.status_code === 401 || reply.status_code === 403) return {dead: true, project: '', plan: null};
  const body = reply.status_code === 200 ? parseBody(reply.body) : null;
  if (!body) return {dead: false, project: '', plan: null};
  const proj = typeof body.cloudaicompanionProject === 'string' ? body.cloudaicompanionProject
    : str(body.cloudaicompanionProject?.id ?? body.cloudaicompanionProject?.projectId);
  const plan = str(body.currentTier?.name ?? body.paidTier?.name ?? body.currentTier?.id) || null;
  return {dead: false, project: str(proj), plan};
}
function parseGeminiBuckets(body) {
  const list = Array.isArray(body?.buckets) ? body.buckets : [];
  if (!list.length) return [];
  const byFamily = new Map();
  for (const b of list) {
    const rem = num(b?.remainingFraction ?? b?.remaining_fraction);
    if (rem === null) continue;
    const mid = str(b.modelId ?? b.model_id ?? b.displayName ?? b.name);
    const family = /claude/i.test(mid) ? 'Claude'
      : /flash.*lite/i.test(mid) ? 'Lite'
        : /flash/i.test(mid) ? 'Flash'
          : /pro/i.test(mid) ? 'Pro'
            : /gemini/i.test(mid) ? 'Gemini' : mid.slice(0, 8) || '额度';
    const reset = time(b.resetTime ?? b.reset_time);
    const clamped = Math.min(1, Math.max(0, rem));
    const prev = byFamily.get(family);
    if (!prev || clamped < prev.rem) byFamily.set(family, {rem: clamped, reset: reset ?? prev?.reset ?? null});
  }
  return [...byFamily].map(([name, {rem, reset}]) => ({name, usedPercent: percent((1 - rem) * 100), resetsAt: reset}));
}
function parseAgWindowLabel(groupName, bucket) {
  const win = str(bucket.window).toLowerCase();
  const shortGroup = /claude/i.test(groupName) ? 'Claude' : /gemini.*pro/i.test(groupName) ? 'Pro' : /gemini.*flash/i.test(groupName) ? 'Flash' : /gemini/i.test(groupName) ? 'Gemini' : groupName.slice(0, 6);
  const winText = win === '5h' || win === 'five-hour' || win === 'five_hour' ? '5h' : win === 'weekly' || win === 'week' ? '周' : str(bucket.displayName ?? bucket.display_name).slice(0, 4) || win;
  if (!shortGroup || shortGroup.toLowerCase() === winText.toLowerCase()) return winText || '额度';
  return winText ? `${shortGroup} ${winText}` : shortGroup;
}
function parseAgSummary(body) {
  const groups = Array.isArray(body?.groups) ? body.groups : Array.isArray(body?.quotaGroups) ? body.quotaGroups : [];
  if (!groups.length) return [];
  const out = [];
  for (const group of groups) {
    const gName = str(group?.displayName ?? group?.display_name ?? group?.groupName ?? group?.group_name);
    for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
      const rem = num(bucket?.remainingFraction ?? bucket?.remaining_fraction);
      if (rem === null) continue;
      out.push({name: parseAgWindowLabel(gName, bucket), usedPercent: percent((1 - Math.min(1, Math.max(0, rem))) * 100), resetsAt: time(bucket.resetTime ?? bucket.reset_time)});
    }
  }
  return out;
}
function parseAgModels(body) {
  if (!isObject(body?.models)) return [];
  const buckets = new Map();
  for (const [modelId, info] of Object.entries(body.models)) {
    const q = info?.quotaInfo;
    const rem = num(q?.remainingFraction ?? q?.remaining_fraction);
    if (rem === null) continue;
    const family = /claude/i.test(modelId) ? 'Claude' : /flash/i.test(modelId) ? 'Flash' : /gemini/i.test(modelId) ? 'Pro' : '其他';
    const prev = buckets.get(family);
    const reset = time(q?.resetTime ?? q?.reset_time);
    if (!prev || rem < prev.rem) buckets.set(family, {rem, reset});
  }
  return [...buckets].map(([name, {rem, reset}]) => ({name, usedPercent: percent((1 - Math.min(1, Math.max(0, rem))) * 100), resetsAt: reset}));
}
export async function fetchAntigravityQuota({core, row, download}) {
  let project = await resolveAgProject(row, download), plan = null;
  if (!project) {
    const meta = await loadCodeAssistMeta(core, row, AG_HEADER);
    if (meta.dead) return {dead: true, quota: []};
    project = meta.project;
    plan = meta.plan;
  }
  const payload = project ? JSON.stringify({project}) : '{}';
  let saw401 = false, sawOther = false;
  const collected = [];
  for (const url of AG_URLS) {
    const reply = await apiCall(core, row, {method: 'POST', url, header: AG_HEADER, data: payload}).catch(() => null);
    if (!reply) continue;
    if (reply.status_code === 401) { saw401 = true; continue; }
    sawOther = true;
    if (reply.status_code !== 200) continue;
    const body = parseBody(reply.body);
    const items = parseAgSummary(body);
    for (const item of items) if (!collected.some(old => old.name === item.name)) collected.push(item);
    if (collected.some(item => /gemini|pro|flash/i.test(item.name))) break;
  }
  if (!collected.length) {
    for (const url of GEMINI_QUOTA_URLS) {
      const reply = await apiCall(core, row, {method: 'POST', url, header: AG_HEADER, data: payload}).catch(() => null);
      if (!reply) continue;
      if (reply.status_code === 401) { saw401 = true; continue; }
      sawOther = true;
      if (reply.status_code !== 200) continue;
      const items = parseGeminiBuckets(parseBody(reply.body));
      if (items.length) { collected.push(...items); break; }
    }
  }
  if (!collected.length) {
    for (const url of AG_MODELS_URLS) {
      const reply = await apiCall(core, row, {method: 'POST', url, header: AG_HEADER, data: payload}).catch(() => null);
      if (!reply) continue;
      if (reply.status_code === 401) { saw401 = true; continue; }
      sawOther = true;
      if (reply.status_code !== 200) continue;
      const items = parseAgModels(parseBody(reply.body));
      if (items.length) { collected.push(...items); break; }
    }
  }
  if (!collected.length && saw401 && !sawOther) return {dead: true, quota: []};
  if (!collected.length) return null;
  return {plan, blocked: collected.every(item => item.usedPercent >= 100), quota: dedupeQuota(collected).slice(0, 4)};
}

// ── 3b. Gemini CLI (Google Cloud Code Assist OAuth 实时额度) ──
export async function fetchGeminiQuota({core, row, download}) {
  let project = await resolveAgProject(row, download), plan = null;
  if (!project) {
    const meta = await loadCodeAssistMeta(core, row, GEMINI_CLI_HEADER);
    if (meta.dead) return {dead: true, quota: []};
    project = meta.project;
    plan = meta.plan;
  }
  const payload = project ? JSON.stringify({project}) : '{}';
  let saw401 = false, sawOther = false;
  for (const url of [...GEMINI_QUOTA_URLS, ...AG_URLS]) {
    const reply = await apiCall(core, row, {method: 'POST', url, header: GEMINI_CLI_HEADER, data: payload}).catch(() => null);
    if (!reply) continue;
    if (reply.status_code === 401) { saw401 = true; continue; }
    sawOther = true;
    if (reply.status_code !== 200) continue;
    const body = parseBody(reply.body);
    const items = [...parseGeminiBuckets(body), ...parseAgSummary(body)];
    if (items.length) {
      const quota = dedupeQuota(items).slice(0, 4);
      return {plan, blocked: quota.every(item => item.usedPercent >= 100), quota};
    }
  }
  if (saw401 && !sawOther) return {dead: true, quota: []};
  return null;
}

// ── 4. Google AI Ultra ──
export async function fetchGoogleUltraQuota({core, row, download}) {
  const reply = await apiCall(core, row, {
    method: 'GET',
    url: 'https://generativelanguage.googleapis.com/v1alpha:getUsagePerUserQuota',
    header: {Authorization: 'Bearer $TOKEN$', Accept: 'application/json'},
  });
  if (reply.status_code === 401 || reply.status_code === 403) return {dead: true, quota: []};
  const body = reply.status_code === 200 ? parseBody(reply.body) : null;
  if (body) {
    const rem = num(body.remainingPercentage ?? body.remaining_percentage);
    const reset = time(body.resetTime ?? body.reset_time);
    if (rem !== null || reset) {
      return {plan: 'AI Ultra', blocked: rem === 0, quota: [{name: '每月', usedPercent: percent(100 - (rem ?? 0)), resetsAt: reset}]};
    }
  }
  const fallback = await fetchGeminiQuota({core, row, download}).catch(() => null);
  return fallback ? {...fallback, plan: fallback.plan || 'AI Ultra'} : null;
}

// ── 5. Kimi (kimi.com / kimi.ai) ──
const KIMI_UNIT = {SECOND: 1, MINUTE: 60, HOUR: 3600, DAY: 86400, WEEK: 604800};
const kimiSeconds = item => Number(item.window?.duration ?? item.duration) * (KIMI_UNIT[String(item.window?.timeUnit ?? item.timeUnit ?? 'MINUTE').toUpperCase().replace(/^TIME_UNIT_|S$/g, '')] ?? 60);
function fastKimiDomain(row) {
  const hint = `${row.provider ?? ''} ${row.type ?? ''} ${row.name ?? ''} ${row.domain ?? ''} ${row.base_url ?? ''}`;
  if (/kimi-ai|kimi\.ai/i.test(hint)) return 'ai';
  if (/kimi\.com/i.test(hint)) return 'com';
  return null;
}
async function downloadKimiDomain(row, download) {
  const file = await download(row.name).catch(() => null);
  const hint = `${file?.domain ?? ''} ${file?.base_url ?? file?.['base-url'] ?? ''} ${file?.type ?? ''}`;
  return /kimi-ai|kimi\.ai|^ai$/i.test(hint.trim()) ? 'ai' : 'com';
}
export async function fetchKimiQuota({core, row, download, now}) {
  const hinted = fastKimiDomain(row);
  let tld = hinted ?? 'com';
  let reply = await apiCall(core, row, {method: 'GET', url: `https://api.kimi.${tld}/coding/v1/usages`, header: {Authorization: 'Bearer $TOKEN$', Accept: 'application/json'}});
  if (!hinted && (reply.status_code === 401 || reply.status_code === 403 || reply.status_code === 404)) {
    const actual = await downloadKimiDomain(row, download);
    if (actual !== tld) {
      tld = actual;
      reply = await apiCall(core, row, {method: 'GET', url: `https://api.kimi.${tld}/coding/v1/usages`, header: {Authorization: 'Bearer $TOKEN$', Accept: 'application/json'}});
    }
  }
  if (reply.status_code === 401) return {dead: true, quota: []};
  const body = reply.status_code === 200 ? parseBody(reply.body) : null;
  if (!body) return null;
  const rowOf = (name, item) => {
    const limit = num(item?.limit), used = item?.used != null ? num(item.used) : limit !== null && item?.remaining != null ? limit - num(item.remaining) : null;
    const left = num(item?.reset_in ?? item?.resetIn ?? item?.ttl);
    return limit > 0 && used !== null ? {name, usedPercent: percent(used / limit * 100), resetsAt: time(item.reset_at ?? item.resetAt ?? item.reset_time ?? item.resetTime) ?? (left > 0 ? now + left * 1000 : null)} : null;
  };
  const month = body.usages?.limit_month_total, limits = Array.isArray(body.limits) ? body.limits : [];
  const quota = [
    ...limits.map(item => rowOf(windowName(kimiSeconds(item)), item.detail ?? item)),
    rowOf('每周', body.usage),
    month?.used_ratio != null ? rowOf('每月', {used: Number(month.used_ratio) * 100, limit: 100, reset_time: month.reset_time}) : null,
  ].filter(Boolean);
  return {plan: str(body.user_level_name) || null, blocked: false, quota: dedupeQuota(quota)};
}

// ── 6. Grok / xAI ──
const GROK_VERSION = '1.0.70';
const GROK_UA = `grok-pager/${GROK_VERSION} grok-shell/${GROK_VERSION} (macos; aarch64)`;
const cents = value => (value == null ? null : num(isObject(value) ? value.val : value));
export async function fetchXaiQuota({core, row}) {
  const uid = str(row.sub ?? row.subject ?? row.user_id ?? row.metadata?.sub ?? row.attributes?.sub);
  const header = {
    Authorization: 'Bearer $TOKEN$', Accept: '*/*',
    'x-xai-token-auth': 'xai-grok-cli', 'x-grok-client-version': GROK_VERSION, 'user-agent': GROK_UA,
    ...(uid ? {'x-userid': uid} : {}),
  };
  const replies = await Promise.all(['?format=credits', ''].map(query => apiCall(core, row, {method: 'GET', url: `https://cli-chat-proxy.grok.com/v1/billing${query}`, header})));
  if (replies.every(reply => reply.status_code === 401)) return {dead: true, quota: []};
  const parsed = replies.map(reply => (reply.status_code === 200 ? parseBody(reply.body) : null)).filter(Boolean);
  if (!parsed.length) return null;
  const quota = [];
  for (const body of parsed) {
    const c = body.config ?? {}, period = c.currentPeriod ?? c.current_period;
    const used = num(c.creditUsagePercent ?? c.credit_usage_percent), end = c.billingPeriodEnd ?? c.billing_period_end;
    const limit = cents(c.monthlyLimit ?? c.monthly_limit), spent = cents(c.used);
    if (used !== null) quota.push({name: /monthly/i.test(period?.type ?? '') ? '每月' : '每周', usedPercent: percent(used), resetsAt: time(period?.end ?? end)});
    if (limit > 0 && spent !== null) quota.push({name: '每月', usedPercent: percent(spent / limit * 100), resetsAt: time(end)});
  }
  return {plan: null, blocked: false, quota: dedupeQuota(quota)};
}

// ── 7. GitHub Copilot（支持付费版 quota_snapshots + 免费版 limited_user_quotas）──
const COPILOT_WINDOWS = [['premium_interactions', '高级请求'], ['chat', '对话'], ['completions', '补全']];
export async function fetchCopilotQuota({core, row, download}) {
  const file = await download(row.name).catch(() => null);
  const token = str(file?.refresh_token || file?.github_access_token);
  if (!token) return null;
  const reply = await apiCall(core, row, {
    method: 'GET',
    url: 'https://api.github.com/copilot_internal/user',
    header: {Authorization: `token ${token}`, 'User-Agent': 'copilot/1.0.114', Accept: 'application/json'},
  });
  if (reply.status_code === 401) return {dead: true, quota: []};
  const body = reply.status_code === 200 ? parseBody(reply.body) : null;
  if (!body) return null;
  const reset = time(body.quota_reset_date_utc ?? body.quota_reset_date ?? body.limited_user_reset_date);
  const quota = [];
  if (isObject(body.quota_snapshots)) {
    for (const [key, name] of COPILOT_WINDOWS) {
      const item = body.quota_snapshots[key];
      if (!isObject(item) || item.unlimited === true) continue;
      const ent = num(item.entitlement);
      const pctRem = num(item.percent_remaining);
      const rem = num(item.quota_remaining ?? item.remaining);
      if (ent > 0 && pctRem !== null) {
        quota.push({name, usedPercent: percent(100 - pctRem), ...(rem !== null ? {left: Math.round(rem), total: Math.round(ent)} : {}), resetsAt: reset});
      } else if (ent > 0 && rem !== null) {
        quota.push({name, usedPercent: percent((ent - rem) / ent * 100), left: Math.round(rem), total: Math.round(ent), resetsAt: reset});
      }
    }
  }
  // 免费版 Copilot 返回 limited_user_quotas + monthly_quotas
  if (!quota.length && isObject(body.limited_user_quotas) && isObject(body.monthly_quotas)) {
    for (const [key, name] of [['chat', '对话'], ['completions', '补全']]) {
      const left = num(body.limited_user_quotas[key]), total = num(body.monthly_quotas[key]);
      if (total > 0 && left !== null) {
        quota.push({name, usedPercent: percent((total - left) / total * 100), left: Math.round(left), total: Math.round(total), resetsAt: reset});
      }
    }
  }
  return {plan: str(body.copilot_plan) || null, blocked: false, quota: dedupeQuota(quota)};
}

// ── 8. Devin (Codeium SeatManagementService Connect-RPC) ──
export async function fetchDevinQuota({core, row}) {
  const reply = await apiCall(core, row, {
    method: 'POST',
    url: 'https://server.codeium.com/exa.seat_management_pb.SeatManagementService/GetUserStatus',
    header: {'Content-Type': 'application/json', 'Connect-Protocol-Version': '1'},
    data: {metadata: {ideName: 'chisel', ideVersion: '3000.10.21', apiKey: '$TOKEN$', locale: 'en', os: 'darwin', extensionVersion: '3000.10.21', clientName: 'chisel'}},
  });
  if (reply.status_code === 401 || reply.status_code === 403) return {dead: true, quota: []};
  const body = reply.status_code === 200 ? parseBody(reply.body) : null;
  const status = body?.userStatus?.planStatus;
  if (!isObject(status)) return null;
  const quota = [];
  for (const [id, label] of [['daily', '每天'], ['weekly', '每周']]) {
    const rem = num(status[`${id}QuotaRemainingPercent`]);
    const reset = time(status[`${id}QuotaResetAtUnix`]);
    if (rem !== null) quota.push({name: label, usedPercent: percent(100 - rem), resetsAt: reset});
  }
  if (!quota.length) {
    const avail = num(status.availablePromptCredits), total = num(status.monthlyPromptCredits ?? status.planInfo?.monthlyPromptCredits);
    if (total > 0 && avail !== null) quota.push({name: '本月', usedPercent: percent((total - avail) / total * 100), left: Math.round(avail), total: Math.round(total), resetsAt: time(status.nextResetTime ?? status.planEnd)});
  }
  if (!quota.length) return null;
  return {plan: str(status.planInfo?.planName) || null, blocked: false, quota};
}

// ── 9. Meta (Muse Code DCA Token) ──
export async function fetchMetaQuota({core, row, download}) {
  const file = await download(row.name).catch(() => null);
  const dca = [file?.dca_token, file?.access_token, file?.token].map(str).find(v => /^dca:[^\s]+$/.test(v));
  if (!dca) return null;
  const reply = await apiCall(core, row, {
    method: 'POST',
    url: 'https://api.meta.ai/muse-code/key',
    header: {Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${dca}`, 'x-api-version': '1.0.0'},
    data: '{}',
  });
  if (reply.status_code === 401 || reply.status_code === 403) return {dead: true, quota: []};
  const body = reply.status_code === 200 ? parseBody(reply.body) : null;
  if (!body) return null;
  const usage = isObject(body.subs_usage) ? body.subs_usage : {};
  const quota = [];
  if (isObject(usage.window) && num(usage.window.used_percent) !== null) {
    const mins = num(usage.window.window_duration_mins);
    quota.push({name: mins > 0 ? windowName(mins * 60) : '窗口', usedPercent: percent(usage.window.used_percent), resetsAt: time(usage.window.resets_at)});
  }
  if (isObject(usage.weekly) && num(usage.weekly.used_percent) !== null) {
    quota.push({name: '每周', usedPercent: percent(usage.weekly.used_percent), resetsAt: time(usage.weekly.resets_at)});
  }
  const plan = str(body.subs_tier_name || usage.tier) || null;
  if (!quota.length && !plan) return null;
  return {plan, blocked: body.is_subs_active === false, quota};
}

// ── 10. 通用 CLIProxyAPI v8 插件额度（兼容 groups / buckets / windows / usage 多种社区插件格式）──
export function normalizePluginQuotaPayload(payload) {
  if (!isObject(payload)) return null;
  const root = isObject(payload.data) && !Array.isArray(payload.groups) && !Array.isArray(payload.buckets) ? payload.data : payload;
  const quota = [];
  if (Array.isArray(root.groups)) {
    for (const group of root.groups) {
      const gName = str(group?.displayName ?? group?.display_name);
      for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
        const rem = num(bucket?.remainingFraction ?? bucket?.remaining_fraction);
        if (rem === null) continue;
        const win = str(bucket.window || bucket.displayName || bucket.display_name || gName || '额度');
        const label = gName && win && gName !== win && root.groups.length > 1 ? `${gName.slice(0, 6)} ${win}` : win;
        quota.push({name: label.slice(0, 14), usedPercent: percent((1 - Math.min(1, Math.max(0, rem))) * 100), resetsAt: time(bucket.resetTime ?? bucket.reset_time)});
      }
    }
  }
  if (!quota.length && Array.isArray(root.buckets)) {
    for (const b of root.buckets) {
      const label = str(b?.displayName ?? b?.display_name ?? b?.name ?? b?.modelId ?? b?.window) || '额度';
      const remFrac = num(b?.remainingFraction ?? b?.remaining_fraction);
      const usedPct = num(b?.usedPercent ?? b?.used_percent);
      const total = num(b?.limit ?? b?.total), rem = num(b?.remaining ?? b?.left), used = num(b?.used);
      const reset = time(b?.resetTime ?? b?.reset_time ?? b?.resetsAt ?? b?.resets_at);
      if (remFrac !== null) quota.push({name: label.slice(0, 14), usedPercent: percent((1 - Math.min(1, Math.max(0, remFrac))) * 100), resetsAt: reset});
      else if (usedPct !== null) quota.push({name: label.slice(0, 14), usedPercent: percent(usedPct), resetsAt: reset});
      else if (total > 0 && (rem !== null || used !== null)) {
        const left = rem !== null ? Math.max(0, rem) : Math.max(0, total - used);
        quota.push({name: label.slice(0, 14), usedPercent: percent((total - left) / total * 100), left: Math.round(left), total: Math.round(total), resetsAt: reset});
      }
    }
  }
  const winArr = !quota.length ? (Array.isArray(root.windows) ? root.windows : Array.isArray(root.quota) ? root.quota : null) : null;
  if (winArr) {
    for (const w of winArr) {
      const label = str(w?.name ?? w?.label ?? w?.title) || '额度';
      const usedPct = num(w?.usedPercent ?? w?.used_percent);
      const remPct = num(w?.remainingPercent ?? w?.remaining_percent);
      const total = num(w?.total ?? w?.limit), left = num(w?.left ?? w?.remaining), used = num(w?.used);
      const reset = time(w?.resetsAt ?? w?.resets_at ?? w?.resetTime ?? w?.reset_time);
      if (usedPct !== null) quota.push({name: label.slice(0, 14), usedPercent: percent(usedPct), ...(total > 0 && left !== null ? {left: Math.round(left), total: Math.round(total)} : {}), resetsAt: reset});
      else if (remPct !== null) quota.push({name: label.slice(0, 14), usedPercent: percent(100 - remPct), resetsAt: reset});
      else if (total > 0 && (left !== null || used !== null)) {
        const l = left !== null ? Math.max(0, left) : Math.max(0, total - used);
        quota.push({name: label.slice(0, 14), usedPercent: percent((total - l) / total * 100), left: Math.round(l), total: Math.round(total), resetsAt: reset});
      }
    }
  }
  if (!quota.length) {
    const u = isObject(root.usage) ? root.usage : isObject(root.credits) ? root.credits : root;
    const total = num(u.total ?? u.limit ?? u.total_credits ?? u.totalCredits), rem = num(u.remaining ?? u.left ?? u.balance ?? u.credits_remaining), used = num(u.used ?? u.consumed);
    const usedPct = num(u.used_percent ?? u.usedPercent);
    const reset = time(u.resets_at ?? u.resetsAt ?? u.reset_time ?? u.resetTime);
    if (total > 0 && (rem !== null || used !== null)) {
      const l = rem !== null ? Math.max(0, rem) : Math.max(0, total - used);
      quota.push({name: '套餐', usedPercent: percent((total - l) / total * 100), left: Math.round(l), total: Math.round(total), resetsAt: reset});
    } else if (usedPct !== null) {
      quota.push({name: '套餐', usedPercent: percent(usedPct), resetsAt: reset});
    }
  }
  const plan = str(root.subscription?.tierName ?? root.subscription?.plan ?? root.plan ?? root.plan_name ?? root.tier) || null;
  if (!quota.length && !plan) return null;
  return {plan, blocked: quota.length > 0 && quota.every(item => item.usedPercent >= 100), quota: dedupeQuota(quota).slice(0, 4)};
}

export async function fetchGenericPluginQuota({core, row, pluginId}) {
  let payload = null;
  if (pluginId) {
    payload = await core('POST', `plugins/${encodeURIComponent(pluginId)}/quota`, {auth_index: row.auth_index}, {version: 'v8'}).catch(() => null);
  }
  if (!payload) {
    payload = await core('POST', 'quota/fetch', {auth_index: row.auth_index, ...(pluginId ? {plugin_id: pluginId} : {})}).catch(() => null);
  }
  return normalizePluginQuotaPayload(payload);
}

// ── 11. CodeBuddy / WorkBuddy 插件额度（cpa-workbuddy /credits + v8 plugin quota 兜底）──
function parseWorkbuddySnap(snap) {
  if (!isObject(snap)) return null;
  const quota = [];
  const planTotal = num(snap.plan_total), planRemain = num(snap.plan_remain);
  const extraTotal = num(snap.extra_total), extraRemain = num(snap.extra_remain);
  const total = num(snap.total), remain = num(snap.remaining);
  const reset = time(snap.resets_at), expiring = time(snap.expiring_at);
  if (planTotal > 0 && planRemain !== null) {
    quota.push({name: '套餐', usedPercent: percent((planTotal - planRemain) / planTotal * 100), left: Math.round(planRemain), total: Math.round(planTotal), resetsAt: reset});
  }
  if (extraTotal > 0 && extraRemain !== null) {
    quota.push({name: quota.length ? '积分包' : '积分', usedPercent: percent((extraTotal - extraRemain) / extraTotal * 100), left: Math.round(extraRemain), total: Math.round(extraTotal), resetsAt: null, ...(expiring ? {endsAt: expiring} : {})});
  }
  if (!quota.length && total > 0 && remain !== null) {
    quota.push({name: '积分', usedPercent: percent((total - remain) / total * 100), left: Math.round(remain), total: Math.round(total), resetsAt: reset, ...(expiring && !reset ? {endsAt: expiring} : {})});
  }
  if (!quota.length) return null;
  return {plan: str(snap.plan_name) || (snap.scope === 'enterprise' ? '企业版' : null), blocked: quota.every(item => item.usedPercent >= 100), quota};
}
export async function fetchCodebuddyQuota({core, row}) {
  const reply = await core('POST', 'plugins/cpa-workbuddy/credits', {auth_index: row.auth_index}, {timeout: 30_000}).catch(() => null);
  const entry = Array.isArray(reply?.accounts) ? reply.accounts.find(a => a.auth_index === row.auth_index) ?? reply.accounts[0] : null;
  if (entry?.quota) {
    const parsed = parseWorkbuddySnap(entry.quota);
    if (parsed) return parsed;
  }
  return fetchGenericPluginQuota({core, row, pluginId: 'cpa-workbuddy'});
}

// ── 12. Kiro 插件额度（cliproxyapi-kiro-plugin /kiro-usage + 直接 getUsageLimits 兜底）──
function parseKiroUsage(usage) {
  if (!isObject(usage)) return null;
  const reset = time(usage.nextDateReset);
  const list = Array.isArray(usage.usageBreakdownList) ? usage.usageBreakdownList : [];
  const quota = [];
  for (const item of list) {
    const limit = num(item.usageLimitWithPrecision ?? item.usageLimit);
    const used = num(item.currentUsageWithPrecision ?? item.currentUsage);
    const itemReset = time(item.nextDateReset) ?? reset;
    if (limit > 0 && used !== null) {
      const left = Math.max(0, limit - used);
      quota.push({name: str(item.displayName) === 'Credit' || !str(item.displayName) ? '套餐' : str(item.displayName).slice(0, 8), usedPercent: percent(used / limit * 100), left: Math.round(left), total: Math.round(limit), resetsAt: itemReset});
    }
    const trial = item.freeTrialInfo;
    if (isObject(trial) && str(trial.freeTrialStatus).toUpperCase() === 'ACTIVE') {
      const tLimit = num(trial.usageLimitWithPrecision ?? trial.usageLimit);
      const tUsed = num(trial.currentUsageWithPrecision ?? trial.currentUsage);
      if (tLimit > 0 && tUsed !== null) {
        const left = Math.max(0, tLimit - tUsed);
        quota.push({name: '试用', usedPercent: percent(tUsed / tLimit * 100), left: Math.round(left), total: Math.round(tLimit), resetsAt: null, endsAt: time(trial.freeTrialExpiry)});
      }
    }
  }
  if (!quota.length) return null;
  const plan = str(usage.subscriptionInfo?.subscriptionTitle ?? usage.subscriptionInfo?.type) || null;
  return {plan, blocked: quota.every(item => item.usedPercent >= 100), quota: dedupeQuota(quota).slice(0, 4)};
}
export async function fetchKiroQuota({core, row, download}) {
  const reply = await core('GET', `kiro-usage?auth=${encodeURIComponent(row.auth_index)}`, undefined, {timeout: 30_000}).catch(() => null);
  const entry = Array.isArray(reply?.credentials) ? reply.credentials.find(item => item.auth_index === row.auth_index) ?? reply.credentials[0] : null;
  if (entry?.usage) {
    const parsed = parseKiroUsage(entry.usage);
    if (parsed) return parsed;
  }
  if (entry?.error && /\b401\b|\b403\b|expired|unauthori/i.test(entry.error)) return {dead: true, quota: []};
  // 插件路由不可用时，走 api-call 直接查官方 CodeWhisperer getUsageLimits
  const file = await download(row.name).catch(() => null);
  const region = /^[a-z]{2}(-[a-z]+)+-\d$/.test(file?.region ?? '') ? file.region : 'us-east-1';
  const params = new URLSearchParams({isEmailRequired: 'true', origin: 'AI_EDITOR', resourceType: 'AGENTIC_REQUEST'});
  if (str(file?.authMethod).toLowerCase() === 'social' && str(file?.profileArn)) params.set('profileArn', file.profileArn);
  const direct = await apiCall(core, row, {
    method: 'GET',
    url: `https://q.${region}.amazonaws.com/getUsageLimits?${params}`,
    header: {Authorization: 'Bearer $TOKEN$', Accept: 'application/json'},
  }).catch(() => null);
  if (direct?.status_code === 401 || direct?.status_code === 403) return {dead: true, quota: []};
  return direct?.status_code === 200 ? parseKiroUsage(parseBody(direct.body)) : null;
}

// ── 13. Cursor 额度（api2.cursor.sh Connect-RPC GetCurrentPeriodUsage + cursor.com/api/usage 兜底）──
export async function fetchCursorQuota({core, row, download}) {
  const reply = await apiCall(core, row, {
    method: 'POST',
    url: 'https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage',
    header: {Authorization: 'Bearer $TOKEN$', 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', Accept: 'application/json'},
    data: '{}',
  });
  if (reply.status_code === 401 || reply.status_code === 403) return {dead: true, quota: []};
  const body = reply.status_code === 200 ? parseBody(reply.body) : null;
  if (body) {
    const reset = time(body.billingCycleEnd ?? body.billing_cycle_end);
    const planUsage = isObject(body.planUsage) ? body.planUsage : body;
    const quota = [];
    const totalPct = num(planUsage.totalPercentUsed ?? planUsage.total_percent_used);
    const limit = num(planUsage.limit), remain = num(planUsage.remaining), spend = num(planUsage.totalSpend ?? planUsage.total_spend);
    if (totalPct !== null) {
      quota.push({name: '本月', usedPercent: percent(totalPct), ...(limit > 0 && remain !== null ? {left: Math.round(remain), total: Math.round(limit)} : {}), resetsAt: reset});
    } else if (limit > 0 && (remain !== null || spend !== null)) {
      const left = remain !== null ? Math.max(0, remain) : Math.max(0, limit - spend);
      quota.push({name: '本月', usedPercent: percent((limit - left) / limit * 100), left: Math.round(left), total: Math.round(limit), resetsAt: reset});
    }
    const autoPct = num(planUsage.autoPercentUsed ?? planUsage.auto_percent_used);
    const apiPct = num(planUsage.apiPercentUsed ?? planUsage.api_percent_used);
    if (autoPct !== null) quota.push({name: 'Auto', usedPercent: percent(autoPct), resetsAt: reset});
    if (apiPct !== null) quota.push({name: 'API', usedPercent: percent(apiPct), resetsAt: reset});
    if (quota.length) {
      return {plan: str(body.membershipType ?? body.planName) || null, blocked: quota.length === 1 && quota[0].usedPercent >= 100, quota: dedupeQuota(quota).slice(0, 3)};
    }
  }
  // 兜底：查 cursor.com/api/usage（按月快速请求数）
  const file = download ? await download(row.name).catch(() => null) : null;
  const sub = str(file?.account_id ?? jwtClaims(file?.access_token)?.sub);
  const uid = sub.includes('|') ? sub.split('|').pop() : sub;
  if (!uid) return null;
  const webReply = await apiCall(core, row, {
    method: 'GET',
    url: `https://cursor.com/api/usage?user=${encodeURIComponent(uid)}`,
    header: {Authorization: 'Bearer $TOKEN$', Accept: 'application/json'},
  }).catch(() => null);
  const web = webReply?.status_code === 200 ? parseBody(webReply.body) : null;
  const g4 = web?.['gpt-4'];
  const maxReq = num(g4?.maxRequestUsage), usedReq = num(g4?.numRequests);
  if (maxReq > 0 && usedReq !== null) {
    const start = time(web.startOfMonth);
    const reset = start ? start + 30 * 86400_000 : null;
    const left = Math.max(0, Math.round(maxReq - usedReq));
    return {plan: null, blocked: left <= 0, quota: [{name: '快速请求', usedPercent: percent(usedReq / maxReq * 100), left, total: Math.round(maxReq), resetsAt: reset}]};
  }
  return null;
}

// 主分发器：按平台调用对应最新额度引擎，未知但带插件额度标记的走 CPA v8 通用插件额度
export const QUOTA_FETCHERS = {
  codex: fetchCodexQuota,
  claude: fetchClaudeQuota,
  antigravity: fetchAntigravityQuota,
  gemini: fetchGeminiQuota,
  'gemini-cli': fetchGeminiQuota,
  'google-ultra': fetchGoogleUltraQuota,
  kimi: fetchKimiQuota,
  'kimi-ai': fetchKimiQuota,
  xai: fetchXaiQuota,
  copilot: fetchCopilotQuota,
  devin: fetchDevinQuota,
  meta: fetchMetaQuota,
  codebuddy: fetchCodebuddyQuota,
  'codebuddy-ai': fetchCodebuddyQuota,
  kiro: fetchKiroQuota,
  cursor: fetchCursorQuota,
};
