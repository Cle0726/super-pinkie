// 中控台本地假环境：后端是真的（createConsole / createPlatforms，同一张路由表），上游全是假的。
// 只给开发、点验和截图用，没有任何真账号。
//   node tools/control-center/mock.mjs [端口]      打开 http://127.0.0.1:4178/console/
// 账号 admin / pinkie。
// 看各种状态：/__mock?mode=ok|empty|error|slow|coredown ，/__mock?locked=1|0（号池口令对不上） ，/__mock?mail=1|0（发信设置填没填）
// 发信测试：密码里带 wrong 就失败。
import http from 'node:http';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { PLANS, mint, prepare } from '../../services/cloud-link/membership.mjs';
import { mintInvite } from '../../services/cloud-link/signup.mjs';
import { MailError } from '../../services/control-center/mail.mjs';
import { createRelay, USD } from '../../services/control-center/relay.mjs';
import { awsPool, createPools, workbuddyPool } from '../../services/control-center/pools.mjs';
import { withWorkbuddy } from '../../services/control-center/workbuddy-transfer.mjs';
import { createCore, createPlatforms } from '../../services/control-center/platforms.mjs';
import { createConsole } from '../../services/control-center/server.mjs';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { qoderPool } from '../../services/control-center/qoder.mjs';
import { createRelayPlatforms } from '../../services/control-center/relay-platforms.mjs';
import { createFreeRouter } from '../../services/free-router/router.mjs';
import { createFreeRouterClient } from '../../services/control-center/free-router-client.mjs';
import { createDoubaoPool } from '../../services/control-center/doubao.mjs';
import { createMusePool, createDotPool } from '../../services/control-center/muse-dot.mjs';
import { createCuePool, createHarkPool } from '../../services/control-center/cue-hark.mjs';
import { createFlowPool } from '../../services/control-center/flow.mjs';
import { withFlow } from '../../services/control-center/flow-transfer.mjs';

const HOUR = 3600e3, DAY = 24 * HOUR, ADMIN = 'mock-admin-token';
const port = Number(process.argv[2] || 4178);
let mode = 'ok';

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const now = Date.now(), S = Math.floor(now / 1000);
const monday = new Date(now); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
const resetsAt = Math.floor((monday.getTime() + 7 * DAY) / 1000);
const jsonReply = (data, status = 200) => ({ ok: status < 300, status, json: async () => data });
const short = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

// ---------- 假中转站 ----------
const options = new Map();
const mailOptions = [['SMTPServer', 'smtp.qq.com'], ['SMTPPort', '465'], ['SMTPAccount', 'pinkie@example.com'], ['SMTPFrom', 'pinkie@example.com']];
const sendMail = async ({ password }) => { await new Promise((r) => setTimeout(r, 600)); if (password.includes('wrong')) throw new MailError('发信账号或密码不对。很多邮箱要用单独的授权码。'); };
const people = [
  ['ke', '柯'], ['linxiaoyu', '林小雨'], ['chenmo', '陈默'], ['wangzihan', '王子涵'], ['zhaoyiyi', '赵依依'], ['sunkai', '孙凯'], ['zhouyu', '周瑜'],
  ['wuting', '吴婷'], ['zhengshuang', '郑爽朗'], ['liubei', '刘备'], ['amber', 'Amber'], ['xiaomei', '小美'], ['dawei', '大伟'], ['ouyang-nana', '欧阳娜娜'],
  ['bartholomew.f', 'Bartholomew Featherstonehaugh-Winterbott'], ['huangjie', '黄杰'], ['gaoyuan', '高原'], ['maxiaotiao', '马小跳'],
  ['xuqing', '许晴'], ['hejiong', '何炅'], ['guoqilin', '郭麒麟'], ['luhan', '鹿晗'], ['deng', '邓超'], ['yangmi', '杨幂'], ['intern-2026-winter', '寒假实习生（剪辑组二号机位）'],
  ['fanfan', '范范'], ['tangyuan', '汤圆'], ['jiaozi', '饺子'], ['momo', 'momo'], ['niannian', '年年'], ['beibei', '贝贝'], ['qiqi', '琪琪'], ['shanshan', '珊珊'],
  ['kaixin', '开心'], ['leilei', '磊磊'], ['yuanyuan', '圆圆'], ['newbie01', '新同事'], ['newbie02', '待开通'],
];
const users = [{ id: 1, username: 'admin', display_name: '柯', role: 100, status: 1, group: 'default', quota: 0 }];
const titles = PLANS.flatMap((p) => (p.id === 'free' ? [p.title] : [p.title, `${p.title}-long`]));
const planRows = titles.map((title, i) => ({ id: i + 1, title, total_amount: PLANS.find((p) => title.startsWith(p.title)).weekly * USD }));
const subs = [];
people.forEach(([username, display_name], i) => {
  const plan = i >= 36 ? null : i === 0 ? PLANS[3] : pick([PLANS[0], PLANS[0], PLANS[1], PLANS[1], PLANS[1], PLANS[2], PLANS[2], PLANS[3]]);
  const id = 100 + i;
  users.push({ id, username, display_name, role: 1, status: 1, group: [12, 27].includes(i) ? 'paused' : plan?.id ?? 'default', quota: 0, request_count: plan ? Math.round(rnd() * 900) : 0, last_login_at: i >= 36 ? 0 : S - Math.floor(i < 6 ? i * 660 : rnd() * 20 * 86400) });
  if (!plan) return;
  const pct = [3, 14].includes(i) ? 100 : [5, 8].includes(i) ? 87 : Math.round(Math.pow(rnd(), 1.3) * 95);
  const long = plan.id === 'free' || i % 4 === 0;
  const days = long ? 3650 : [2, 9, 21].includes(i) ? (i % 5) + 1 : 8 + (i % 22);
  subs.push({ id: subs.length + 1, user_id: id, plan_id: titles.indexOf(long && plan.id !== 'free' ? `${plan.title}-long` : plan.title) + 1, status: 'active', amount_total: plan.weekly * USD, amount_used: Math.round(plan.weekly * USD * pct / 100), end_time: S + days * 86400, next_reset_time: resetsAt });
});

const relayChannels = [
  [1, 'GPT 号池', 'pro,max,dev', 'gpt-6.3-astra,gpt-6.2-sol', 1, 1840, 0, 118.4],
  [2, 'AWS Smart', 'max,dev', 'aws-smart', 1, 920, 1, 232.9],
  [3, 'WorkBuddy 国际', 'plus,pro,max,dev', 'glm-5.3,kimi-k3,deepseek-v4-pro', 1, 610, 0, 41.2],
  [4, '免费线路', 'free,plus,pro,max,dev', 'hy4-flash,deepseek-v4.1-flash', 1, 3900, 2, 3.7],
  [5, '备用 Gemini 线路（只在 GPT 号池全部冷却时打开）', 'pro,max,dev', 'gemini-4-neon', 2, 0, null, 0],
].map(([id, name, group, models, status, response_time, h, used]) => ({ id, name, group, models, status, response_time, test_time: h === null ? 0 : S - h * 3600 - 240, used_quota: Math.round(used * USD), key: 'mock', type: 1, priority: id === 1 ? 10 : 0, weight: 10 }));
const PRICED = Object.fromEntries(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'glm-5.3', 'kimi-k3', 'deepseek-v4-pro', 'deepseek-v4.1-flash', 'hy4-flash', 'aws-smart', 'gemini-4-neon', 'claude-sonnet-5-6', 'claude-opus-5-6', 'qwen4-max'].map((m) => [m, 1]));

