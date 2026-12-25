// 平台和账号的共用算法。按钮照后端给的 can 和 flow 显示，没有的能力不显示。
import { api } from '../api.js';
import { h } from '../ui.js';
import { measure, elapsed } from '../measure.js';
import { until, when, int } from '../fmt.js';

const HOUR = 3600e3;

export const STATES = { ready: '可用', cooling: '冷却中', expired: '登录失效', off: '已停用' };
export const stateOf = (a) => (a.enabled ? a.state : 'off');

export const base = (platform) => `platforms/${encodeURIComponent(platform.id)}`;
export const isCustom = (p) => p.kind === 'custom';
export const isFreeRouter = (p) => p.kind === 'free-router';
// 内核管着的账号平台（老号池的 can.edit 是 false）
export const isCore = (p) => !isCustom(p) && !isFreeRouter(p) && p.can.edit;
export const canExport = (p) => !isCustom(p) && !isFreeRouter(p) && !!(p.can.edit || p.can.export);
export const canAdd = (p) => !isCustom(p) && !isFreeRouter(p) && !!(p.flow || isCore(p));

export const counts = (accounts) => {
  const n = { all: accounts.length, ready: 0, cooling: 0, expired: 0, off: 0 };
  for (const a of accounts) n[stateOf(a)]++;
  return n;
};

// 剩余 = 最紧的那个额度
export const remaining = (a) => (a.quota?.length ? Math.max(0, 100 - Math.max(...a.quota.map((q) => q.usedPercent))) : null);

// 要处理的事，level 越小越急
export function todos(p) {
  const list = [];
  if (p.message) list.push({ level: 0, tone: 'bad', text: p.message });
  if (isFreeRouter(p)) return p.total ? list : [...list, { level: 3, tone: 'warn', text: '暂无免费模型' }];
  if (isCustom(p)) return p.enabled ? list : [...list, { level: 8, tone: 'faint', text: '已停用' }];
  if (p.total > p.off && !p.ready) list.push({ level: 0, tone: 'bad', text: '没有可用账号' });
  if (p.expired) list.push({ level: 1, tone: 'bad', text: `${p.expired} 个要重新登录` });
  if (p.checkinFailed) list.push({ level: 3, tone: 'warn', text: `${p.checkinFailed} 个签到失败` });
  if (p.windows.some((w) => w.usedPercent >= 80)) list.push({ level: 2, tone: 'warn', text: '额度快用完' });
  return list;
}
export const urgency = (p) => Math.min(9, ...todos(p).map((x) => x.level));

// 额度窗口的长度（画时间指针用）；积分之类没有窗口
const spanOf = (name) => {
  if (name === '每周') return 7 * 24 * HOUR;
  const m = /^(\d+) (小时|天)$/.exec(name);
  return m ? Number(m[1]) * (m[2] === '天' ? 24 : 1) * HOUR : null;
};

// 还剩多少、什么时候恢复。正在查显示查询中，真查不到再写查不到，绝不当成 0。
export const recovery = (t) => `${when(t)} · ${until(t)}`;
export function windows(quota, checking = false) {
  if (!quota.length) return h('div', { class: 'windows' }, h('span', { class: 'faint unknown' }, checking ? '查询中…' : '查不到'));
  return h('div', { class: 'windows' }, quota.map((q) => {
    const span = spanOf(q.name);
    const left = Math.max(0, 100 - Math.round(q.usedPercent));
    return h('div', { class: 'win' },
      h('span', { class: 'clip' }, q.name),
      measure(q.usedPercent, { left: true, pace: span && q.resetsAt ? elapsed(q.resetsAt, span) : null, label: `${q.name}还剩` }),
      h('b', { title: q.total ? `${int(q.left)} / ${int(q.total)}` : '' }, q.total ? int(q.left) : `${left}%`),
      h('em', null, q.resetsAt ? recovery(q.resetsAt) : q.endsAt ? `${when(q.endsAt)} 到期` : q.note ? q.note : q.total ? '可用余额' : '恢复时间查不到'),
    );
  }));
}

export const platforms = () => api.get('platforms');
