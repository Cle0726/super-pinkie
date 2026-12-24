// 中控台本地假数据服务：返回的形状和后端 server.mjs 一致，只给开发和截图用。
//   node tools/control-center/mock.mjs [端口]      打开 http://127.0.0.1:4178/console/
// 账号 admin / pinkie；WorkBuddy 面板密码 panel。
// 看各种状态：访问 /__mock?mode=ok|empty|error|slow ，/__mock?locked=0 直接解开 WorkBuddy
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../services/control-center/public/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const HOUR = 3600e3, DAY = 24 * HOUR;
const port = Number(process.argv[2] || 4178);
let mode = 'ok';
let locked = true;

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const now = Date.now();
// 周一 00:00 重置
const monday = new Date(now); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
const resetsAt = monday.getTime() + 7 * DAY;
const dayLabel = (t) => { const d = new Date(t); return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const plans = [
  { id: 'free', name: '免费', weekly: 1, models: ['Hy4 Flash', 'DeepSeek V4.1 Flash'] },
  { id: 'plus', name: 'Plus', weekly: 8, models: ['免费档全部', 'GLM 5.3', 'Kimi K3'] },
  { id: 'pro', name: 'Pro', weekly: 30, models: ['Plus 全部', 'GPT-6.2 Sol'] },
  { id: 'max', name: 'Max', weekly: 100, models: ['Pro 全部', 'GPT-6.3 Astra', 'AWS Smart'] },
];
const weeklyOf = (p) => plans.find((x) => x.id === p)?.weekly ?? 0;

const people = [
  ['ke', '柯'], ['linxiaoyu', '林小雨'], ['chenmo', '陈默'], ['wangzihan', '王子涵'], ['zhaoyiyi', '赵依依'], ['sunkai', '孙凯'], ['zhouyu', '周瑜'],
  ['wuting', '吴婷'], ['zhengshuang', '郑爽朗'], ['liubei', '刘备'], ['amber', 'Amber'], ['xiaomei', '小美'], ['dawei', '大伟'], ['ouyang-nana', '欧阳娜娜'],
  ['bartholomew.f', 'Bartholomew Featherstonehaugh-Winterbott'], ['huangjie', '黄杰'], ['gaoyuan', '高原'], ['maxiaotiao', '马小跳'],
  ['xuqing', '许晴'], ['hejiong', '何炅'], ['guoqilin', '郭麒麟'], ['luhan', '鹿晗'], ['deng', '邓超'], ['yangmi', '杨幂'], ['intern-2026-winter', '寒假实习生（剪辑组二号机位）'],
  ['fanfan', '范范'], ['tangyuan', '汤圆'], ['jiaozi', '饺子'], ['momo', 'momo'], ['niannian', '年年'], ['beibei', '贝贝'], ['qiqi', '琪琪'], ['shanshan', '珊珊'],
  ['kaixin', '开心'], ['leilei', '磊磊'], ['yuanyuan', '圆圆'], ['newbie01', '新同事'], ['newbie02', '待开通'],
];
const members = people.map(([username, displayName], i) => {
  const plan = i >= 36 ? null : i === 0 ? 'max' : pick(['free', 'free', 'plus', 'plus', 'plus', 'pro', 'pro', 'max']);
  const weekly = weeklyOf(plan);
  let pct = plan ? Math.round(Math.pow(rnd(), 1.3) * 95) : 0;
  if ([3, 14].includes(i)) pct = 100;
  if ([5, 8].includes(i)) pct = 87;
  return {
    id: 100 + i, username, displayName, plan, usedPercent: pct, used: +(weekly * pct / 100).toFixed(2), weekly,
    resetsAt: plan ? resetsAt : null,
    expiresAt: !plan || plan === 'free' ? null : [2, 9, 21].includes(i) ? now + (i % 5 + 1) * DAY : i % 4 === 0 ? null : now + (8 + i % 22) * DAY,
    enabled: ![12, 27].includes(i),
    lastSeenAt: i >= 36 ? null : i < 6 ? now - i * 11 * 60e3 : now - Math.floor(rnd() * 20 * DAY),
    requests: plan ? Math.round(pct * weekly * (2 + rnd() * 6)) : 0,
  };
});

const modelUse = () => [['deepseek-v4.1-flash', 2140, 9.82], ['gpt-6.3-astra', 388, 31.4], ['gpt-6.2-sol', 276, 22.7], ['hy4-flash', 1903, 1.06], ['kimi-k3', 144, 4.31], ['aws-smart', 41, 12.9]].map(([model, requests, cost]) => ({ model, requests, cost }));
const detail = (m) => {
  let s = m.id * 37;
  const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  return {
    ...m,
    usage: Array.from({ length: 30 }, (_, i) => { const req = m.requests ? Math.round(r() * 80) : 0; return { day: dayLabel(now - (29 - i) * DAY), requests: req, cost: +(req * r() * m.weekly / 900).toFixed(2) }; }),
    models: m.requests ? modelUse().slice(0, 4).map((x) => ({ ...x, requests: Math.ceil(x.requests / 30), cost: +(x.cost / 14).toFixed(2) })) : [],
    devices: m.lastSeenAt ? [{ name: `${m.displayName.slice(0, 12)} 的 iPhone`, kind: 'phone', addedAt: now - 3 * DAY }, { name: 'DESKTOP-7QK2M', kind: 'desktop', addedAt: now - 40 * DAY }] : [],
  };
};

let codeSeq = 1;
const codeId = () => (codeSeq++).toString(16).padStart(16, '0');
const codes = Array.from({ length: 17 }, (_, i) => ({
  id: codeId(), plan: ['plus', 'plus', 'pro', 'max', 'pro'][i % 5], createdAt: now - i * 1.4 * DAY,
  usedAt: i % 3 === 2 ? now - i * DAY : null, usedBy: i % 3 === 2 ? members[i + 1].username : null,
  note: ['剪辑组', '', '寒假班', '合作方赠送', ''][i % 5],
}));

const channels = [
  [1, 'GPT 号池', ['pro', 'max'], ['gpt-6.3-astra', 'gpt-6.2-sol'], true, 1840, 0, 118.4],
  [2, 'AWS Smart', ['max'], ['aws-smart'], true, 920, 1, 232.9],
  [3, 'WorkBuddy 国际', ['plus', 'pro', 'max'], ['glm-5.3', 'kimi-k3', 'deepseek-v4-pro'], true, 610, 0, 41.2],
  [4, '免费线路', ['free', 'plus', 'pro', 'max'], ['hy4-flash', 'deepseek-v4.1-flash'], true, 3900, 2, 3.7],
  [5, '备用 Gemini 线路（只在 GPT 号池全部冷却时打开）', ['pro', 'max'], ['gemini-4-neon'], false, null, null, 0],
].map(([id, name, p, models, enabled, latencyMs, h, used]) => ({ id, name, plans: p, models, enabled, latencyMs, testedAt: h === null ? null : now - h * HOUR - 4 * 60e3, used }));

const account = (id, name, plan, state, quota, extra = {}) => ({ id, name, plan, enabled: state !== 'off', state, quota, resumesAt: null, checkedAt: now - Math.floor(rnd() * 40) * 60e3, message: '', ...extra });
const q = (name, usedPercent, inHours) => ({ name, usedPercent, resetsAt: inHours === null ? null : now + inHours * HOUR });

const proxies = [{ id: 'us1', name: '美国 01' }, { id: 'us2', name: '美国 02' }, { id: 'us3', name: '美国静态住宅' }];
const ALL = ['toggle', 'refresh', 'delete', 'group', 'tags', 'priority', 'proxy', 'web', 'device', 'paste', 'import', 'settings', 'channel', 'custom'];
const caps = (...drop) => ALL.filter((c) => !drop.includes(c));

// 一批假账号。kind: 'window' = 5 小时 + 每周；'credit' = 积分
function crowd(prefix, n, { kind = 'window', plans = ['plus', 'pro'], bad = 0.04, cold = 0.12, off = 0.05, groups = [], tags = [] } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const r = rnd();
    const state = r < bad ? 'expired' : r < bad + cold ? 'cooling' : r < bad + cold + off ? 'off' : 'ready';
    const used = state === 'cooling' ? 100 : Math.round(rnd() * 72);
    const quota = state === 'expired' ? [] : kind === 'credit' ? [q('积分', used, null)] : [q('5 小时', used, 0.3 + rnd() * 4.5), q('每周', Math.round(rnd() * 90), 5 + rnd() * 150)];
    const message = state === 'expired' ? '上游登录已失效，需要重新登录。' : state === 'cooling' ? '429 上游限流，正在冷却。' : '';
    return account(`${prefix}-${i + 1}`, `${prefix}***${String(i + 1).padStart(3, '0')}@example.com`, pick(plans), state, quota, {
      resumesAt: state === 'cooling' ? now + (0.2 + rnd() * 4) * HOUR : null,
      message, lastError: message ? { message, at: now - Math.floor(rnd() * 90) * 60e3 } : null,
      group: groups.length ? pick(groups) : '', tags: tags.length && rnd() < 0.3 ? [pick(tags)] : [],
      priority: Math.floor(rnd() * 4) * 10, proxyId: rnd() < 0.4 ? pick(proxies).id : null,
    });
  });
}
const platform = (id, name, accounts, models, extra = {}) => ({ id, name, caps: ALL.filter((c) => c !== 'custom'), accounts, models, proxies, groups: [...new Set(accounts.map((a) => a.group).filter(Boolean))], ...extra });