const MODELS = [['deepseek-v4.1-flash', 214, 0.9], ['gpt-6.3-astra', 38, 3.1], ['gpt-6.2-sol', 27, 2.2], ['hy4-flash', 190, 0.1], ['kimi-k3', 14, 0.4], ['aws-smart', 4, 1.2]];
const dataRows = users.filter((u) => u.role === 1 && u.group !== 'default').flatMap((u) => Array.from({ length: 30 }, (_, day) => {
  if (rnd() < 0.55) return null;
  const [model_name, count, usd] = pick(MODELS);
  return { user_id: u.id, model_name, created_at: S - day * 86400 - 600, count: Math.ceil(rnd() * count / 4), token_used: Math.round(rnd() * 400000), quota: Math.round(rnd() * usd * USD) };
}).filter(Boolean));
const failures = ['upstream timeout', 'status 429 usage_limit_reached', 'cooling down 429'];
const logRows = Array.from({ length: 160 }, (_, i) => {
  const ok = rnd() > 0.08;
  return { id: 1000 - i, created_at: S - i * 420 - Math.floor(rnd() * 60), type: ok ? 2 : 5, username: pick(people.slice(0, 30))[0], model_name: pick(MODELS)[0], prompt_tokens: Math.round(800 + rnd() * 90000), completion_tokens: ok ? Math.round(rnd() * 6000) : 0, quota: ok ? Math.round(rnd() * 0.4 * USD) : 0, use_time: Math.round(1 + rnd() * 40), content: ok ? '' : pick(failures) };
});

// 中转站里能调的那些选项
const knobOptions = new Map(Object.entries({
  RetryTimes: '10', AutomaticDisableChannelEnabled: 'false', AutomaticDisableStatusCodes: '401', ChannelDisableThreshold: '5', AutomaticEnableChannelEnabled: 'false',
  ModelRequestRateLimitEnabled: 'false', ModelRequestRateLimitDurationMinutes: '1', ModelRequestRateLimitCount: '0', ModelRequestRateLimitSuccessCount: '1000', ModelRequestRateLimitGroup: '{"free":[20,10]}',
  'monitor_setting.auto_test_channel_enabled': 'false', 'monitor_setting.auto_test_channel_minutes': '10', 'channel_affinity_setting.enabled': 'true', 'channel_affinity_setting.default_ttl_seconds': '3600',
  ModelRatio: JSON.stringify({ ...PRICED, 'gpt-6.3-astra': 2.5, 'gpt-6.2-sol': 1, 'kimi-k3': 0.5 }), CompletionRatio: JSON.stringify({ 'kimi-k3': 4, 'glm-5.3': 4 }),
  CompletionRatioMeta: JSON.stringify({ 'gpt-6.3-astra': { ratio: 4, locked: true } }), 'billing_setting.billing_mode': JSON.stringify({ 'deepseek-v4.1-flash': 'tiered_expr' }), ModelPrice: '{}',
}));
const knobs = { 'request-retry': 0, 'max-retry-credentials': 0, 'max-retry-interval': 30, 'quota-exceeded/switch-project': true, 'quota-exceeded/switch-preview-model': false };

async function relayFetch(target, init) {
  const url = new URL(target), at = `${init.method} ${url.pathname}`, q = url.searchParams, body = init.body ? JSON.parse(init.body) : null;
  const reply = (data, ok = true, message = '') => ({ ok: true, status: 200, text: async () => JSON.stringify({ success: ok, data, message }) });
  if (at === 'POST /api/user/login') { const user = users.find((u) => u.username === body.username); return user && body.password === 'pinkie' ? reply({ user }) : reply(null, false); }
  const paged = (rows) => { const size = Number(q.get('page_size')), p = Number(q.get('p')); return reply({ total: rows.length, items: rows.slice((p - 1) * size, p * size) }); };
  const empty = mode === 'empty';
  let m;
  if (at === 'GET /api/user/') return paged(empty ? users.slice(0, 1) : users);
  if (at === 'POST /api/user/') { users.push({ id: 200 + users.length, status: 1, group: 'default', quota: 0, request_count: 0, ...body }); return reply(null); }
  if (at === 'PUT /api/user/') { Object.assign(users.find((u) => u.id === body.id), body); return reply(null); }
  if ((m = /^GET \/api\/user\/(\d+)$/.exec(at))) { const user = users.find((u) => u.id === +m[1]); return user ? reply(user) : reply(null, false); }
  if (at === 'GET /api/subscription/admin/plans') return reply(planRows.map((plan) => ({ plan: { ...plan } })));
  if ((m = /^PUT \/api\/subscription\/admin\/plans\/(\d+)$/.exec(at))) { Object.assign(planRows[m[1] - 1], body.plan); return reply(null); }
  if ((m = /^(\w+) \/api\/subscription\/admin\/users\/(\d+)\/subscriptions$/.exec(at))) {
    if (m[1] === 'GET') return reply(subs.filter((s) => s.user_id === +m[2]).map((subscription) => ({ subscription })));
    const title = titles[body.plan_id - 1], plan = PLANS.find((p) => title.startsWith(p.title));
    subs.push({ id: subs.length + 1, user_id: +m[2], plan_id: body.plan_id, status: 'active', amount_total: planRows[body.plan_id - 1].total_amount, amount_used: 0, end_time: S + (title.endsWith('-long') || plan.id === 'free' ? 3650 : 30) * 86400, next_reset_time: resetsAt });
    return reply(null);
  }
  if ((m = /^POST \/api\/subscription\/admin\/user_subscriptions\/(\d+)\/invalidate$/.exec(at))) { subs[m[1] - 1].status = 'cancelled'; return reply(null); }
  if ((m = /^POST \/api\/subscription\/admin\/users\/(\d+)\/subscriptions\/reset$/.exec(at))) { for (const s of subs) if (s.user_id === +m[1] && s.plan_id === body.plan_id) s.amount_used = 0; return reply(null); }
  if (at === 'GET /api/data/') return reply(empty ? [] : dataRows.filter((r) => r.created_at >= Number(q.get('start_timestamp'))));
  if (at === 'GET /api/channel/') return paged(empty ? [] : relayChannels);
  if (at === 'PUT /api/channel/') { if ('status' in body) return reply(null, false, 'Invalid parameters'); Object.assign(relayChannels.find((c) => c.id === body.id), body); return reply(null); }
  if ((m = /^POST \/api\/channel\/(\d+)\/status$/.exec(at))) { relayChannels.find((c) => c.id === +m[1]).status = body.status; return reply(true); }
  if (at === 'POST /api/channel/') { relayChannels.push({ id: relayChannels.length + 1, response_time: 0, test_time: 0, used_quota: 0, ...body.channel }); return reply(null); }
  if (at === 'GET /api/option/') return reply([...knobOptions, ...options].map(([key, value]) => ({ key, value })));
  if (at === 'PUT /api/option/') { (knobOptions.has(body.key) ? knobOptions : options).set(body.key, body.value); return reply(null); }
  if ((m = /^GET \/api\/channel\/test\/(\d+)$/.exec(at))) { await new Promise((r) => setTimeout(r, 300 + rnd() * 900)); return +m[1] === 5 ? reply(null, false, 'do request failed: connection refused') : reply(null); }
  if (at === 'GET /api/log/') return paged(empty ? [] : q.get('username') ? logRows.filter((r) => r.username === q.get('username')) : logRows);
  return { ok: false, status: 404, text: async () => '{}' };
}

