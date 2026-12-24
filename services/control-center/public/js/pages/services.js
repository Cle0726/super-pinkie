// 服务：每一项一枚火漆点，机器的盘和内存用同一把尺。
import { api } from '../api.js';
import { h, load, empty } from '../ui.js';
import { measure } from '../measure.js';
import { ago, stamp } from '../fmt.js';

const lasted = (t) => {
  const m = Math.max(1, Math.round((Date.now() - t) / 60e3));
  return m < 60 ? `${m} 分钟` : m < 48 * 60 ? `${Math.round(m / 60)} 小时` : `${Math.round(m / 1440)} 天`;
};

const gauge = (name, percent) => h('div', { class: 'host-item' },
  h('p', null, h('span', null, name), h('strong', null, percent === null ? '—' : `${Math.round(percent)}%`)),
  measure(percent, { label: `${name}已用`, off: percent === null }),
);

function render({ services: list, host, backupAt }) {
  const down = list.filter((x) => !x.ok);
  const stale = !backupAt || Date.now() - backupAt > 36 * 3600e3;
  return [
    h('section', { class: 'card service-list' },
      list.length
        ? [
          h('h2', { class: down.length ? 'bad' : '' }, down.length ? `${down.length} 项异常` : '全部正常'),
          // 坏的排前面
          h('ul', null, list.slice().sort((a, b) => a.ok - b.ok).map((x) => h('li', { class: x.ok ? 'up' : 'down' },
            h('i', { class: 'wax', 'aria-hidden': 'true' }),
            h('div', null, h('strong', null, x.name), x.detail && h('small', null, x.detail)),
            h('span', null, x.ok ? '正常' : '异常', x.since ? ` ${lasted(x.since)}` : ''),
          ))),
        ]
        : empty('没有服务'),
    ),
    h('section', { class: 'card machine' },
      h('h2', null, '服务器'),
      gauge('硬盘', host.diskPercent),
      gauge('内存', host.memoryPercent),
      h('div', { class: `backup${stale ? ' bad' : ''}` }, h('span', null, '上次备份'), h('strong', null, backupAt ? ago(backupAt) : '没有备份'), backupAt && h('small', null, stamp(backupAt))),
    ),
  ];
}

export function services(host, { alive }) {
  const body = h('div', { class: 'service-grid' });
  host.append(h('div', { class: 'page-head' }, h('h1', null, '服务')), body);
  const reload = load(body, () => api.get('services'), render, alive);
  const timer = setInterval(() => { if (!document.hidden) reload(true); }, 30e3);
  return { dispose: () => clearInterval(timer) };
}