const pools = [
  platform('codex', 'Codex', crowd('codex', 42, { plans: ['plus', 'pro', 'team'], groups: ['主力', '备用'], tags: ['剪辑组', '寒假班'] }), ['gpt-6.3-astra', 'gpt-6.2-sol']),
  platform('workbuddy', 'WorkBuddy', crowd('wb', 318, { kind: 'credit', plans: ['国内版', '国际版'], bad: 0.02, groups: ['国内', '国际'], tags: ['签到', '试用'] }), ['glm-5.3', 'kimi-k3', 'deepseek-v4-pro', 'deepseek-v4.1-flash']),
  platform('claude', 'Claude', crowd('claude', 9, { plans: ['Pro', 'Max'], bad: 0, cold: 0.3 }), ['claude-sonnet-5-6', 'claude-opus-5-6']),
  // 老后端的样子：没有 caps，只能看和刷新
  { id: 'aws', name: 'AWS Quick', canLogin: false, canToggle: false, accounts: [account('aws', 'Amazon Quick', null, 'ready', [])] },
  platform('antigravity', 'Antigravity', crowd('agy', 14, { bad: 0.2 }), ['gemini-4-neon']),
  platform('gemini', 'Gemini CLI', crowd('gemini', 22, {}), ['gemini-4-neon', 'gemini-3.5-flash']),
  platform('cursor', 'Cursor', crowd('cursor', 11, { kind: 'credit' }), ['cursor-auto']),
  platform('copilot', 'GitHub Copilot', crowd('copilot', 6, { kind: 'credit', bad: 0, cold: 0 }), ['gpt-6.2-sol']),
  platform('kiro', 'Kiro', crowd('kiro', 17, { kind: 'credit' }), ['claude-sonnet-5-6']),
  platform('qoder', 'Qoder', crowd('qoder', 8, { kind: 'credit', bad: 1 }), ['qoder-auto']),
  platform('trae', 'Trae', crowd('trae', 13, { kind: 'credit', bad: 0, cold: 1 }), ['trae-max']),
  platform('codebuddy', 'CodeBuddy', crowd('cb', 25, { kind: 'credit' }), ['hunyuan-4']),
  platform('grok', 'Grok', crowd('grok', 19, {}), ['grok-5']),
  platform('cline', 'Cline', crowd('cline', 4, { kind: 'credit', bad: 0 }), ['cline-auto']),
  platform('zai', 'Zai', crowd('zai', 7, { kind: 'credit' }), ['glm-5.3']),
  platform('doubao', '豆包', crowd('doubao', 3, { kind: 'credit', bad: 0 }), ['doubao-2.0-pro']),
  platform('xiaohuanxiong', '小浣熊', crowd('xhx', 5, { kind: 'credit' }), ['sensenova-7']),
  platform('kuku', '库库 AI', [], ['ernie-6']),
  platform('jimeng', '即梦', crowd('jm', 6, { kind: 'credit' }), ['seedream-5']),
  platform('custom-1', '某某中转（自定义兼容接口）', [account('key', '钥匙 1', null, 'ready', [])], ['qwen4-max', 'qwen4-coder'], { caps: caps('web', 'device', 'proxy', 'group'), custom: { baseUrl: 'https://relay.example.com/v1' } }),
];
const settings = new Map();
const settingsOf = (p) => {
  if (!settings.has(p.id)) settings.set(p.id, { strategy: 'quota', strategies: [{ id: 'quota', name: '剩余额度多的优先' }, { id: 'round', name: '轮流' }, { id: 'priority', name: '按优先级' }, { id: 'fill', name: '用完一个再换下一个' }], mapping: [{ from: 'gpt-6-mini', to: p.models?.[0] || '' }], proxyId: null, proxies });
  return settings.get(p.id);
};