// ---------- 假平台内核 ----------
const HEADS = ['lin', 'wan', 'che', 'zha', 'sun', 'zho', 'wux', 'zhe', 'liu', 'amb', 'mei', 'huo', 'gao', 'max', 'xuq', 'hej', 'guo', 'den', 'yan', 'fan', 'tan', 'jia', 'mom', 'nia', 'bei', 'qiq', 'sha', 'kai', 'lei', 'yua'];
function crowd(type, n, { bad = 0.04, cold = 0.12, off = 0.05, groups = [], tags = [] } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const r = rnd();
    const state = r < bad ? 'expired' : r < bad + cold ? 'cooling' : r < bad + cold + off ? 'off' : 'ready';
    return {
      name: `${type}-${i + 1}.json`, provider: type, auth_index: `${type}-${i + 1}`, email: `${HEADS[(i * 7 + type.length) % HEADS.length]}${String(i + 1).padStart(3, '0')}@example.com`,
      state, group: groups.length ? pick(groups) : '', tags: tags.length && rnd() < 0.3 ? [pick(tags)] : [],
      disabled: state === 'off', priority: pick([0, 0, 0, 10, 20]), note: rnd() < 0.06 ? pick(['剪辑组在用', '1 月到期', '别删']) : '',
      success: Math.round(rnd() * 4000), failed: Math.round(rnd() * 60), created_at: new Date(now - rnd() * 90 * DAY).toISOString(),
      requires_sign_in: state === 'expired', status_message: state === 'cooling' ? '429 rate limit' : '',
      next_retry_after: state === 'cooling' ? new Date(now + (0.2 + rnd() * 4) * HOUR).toISOString() : null,
      used: state === 'cooling' ? 100 : Math.round(rnd() * 72), week: Math.round(rnd() * 90), hours: 0.3 + rnd() * 4.5, days: 0.2 + rnd() * 6,
    };
  });
}
let rows = [
  ...crowd('codex', 42, { groups: ['主力', '备用'], tags: ['剪辑组', '寒假班'] }),
  ...crowd('claude', 9, { bad: 0, cold: 0.3 }),
  ...crowd('antigravity', 14, { bad: 0.2 }),
  ...crowd('gemini', 318, { bad: 0.02, groups: ['国内', '国际'], tags: ['试用'] }),
  ...crowd('xai', 19), ...crowd('kimi', 5, { bad: 0, cold: 1 }), ...crowd('meta', 3, { bad: 1 }), ...crowd('devin', 4),
];
const catalog = {
  codex: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-sol-preview', 'gpt-6.1-terra', 'gpt-6-luna'], claude: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
  gemini: ['gemini-4-neon', 'gemini-3.5-flash'], antigravity: ['gemini-4-neon'], xai: ['grok-5'], kimi: ['kimi-k3'], meta: ['llama-5'], devin: ['devin-2'],
};
const made = { 'claude-api-key': [{ 'api-key': 'mock-a' }, { 'api-key': 'mock-b' }], 'gemini-api-key': [], 'codex-api-key': [], 'xai-api-key': [], 'vertex-api-key': [] };
let compat = [
  { name: '某某中转（自定义兼容接口）', 'base-url': 'https://relay.example.com/v1', 'api-key-entries': [{ 'api-key': 'mock-1' }, { 'api-key': 'mock-2' }], models: [{ name: 'qwen4-max', alias: 'qwen4-max' }, { name: 'qwen4-coder-next', alias: 'qwen-coder' }] },
];
let mockPlugins = [
  { id: 'cpa-deepseek', name: 'DeepSeek 官方插件', description: '通过 DeepSeek 账号体系接入深度求索模型', version: '1.2.0', providers: ['deepseek'], oauth_providers: ['deepseek'], license: 'MIT', repository: 'https://github.com/router-for-me/CLIProxyAPI-Plugins-Store', installed: false, registered: true, enabled: true, effective_enabled: true },
  { id: 'cpa-qwen', name: 'Qwen Code 插件', description: '接入阿里通义千问 Qwen Code 账号池与免费额度', version: '1.5.1', providers: ['qwen'], oauth_providers: ['qwen'], license: 'MIT', repository: 'https://github.com/router-for-me/CLIProxyAPI-Plugins-Store', installed: false, registered: true, enabled: true, effective_enabled: true },
  { id: 'cpa-iflow', name: 'iFlow 心流插件', description: '心流开放平台免费额度号池插件', version: '1.0.4', providers: ['iflow'], oauth_providers: ['iflow'], license: 'MIT', repository: 'https://github.com/router-for-me/CLIProxyAPI-Plugins-Store', installed: false, registered: true, enabled: true, effective_enabled: true },
];
let strategy = 'round-robin';
const aliasTable = { codex: [{ name: 'gpt-6-luna', alias: 'gpt-6-mini', fork: true }] };
const logins = new Map();
let loginSeq = 0;
const LOGIN_URLS = { 'codex-auth-url': 'web', 'anthropic-auth-url': 'web', 'antigravity-auth-url': 'web', 'google-ultra-auth-url': 'web', 'devin-auth-url': 'web', 'xai-auth-url': 'device', 'kimi-auth-url': 'device', 'kimi-ai-auth-url': 'device', 'meta-auth-url': 'device' };

