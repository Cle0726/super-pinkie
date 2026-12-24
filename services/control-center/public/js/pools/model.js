// 平台和账号的共用算法。页面只按后端给的能力显示按钮，没给就不显示。
import { api } from '../api.js';
import { h } from '../ui.js';
import { measure, elapsed } from '../measure.js';
import { until } from '../fmt.js';

const HOUR = 3600e3;

export const STATES = { ready: '可用', cooling: '冷却中', expired: '登录失效', off: '已停用' };
export const stateOf = (a) => (a.enabled ? a.state : 'off');

// 老后端只给 canLogin / canToggle
export function can(platform, what) {
  if (platform.caps) return platform.caps.includes(what);
  if (what === 'toggle') return platform.canToggle !== false;
  if (what === 'web') return !!platform.canLogin;
  return what === 'refresh';
}

export const base = (platform) => `pools/${encodeURIComponent(platform.id)}`;
export const loadPlatforms = () => api.get('pools');

export const counts = (accounts) => {
  const n = { all: accounts.length, ready: 0, cooling: 0, expired: 0, off: 0 };
  for (const a of accounts) n[stateOf(a)]++;
  return n;
};

// 剩余 = 最紧的那个额度
export const remaining = (a) => (a.quota?.length ? Math.max(0, 100 - Math.max(...a.quota.map((q) => q.usedPercent))) : null);

// 平台级额度：每个窗口里还能用的账号平均用了多少，最早什么时候重置
export function platformWindows(accounts) {
  const map = new Map();
  for (const a of accounts) {
    if (!a.enabled || a.state === 'expired') continue;
    for (const q of a.quota || []) {
      const w = map.get(q.name) || { name: q.name, sum: 0, n: 0, resetsAt: null };
      w.sum += q.usedPercent; w.n++;
      if (q.resetsAt && (!w.resetsAt || q.resetsAt < w.resetsAt)) w.resetsAt = q.resetsAt;
      map.set(q.name, w);
    }
  }
  return [...map.values()].slice(0, 2).map((w) => ({ name: w.name, usedPercent: w.sum / w.n, resetsAt: w.resetsAt }));
}

// 要处理的事，level 越小越急
export function todos(platform) {
  const list = [];
  if (platform.locked) return [{ level: 1, tone: 'warn', text: '已上锁' }];
  if (platform.error) list.push({ level: 0, tone: 'bad', text: platform.error });
  const n = counts(platform.accounts);
  if (n.all && !n.ready) list.push({ level: 0, tone: 'bad', text: '没有可用账号' });
  if (n.expired) list.push({ level: 1, tone: 'bad', text: `${n.expired} 个要重新登录` });
  if (platformWindows(platform.accounts).some((w) => w.usedPercent >= 80)) list.push({ level: 2, tone: 'warn', text: '额度快用完' });
  return list;
}
export const urgency = (platform) => {
  const t = todos(platform);
  return t.length ? Math.min(...t.map((x) => x.level)) : 9;
};

// 额度窗口的长度（画时间指针用）；积分之类没有窗口
const spanOf = (name) => {
  if (name === '每周') return 7 * 24 * HOUR;
  const m = /^(\d+) (小时|天)$/.exec(name);
  return m ? Number(m[1]) * (m[2] === '天' ? 24 : 1) * HOUR : null;
};

export function windows(quota, { reset = true } = {}) {
  return h('div', { class: 'windows' }, quota.map((q) => {
    const span = spanOf(q.name);
    return h('div', { class: 'win' },
      h('span', { class: 'clip' }, q.name),
      measure(q.usedPercent, { pace: span && q.resetsAt ? elapsed(q.resetsAt, span) : null, label: `${q.name}额度已用` }),
      h('b', null, `${Math.round(q.usedPercent)}%`),
      reset && h('em', { title: q.resetsAt ? new Date(q.resetsAt).toLocaleString('zh-CN') : '' }, q.resetsAt ? until(q.resetsAt).replace(/ (\d+) 分后$/, '后') : ''),
    );
  }));
}
