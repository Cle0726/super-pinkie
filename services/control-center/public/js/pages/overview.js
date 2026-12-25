import { api } from '../api.js';
import { h, s, icon, load, PLAN_NAMES, empty } from '../ui.js';
import { money, int, short } from '../fmt.js';

// 版画柱：斜线排线，今天填实。数值直接写在柱顶，不用坐标轴。
function weekChart(week) {
  const W = 640, H = 250, base = 214, max = Math.max(...week.map((d) => d.cost), 0.01);
  const step = W / week.length, bar = Math.min(46, step * 0.52);
  const hatch = s('pattern', { id: 'hatch', width: '6', height: '6', patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, s('line', { x1: '0', y1: '0', x2: '0', y2: '6', class: 'hatch-line' }));
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'week', role: 'img', 'aria-label': '近 7 天花费：' + week.map((d) => `${d.day} ${money(d.cost)}`).join('，') }, s('defs', null, hatch));
  week.forEach((d, i) => {
    const x = i * step + (step - bar) / 2, tall = Math.max(2, (d.cost / max) * (base - 46)), y = base - tall;
    const today = i === week.length - 1;
    svg.append(s('g', { class: today ? 'bar today' : 'bar' },
      s('title', null, `${d.day}　${money(d.cost)}　${int(d.requests)} 次`),
      s('rect', { x, y, width: bar, height: tall, ...(today ? {} : { fill: 'url(#hatch)' }) }),
      s('line', { x1: x - 3, x2: x + bar + 3, y1: y, y2: y, class: 'cap' }),
      s('text', { x: x + bar / 2, y: y - 9, class: 'value' }, '$' + Math.round(d.cost)),
      s('text', { x: x + bar / 2, y: base + 24, class: 'day' }, today ? '今天' : d.day),
    ));
  });
  svg.append(s('line', { x1: '0', x2: W, y1: base, y2: base, class: 'ground' }), s('line', { x1: '0', x2: W, y1: base + 4, y2: base + 4, class: 'ground' }));
  return svg;
}

const figure = (label, value) => h('div', { class: 'leader' }, h('dt', null, label), h('i', { 'aria-hidden': 'true' }), h('dd', null, value));

function render({ members, today, week, models, alerts }) {
  const now = new Date();
  const weekday = '日一二三四五六'[now.getDay()];
  const total = Object.values(members.byPlan).reduce((a, b) => a + b, 0);
  const top = models.slice().sort((a, b) => b.cost - a.cost).slice(0, 6);
  const topMax = Math.max(...top.map((m) => m.cost), 0.01);
  const rank = { bad: 0, warn: 1 };
  const plans = Object.entries(PLAN_NAMES).filter(([id]) => id !== 'dev' || (members.byPlan[id] || 0) > 0);

  return [
    h('section', { class: 'today', 'aria-label': '今天' },
      h('div', { class: 'dateline' }, h('strong', null, String(now.getDate())), h('span', null, `${now.getMonth() + 1} 月`, h('br'), `星期${weekday}`)),
      h('div', { class: 'spend' }, h('span', null, '今日花费'), h('strong', null, money(today.cost))),
      h('dl', { class: 'leaders stats' },
        figure('请求', int(today.requests)),
        figure('Tokens', short(today.tokens)),
        figure('会员', int(members.total)),
        figure('七天内用过', int(members.active7d)),
      ),
      h('span', { class: 'art art-scale', 'aria-hidden': 'true' }),
    ),
    h('section', { class: 'notes', 'aria-label': '待处理' },
      alerts.length
        ? alerts.slice().sort((a, b) => (rank[a.level] ?? 9) - (rank[b.level] ?? 9)).map((a) => h('a', { class: `note ${a.level}`, href: `#/${a.page}` }, h('b', { 'aria-hidden': 'true' }), h('span', null, a.text), icon('next')))
        : h('p', { class: 'note calm' }, h('b', { 'aria-hidden': 'true' }), h('span', null, '没有要处理的事')),
    ),
    h('section', { class: 'card chart' }, h('h2', null, '近七天花费'), week.length ? weekChart(week) : empty('还没有用量')),
    h('section', { class: 'card roll' }, h('h2', null, '会员档位'),
      total
        ? [
          h('div', { class: 'strata', 'aria-hidden': 'true' }, plans.filter(([p]) => members.byPlan[p]).map(([p]) => h('i', { class: `plan-${p}`, style: { 'flex-grow': String(members.byPlan[p]) } }))),
          h('ul', null, plans.map(([id, name]) => h('li', null, h('a', { href: `#/members?plan=${id}` }, h('i', { class: `dot plan-${id}`, 'aria-hidden': 'true' }), h('span', null, name), h('strong', null, int(members.byPlan[id] || 0)))))),
        ]
        : empty('还没有会员'),
    ),
    h('section', { class: 'card menu' }, h('h2', null, '近七天用得多的模型'),
      top.length
        ? h('ol', null, top.map((m) => h('li', null,
          h('div', { class: 'leader' }, h('span', null, m.model), h('i', { 'aria-hidden': 'true' }), h('strong', null, money(m.cost))),
          h('div', { class: 'thin' }, h('i', { style: { width: `${(m.cost / topMax) * 100}%` } }), h('span', null, `${int(m.requests)} 次`)))))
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