async function coreFetch(target, init) {
  if (mode === 'coredown') throw new Error('down');
  const url = new URL(target), at = `${init.method} ${url.pathname.replace('/v0/management/', '').replace('/v8/management/', 'v8:')}`, q = url.searchParams;
  const body = init.body ? JSON.parse(init.body) : null;
  const row = rows.find((r) => r.name === (body?.name ?? q.get('name')));
  if (at === 'GET auth-files') return jsonReply({ files: mode === 'empty' ? [] : rows });
  if (at === 'POST api-call') {
    const who = rows.find((r) => r.auth_index === body.auth_index);
    if (!who || who.state === 'expired') return jsonReply({ status_code: 401, body: '{}' });
    const soon = Math.floor((now + who.hours * HOUR) / 1000), later = Math.floor((now + who.days * DAY) / 1000);
    const out = who.provider === 'kimi' ? { usage: { used: String(who.week), limit: '100', resetTime: new Date(later * 1000).toISOString() }, limits: [{ window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' }, detail: { used: String(who.used), limit: '100', resetTime: new Date(soon * 1000).toISOString() } }] }
      : who.provider === 'xai' ? { config: body.url.includes('credits') ? { currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', end: new Date(later * 1000).toISOString() }, creditUsagePercent: who.week } : { monthlyLimit: { val: 0 }, used: { val: 0 } } }
      : who.provider === 'gemini' ? (body.url.includes('loadCodeAssist')
        ? { cloudaicompanionProject: 'mock-gemini-proj', currentTier: { name: 'Google AI Pro' } }
        : { buckets: [{ modelId: 'gemini-2.5-pro', remainingFraction: Math.max(0, (100 - who.used) / 100), resetTime: new Date(soon * 1000).toISOString() }, { modelId: 'gemini-2.5-flash', remainingFraction: Math.max(0, (100 - who.week) / 100), resetTime: new Date(later * 1000).toISOString() }] })
      : who.provider === 'google-ultra' ? { remainingPercentage: Math.max(0, 100 - who.week), resetTime: new Date(later * 1000).toISOString() }
      : who.provider === 'antigravity' ? (body.url.includes('loadCodeAssist')
        ? { cloudaicompanionProject: 'mock-ag-proj', currentTier: { name: 'Ultra' } }
        : { groups: [{ displayName: 'Gemini Pro', buckets: [{ window: '5h', remainingFraction: Math.max(0, (100 - who.used) / 100), resetTime: new Date(soon * 1000).toISOString() }] }, { displayName: 'Claude', buckets: [{ window: 'weekly', remainingFraction: Math.max(0, (100 - who.week) / 100), resetTime: new Date(later * 1000).toISOString() }] }] })
      : who.provider === 'devin' ? { userStatus: { planStatus: { planInfo: { planName: 'Pro' }, dailyQuotaRemainingPercent: 100 - who.used, dailyQuotaResetAtUnix: soon, weeklyQuotaRemainingPercent: 100 - who.week, weeklyQuotaResetAtUnix: later } } }
      : who.provider === 'meta' ? { is_subs_active: true, subs_tier_name: 'Meta Pro', subs_usage: { window: { used_percent: who.used, window_duration_mins: 300, resets_at: new Date(soon * 1000).toISOString() }, weekly: { used_percent: who.week, resets_at: new Date(later * 1000).toISOString() } } }
      : who.provider === 'claude'
      ? { five_hour: { utilization: who.used, resets_at: new Date(soon * 1000).toISOString() }, seven_day: { utilization: who.week, resets_at: new Date(later * 1000).toISOString() } }
      : { plan_type: who.priority ? 'pro' : 'plus', rate_limit: { primary_window: { used_percent: who.used, limit_window_seconds: 18000, reset_at: soon }, secondary_window: { used_percent: who.week, limit_window_seconds: 604800, reset_at: later } } };
    return jsonReply({ status_code: 200, body: JSON.stringify(out) });
  }
  if (at === 'PATCH auth-files/status') { row.disabled = body.disabled; return jsonReply({}); }
  if (at === 'PATCH auth-files/fields') { const { name: _, ...fields } = body; Object.assign(row, fields); return jsonReply({}); }
  if (at === 'POST auth-files/refresh') return row.state === 'expired' ? jsonReply({ error: 'invalid_grant' }, 500) : jsonReply({});
  if (at === 'DELETE auth-files') { rows = rows.filter((r) => r !== row); return jsonReply({}); }
  if (at === 'GET auth-files/download') return jsonReply({ type: row.provider, email: row.email, access_token: 'mock-access', refresh_token: 'mock-refresh', ...(row.provider === 'meta' ? { dca_token: 'dca:mock-token' } : {}) });
  if (at === 'POST auth-files') { const name = q.get('name'); rows.push({ name, provider: body.type, auth_index: name, email: body.email, disabled: false, state: 'ready', used: 3, week: 8, hours: 3, days: 5 }); return jsonReply({}); }
  if (at === 'GET auth-files/models') return jsonReply({ models: (catalog[row?.provider] ?? []).map((id) => ({ id })) });
  if (at === 'GET openai-compatibility') return jsonReply({ 'openai-compatibility': mode === 'empty' ? [] : compat });
  if (at === 'PUT openai-compatibility') { compat = body; return jsonReply({}); }
  if (at === 'DELETE openai-compatibility') { compat = compat.filter((c) => c.name !== q.get('name')); return jsonReply({}); }
  const table = /^(GET|PUT) ((?:claude|gemini|codex|xai|vertex)-api-key)$/.exec(at);
  if (table?.[1] === 'GET') return jsonReply({ [table[2]]: mode === 'empty' ? [] : made[table[2]] });
  if (table) { made[table[2]] = body; return jsonReply({}); }
  const maker = /^GET model-definitions\/(\w+)$/.exec(at)?.[1];
  if (maker) return jsonReply({ channel: maker, models: (catalog[maker] ?? []).map((id) => ({ id })) });
  const knob = /^(GET|PUT) (.+)$/.exec(at);
  if (knob && knob[2] in knobs) { if (knob[1] === 'PUT') { knobs[knob[2]] = body.value; return jsonReply({}); } return jsonReply({ [knob[2].split('/').pop()]: knobs[knob[2]] }); }
  if (at === 'GET v8:plugins') return jsonReply({ plugins: mockPlugins.filter((p) => p.installed) });
  if (at === 'GET v8:plugins/store') return jsonReply({ plugins_enabled: true, plugins: mockPlugins });
  const installMatch = /^POST v8:plugins\/store\/([^/]+)\/install$/.exec(at);
  if (installMatch) { const pid = decodeURIComponent(installMatch[1]); const found = mockPlugins.find((p) => p.id === pid); if (found) found.installed = true; return jsonReply({ status: 'ok', id: pid, version: found?.version || '1.0.0' }); }
  if (at.startsWith('DELETE v8:plugins/')) { const pid = decodeURIComponent(at.slice('DELETE v8:plugins/'.length)); const found = mockPlugins.find((p) => p.id === pid); if (found) found.installed = false; return jsonReply({ status: 'ok' }); }
  if (at === 'GET v8:oauth/auth-url' || at === 'POST v8:oauth/auth-url') {
    const prov = body?.provider || q.get('provider') || 'copilot';
    const state = `state-${++loginSeq}`, device = ['copilot', 'xai', 'kimi', 'kimi-ai', 'meta'].includes(prov);
    logins.set(state, { device, at: Date.now(), back: false });
    return jsonReply({ url: `https://auth.example.com/${prov}?state=${state}`, state, ...(device ? { user_code: 'PINK-7Q2M', flow: 'device' } : { flow: 'browser' }) });
  }
  if (at === 'POST v8:oauth/callback') { if (logins.has(body.state)) logins.get(body.state).back = true; return jsonReply({ status: 'ok' }); }
  if (at === 'GET v8:oauth/status') { const login = logins.get(q.get('state')); return jsonReply({ status: login && (login.back || (login.device && Date.now() - login.at > 8000)) ? 'ok' : 'wait' }); }
  if (at === 'DELETE oauth-session' || at === 'DELETE v8:oauth/session') { logins.delete(q.get('state')); return jsonReply({ status: 'ok' }); }
  if (at === 'GET routing/strategy') return jsonReply({ strategy });
  if (at === 'PUT routing/strategy') { strategy = body.value; return jsonReply({}); }
  if (at === 'GET oauth-model-alias') return jsonReply({ 'oauth-model-alias': aliasTable });
  if (at === 'PATCH oauth-model-alias') { aliasTable[body.channel] = body.aliases; return jsonReply({}); }
  if (at === 'DELETE oauth-model-alias') { delete aliasTable[q.get('channel')]; return jsonReply({}); }
  const auth = /^GET ([a-z]+-auth-url)$/.exec(at)?.[1];
  if (auth && LOGIN_URLS[auth]) {
    const state = `state-${++loginSeq}`, device = LOGIN_URLS[auth] === 'device';
    logins.set(state, { device, at: Date.now(), back: false });
    return jsonReply({ url: `https://auth.example.com/${auth}?state=${state}`, state, ...(device ? { user_code: 'PINK-7Q2M' } : {}) });
  }
  if (at === 'POST oauth-callback') { logins.get(body.state).back = true; return jsonReply({ status: 'ok' }); }
  if (at === 'GET get-auth-status') {
    const login = logins.get(q.get('state'));
    return jsonReply({ status: login && (login.back || (login.device && Date.now() - login.at > 8000)) ? 'ok' : 'wait' });
  }
  if (at === 'GET api-keys') return jsonReply({ 'api-keys': ['mock-gate-key'] });
  return jsonReply({}, 404);
}

// ---------- 假 WorkBuddy 号池 ----------
let panel = 'none', hubSecret = 'panel'; // 号池口令对不上时整个号池显示报错
const cst = (seconds) => new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
// 大多数号有按周期重置的套餐，有的另有积分包，有的号池没给明细
function buddyCredits(i, used) {
  const packages = i % 9 === 7 ? [] : [{ size: 100, remain: 100 - used, cycleEnd: cst(S + 3600 * (5 + i * 7)) },
    ...(i % 5 === 1 ? [{ size: 500, remain: i === 4 ? 0 : 320, cycleEnd: null, endsAt: cst(S + 86400 * 12) }] : [])];
  return { used, size: 100, remain: 100 - used, packages, updated_at: S - Math.floor(rnd() * 1500) };
}
const buddies = Array.from({ length: 36 }, (_, i) => ({
  uid: `wb-${i + 1}`, nickname: `${13800000000 + i * 371234}`, realm: i < 12 ? 'cn' : 'intl', enabled: i !== 17, inCooldown: i % 7 === 3, cooldownFor: i % 7 === 3 ? Math.round(rnd() * 9000) : 0,
  lastError: i % 7 === 3 ? '429 rate limit' : '', expiresAt: i === 29 ? S - 100 : S + 86400 * 20, hasRefreshToken: i !== 29,
  credits: buddyCredits(i, i === 4 ? 100 : i % 11 === 5 ? 91 : Math.round(rnd() * 70)),
  autoCheckin: i !== 17 && i % 13 !== 6,
  checkin: i % 13 === 8 ? null : { at: S - 3600 * (i % 9 === 4 ? 2 : 9), ok: i % 9 !== 4, msg: i % 9 === 4 ? 'HTTP 500' : 'ok' },
}));
async function hubFetch(target, init) {
  const url = new URL(target), at = `${init.method} ${url.pathname}`, body = init.body ? JSON.parse(init.body) : {};
  if (at === 'POST /panel/login') { if (body.password !== hubSecret) return jsonReply({}, 401); panel = `panel-${Date.now()}`; return jsonReply({ token: panel }); }
  if (init.headers['X-Panel-Token'] !== panel) return jsonReply({}, 401);
  if (url.pathname === '/accounts') return jsonReply({ accounts: mode === 'empty' ? [] : buddies.filter((b) => b.realm === url.searchParams.get('realm')) });
  if (at === 'POST /accounts/set') { Object.assign(buddies.find((b) => b.uid === body.uid), 'enabled' in body ? { enabled: body.enabled } : { autoCheckin: body.autoCheckin }); return jsonReply({}); }
  if (at === 'POST /accounts/checkin') { const one = buddies.find((b) => b.uid === body.uid), ok = one.uid !== 'wb-5'; one.checkin = { at: Math.floor(Date.now() / 1000), ok, msg: ok ? 'ok' : 'HTTP 500' }; return jsonReply({ results: [{ uid: one.uid, ...(ok ? { ok, msg: 'ok' } : { ok, error: 'HTTP 500' }) }] }); }
  if (at === 'POST /accounts/import') return jsonReply({ results: body.accounts.map((one) => {
    const old = buddies.find((b) => b.uid === one.uid);
    if (old && !body.overwrite) return { uid: one.uid, state: 'skipped' };
    if (!old) buddies.push({ uid: one.uid, nickname: one.nickname || one.uid, realm: one.realm || 'cn', enabled: true, hasRefreshToken: Boolean(one.refreshToken), expiresAt: S + 86400 * 20, autoCheckin: true, checkin: null });
    return { uid: one.uid, state: old ? 'updated' : 'added' };
  }) });
  if (at === 'POST /accounts/export') return jsonReply({ accounts: buddies.filter((b) => !body.uids || body.uids.includes(b.uid)).map((b) => ({ uid: b.uid, nickname: b.nickname, realm: b.realm, accessToken: 'mock-access', refreshToken: 'mock-refresh' })) });
  if (url.pathname === '/accounts/login/start') { logins.set('wb', { at: Date.now() }); return jsonReply({ state: 'wb', url: 'https://auth.example.com/workbuddy' }); }
  if (url.pathname === '/accounts/login/poll') return jsonReply({ status: Date.now() - logins.get('wb').at > 8000 ? 'ok' : 'pending' });
  return jsonReply({});
}

// ---------- 真后端 ----------
const relay = createRelay({ base: 'http://relay', token: ADMIN, fetchImpl: relayFetch });
const db = new DatabaseSync(':memory:'), links = new DatabaseSync(':memory:');
const hub = workbuddyPool({ base: 'http://hub', password: async () => 'panel', fetchImpl: hubFetch }), aws = awsPool({ relay });
const core = createCore({ base: 'http://core', password: 'mock-core', fetchImpl: coreFetch });
// 第二个内核（CodeBuddy、Kiro）：几个假账号
const extraFiles = { 'workbuddy-a.json': { type: 'workbuddy', site: 'workbuddy', uid: 'a', display_name: '13800001111' }, 'workbuddy-b.json': { type: 'workbuddy', site: 'workbuddy', uid: 'b', display_name: '13900002222' }, 'workbuddy-c.json': { type: 'workbuddy', site: 'workbuddy-ai', uid: 'c', display_name: 'pinkie@example.com' }, 'cursor-a.json': { type: 'cursor', email: 'pinkie@example.com' }, 'kiro-a.json': { type: 'kiro', email: 'builder@example.com' }, 'kiro-b.json': { type: 'kiro', email: 'second@example.com', disabled: true } };
async function extraFetch(target, init) {
  if (mode === 'coredown') throw new Error('down');
  const url = new URL(target), route = url.pathname.replace('/v0/management/', ''), name = url.searchParams.get('name');
  if (route === 'auth-files' && init.method === 'GET') return jsonReply({ files: mode === 'empty' ? [] : Object.entries(extraFiles).map(([file, data]) => ({ name: file, provider: data.type, auth_index: file, email: data.email, disabled: Boolean(data.disabled) })) });
  if (route === 'auth-files/download') return jsonReply(extraFiles[name] ?? {});
  if (route === 'auth-files/models') return jsonReply({ models: (name?.startsWith('cursor') ? ['cursor/auto', 'cursor/composer-2-5'] : name?.startsWith('kiro') ? ['claude-sonnet-4.5', 'claude-haiku-4.5'] : ['wb/hy3', 'wb/deepseek-v4']).map((id) => ({ id })) });
  if (route === 'plugins/cpa-workbuddy/credits') return jsonReply({ accounts: [{ auth_index: 'workbuddy-a.json', quota: { plan_total: 100, plan_remain: 76, resets_at: new Date(now + 12 * HOUR).toISOString() } }, { auth_index: 'workbuddy-b.json', quota: { plan_total: 100, plan_remain: 35, resets_at: new Date(now + 4 * HOUR).toISOString() } }, { auth_index: 'workbuddy-c.json', quota: { plan_total: 200, plan_remain: 160, resets_at: new Date(now + 2 * DAY).toISOString() } }] });
  if (route === 'plugins/cpa-workbuddy/checkin') return jsonReply({ results: [{ outcome: 'ok', message: 'ok' }] });
  if (route === 'kiro-usage') return jsonReply({ credentials: [{ auth_index: url.searchParams.get('auth') || 'kiro-a.json', usage: { subscriptionInfo: { subscriptionTitle: 'Free' }, usageBreakdownList: [{ displayName: 'Credit', usageLimit: 50, currentUsage: 18, nextDateReset: new Date(now + 10 * DAY).toISOString() }] } }] });
  if (route === 'api-call' && init.method === 'POST') return jsonReply({ status_code: 200, body: JSON.stringify({ membershipType: 'pro', billingCycleEnd: new Date(now + 14 * DAY).toISOString(), planUsage: { totalPercentUsed: 24, limit: 500, remaining: 380 } }) });
  if (route.endsWith('-auth-url')) return jsonReply({ status: 'ok', url: `https://auth.example.com/${route}`, state: 'state-extra' });
  if (route === 'get-auth-status') return jsonReply({ status: 'wait' });
  if (route === 'oauth-session' && init.method === 'DELETE') return jsonReply({ status: 'ok' });
  if (route === 'openai-compatibility') return jsonReply({ 'openai-compatibility': [] });
  if (route.endsWith('-api-key')) return jsonReply({ [route]: [] });
  if (route === 'api-keys') return jsonReply({ 'api-keys': ['mock-extra-key'] });
  return jsonReply({});
}
// Qoder：令牌写在临时目录
const qoder = qoderPool({ file: join(mkdtempSync(join(tmpdir(), 'mock-qoder-')), 'token'), base: 'http://qoder', key: 'mock', fetchImpl: async (url) => jsonReply(url.endsWith('/models') ? { data: ['auto', 'ultimate', 'performance'].map((id) => ({ id })) } : { choices: [{ message: { content: 'hi' } }] }) });

// 1 + 2 免费模型聚合网关（真路由引擎 + 假上游列表）
const freeDb = new DatabaseSync(':memory:');
const mockFreeModels = {
  'api.kilo.ai': [{ id: 'z-ai/glm-5.3:free', isFree: true }, { id: 'upstage/solar-mini-4-5-free', isFree: true }, { id: 'nvidia/nemotron-3.5-super-vl:free', isFree: true }, { id: 'paid/model', isFree: false }],
  'oai.endpoints.kepler.ai.cloud.ovh.net': [{ id: 'Llama-3.3-70B-Instruct' }, { id: 'Qwen2.5-Coder-32B-Instruct' }],
  'text.pollinations.ai': [{ id: 'openai' }, { id: 'deepseek' }],
  'api.llm7.io': [{ id: 'default' }, { id: 'fast' }],
  'openrouter.ai': [{ id: 'deepseek/deepseek-r1:free', pricing: { prompt: '0', completion: '0' } }, { id: 'z-ai/glm-5.3:free', pricing: { prompt: '0', completion: '0' } }, { id: 'anthropic/claude-opus-paid', pricing: { prompt: '0.01', completion: '0.03' } }],
  'api.groq.com': [{ id: 'llama-3.3-70b-versatile' }, { id: 'qwen/qwen3-32b' }],
  'cloud.cerebras.ai': [{ id: 'llama-3.3-70b' }],
  'api.cerebras.ai': [{ id: 'llama-3.3-70b' }, { id: 'qwen-3-32b' }],
  'integrate.api.nvidia.com': [{ id: 'deepseek-ai/deepseek-r1' }, { id: 'meta/llama-3.3-70b-instruct' }],
  'api.siliconflow.cn': [{ id: 'Qwen/Qwen3-8B' }, { id: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-7B' }, { id: 'Pro/Paid-Model' }],
};
const freeRouterEngine = createFreeRouter({
  db: freeDb, secret: 'mock-free-secret',
  fetchImpl: async (target, init) => {
    const u = new URL(target);
    if (init?.method === 'POST') return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => '{"choices":[{"message":{"content":"ok"}}]}', arrayBuffer: async () => Buffer.from('{"choices":[{"message":{"content":"ok"}}]}') };
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: mockFreeModels[u.hostname] || [{ id: 'demo-free-model:free', pricing: { prompt: '0', completion: '0' } }] }) };
  },
});
await freeRouterEngine.addProviderKeys('groq', ['mock-groq-demo-key-1001']);
await freeRouterEngine.addProviderKeys('openrouter', ['mock-or-demo-key-2001']);
await freeRouterEngine.discover();
const freeRouter = createFreeRouterClient({ base: 'http://10.88.0.1:8322', key: 'mock-free-key', router: freeRouterEngine });

// 豆包（小豆）原生协议池（真扫码/验证码/Cookie 流程 + 假上游）
const mockQrSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#fff"/><rect x="12" y="12" width="32" height="32" fill="#2b2025"/><rect x="18" y="18" width="20" height="20" fill="#fff"/><rect x="22" y="22" width="12" height="12" fill="#2b2025"/><rect x="76" y="12" width="32" height="32" fill="#2b2025"/><rect x="82" y="18" width="20" height="20" fill="#fff"/><rect x="86" y="22" width="12" height="12" fill="#2b2025"/><rect x="12" y="76" width="32" height="32" fill="#2b2025"/><rect x="18" y="82" width="20" height="20" fill="#fff"/><rect x="22" y="86" width="12" height="12" fill="#2b2025"/><rect x="54" y="54" width="14" height="14" fill="#4a1d33"/><rect x="76" y="58" width="14" height="14" fill="#2b2025"/><rect x="58" y="80" width="16" height="16" fill="#2b2025"/><rect x="84" y="84" width="20" height="20" fill="#4a1d33"/></svg>').toString('base64');
let dbQrPoll = 0;
const doubao = createDoubaoPool({
  db, secret: 'mock-doubao-secret', gateway: 'http://127.0.0.1/doubao', proxyKey: 'mock-doubao-key',
  fetchImpl: async (target) => {
    const u = new URL(target);
    if (u.pathname.includes('get_qrcode')) { dbQrPoll = 0; return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: { error_code: 0, token: 'qr-demo-tok', qrcode: mockQrSvg, expire_time: S + 300 } }) }; }
    if (u.pathname.includes('check_qrconnect')) {
      dbQrPoll++;
      const status = dbQrPoll < 2 ? '1' : dbQrPoll < 3 ? '2' : '3';
      const h = new Headers();
      if (status === '3') h.append('set-cookie', 'sessionid=demo-qr-sess-01; Domain=.doubao.com; Path=/');
      return { ok: true, status: 200, headers: h, json: async () => ({ data: { error_code: 0, status } }) };
    }
    if (u.pathname.includes('csrf_token')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: { passport_csrf_token: 'csrf-demo' } }) };
    if (u.pathname.includes('send_code')) return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ message: 'success', data: { error_code: 0, retry_time: 60 } }) };
    if (u.pathname.includes('sms_login')) {
      const h = new Headers();
      h.append('set-cookie', 'sessionid=demo-sms-sess-02; Domain=.doubao.com; Path=/');
      return { ok: true, status: 200, headers: h, text: async () => JSON.stringify({ message: 'success', data: { error_code: 0 } }) };
    }
    if (u.pathname.includes('account/info')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ message: 'success', data: { user_id_str: '9001001', screen_name: '小豆演示号', mobile: '138****0001' } }) };
    if (u.pathname.includes('launch/core')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: { assistant_bot_id: '7234781073513644036' } }) };
    if (u.pathname.includes('quota/summary')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ code: 0, data: { current_subscription: { display: { short_name: '免费体验' } }, quota_remaining_amount: '9,600', quota_blance_usage: [{ category: 1, title: '套餐', total_amount: '7,200', used_amount: '2,400', used_percent: 33 }, { category: 2, title: '赠送', total_amount: '4,800', used_amount: '0', used_percent: 0 }], window_limit_section: { usage_exhausted: false, window_limit_groups: [{ window_limits: [{ end_time: now + 6 * DAY }] }] } } }) };
    if (u.pathname.includes('recent_conv')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ status_code: 0, downlink_body: { pull_recent_conv_chain_downlink_body: { messages: [{ user_type: 2, create_time: S + 1, content_block: [{ content: { text_block: { text: '视频已生成' } } }], creations: [{ video: { main_url: 'https://v.doubao.example/demo.mp4' }, image_ori: { url: 'https://img.doubao.example/cover.png' } }] }] } } }) };
    return { ok: true, status: 200, headers: new Headers(), text: async () => 'event: FULL_MSG_NOTIFY\ndata: {"message":{"user_type":2,"content_block":[{"content":{"text_block":{"text":"你好，我是豆包！"}}}]}}\n\n' };
  },
});
const dbCookieLogin = await doubao.login('cookie');
await doubao.loginBack(dbCookieLogin.loginId, 'sessionid=demo-seed-sess-001; sid_tt=demo-sid-001');