const failures = ['上游超时', '上游额度用完了。', '上游限流，正在冷却。'];
const logs = Array.from({ length: 160 }, (_, i) => {
  const m = members[Math.floor(rnd() * 30)];
  const model = pick(['deepseek-v4.1-flash', 'gpt-6.3-astra', 'gpt-6.2-sol', 'hy4-flash', 'kimi-k3']);
  const ok = rnd() > 0.08;
  return { id: 1000 - i, at: now - i * 7 * 60e3 - Math.floor(rnd() * 60e3), member: m.username, owner: m.id, model, tokensIn: Math.round(800 + rnd() * 90000), tokensOut: ok ? Math.round(rnd() * 6000) : 0, cost: ok ? +(rnd() * 0.4).toFixed(4) : 0, seconds: Math.round(1 + rnd() * 40), ok, message: ok ? '' : pick(failures) };
});
const admin = [];
let actSeq = 5000;
const record = (what) => admin.unshift({ id: actSeq++, at: Date.now(), who: '柯', what });
['开 5 个 Pro 兑换码（寒假班）', '停用 dawei', '重置 wangzihan 本周用量', '新建会员 newbie01', '停用线路 备用 Gemini'].forEach((what, i) => admin.push({ id: 4000 - i, at: now - (i + 1) * 5 * HOUR, who: '柯', what }));

