// 账号平台的模型映射；自定义平台的地址、钥匙数、模型。
import { api } from '../api.js';
import { h, icon, load, toast, attempt, confirm, toggle } from '../ui.js';
import { base } from './model.js';

const panel = (title, ...body) => h('section', { class: 'panel' }, h('h2', null, title), h('div', null, body));

export function aliasView(host, platform, ctx) {
  const path = `${base(platform)}/aliases`;

  const render = ([saved, models]) => {
    const rows = h('div');
    const addRow = (m = { name: '', alias: '', keep: true }) => {
      const name = h('input', { value: m.name, 'aria-label': '实际模型', placeholder: '实际模型', spellcheck: 'false', list: 'platform-models' });
      const alias = h('input', { value: m.alias, 'aria-label': '对外叫法', placeholder: '对外叫法', spellcheck: 'false' });
      const keep = h('input', { type: 'checkbox', checked: m.keep });
      const row = h('div', { class: 'map-row' }, name, h('span', { 'aria-hidden': 'true' }, '→'), alias,
        h('label', { class: 'keep' }, keep, '原名也保留'),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '删掉这一行', onclick: () => row.remove() }, icon('close')));
      row.read = () => ({ name: name.value.trim(), alias: alias.value.trim(), keep: keep.checked });
      rows.append(row);
      return name;
    };
    saved.forEach(addRow);
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存');
    return h('form', { class: 'settings', onsubmit: async (e) => {
      e.preventDefault();
      const aliases = [...rows.children].map((r) => r.read()).filter((m) => m.name || m.alias);
      if (aliases.some((m) => !m.name || !m.alias)) { toast('两边都要填', { bad: true }); return; }
      submit.disabled = true;
      const res = await attempt(api.put(path, { aliases }));
      submit.disabled = false;
      if (!res.ok) return;
      rows.replaceChildren();
      res.data.forEach(addRow);
      toast('已保存');
    } },
      panel('模型映射', rows, h('button', { type: 'button', class: 'btn small', onclick: () => addRow().focus() }, icon('plus'), '加一行'),
        h('datalist', { id: 'platform-models' }, models.map((m) => h('option', { value: m })))),
      h('div', null, submit),
    );
  };

  load(host, () => Promise.all([api.get(path), api.get(`${base(platform)}/models`).then((x) => x.models).catch(() => [])]), render, ctx.alive);
  return { update: () => {} };
}

export function customView(host, initial, ctx) {
  const paint = (p) => {
    const flip = toggle(p.enabled, `启用 ${p.name}`, async (next) => {
      if (!next && !(await confirm({ title: `停用 ${p.name}？`, detail: '停用后走它的线路会不通', action: '停用' }))) return false;
      const res = await attempt(api.patch(base(p), { enabled: next }));
      if (!res.ok) return false;
      toast(next ? '已启用' : '已停用');
      ctx.reload();
      return true;
    });
    host.replaceChildren(h('div', { class: 'settings' },
      h('section', { class: 'panel' }, h('dl', { class: 'kv' },
        p.baseUrl && h('dt', null, '地址'), p.baseUrl && h('dd', { class: 'mono' }, p.baseUrl),
        h('dt', null, '钥匙'), h('dd', null, `${p.keys} 把`),
        h('dt', null, '启用'), h('dd', null, flip))),
      p.models.length > 0 && h('section', { class: 'panel' }, h('table', { class: 'table' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, '模型'), h('th', { scope: 'col' }, '对外叫法'))),
        h('tbody', null, p.models.map((m) => h('tr', null, h('td', { class: 'mono' }, m.name), h('td', { class: 'mono' }, m.alias === m.name ? '' : m.alias)))))),
    ));
  };
  paint(initial);
  return { update: paint };
}