// Muse · Meta 与 ChatGPT · Dot 原生池（移植自叠号）
const muse = createMusePool({
  db, secret: 'mock-muse-secret', gateway: 'http://127.0.0.1/muse', proxyKey: 'mock-muse-key',
  fetchImpl: async (target) => {
    const u = new URL(target);
    if (u.pathname.includes('/api/auth/check')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ ok: true, userId: 'muse-u1', email: 'muse-demo@meta.example' }) };
    return { ok: true, status: 200, headers: new Headers(), text: async () => `1:${JSON.stringify({ subscription: { tier: { name: 'Muse Plus' }, usage: { state: 'ACTIVE', percentUsed: 28, resetsAt: S + 5 * 3600 }, topupTotal: 1000, topupBalance: 780 } })}\n` };
  },
});
const museSeed = await muse.login();
await muse.loginBack(museSeed.loginId, 'muse_session=demo-muse-cookie-01');

const dotJwt = `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ email: 'dot-demo@openai.example', exp: S + 86400, 'https://api.openai.com/auth': { chatgpt_account_id: 'dot-acc-1', chatgpt_plan_type: 'pro', chatgpt_user_id: 'dot-u1' } })).toString('base64url')}.sig`;
const dot = createDotPool({
  db, secret: 'mock-dot-secret', gateway: 'http://127.0.0.1/dot', proxyKey: 'mock-dot-key',
  fetchImpl: async (target) => {
    const u = new URL(target);
    if (u.pathname.includes('/oauth/token')) return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ access_token: dotJwt, refresh_token: 'rt-dot-demo', expires_in: 3600 }) };
    if (u.pathname.includes('/wham/usage')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ plan_type: 'pro', rate_limit: { primary_window: { used_percent: 22, limit_window_seconds: 18000, reset_at: S + 4 * 3600 }, secondary_window: { used_percent: 46, limit_window_seconds: 604800, reset_at: S + 4 * 86400 } } }) };
    if (u.pathname.includes('/api/auth/session')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ accessToken: dotJwt, user: { id: 'dot-u1', email: 'dot-demo@openai.example' }, account: { id: 'dot-acc-1', planType: 'pro' } }) };
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ items: [{ id: 'p1', is_primary: true, messaging_room_id: 'r1', author: { role: 'assistant' }, content: { text: 'Hi from Dot!' } }] }) };
  },
});
const dotSeed = await dot.login('token');
await dot.loginBack(dotSeed.loginId, dotJwt);

