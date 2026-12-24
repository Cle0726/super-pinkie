// 添加账号（网页登录 / 设备码 / 贴凭证 / 批量导入）、自定义兼容平台、从平台建线路。
import { api } from '../api.js';
import { h, icon, toast, confirm, attempt, modal, segmented, loading, PLAN_NAMES } from '../ui.js';
import { can, base } from './model.js';

const METHODS = [['web', '网页登录'], ['device', '设备码'], ['paste', '贴凭证'], ['import', '批量导入']];
const cancelButton = (view) => h('button', { type: 'button', class: 'btn quiet', onclick: () => view().close() }, '取消');

export function addAccount(platform, ctx) {
  const methods = METHODS.filter(([m]) => can(platform, m));
  if (!methods.length) return;
  const content = h('div');
  let timer = null, turn = 0;
  const stop = () => { turn++; clearTimeout(timer); };
  let view;

  // 网页登录和设备码走同一套：开始 → 打开链接 → 轮询
  async function signIn(method) {
    const mine = turn;
    content.replaceChildren(loading());
    const fail = (message) => content.replaceChildren(
      h('p', { class: 'form-error', role: 'alert' }, message),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => show(method) }, icon('refresh'), '重试')),
    );
    let start;
    try { start = await api.post(`${base(platform)}/login`, { method }); }
    catch (error) { if (mine === turn) fail(error.message); return; }
    if (mine !== turn) return;
    const safe = /^https?:\/\//i.test(start.url);
    content.replaceChildren(...[
      start.userCode && h('p', { class: 'user-code' }, start.userCode),
      safe
        ? h('a', { class: 'btn solid wide', href: start.url, target: '_blank', rel: 'noopener noreferrer' }, '打开登录页', icon('next'))
        : h('p', { class: 'login-url' }, start.url),
      h('p', { class: 'faint waiting', role: 'status' }, '等待登录完成…'),
    ].filter(Boolean));
    content.querySelector('a')?.focus();
    const poll = async () => {
      try {
        const res = await api.get(`${base(platform)}/login/${encodeURIComponent(start.loginId)}`);
        if (mine !== turn) return;
        if (res.state === 'done') { view.close(); toast(res.message || '已添加'); ctx.reload(); return; }
        if (res.state === 'failed') { fail(res.message || '登录失败'); return; }
      } catch (error) {
        if (mine !== turn) return;
        if (error.status && error.status < 500) { fail(error.message); return; }
      }
      timer = setTimeout(poll, 3000);
    };
    timer = setTimeout(poll, 3000);
  }

  // 贴一个凭证 / 一次导入多行
  function textForm(method) {
    const many = method === 'import';
    const area = h('textarea', { rows: many ? '10' : '5', spellcheck: 'false', autocapitalize: 'none', autocomplete: 'off', required: true, autofocus: true, 'aria-label': many ? '一行一个账号' : '凭证', placeholder: many ? '一行一个' : 'Token 或 JSON' });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const results = h('ul', { class: 'results bad' });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, many ? '导入' : '添加');
    const file = many && h('input', { type: 'file', accept: '.txt,.json,.jsonl,.csv', hidden: true });
    if (file) file.addEventListener('change', async () => { if (file.files[0]) area.value = await file.files[0].text(); });
    content.replaceChildren(h('form', { onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      results.replaceChildren();
      submit.disabled = true;
      const res = await attempt(api.post(`${base(platform)}/accounts`, { method, text: area.value }));
      submit.disabled = false;
      if (!res.ok) { error.textContent = res.error.message; return; }
      const failed = res.data.failed || [];
      if (res.data.added) ctx.reload();
      if (!failed.length) { view.close(); toast(`已添加 ${res.data.added} 个`); return; }
      error.textContent = `添加 ${res.data.added} 个，${failed.length} 个没成功`;
      results.replaceChildren(...failed.map((f) => h('li', null, `第 ${f.line} 行：${f.message}`)));
    } }, area, file, error, results,
      h('div', { class: 'actions' },
        file && h('button', { type: 'button', class: 'btn', onclick: () => file.click() }, '选文件'),
        cancelButton(() => view), submit)));
    area.focus();
  }

  const show = (method) => {
    stop();
    if (method === 'web' || method === 'device') signIn(method);
    else textForm(method);
  };

  const tabs = methods.length > 1 && segmented(methods, methods[0][0], '添加方式', (m) => show(m));
  if (tabs) tabs.classList.add('methods');
  view = modal({ title: `添加 ${platform.name} 账号`, body: [tabs, content], onClose: stop });
  show(methods[0][0]);
}

