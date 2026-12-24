// 添加账号（登录 / 导入）、自定义兼容平台、从平台建线路。
import { api } from '../api.js';
import { h, icon, toast, confirm, attempt, modal, segmented, loading, PLAN_NAMES } from '../ui.js';
import { base, canAdd, isCore } from './model.js';

const cancelButton = (view) => h('button', { type: 'button', class: 'btn quiet', onclick: () => view().close() }, '取消');
const field = (label, control, top) => h('label', { class: `field${top ? ' top' : ''}` }, h('span', null, label), control);
const lines = (value) => [...new Set(value.split('\n').map((x) => x.trim()).filter(Boolean))];

// ---------- 批量导入：选文件或贴 JSON，平台自动认 ----------
function pasted(text) {
  const raw = text.trim();
  if (!raw) return [];
  const each = (list) => list.map((x, i) => ({ name: `粘贴 ${i + 1}`, content: JSON.stringify(x) }));
  try {
    const data = JSON.parse(raw);
    return Array.isArray(data) ? each(data) : [{ name: '粘贴 1', content: raw }];
  } catch { /* 可能是一行一个 */ }
  try { return each(lines(raw).map((x) => JSON.parse(x))); } catch { return [{ name: '粘贴 1', content: raw }]; }
}

function importForm(content, view, ctx) {
  const file = h('input', { type: 'file', accept: '.json,application/json', multiple: true, hidden: true });
  const chosen = h('span', { class: 'faint clip' });
  const area = h('textarea', { rows: '6', spellcheck: 'false', autocapitalize: 'none', autocomplete: 'off', 'aria-label': '贴 JSON', placeholder: '贴 JSON' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const results = h('ul', { class: 'results' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '导入');
  file.addEventListener('change', () => { chosen.textContent = file.files.length ? `已选 ${file.files.length} 个文件` : ''; });

  content.replaceChildren(h('form', { onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    results.replaceChildren();
    const list = [...await Promise.all([...file.files].map(async (f) => ({ name: f.name, content: await f.text() }))), ...pasted(area.value)];
    if (!list.length) { error.textContent = '先选文件或贴 JSON'; return; }
    if (list.length > 300) { error.textContent = '一次最多 300 个'; return; }
    if (new Blob(list.map((x) => x.content)).size > 4e6) { error.textContent = '合计不能超过 4 MB'; return; }
    submit.disabled = true;
    // 后端报错时会把文件名打码，几个文件就分不清了：发序号过去，回来再对上本地的名字
    const res = await attempt(api.post('platforms/import', { files: list.map((x, i) => ({ name: String(i + 1), content: x.content })) }));
    submit.disabled = false;
    if (!res.ok) { error.textContent = res.error.message; return; }
    const { added, failed } = res.data;
    // 平台是自动认的，说清进了哪里
    const names = new Map(ctx.platforms().map((p) => [p.id, p.name]));
    const where = new Map();
    for (const a of added) where.set(a.platform, (where.get(a.platform) || 0) + 1);
    const summary = [...where].map(([id, n]) => `${names.get(id) || id} ${n}`).join(' · ');
    if (added.length) ctx.reload();
    if (!failed.length) { view().close(); toast(`已导入 ${added.length} 个：${summary}`); return; }
    file.value = ''; chosen.textContent = ''; area.value = '';
    error.textContent = `导入 ${added.length} 个${summary ? `（${summary}）` : ''}，${failed.length} 个没成功`;
    const failedRows = failed.map((f) => ({ at: parseInt(f.name, 10) - 1, ...f })).sort((a, b) => a.at - b.at);
    results.replaceChildren(...failedRows.map((f) => h('li', null, h('strong', null, list[f.at]?.name ?? f.name), h('span', { class: 'bad' }, f.message))));
  } },
    h('div', { class: 'pickfile' }, h('button', { type: 'button', class: 'btn', autofocus: true, onclick: () => file.click() }, icon('upload'), '选 JSON 文件'), chosen, file),
    area, error, results,
    h('div', { class: 'actions' }, cancelButton(view), submit)));
}

export function importAccounts(ctx) {
  const content = h('div');
  const view = modal({ title: '导入账号', body: content });
  importForm(content, () => view, ctx);
}

// ---------- 单个平台添加账号 ----------
export function addAccount(platform, ctx) {
  if (!canAdd(platform)) return;
  const methods = [platform.flow && ['login', platform.flow === 'device' ? '设备码' : '网页登录'], isCore(platform) && ['import', '导入']].filter(Boolean);
  const content = h('div');
  let timer = null, turn = 0;
  const stop = () => { turn++; clearTimeout(timer); };
  let view;

  async function signIn() {
    const mine = turn;
    content.replaceChildren(loading());
    const fail = (message) => {
      stop();
      content.replaceChildren(
        h('p', { class: 'form-error', role: 'alert' }, message),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => show('login') }, icon('refresh'), '重试')),
      );
    };
    let start;
    try { start = await api.post(`${base(platform)}/login`, {}); }
    catch (error) { if (mine === turn) fail(error.message); return; }
    if (mine !== turn) return;
    const route = `${base(platform)}/login/${encodeURIComponent(start.loginId)}`;
    const safe = /^https?:\/\//i.test(start.url);
    const waiting = h('p', { class: 'faint waiting', role: 'status' }, '等待登录完成…');

    const poll = async () => {
      clearTimeout(timer);
      try {
        const res = await api.get(route);
        if (mine !== turn) return;
        if (res.state === 'done') { view.close(); toast(res.message || '已添加'); ctx.reload(); return; }
        if (res.state === 'failed') { fail(res.message || '登录失败'); return; }
      } catch (error) {
        if (mine !== turn) return;
        if (error.status && error.status < 500) { fail(error.message); return; }
      }
      timer = setTimeout(poll, 3000);
    };

    // 网页登录最后停在一个打不开的 localhost 页面，把整条地址贴回来。WorkBuddy 不用。
    let back = null;
    if (start.flow !== 'device' && platform.id !== 'workbuddy') {
      const address = h('input', { required: true, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', placeholder: 'http://localhost…', 'data-key': 'address' });
      const error = h('p', { class: 'form-error', role: 'alert' });
      const submit = h('button', { type: 'submit', class: 'btn solid' }, '提交');
      waiting.hidden = true;
      back = h('form', { class: 'back', onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        submit.disabled = true;
        try {
          await api.post(`${route}/callback`, { url: address.value.trim() });
          if (mine !== turn) return;
          waiting.hidden = false;
          poll();
        } catch (failure) {
          if (mine !== turn) return;
          submit.disabled = false;
          if (failure.status === 410) fail(failure.message);
          else error.textContent = failure.message;
        }
      } },
        h('label', null, h('span', null, '把登录后的整条地址贴回来'), address),
        error,
        h('div', { class: 'actions' }, cancelButton(() => view), submit));
    }
    content.replaceChildren(...[
      start.userCode && h('p', { class: 'user-code' }, start.userCode),
      safe
        ? h('a', { class: `btn wide${back ? '' : ' solid'}`, href: start.url, target: '_blank', rel: 'noopener noreferrer' }, '打开登录页', icon('next'))
        : h('p', { class: 'login-url' }, start.url),
      back,
      waiting,
    ].filter(Boolean));
    content.querySelector('a')?.focus();
    timer = setTimeout(poll, 3000);
  }

  const show = (method) => {
    stop();
    if (method === 'login') signIn();
    else importForm(content, () => view, ctx);
  };

  const tabs = methods.length > 1 && segmented(methods, methods[0][0], '添加方式', (m) => show(m));
  if (tabs) tabs.classList.add('methods');
  view = modal({ title: `添加 ${platform.name} 账号`, body: [tabs, content], onClose: stop });
  show(methods[0][0]);
}