// Cue · Manus 与 Hark 原生池（移植自叠号）
const cue = createCuePool({
  db, secret: 'mock-cue-secret', gateway: 'http://127.0.0.1/cue', proxyKey: 'mock-cue-key',
  fetchImpl: async (target) => {
    const u = new URL(target);
    if (u.pathname.includes('UserInfo')) return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ userId: 'cue-u1', email: 'cue-demo@manus.example', displayname: 'Cue 演示号', membershipVersion: 'pro' }) };
    if (u.pathname.includes('GetAvailableCredits')) return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ totalCredits: 1680, refreshCredits: 240, maxRefreshCredits: 300, refreshInterval: 'daily', addonCredits: 1440 }) };
    return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ agents: [{ uid: 'manus-1', sessionUid: 'sess-cue-1', isManus: true, name: 'Manus' }] }) };
  },
});
const cueSeed = await cue.login('token');
await cue.loginBack(cueSeed.loginId, 'cue-demo-session-token-1234567890');

const hark = createHarkPool({
  db, secret: 'mock-hark-secret', gateway: 'http://127.0.0.1/hark', proxyKey: 'mock-hark-key', pollDelayMs: 5,
  fetchImpl: async (target) => {
    const u = new URL(target);
    if (u.pathname.includes('/auth/get-session')) return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ user: { id: 'hark-u1', email: 'hark-demo@hark.example', name: 'Hark 演示号' }, session: { id: 'hs-1' } }) };
    if (u.pathname.includes('/billing/summary')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ plan: { name: 'Hark Pro' }, meters: { harkTokens: { dailyLimit: 1000, dailyUsed: 320, dailyResetsAt: new Date(now + 6 * HOUR).toISOString(), poolLimit: 10000, poolUsed: 4100, poolResetsAt: new Date(now + 12 * DAY).toISOString() } } }) };
    if (u.pathname.includes('/conversations/main')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ conversationId: 'hark-cid-1' }) };
    if (u.pathname.includes('/messages/send')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ ok: true }) };
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ frames: [{ type: 'snapshot', data: { messages: [{ id: 'hm-1', role: 'assistant', content: 'Hi from Hark!', isStreaming: false, jobStatus: 'completed' }] } }] }) };
  },
});
const harkSeed = await hark.login();
await hark.loginBack(harkSeed.loginId, 'hark_session=demo-hark-cookie-01');

