// 一个平台的账号表：搜索、筛选、排序、多选批量、单个详情。几百行也直接画，屏幕外的行不排版。
import { api } from '../api.js';
import { h, icon, empty, failed, loading, toast, confirm, attempt, modal, toggle } from '../ui.js';
import { ago, stamp, until, when, int, date } from '../fmt.js';
import { STATES, stateOf, base, counts, remaining, windows, recovery, canAdd, canExport } from './model.js';
import { addAccount, exportAccounts } from './forms.js';

const FILTERS = [['all', '全部'], ['ready', '可用'], ['cooling', '冷却中'], ['expired', '登录失效'], ['off', '已停用']];
const RANK = { expired: 0, cooling: 1, ready: 2, off: 3 };
const byName = (a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
const SORTS = {
  state: ['按状态', (a, b) => RANK[stateOf(a)] - RANK[stateOf(b)] || byName(a, b)],
  name: ['按名称', byName],
  left: ['剩余最少', (a, b) => (remaining(a) ?? 101) - (remaining(b) ?? 101) || byName(a, b)],
  reset: ['最早恢复', (a, b) => { const [x, y] = [recoversAt(a), recoversAt(b)]; return x[0] - y[0] || (x[1] === y[1] ? byName(a, b) : x[1] < y[1] ? -1 : 1); }],
  priority: ['优先级', (a, b) => (b.priority ?? 0) - (a.priority ?? 0) || byName(a, b)],
};
// 最早恢复：用完 / 冷却的按几点回来排最前，能用的按下次重置，查不到的靠后
const recoversAt = (a) => {
  const s = stateOf(a);
  if (s === 'cooling') return [0, a.resumesAt || Infinity];
  if (s === 'ready') return [1, Math.min(Infinity, ...a.quota.map((q) => q.resetsAt || Infinity))];
  return [s === 'expired' ? 2 : 3, 0];
};
const usedUp = (a) => stateOf(a) === 'cooling' && a.quota.some((q) => q.usedPercent >= 100);
const BATCH = 500; // 后端一次最多收这么多
// 签到一格：成没成、什么时候。号池没打补丁时只知道时间。
const signed = (c) => {
  if (!c) return null;
  const when = c.at ? stamp(c.at) : '';
  if (c.ok === false) return ['失败', 'bad', when];
  if (c.auto === false) return ['已关', 'faint', when];
  if (!when) return ['还没签', 'faint', ''];
  return c.ok ? ['已签', '', when] : ['上次', 'faint', when];
};
// 切走再回来，筛选还在
const memory = new Map();

export function accountsView(host, initial, ctx) {
  let platform = initial;
  let accounts = [];
  const state = memory.get(platform.id) || { status: 'all', group: '', tag: '', sort: 'reset', text: '' };
  memory.set(platform.id, state);
  const selected = new Set();
  let shown = [];
  let cursor = null;
  let open = null; // 打开着的详情：重画函数
  let timer = null, dead = false, turn = 0;

  const account = (id) => accounts.find((a) => a.id === id);

  const searchInput = h('input', { type: 'search', placeholder: '找账号  /', 'aria-label': '按名称、备注、分组、错误找账号', autocomplete: 'off', value: state.text });
  searchInput.addEventListener('input', () => { state.text = searchInput.value; paint(); });
  searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('.arow')?.focus(); } });
  const search = h('div', { class: 'search' }, icon('search'), searchInput);

  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '状态' });
  const selects = h('div', { class: 'selects' });
  const listHead = h('div', { class: 'arow head' });
  const list = h('ul', { 'aria-label': `${platform.name} 账号` });
  const table = h('div', { class: 'accounts panel' }, listHead, list);
  const count = h('p', { class: 'count', role: 'status' });
  const bulk = h('div', { class: 'bulk', role: 'toolbar', 'aria-label': '批量操作', hidden: true });

  // ---------- 取数 ----------
  async function fetchList(silent) {
    const mine = ++turn;
    clearTimeout(timer);
    if (!silent) host.replaceChildren(loading());
    try {
      const data = await api.get(`${base(platform)}/accounts`);
      if (dead || mine !== turn || !ctx.alive()) return;
      accounts = data.accounts;
      paint();
      open?.();
      // 额度还在查：过几秒再取
      if (accounts.some((a) => a.checking)) timer = setTimeout(() => fetchList(true), 4000);
    } catch (error) {
      if (dead || mine !== turn || error.status === 401) return;
      if (!silent) host.replaceChildren(failed(error, () => fetchList()));
    }
  }

  // ---------- 改动：都走批量接口，做完重新取列表 ----------
  async function send(method, route, ids, extra) {
    const done = [], bad = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      const res = await attempt(api[method](`${base(platform)}/accounts${route}`, { ids: ids.slice(i, i + BATCH), ...extra }));
      if (!res.ok) { if (!done.length && !bad.length) return null; break; }
      done.push(...res.data.done);
      bad.push(...res.data.failed);
    }
    return { done, failed: bad };
  }
  function report(failedList) {
    const names = new Map(accounts.map((a) => [a.id, a.name]));
    const m = modal({
      title: `${failedList.length} 个没成功`,
      body: [
        h('ul', { class: 'results' }, failedList.map((f) => h('li', null, h('strong', null, names.get(f.id) || f.id), h('span', { class: 'bad' }, f.message)))),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', autofocus: true, onclick: () => m.close() }, '知道了')),
      ],
    });
  }
  async function act(method, route, ids, extra, done) {
    bulk.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const res = await send(method, route, ids, extra);
    bulk.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    if (!res) return false;
    if (res.failed.length) {
      // 没成功的留着选中，方便再来一次
      if (ids.length > 1) { selected.clear(); res.failed.forEach((f) => selected.add(f.id)); }
      report(res.failed);
    } else if (done) toast(done);
    await fetchList(true);
    ctx.reload();
    return !res.failed.length;
  }
  const change = (ids, body, done) => act('patch', '', ids, body, done);
  const refresh = (ids) => act('post', '/refresh', ids, {}, ids.length > 1 ? `已刷新 ${ids.length} 个` : '已刷新');
  const checkin = (ids) => act('post', '/checkin', ids, {}, ids.length > 1 ? `已签到 ${ids.length} 个` : '已签到');
  const switchable = () => platform.can.checkin && accounts.some((a) => a.checkin && a.checkin.auto !== null);
  async function remove(ids) {
    const name = ids.length === 1 ? account(ids[0]).name : `${ids.length} 个账号`;
    if (!(await confirm({ title: `删除 ${name}？`, detail: '删除后要重新添加', action: '删除' }))) return false;
    ids.forEach((id) => selected.delete(id));
    return act('post', '/remove', ids, {}, `已删除 ${name}`);
  }

  // 一个输入框的批量修改：分组、标签
  function askDialog(title, label, value, save) {
    const input = h('input', { maxlength: '60', autocomplete: 'off', autofocus: true, 'aria-label': label, placeholder: label, value });
    const m = modal({
      title,
      body: h('form', { onsubmit: async (e) => { e.preventDefault(); m.close(); await save(input.value.trim()); } },
        input,
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => m.close() }, '取消'), h('button', { type: 'submit', class: 'btn solid' }, '保存'))),
    });
  }
  const splitTags = (v) => [...new Set(v.split(/[\s,，]+/).filter(Boolean))];

  // ---------- 批量条 ----------
  function paintBulk() {
    bulk.hidden = !selected.size;
    if (!selected.size) return;
    const ids = () => [...selected];
    const button = (label, fn, cls = '') => h('button', { type: 'button', class: `btn small ${cls}`, 'data-key': label, onclick: fn }, label);
    bulk.replaceChildren(...[
      h('strong', null, `已选 ${selected.size}`),
      platform.can.toggle && button('启用', () => change(ids(), { enabled: true }, `已启用 ${selected.size} 个`)),
      platform.can.toggle && button('停用', async () => {
        if (await confirm({ title: `停用 ${selected.size} 个账号？`, action: '停用' })) await change(ids(), { enabled: false }, `已停用 ${selected.size} 个`);
      }),
      platform.can.refresh && button('刷新', () => refresh(ids())),
      platform.can.checkin && button('签到', () => checkin(ids())),
      switchable() && button('开自动签到', () => change(ids(), { autoCheckin: true }, '已打开')),
      switchable() && button('关自动签到', () => change(ids(), { autoCheckin: false }, '已关掉')),
      button('分组', () => askDialog(`${selected.size} 个账号的分组`, '分组名', '', (v) => change(ids(), { group: v }, '已分组'))),
      button('标签', () => askDialog(`${selected.size} 个账号的标签`, '标签，空格分开', '', (v) => change(ids(), { tags: splitTags(v) }, '标签已改'))),
      canExport(platform) && button('导出', () => exportAccounts({ platform: platform.id, ids: ids() }, ` ${selected.size} 个账号`)),
      platform.can.remove && button('删除', () => remove(ids()), 'danger'),
      button('取消选择', () => { selected.clear(); paintSelection(); }, 'quiet'),
    ].filter(Boolean));
  }

  // ---------- 行 ----------
  const check = (checked, label, onChange) => {
    const box = h('input', { type: 'checkbox', checked, 'aria-label': label });
    box.addEventListener('click', (e) => e.stopPropagation());
    box.addEventListener('change', () => onChange(box.checked));
    return h('span', { class: 'acheck' }, box);
  };

  function cells(a) {
    const s = stateOf(a);
    const sign = platform.can.checkin && signed(a.checkin);
    return [
      check(selected.has(a.id), `选中 ${a.name}`, (on) => { if (on) selected.add(a.id); else selected.delete(a.id); paintSelection(); }),
      h('span', { class: 'aname' }, h('strong', { class: 'clip', title: a.name }, a.name), h('small', { class: 'clip', title: a.note || '' }, [a.plan, a.group, ...a.tags, a.note].filter(Boolean).join(' · '))),
      h('span', { class: 'astate' }, h('span', { class: `state-dot ${s}` }, usedUp(a) ? '已用完' : STATES[s]),
        s === 'cooling' && a.resumesAt ? [h('small', null, `${when(a.resumesAt)} 恢复`), h('small', null, until(a.resumesAt))] : h('small', null, a.checking ? '查询中' : s === 'cooling' ? '恢复时间查不到' : a.checkedAt ? `${ago(a.checkedAt)}查过` : '')),
      a.checking && !a.quota.length ? h('div', { class: 'windows' }) : windows(a.quota),
      platform.can.edit && h('span', { class: 'aprio', title: '优先级' }, a.priority || ''),
      platform.can.checkin && h('span', { class: 'asign', title: a.checkin?.message || '' }, sign && [h('span', { class: sign[1] }, sign[0]), h('small', null, sign[2])]),
      h('span', { class: 'aerr clip', title: a.message }, a.message && h('span', { class: s === 'expired' ? 'bad' : '' }, a.message)),
    ];
  }

  const row = (a) => h('li', null, h('div', {
    class: `arow${selected.has(a.id) ? ' selected' : ''}${a.enabled ? '' : ' is-off'}`, 'data-id': a.id, tabindex: '-1',
    'aria-label': `${a.name}，${STATES[stateOf(a)]}`,
    onclick: (e) => { if (!e.target.closest('input')) detail(a.id); },
  }, cells(a)));

  function paintSelection() {
    for (const node of list.querySelectorAll('.arow')) {
      const on = selected.has(node.dataset.id);
      node.classList.toggle('selected', on);
      const box = node.querySelector('input');
      if (box) box.checked = on;
    }
    const all = listHead.querySelector('input');
    if (all) {
      const n = shown.filter((a) => selected.has(a.id)).length;
      all.checked = !!shown.length && n === shown.length;
      all.indeterminate = n > 0 && n < shown.length;
    }
    paintBulk();
  }

  function paintFilters() {
    const n = counts(accounts);
    chips.replaceChildren(...FILTERS.filter(([id]) => id === 'all' || n[id] || state.status === id).map(([id, name]) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(state.status === id), 'data-key': id,
      onclick: () => { state.status = id; paint(); chips.querySelector(`[data-key="${id}"]`)?.focus(); },
    }, name, h('b', null, String(n[id])))));

    const pick = (label, key, options, all) => {
      if (state[key] && !options.some(([v]) => v === state[key])) state[key] = all ? '' : options[0][0];
      const node = h('select', { 'aria-label': label, 'data-key': key }, all && h('option', { value: '' }, all), options.map(([v, t]) => h('option', { value: v }, t)));
      node.value = state[key];
      node.addEventListener('change', () => { state[key] = node.value; paint(); selects.querySelector(`[data-key="${key}"]`)?.focus(); });
      return node;
    };
    const groups = [...new Set(accounts.map((a) => a.group).filter(Boolean))].sort();
    const tags = [...new Set(accounts.flatMap((a) => a.tags))].sort();
    selects.replaceChildren(...[
      groups.length > 0 && pick('分组', 'group', groups.map((g) => [g, g]), '全部分组'),
      tags.length > 0 && pick('标签', 'tag', tags.map((g) => [g, g]), '全部标签'),
      pick('排序', 'sort', Object.entries(SORTS).filter(([k]) => k !== 'priority' || platform.can.edit).map(([k, [t]]) => [k, t])),
      platform.can.checkin && accounts.length > 0 && h('button', { type: 'button', class: 'btn small', 'data-key': 'checkin-all', onclick: async (e) => { e.currentTarget.disabled = true; await checkin(accounts.map((a) => a.id)); } }, '全部签到'),
    ].filter(Boolean));
  }

  function paint() {
    const focused = host.contains(document.activeElement) ? { id: document.activeElement.closest('.arow')?.dataset.id, check: document.activeElement.type === 'checkbox', key: document.activeElement.getAttribute('data-key') } : null;
    paintFilters();
    const text = state.text.trim().toLowerCase();
    shown = accounts.filter((a) => (state.status === 'all' || stateOf(a) === state.status)
      && (!state.group || a.group === state.group)
      && (!state.tag || a.tags.includes(state.tag))
      && (!text || [a.name, a.plan, a.group, ...a.tags, a.note, a.message].filter(Boolean).join(' ').toLowerCase().includes(text)))
      .sort(SORTS[state.sort][1]);
    for (const id of selected) if (!shown.some((a) => a.id === id)) selected.delete(id);

    if (!accounts.length) {
      host.replaceChildren(h('div', { class: 'panel' }, empty(platform.message || '还没有账号', canAdd(platform) && h('button', { type: 'button', class: 'btn solid', onclick: () => addAccount(platform, ctx) }, '添加账号'))));
      return;
    }
    table.className = `accounts panel${platform.can.edit ? '' : ' no-priority'}${platform.can.checkin ? ' has-checkin' : ''}`;
    listHead.replaceChildren(...[
      check(false, '全选当前列表', (on) => { shown.forEach((a) => (on ? selected.add(a.id) : selected.delete(a.id))); paintSelection(); }),
      h('span', { class: 'head-label' }, '全选'),
      h('span', null, '账号'), h('span', null, '状态'), h('span', null, '剩余 · 恢复'),
      platform.can.edit && h('span', { class: 'aprio' }, '优先级'),
      platform.can.checkin && h('span', { class: 'asign' }, '签到'),
      h('span', null, '最近错误'),
    ].filter(Boolean));
    list.replaceChildren(...shown.map(row));
    const rows = list.querySelectorAll('.arow');
    const current = [...rows].find((r) => r.dataset.id === cursor) || rows[0];
    if (current) current.tabIndex = 0;
    count.textContent = shown.length === accounts.length ? `${accounts.length} 个` : `${shown.length} / ${accounts.length} 个`;
    const toolbar = h('div', { class: 'toolbar' }, chips, selects);
    host.replaceChildren(toolbar, shown.length ? table : h('div', { class: 'panel' }, empty('没有找到', h('button', { type: 'button', class: 'btn', onclick: () => {
      Object.assign(state, { status: 'all', group: '', tag: '', text: '' });
      searchInput.value = '';
      paint();
    } }, '清除筛选'))), count, bulk);
    paintSelection();
    if (focused?.id) {
      const node = list.querySelector(`[data-id="${CSS.escape(focused.id)}"]`);
      (focused.check ? node?.querySelector('input') : node)?.focus({ preventScroll: true });
    } else if (focused?.key) host.querySelector(`[data-key="${CSS.escape(focused.key)}"]`)?.focus({ preventScroll: true });
  }

  // ---------- 键盘：↑↓ / j k 移动，空格选中，回车打开，Ctrl+A 全选，Esc 取消选择 ----------
  list.addEventListener('keydown', (e) => {
    const node = e.target.closest('.arow');
    if (!node) return;
    const rows = [...list.querySelectorAll('.arow')];
    const i = rows.indexOf(node);
    const move = (n) => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, n))];
      node.tabIndex = -1; next.tabIndex = 0; cursor = next.dataset.id;
      next.focus();
    };
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
    if (step) { e.preventDefault(); move(i + step); }
    else if (e.key === 'Home') { e.preventDefault(); move(0); }
    else if (e.key === 'End') { e.preventDefault(); move(rows.length - 1); }
    else if (e.key === 'Enter' && e.target === node) { e.preventDefault(); cursor = node.dataset.id; detail(node.dataset.id); }
    else if (e.key === ' ' && e.target === node) {
      e.preventDefault();
      const id = node.dataset.id;
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      paintSelection();
    } else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      shown.forEach((a) => selected.add(a.id));
      paintSelection();
    } else if (e.key === 'Escape') { selected.clear(); paintSelection(); }
  });

  // ---------- 详情 ----------
  function detail(id) {
    const content = h('div', { tabindex: '-1', autofocus: true });
    const view = modal({ title: account(id).name, className: 'drawer', body: content, onClose: () => { open = null; } });
    const draw = () => {
      const a = account(id);
      if (!a) { view.close(); return; }
      // 正在打字时后台刷新不重画
      if (content.querySelector('input:focus')) return;
      const s = stateOf(a);
      const focused = view.dialog.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
      const field = (label, control) => h('label', { class: 'field' }, h('span', null, label), control);
      const save = async (body, done) => { document.activeElement?.blur(); await change([a.id], body, done); };
      const input = (key, value, props = {}) => h('input', { value: String(value), autocomplete: 'off', 'data-key': key, ...props });
      const on = (node, fn) => { node.addEventListener('change', fn); return node; };

      const group = input('group', a.group, { maxlength: '40' });
      on(group, () => save({ group: group.value.trim() }, '分组已改'));
      const tags = input('tags', a.tags.join(' '), { placeholder: '空格分开' });
      on(tags, () => save({ tags: splitTags(tags.value) }, '标签已改'));
      const priority = platform.can.edit && input('priority', a.priority, { type: 'number', min: '-1000', max: '1000', step: '1' });
      if (priority) on(priority, () => save({ priority: Number(priority.value) }, '优先级已改'));
      const note = platform.can.edit && input('note', a.note, { maxlength: '200' });
      if (note) on(note, () => save({ note: note.value.trim() }, '备注已改'));
      // 代理只能写进去，读不回来
      const proxy = platform.can.edit && input('proxy', '', { placeholder: 'socks5://', spellcheck: 'false', 'aria-label': '代理地址' });
      const proxyRow = proxy && h('form', { class: 'field', onsubmit: (e) => { e.preventDefault(); if (proxy.value.trim()) save({ proxyUrl: proxy.value.trim() }, '代理已设置'); } },
        h('span', null, '代理'), h('span', { class: 'inline' }, proxy,
          h('button', { type: 'submit', class: 'btn small' }, '设置'),
          h('button', { type: 'button', class: 'btn small quiet', 'data-key': 'proxy-clear', onclick: () => save({ proxyUrl: '' }, '代理已清除') }, '清除')));

      content.replaceChildren(...[
        h('p', null, h('span', { class: `state-dot ${s}` }, STATES[s]), a.plan && h('span', { class: 'faint' }, ` · ${a.plan}`)),
        h('dl', { class: 'kv' }, [
          s === 'cooling' && ['恢复', a.resumesAt ? recovery(a.resumesAt) : '查不到'],
          a.checkin && ['上次签到', h('span', { class: a.checkin.ok === false ? 'bad' : '' }, a.checkin.at ? `${stamp(a.checkin.at)}${a.checkin.ok === null ? '' : a.checkin.ok ? ' 成功' : ` ${a.checkin.message}`}` : '还没签')],
          a.checkin && a.checkin.auto !== null && ['自动签到', toggle(a.checkin.auto, '自动签到', (on) => change([a.id], { autoCheckin: on }, on ? '已打开' : '已关掉'))],
          a.message && ['最近错误', h('span', { class: s === 'expired' ? 'bad' : '' }, a.message)],
          ['上次检查', a.checking ? '查询中' : a.checkedAt ? ago(a.checkedAt) : '从未'],
          a.success !== null && ['请求', `成功 ${int(a.success)} · 失败 ${int(a.failed)}`],
          a.addedAt && ['添加于', date(a.addedAt)],
        ].filter(Boolean).flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
        h('section', null, h('h3', null, '剩余'), windows(a.quota)),
        h('section', null, field('分组', group), field('标签', tags), priority && field('优先级', priority), note && field('备注', note), proxyRow),
        h('div', { class: 'actions' },
          platform.can.remove && h('button', { type: 'button', class: 'btn danger', 'data-key': 'delete', onclick: () => remove([a.id]) }, icon('trash'), '删除'),
          canExport(platform) && h('button', { type: 'button', class: 'btn', 'data-key': 'export', onclick: () => exportAccounts({ platform: platform.id, ids: [a.id] }, ` ${a.name}`) }, icon('download'), '导出'),
          s === 'expired' && platform.flow && h('button', { type: 'button', class: 'btn', 'data-key': 'relogin', onclick: () => { view.close(); addAccount(platform, ctx); } }, '重新登录'),
          platform.can.checkin && h('button', { type: 'button', class: 'btn', 'data-key': 'checkin', onclick: async (e) => { e.currentTarget.disabled = true; await checkin([a.id]); draw(); } }, '签到'),
          platform.can.refresh && h('button', { type: 'button', class: 'btn', 'data-key': 'refresh', onclick: async (e) => { e.currentTarget.disabled = true; await refresh([a.id]); draw(); } }, icon('refresh'), '刷新'),
          platform.can.toggle && h('button', { type: 'button', class: `btn ${a.enabled ? '' : 'solid'}`, 'data-key': 'flip', onclick: async () => {
            if (a.enabled && !(await confirm({ title: `停用 ${a.name}？`, detail: '停用后不再从这个账号取额度', action: '停用' }))) return;
            await change([a.id], { enabled: !a.enabled }, a.enabled ? '已停用' : '已启用');
          } }, a.enabled ? '停用' : '启用'),
        ),
      ].filter(Boolean));
      if (focused) content.querySelector(`[data-key="${focused}"]`)?.focus();
    };
    open = draw;
    draw();
  }

  fetchList();
  return {
    search,
    update: (next) => { const changed = next !== platform; platform = next; if (changed) fetchList(true); },
    reload: () => fetchList(true),
    dispose: () => { dead = true; clearTimeout(timer); },
  };
}
