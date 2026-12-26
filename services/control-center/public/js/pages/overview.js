import { api } from '../api.js';
import { h, icon, load, PLAN_NAMES, empty } from '../ui.js';
import { money, int, short } from '../fmt.js';

const weekChart = (week) => {
  const max = Math.max(...week.map((d) => d.cost), 0.01);
  return h('ul', { class: 'week', 'aria-label': '近 7 天花费' }, week.map((d, i) => h('li', { title: `${d.day}　${money(d.cost)}　${int(d.requests)} 次` },
    h('span', null, '$' + Math.round(d.cost)),
    h('i', { style: { '--v': `${(d.cost / max) * 70}%` }, 'aria-hidden': 'true' }),
    h('span', null, i === week.length - 1 ? '今天' : d.day),
  )));
};

const stat = (label, value) => h('div', null, h('dt', null, label), h('dd', null, value));

function render({ members, today, week, models, alerts }) {
  const total = Object.values(members.byPlan).reduce((a, b) => a + b, 0);
  const top = models.slice().sort((a, b) => b.cost - a.cost).slice(0, 8);
  const rank = { bad: 0, warn: 1 };

  return [
    h('dl', { class: 'stats' },
      stat('今日花费', money(today.cost)),
      stat('请求', int(today.requests)),
      stat('Tokens', short(today.tokens)),
      stat('会员', int(members.total)),
      stat('七天内用过', int(members.active7d)),
    ),
    h('section', { class: 'panel alerts', 'aria-label': '待处理' },
      h('ul', null, alerts.length
        ? alerts.slice().sort((a, b) => rank[a.level] - rank[b.level]).map((a) => h('li', null, h('a', { class: a.level, href: `#/${a.page}` }, h('i', { 'aria-hidden': 'true' }), h('span', null, a.text), icon('next'))))
        : h('li', null, h('p', { class: 'calm' }, h('i', { 'aria-hidden': 'true' }), h('span', null, '没有要处理的事')))),
    ),
    h('section', { class: 'panel' }, h('h2', null, '近七天花费'), week.length ? weekChart(week) : empty('还没有用量')),
    h('section', { class: 'panel' }, h('h2', null, '会员档位'),
      total
        ? h('table', { class: 'table' }, h('tbody', null, Object.entries(PLAN_NAMES).map(([id, name]) => h('tr', null,
          h('td', null, h('a', { href: `#/members?plan=${id}` }, name)),
          h('td', { class: 'num' }, int(members.byPlan[id] || 0)),
          h('td', { class: 'share' }, h('div', { class: 'measure' }, h('i', { class: 'ink', style: { '--v': `${((members.byPlan[id] || 0) / total) * 100}%` } }))),
        ))))
        : empty('还没有会员'),
    ),
    h('section', { class: 'panel' }, h('h2', null, '近七天用得多的模型'),
      top.length
        ? h('table', { class: 'table' }, h('tbody', null, top.map((m) => h('tr', null,
          h('td', { class: 'mono' }, m.model),
          h('td', { class: 'num faint' }, `${int(m.requests)} 次`),
          h('td', { class: 'num' }, money(m.cost)),
        ))))
        : empty('还没有请求'),
    ),
  ];
}

export function overview(host, { alive }) {
  const body = h('div', { class: 'overview' });
  host.append(h('h1', { class: 'sr-only' }, '总览'), body);
  const reload = load(body, () => api.get('overview'), render, alive);
  const timer = setInterval(() => { if (!document.hidden) reload(true); }, 60e3);
  return { dispose: () => clearInterval(timer) };
}