const overview = () => {
  const byPlan = { free: 0, plus: 0, pro: 0, max: 0 };
  members.forEach((m) => m.plan && byPlan[m.plan]++);
  const week = [[5012, 41.2e6, 68.4], [5890, 48.1e6, 80.02], [4301, 33e6, 55.9], [6120, 52.4e6, 91.3], [3904, 29.8e6, 47.1], [1502, 9.9e6, 17.45], [4892, 39.6e6, 82.19]]
    .map(([requests, tokens, cost], i) => ({ day: dayLabel(now - (6 - i) * DAY), requests, tokens, cost }));
  return {
    members: { total: members.length, active7d: members.filter((m) => m.lastSeenAt > now - 7 * DAY).length, byPlan },
    today: week[6], week, models: modelUse().sort((a, b) => b.cost - a.cost),
    alerts: [
      { level: 'bad', text: 'Qoder 没有可用账号', page: 'pools' },
      { level: 'warn', text: '2 位会员本周用量已用完', page: 'members' },
      { level: 'warn', text: '2 位会员还没有档位', page: 'members' },
    ],
  };
};

const services = () => ({
  services: [
    { id: 'relay', name: '中转站', ok: true, since: now - 12 * DAY, detail: '42 毫秒' },
    { id: 'link', name: '手机连接', ok: true, since: now - 5 * DAY, detail: '128 毫秒' },
    { id: 'gpt', name: 'GPT 号池', ok: true, since: now - 3 * DAY, detail: '18 毫秒' },
    { id: 'workbuddy', name: 'WorkBuddy 号池', ok: true, since: now - 3 * HOUR, detail: '31 毫秒' },
    { id: 'aws', name: 'AWS 桥', ok: false, since: now - 26 * 60e3, detail: '没有回应' },
    { id: 'site', name: '官网', ok: true, since: now - 41 * DAY, detail: '210 毫秒' },
  ],
  host: { diskPercent: 71, memoryPercent: 58 },
  backupAt: now - 9 * HOUR,
});