// ---------- 官方钥匙和自定义兼容平台 ----------
const MAKERS = [['', '兼容接口'], ['claude', 'Claude 官方'], ['gemini', 'Gemini 官方']];

export function customForm(platform, ctx) {
  let maker = platform?.maker || '';
  const name = h('input', { required: true, maxlength: '40', value: platform?.name || '', autocomplete: 'off', autofocus: true });
  const url = h('input', { type: 'url', required: true, value: platform?.baseUrl || '', placeholder: 'https://', autocomplete: 'off', spellcheck: 'false' });
  // 钥匙只写不读：改的时候留空就是不换
  const keys = h('textarea', { rows: '3', class: 'masked', required: !platform, spellcheck: 'false', autocapitalize: 'none', autocomplete: 'off', placeholder: platform ? '一行一把，不改就留空' : '一行一把' });
  const models = h('textarea', { rows: '6', spellcheck: 'false', autocapitalize: 'none' });
  models.value = (platform?.models || []).map((m) => (m.alias === m.name ? m.name : `${m.name}=${m.alias}`)).join('\n');
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存');
  const nameField = field('名称', name), urlField = field('地址', url);
  // 官方的不用填名字和地址，模型不填就是全部
  const setMaker = (next) => {
    maker = next;
    for (const [row, input] of [[nameField, name], [urlField, url]]) { row.hidden = !!maker; input.disabled = !!maker; }
    models.required = !maker;
    models.placeholder = maker ? '不填就是全部，改叫法写 原名=叫法' : '一行一个，改叫法写 原名=叫法';
  };
  const kinds = !platform && segmented(MAKERS, maker, '类型', setMaker);
  if (kinds) kinds.classList.add('methods');
  setMaker(maker);
  let view;
  view = modal({
    title: platform ? `编辑 ${platform.name}` : '添加钥匙',
    body: [kinds, h('form', { onsubmit: async (e) => {
      e.preventDefault();
      const list = lines(models.value).map((line) => {
        const at = line.indexOf('=');
        return at < 0 ? line : { name: line.slice(0, at).trim(), alias: line.slice(at + 1).trim() };
      });
      if (!list.length && !maker) { error.textContent = '至少一个模型'; return; }
      submit.disabled = true;
      const data = { ...(maker ? {} : { name: name.value.trim(), baseUrl: url.value.trim() }), ...(maker && !platform ? { maker } : {}), models: list, ...(keys.value.trim() ? { keys: lines(keys.value) } : {}) };
      const res = await attempt(platform ? api.patch(base(platform), data) : api.post('platforms/custom', data));
      submit.disabled = false;
      if (!res.ok) { error.textContent = res.error.message; return; }
      view.close();
      toast('已保存');
      await ctx.reload();
      // 改了名字，编号跟着变
      if (res.data.id && res.data.id !== platform?.id) location.hash = `#/pools/${encodeURIComponent(res.data.id)}`;
    } },
      nameField, urlField, field('钥匙', keys, true), field('模型', models, true), error,
      h('div', { class: 'actions' },
        platform && h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!(await confirm({ title: `删除 ${platform.name}？`, detail: '用它的线路会停掉', action: '删除' }))) return;
          if (!(await attempt(api.del(base(platform)))).ok) return;
          view.close();
          toast('已删除');
          location.hash = '#/pools';
          ctx.reload();
        } }, icon('trash'), '删除'),
        cancelButton(() => view), submit))],
  });
}