// Google Flow（labs.google）原生池（积分 + 生图/生视频 + 导入导出）
const flow = createFlowPool({
  db, secret: 'mock-flow-secret', gateway: 'http://127.0.0.1/flow', proxyKey: 'mock-flow-key', videoPollDelayMs: 5,
  fetchImpl: async (target) => {
    const u = new URL(target);
    if (u.pathname.includes('/fx/api/auth/session')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ access_token: 'ya29.mock-flow-at-001', expires: new Date(now + HOUR).toISOString(), user: { email: 'flow-demo@gmail.example', name: 'Flow 演示号' } }) };
    if (u.pathname.includes('/v1/credits')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ credits: 1250, subscriptionCredits: 1000, topUpCredits: 250, userPaygateTier: 'PAYGATE_TIER_ONE' }) };
    if (u.pathname.includes('createProject')) return { ok: true, status: 200, headers: new Headers(), json: async () => ({ result: { data: { json: { result: { projectId: 'proj-flow-demo-1' } } } } }) };
    if (u.pathname.includes('batchGenerateImages')) return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ media: [{ image: { generatedImage: { fifeUrl: 'https://lh3.googleusercontent.example/flow-img.png' } } }] }) };
    if (u.pathname.includes('batchAsyncGenerateVideoText')) return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ operations: [{ operation: { name: 'operations/flow-v1' }, sceneId: 'sc-1', status: 'MEDIA_GENERATION_STATUS_PENDING' }] }) };
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ operations: [{ status: 'MEDIA_GENERATION_STATUS_SUCCESSFUL', operation: { metadata: { video: { fifeUrl: 'https://flow-content.google.example/veo.mp4' } } } }] }) };
  },
});
const flowSeed = await flow.login('web');
await flow.loginBack(flowSeed.loginId, '__Secure-next-auth.session-token=mock-flow-st-000000000001');