const password = () => Array.from({ length: 14 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 31)]).join('');
const codeText = () => 'PINKIE-' + Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('')).join('-');
const logins = new Map();

// 换档或续期 = 重开一期：用量清零，付费档默认一个月
function subscribe(m, plan, long) {
  Object.assign(m, { plan, weekly: weeklyOf(plan), used: 0, usedPercent: 0, resetsAt, expiresAt: plan === 'free' || long ? null : Date.now() + 30 * DAY });
}

function api(method, path, query, body) {
  const fail = (status, message, code = 'ERROR') => [status, { error: { code, message } }];
  const [a, b, c, d, e] = path.split('/');
  const empty = mode === 'empty';
  if (a === 'overview') {
    return [200, empty ? { members: { total: 0, active7d: 0, byPlan: { free: 0, plus: 0, pro: 0, max: 0 } }, today: { requests: 0, tokens: 0, cost: 0 }, week: [], models: [], alerts: [] } : overview()];
  }
  if (a === 'plans') return [200, plans];
  if (a === 'members') {
    if (!b && method === 'GET') return [200, empty ? [] : members];
    if (!b) {
      if (!/^[A-Za-z0-9_.-]{3,20}$/.test(body.username || '')) return fail(400, '账号名用 3 到 20 个字母、数字、点、横线或下划线。');
      if (members.some((m) => m.username.toLowerCase() === body.username.toLowerCase())) return fail(409, '这个账号名已经有人用了。');
      const m = { id: 100 + members.length, username: body.username, displayName: body.displayName || body.username, enabled: true, lastSeenAt: null, requests: 0 };
      subscribe(m, body.plan || 'free', body.term === 'forever');
      members.push(m); record(`新建会员 ${m.username}`);
      return [200, { member: m, password: password() }];
    }
    const m = members.find((x) => x.id === Number(b));
    if (!m) return fail(404, '没有这个会员。');
    if (c === 'reset') {
      if (!m.plan) return fail(409, '这位会员还没有档位。');
      m.used = 0; m.usedPercent = 0; record(`重置 ${m.username} 本周用量`); return [200, m];
    }
    if (method === 'PATCH') {
      if (body.displayName !== undefined) m.displayName = body.displayName;
      if (body.plan !== undefined || body.term !== undefined) { subscribe(m, body.plan ?? m.plan ?? 'free', body.term === 'forever'); record(`${m.username} 设为 ${m.plan}`); }
      if (body.enabled !== undefined) { m.enabled = body.enabled; record(`${body.enabled ? '启用' : '停用'} ${m.username}`); }
      return [200, m];
    }
    return [200, detail(m)];
  }
  if (a === 'codes') {
    if (method === 'GET') return [200, empty ? [] : codes];
    if (method === 'POST') {
      if (!['plus', 'pro', 'max'].includes(body.plan)) return fail(400, '档位只能是 plus、pro、max。');
      if (!Number.isSafeInteger(body.count) || body.count < 1 || body.count > 200) return fail(400, '一次 1 到 200 个。');
      const out = Array.from({ length: body.count }, codeText);
      out.forEach(() => codes.unshift({ id: codeId(), plan: body.plan, createdAt: Date.now(), usedAt: null, usedBy: null, note: body.note || '' }));
      record(`开 ${out.length} 个 ${body.plan} 兑换码`);
      return [200, { codes: out }];
    }
    const i = codes.findIndex((x) => x.id === b);
    if (i < 0) return fail(404, '没有这个兑换码。');
    if (codes[i].usedAt) return fail(409, '用过的兑换码不能删。');
    codes.splice(i, 1); return [200, { ok: true }];
  }
  if (a === 'channels') {
    if (!b && method === 'POST') {
      const ch = { id: channels.length + 1, name: body.name, plans: body.plans, models: body.models, enabled: true, latencyMs: null, testedAt: null, used: 0 };
      channels.push(ch); record(`新建线路 ${ch.name}`); return [200, ch];
    }
    if (!b) return [200, empty ? [] : channels];
    const ch = channels.find((x) => x.id === Number(b));
    if (!ch) return fail(404, '没有这个线路。');
    if (c === 'test') {
      const ok = ch.id !== 5;
      ch.latencyMs = Math.round(400 + Math.random() * 1500); ch.testedAt = Date.now();
      return [200, { ok, latencyMs: ch.latencyMs, message: ok ? '' : '连不上上游。' }];
    }
    if (body.enabled !== undefined) { ch.enabled = body.enabled; record(`${ch.enabled ? '启用' : '停用'}线路 ${ch.name}`); }
    if (body.plans !== undefined) { ch.plans = body.plans.filter((x) => plans.some((p) => p.id === x)); record(`线路 ${ch.name} 给 ${ch.plans.join('、') || '没有档位'}`); }
    if (body.models !== undefined) { if (!body.models.length) return fail(400, '至少要有一个模型。'); ch.models = body.models; record(`改线路 ${ch.name} 的模型`); }
    return [200, ch];
  }
  if (a === 'pools') {
    const view = (p) => (p.id === 'workbuddy' && locked
      ? { ...p, locked: true, accounts: [], message: '先输入 WorkBuddy 号池的面板密码。' }
      : { ...p, locked: false, accounts: empty ? [] : p.accounts });
    if (!b) {
      if (method === 'POST') {
        const p = platform(`custom-${pools.length}`, body.name, [account('key', '钥匙 1', null, 'ready', [])], body.models, { caps: caps('web', 'device', 'proxy', 'group'), custom: { baseUrl: body.baseUrl } });
        pools.push(p); record(`新建平台 ${p.name}`); return [200, p];
      }
      return [200, pools.map(view)];
    }
    const pool = pools.find((p) => p.id === b);
    if (!pool) return fail(404, '没有这个平台。');
    if (c === 'unlock') {
      if (body.password !== 'panel') return fail(403, '面板密码不对。');
      locked = false; return [200, { ok: true }];
    }
    if (c === 'login') {
      if (method === 'POST') { const id = 'l' + Date.now(); logins.set(id, Date.now()); return [200, { url: 'https://login.example.com/device', loginId: id, ...(body.method === 'device' ? { userCode: 'PINK-7Q2M' } : {}) }]; }
      return [200, Date.now() - logins.get(d) > 8000 ? { state: 'done', message: '' } : { state: 'waiting', message: '' }];
    }
    if (c === 'settings') {
      const value = settingsOf(pool);
      if (method === 'PATCH') Object.assign(value, body);
      return [200, value];
    }
    if (!c) {
      if (method === 'DELETE') { pools.splice(pools.indexOf(pool), 1); return [200, { ok: true }]; }
      Object.assign(pool, { name: body.name, models: body.models, custom: { baseUrl: body.baseUrl } }); return [200, pool];
    }
    if (c === 'accounts' && !d && method === 'POST') {
      const lines = String(body.text || '').split('\n').map((x) => x.trim()).filter(Boolean);
      const failed = lines.map((x, i) => (x.length < 8 ? { line: i + 1, message: '认不出这个凭证' } : null)).filter(Boolean);
      const added = lines.length - failed.length;
      for (let i = 0; i < added; i++) pool.accounts.unshift(account(`new-${Date.now()}-${i}`, `new***${i + 1}@example.com`, 'plus', 'ready', []));
      return [200, { added, failed }];
    }
    const change = (acc, patch) => {
      Object.assign(acc, patch);
      if (patch.enabled !== undefined) acc.state = patch.enabled ? (acc.resumesAt ? 'cooling' : 'ready') : 'off';
      return acc;
    };
    if (c === 'accounts' && d === 'batch') {
      const picked = pool.accounts.filter((x) => body.ids.includes(x.id));
      if (body.action === 'delete') { pool.accounts = pool.accounts.filter((x) => !body.ids.includes(x.id)); return [200, { removed: body.ids }]; }
      const failed = body.action === 'refresh' ? picked.filter((x) => x.state === 'expired').map((x) => ({ id: x.id, message: '上游登录已失效' })) : [];
      const out = picked.map((x) => change(x, body.action === 'enable' ? { enabled: true } : body.action === 'disable' ? { enabled: false } : body.action === 'group' ? { group: body.group } : { checkedAt: Date.now() }));
      record(`批量${{ enable: '启用', disable: '停用', group: '分组', refresh: '刷新' }[body.action]} ${pool.name} ${out.length} 个账号`);
      return [200, { accounts: out, failed }];
    }
    const acc = pool.accounts.find((x) => x.id === d);
    if (!acc) return fail(404, '没有这个账号。');
    if (e === 'refresh') { acc.checkedAt = Date.now(); return [200, acc]; }
    if (method === 'DELETE') { pool.accounts = pool.accounts.filter((x) => x !== acc); return [200, { ok: true }]; }
    record(`改 ${pool.name} 账号 ${acc.name}`); return [200, change(acc, body)];
  }
  if (a === 'logs') {
    let list = empty ? [] : query.get('kind') === 'admin' ? admin : logs;
    if (query.get('member') && list === logs) list = list.filter((x) => x.owner === Number(query.get('member')));
    if (query.get('before')) list = list.filter((x) => x.id < Number(query.get('before')));
    const items = list.slice(0, 50).map(({ owner, ...x }) => x);
    return [200, { items, next: list.length > 50 ? items.at(-1).id : null }];
  }
  if (a === 'services') return [200, empty ? { services: [], host: { diskPercent: null, memoryPercent: 0 }, backupAt: null } : services()];
  return fail(404, '没有这个接口。');
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/__mock') {
    mode = url.searchParams.get('mode') || mode;
    if (url.searchParams.has('locked')) locked = url.searchParams.get('locked') === '1';
    return send(200, { mode, locked });
  }
  if (url.pathname === '/' || url.pathname === '/console') { res.writeHead(302, { location: '/console/' }); return res.end(); }
  if (!url.pathname.startsWith('/console/')) return send(404, {});
  const rel = url.pathname.slice('/console/'.length);
  if (rel.startsWith('api/')) {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const path = rel.slice(4);
    const signedIn = /(?:^|; )mock=1/.test(req.headers.cookie || '');
    if (req.method !== 'GET' && req.headers['x-pinkie-console'] !== '1') return send(403, { error: { code: 'FORBIDDEN', message: '请从中控台页面操作。' } });
    if (path === 'session') {
      const cookie = (v) => ({ 'set-cookie': `mock=${v}; Path=/; HttpOnly; SameSite=Strict` });
      if (req.method === 'DELETE') return send(200, { ok: true }, cookie(0));
      if (req.method === 'POST') {
        if (body.password !== 'pinkie') return send(401, { error: { code: 'BAD_LOGIN', message: '账号或密码不对。' } });
        return send(200, { user: { name: body.username } }, cookie(1));
      }
      return signedIn ? send(200, { user: { name: '柯' } }) : send(401, { error: { code: 'UNAUTHORIZED', message: '请先登录。' } });
    }
    if (!signedIn) return send(401, { error: { code: 'UNAUTHORIZED', message: '请先登录。' } });
    if (mode === 'slow') await new Promise((r) => setTimeout(r, 4000));
    if (mode === 'error') return send(503, { error: { code: 'RELAY_DOWN', message: '中转站没有回应，请稍后再试。' } });
    return send(...api(req.method, path, url.searchParams, body));
  }
  // 静态文件
  const file = normalize(join(root, decodeURIComponent(rel) || 'index.html'));
  if (!file.startsWith(normalize(root) + (root.endsWith(sep) ? '' : sep))) return send(403, {});
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store', 'content-security-policy': CSP });
    res.end(data);
  } catch { send(404, {}); }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/console/`));