// ---------- 从平台建线路并指定给哪几档会员 ----------
export function channelForm(platforms, initial, ctx) {
  const usable = platforms.filter((p) => p.can.models && !p.locked);
  if (!usable.length) return;
  let platform = initial && usable.includes(initial) ? initial : usable[0];
  let turn = 0;
  const picked = new Set();
  let offered = [];

  const source = h('select', null, usable.map((p) => h('option', { value: p.id }, p.name)));
  source.value = platform.id;
  const name = h('input', { required: true, maxlength: '60', autocomplete: 'off', autofocus: true });
  const filter = h('input', { type: 'search', placeholder: '找模型', 'aria-label': '找模型', autocomplete: 'off' });
  const all = h('button', { type: 'button', class: 'btn small' }, '全选');
  const models = h('div', { class: 'checks list', role: 'group', 'aria-label': '模型' });
  const tally = h('small', { class: 'faint' });
  const tiers = h('div', { class: 'checks', role: 'group', 'aria-label': '会员档位' }, Object.entries(PLAN_NAMES).map(([id, label]) => h('label', null, h('input', { type: 'checkbox', value: id }), label)));
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '建线路');
  const visible = () => offered.filter((m) => m.toLowerCase().includes(filter.value.trim().toLowerCase()));

  const paintModels = () => {
    models.replaceChildren(...visible().map((m) => {
      const box = h('input', { type: 'checkbox', checked: picked.has(m), value: m });
      box.addEventListener('change', () => { if (box.checked) picked.add(m); else picked.delete(m); paintTally(); });
      return h('label', null, box, h('span', { class: 'mono' }, m));
    }));
    paintTally();
  };
  const paintTally = () => { tally.textContent = picked.size ? `已选 ${picked.size}` : ''; all.textContent = visible().length && visible().every((m) => picked.has(m)) ? '全不选' : '全选'; };
  filter.addEventListener('input', paintModels);
  all.addEventListener('click', () => {
    const on = !visible().every((m) => picked.has(m));
    visible().forEach((m) => (on ? picked.add(m) : picked.delete(m)));
    paintModels();
  });

  async function fill() {
    const mine = ++turn;
    name.value = platform.name;
    picked.clear(); offered = []; filter.value = ''; error.textContent = '';
    models.replaceChildren(loading());
    submit.disabled = true;
    try {
      const data = await api.get(`${base(platform)}/models`);
      if (mine !== turn) return;
      offered = data.models;
      submit.disabled = !offered.length;
      paintModels();
      if (!offered.length) models.replaceChildren(h('p', { class: 'faint' }, '没有可用的模型'));
    } catch (failure) {
      if (mine !== turn) return;
      models.replaceChildren(h('p', { class: 'bad' }, failure.message));
    }
  }
  source.addEventListener('change', () => { platform = usable.find((p) => p.id === source.value); fill(); });

  let view;
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const body = { platform: platform.id, name: name.value.trim(), models: offered.filter((m) => picked.has(m)), plans: [...tiers.querySelectorAll('input:checked')].map((x) => x.value) };
    if (!body.models.length) { error.textContent = '至少选一个模型'; return; }
    submit.disabled = true;
    const res = await attempt(api.post('channels', body));
    submit.disabled = false;
    if (!res.ok) { error.textContent = res.error.message; return; }
    ctx.reload();
    const { unpriced } = res.data;
    if (!unpriced.length) { view.close(); toast(`已建 ${body.name}`); return; }
    form.replaceChildren(
      h('p', null, `已建 ${body.name}`),
      h('p', { class: 'warn-line' }, '这些模型还没定价'),
      h('ul', { class: 'results mono' }, unpriced.map((m) => h('li', null, m))),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn solid', autofocus: true, onclick: () => view.close() }, '知道了')),
    );
    form.querySelector('button').focus();
  } },
    field('平台', source),
    field('名称', name),
    h('div', { class: 'field top' }, h('span', null, '模型'), h('div', null, h('div', { class: 'inline' }, filter, all), models, tally)),
    h('div', { class: 'field' }, h('span', null, '会员档位'), tiers),
    error,
    h('div', { class: 'actions' }, cancelButton(() => view), submit));
  view = modal({ title: '新线路', body: form });
  fill();
}