const extraCore = createCore({ base: 'http://extra', password: 'mock-extra', fetchImpl: extraFetch });
const platforms = withFlow(withWorkbuddy(createRelayPlatforms({ main: createPlatforms({ core, db, extra: [hub, aws, doubao, muse, dot, cue, hark, flow, qoder] }), core: extraCore, db, gateway: 'http://extra' }), hub), flow);
const services = async () => (mode === 'empty' ? { services: [], host: { diskPercent: null, memoryPercent: 0 }, backupAt: null } : {
  services: [
    { id: 'relay', name: '中转站', ok: true, since: now - 12 * DAY, detail: '42 毫秒' },
    { id: 'link', name: '手机连接', ok: true, since: now - 5 * DAY, detail: '128 毫秒' },
    { id: 'gpt', name: '平台内核', ok: true, since: now - 3 * DAY, detail: '18 毫秒' },
    { id: 'workbuddy', name: 'WorkBuddy 号池', ok: true, since: now - 3 * HOUR, detail: '31 毫秒' },
    { id: 'aws', name: 'AWS 桥', ok: false, since: now - 26 * 60e3, detail: '没有回应' },
    { id: 'site', name: '官网', ok: true, since: now - 41 * DAY, detail: '210 毫秒' },
  ],
  host: { diskPercent: 71, memoryPercent: 58 },
  backupAt: now - 9 * HOUR,
});
const app = createConsole({ core, db, links, relay, pools: createPools([hub, aws]), platforms, freeRouter, doubao, doubaoProxyKey: 'mock-doubao-key', dot, dotProxyKey: 'mock-dot-key', cue, cueProxyKey: 'mock-cue-key', hark, harkProxyKey: 'mock-hark-key', flow, flowProxyKey: 'mock-flow-key', sendMail, services, log: (...line) => console.log(...line) });

// 分组和标签存在中控台自己的库里
const mark = db.prepare('INSERT OR REPLACE INTO account_marks (platform, account, grp, tags) VALUES (?, ?, ?, ?)');
for (const r of rows) if (r.group || r.tags.length) mark.run(r.provider, short(r.name), r.group, JSON.stringify(r.tags));
prepare(links);
for (let i = 0; i < 17; i++) mint(links, ['plus', 'plus', 'pro', 'max', 'pro'][i % 5], 1, now - Math.round(i * 1.4 * DAY));
links.prepare('SELECT hash, created_at FROM codes ORDER BY created_at DESC').all().forEach((code, i) => {
  if (i % 3 === 2) links.prepare('UPDATE codes SET used_by = ?, used_at = ? WHERE hash = ?').run(101 + i, code.created_at + HOUR, code.hash);
  const note = ['剪辑组', '', '寒假班', '合作方赠送', ''][i % 5];
  if (note) db.prepare('INSERT OR REPLACE INTO notes (hash, note) VALUES (?, ?)').run(code.hash, note);
});
// 几个邀请码，带用过的人
[[5, '剪辑组', ['linxiaoyu', 'chenmo', 'wangzihan']], [1, '给小林', ['zhaoyiyi']], [20, '寒假班', ['sunkai', 'zhouyu']], [3, '', []]].forEach(([room, note, names], i) => {
  mintInvite(links, { room, note }, now - (4 - i) * 3 * DAY);
  const row = links.prepare('SELECT hash FROM invites ORDER BY rowid DESC LIMIT 1').get();
  links.prepare('UPDATE invites SET used = ? WHERE hash = ?').run(names.length, row.hash);
  names.forEach((name, k) => links.prepare('INSERT OR REPLACE INTO joined (username, invite, at) VALUES (?, ?, ?)').run(name, row.hash, now - (k + 1) * 7 * HOUR));
});
['开 5 个 Pro 兑换码（寒假班）', '停用 dawei', '重置 wangzihan 本周用量', '新建会员 newbie01', '停用线路 备用 Gemini'].forEach((what, i) => db.prepare('INSERT INTO acts (at, who, what) VALUES (?, ?, ?)').run(now - (5 - i) * 5 * HOUR, '柯', what));

const inner = await new Promise((done) => app.server.listen(0, '127.0.0.1', () => done(app.server.address().port)));

// ---------- 门面：切换状态；顺手绕开限速和只走 https 的 cookie ----------
let visit = 0;
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/__mock') {
    mode = url.searchParams.get('mode') || mode;
    if (url.searchParams.has('mail')) {
      options.clear();
      if (url.searchParams.get('mail') === '1') mailOptions.forEach(([k, v]) => options.set(k, v));
    }
    if (url.searchParams.has('locked')) {
      hubSecret = url.searchParams.get('locked') === '1' ? `changed-${Date.now()}` : 'panel';
      if (url.searchParams.get('locked') === '1') panel = `locked-${Date.now()}`;
    }
    return send(200, { mode });
  }
  if (url.pathname === '/') { res.writeHead(302, { location: '/console/' }); return res.end(); }
  const api = url.pathname.startsWith('/console/api/') && url.pathname !== '/console/api/session';
  if (api && mode === 'slow') await new Promise((r) => setTimeout(r, 4000));
  if (api && mode === 'error') return send(503, { error: { code: 'RELAY_DOWN', message: '中转站没有回应，请稍后再试。' } });
  const forward = http.request({ host: '127.0.0.1', port: inner, method: req.method, path: req.url, headers: { ...req.headers, 'x-real-ip': `mock-${++visit}` } }, (back) => {
    const headers = { ...back.headers };
    if (headers['set-cookie']) headers['set-cookie'] = headers['set-cookie'].map((c) => c.replace('; Secure', ''));
    res.writeHead(back.statusCode, headers);
    back.pipe(res);
  });
  forward.on('error', () => send(502, { error: { code: 'MOCK', message: '假后端没起来。' } }));
  req.pipe(forward);
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/console/`));
