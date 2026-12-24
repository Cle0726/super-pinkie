// 平台设置：调度策略、模型映射、代理。后端给了哪块显示哪块。
import { api } from '../api.js';
import { h, icon, load, toast, attempt } from '../ui.js';
import { base } from './model.js';

export function settingsView(host, platform, ctx) {
  const path = `${base(platform)}/settings`;

  const render = (data) => {
    const panel = (title, ...body) => h('section', { class: 'panel' }, h('h2', null, title), h('div', null, body));

    const strategy = data.strategies?.length && h('select', { 'aria-label': '调度策略' }, data.strategies.map((s) => h('option', { value: s.id }, s.name)));
    if (strategy) strategy.value = data.strategy;

    const rows = h('div');
    const addRow = (m = { from: '', to: '' }) => {
      const from = h('input', { value: m.from, 'aria-label': '请求的模型', placeholder: '请求的模型', spellcheck: 'false' });
      const to = h('input', { value: m.to, 'aria-label': '实际用的模型', placeholder: '实际用的模型', spellcheck: 'false', list: 'platform-models' });
      const row = h('div', { class: 'map-row' }, from, h('span', { 'aria-hidden': 'true' }, '→'), to,
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '删掉这一行', onclick: () => row.remove() }, icon('close')));
      rows.append(row);
      return from;
    };
    data.mapping?.forEach(addRow);

    const proxy = data.proxies && h('select', { 'aria-label': '默认代理' }, h('option', { value: '' }, '直连'), data.proxies.map((p) => h('option', { value: p.id }, p.name)));
    if (proxy) proxy.value = data.proxyId || '';

    const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存');
    return h('form', { class: 'settings', onsubmit: async (e) => {
      e.preventDefault();
      const next = {};
      if (strategy) next.strategy = strategy.value;
      if (data.mapping) {
        next.mapping = [...rows.children].map((r) => { const [a, b] = r.querySelectorAll('input'); return { from: a.value.trim(), to: b.value.trim() }; }).filter((m) => m.from && m.to);
      }
      if (proxy) next.proxyId = proxy.value || null;
      submit.disabled = true;
      const res = await attempt(api.patch(path, next));
      submit.disabled = false;
      if (res.ok) toast('已保存');
    } },
      strategy && panel('调度策略', strategy),
      data.mapping && panel('模型映射', rows, h('button', { type: 'button', class: 'btn small', onclick: () => addRow().focus() }, icon('plus'), '加一行'),
        h('datalist', { id: 'platform-models' }, (platform.models || []).map((m) => h('option', { value: m })))),
      proxy && panel('代理', proxy),
      h('div', null, submit),
    );
  };

  load(host, () => api.get(path), render, ctx.alive);
  return { refresh: () => {} };
}