export function customForm(platform, ctx) {
  const custom = platform?.custom;
  const name = h('input', { required: true, maxlength: '40', value: platform?.name || '', autocomplete: 'off', autofocus: true });
  const url = h('input', { type: 'url', required: true, value: custom?.baseUrl || '', placeholder: 'https://', autocomplete: 'off', spellcheck: 'false' });
  // 钥匙只写不读：改的时候留空就是不换
  const key = h('input', { type: 'password', required: !platform, autocomplete: 'new-password', placeholder: platform ? '不改就留空' : '' });
  const models = h('textarea', { rows: '6', required: true, spellcheck: 'false', autocapitalize: 'none', placeholder: '一行一个' });
  models.value = (platform?.models || []).join('\n');
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存');
  const field = (label, control) => h('label', { class: `field${control === models ? ' top' : ''}` }, h('span', null, label), control);
  let view;
  view = modal({
    title: platform ? `编辑 ${platform.name}` : '自定义平台',
    body: h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const list = [...new Set(models.value.split(/[\n,，]/).map((x) => x.trim()).filter(Boolean))];
      if (!list.length) { error.textContent = '至少一个模型'; return; }
      submit.disabled = true;
      const data = { name: name.value.trim(), baseUrl: url.value.trim(), models: list, ...(key.value ? { key: key.value } : {}) };
      const res = await attempt(platform ? api.patch(base(platform), data) : api.post('pools', data));
      submit.disabled = false;
      if (!res.ok) { error.textContent = res.error.message; return; }
      view.close();
      toast('已保存');
      await ctx.reload();
      if (!platform && res.data.id) location.hash = `#/pools/${encodeURIComponent(res.data.id)}`;
    } },
      field('名称', name), field('地址', url), field('钥匙', key), field('模型', models), error,
      h('div', { class: 'actions' },
        platform && h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!(await confirm({ title: `删除 ${platform.name}？`, detail: '用它的线路会停掉', action: '删除' }))) return;
          if (!(await attempt(api.del(base(platform)))).ok) return;
          view.close();
          toast('已删除');
          location.hash = '#/pools';
          ctx.reload();
        } }, icon('trash'), '删除'),
        cancelButton(() => view), submit)),
  });
}

// 从平台建线路并指定给哪几档会员
export function channelForm(platforms, initial, ctx) {
  const usable = platforms.filter((p) => can(p, 'channel') && !p.locked);
  if (!usable.length) return;
  let platform = initial && usable.includes(initial) ? initial : usable[0];
  const source = h('select', null, usable.map((p) => h('option', { value: p.id }, p.name)));
  source.value = platform.id;
  const name = h('input', { required: true, maxlength: '40', autocomplete: 'off', autofocus: true });
  const models = h('div', { class: 'checks list', role: 'group', 'aria-label': '模型' });
  const plans = h('div', { class: 'checks', role: 'group', 'aria-label': '会员档位' }, Object.entries(PLAN_NAMES).map(([id, label]) => h('label', null, h('input', { type: 'checkbox', value: id }), label)));
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '建线路');
  const fill = () => {
    name.value = platform.name;
    models.replaceChildren(...(platform.models || []).map((m) => h('label', null, h('input', { type: 'checkbox', value: m, checked: true }), h('span', { class: 'mono' }, m))));
  };
  source.addEventListener('change', () => { platform = usable.find((p) => p.id === source.value); fill(); });
  fill();
  const picked = (box) => [...box.querySelectorAll('input:checked')].map((x) => x.value);
  let view;
  view = modal({
    title: '新线路',
    body: h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const body = { pool: platform.id, name: name.value.trim(), models: picked(models), plans: picked(plans) };
      if (!body.models.length) { error.textContent = '至少选一个模型'; return; }
      submit.disabled = true;
      const res = await attempt(api.post('channels', body));
      submit.disabled = false;
      if (!res.ok) { error.textContent = res.error.message; return; }
      view.close();
      toast(`已建 ${body.name}`);
      ctx.reload();
    } },
      h('label', { class: 'field' }, h('span', null, '平台'), source),
      h('label', { class: 'field' }, h('span', null, '名称'), name),
      h('div', { class: 'field top' }, h('span', null, '模型'), models),
      h('div', { class: 'field' }, h('span', null, '会员档位'), plans),
      error,
      h('div', { class: 'actions' }, cancelButton(() => view), submit)),
  });
}
