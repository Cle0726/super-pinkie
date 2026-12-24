// 一个平台的账号表：搜索、筛选、排序、多选批量、单个详情。几百行也直接画，屏幕外的行不排版。
import { api } from '../api.js';
import { h, icon, empty, toast, confirm, attempt, modal } from '../ui.js';
import { ago, stamp, until } from '../fmt.js';
import { STATES, stateOf, can, base, counts, remaining, windows } from './model.js';
import { addAccount } from './forms.js';

const FILTERS = [['all', '全部'], ['ready', '可用'], ['cooling', '冷却中'], ['expired', '登录失效'], ['off', '已停用']];
const RANK = { expired: 0, cooling: 1, ready: 2, off: 3 };
const byName = (a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
const SORTS = {
  state: ['按状态', (a, b) => RANK[stateOf(a)] - RANK[stateOf(b)] || byName(a, b)],
  name: ['按名称', byName],
  left: ['剩余最少', (a, b) => (remaining(a) ?? 101) - (remaining(b) ?? 101) || byName(a, b)],
  reset: ['最早恢复', (a, b) => (a.resumesAt || Infinity) - (b.resumesAt || Infinity) || byName(a, b)],
  priority: ['优先级', (a, b) => (b.priority ?? -1) - (a.priority ?? -1) || byName(a, b)],
};
// 切走再回来，筛选还在
const memory = new Map();

export function accountsView(host, initial, ctx) {
  let platform = initial;
  const state = memory.get(platform.id) || { status: 'all', group: '', tag: '', sort: 'state', text: '' };
  memory.set(platform.id, state);
  const selected = new Set();
  let shown = [];
  let cursor = null;

  const account = (id) => platform.accounts.find((a) => a.id === id);
  const proxyName = (id) => platform.proxies?.find((p) => p.id === id)?.name || '';
  const canBulk = () => ['toggle', 'refresh', 'delete', 'group'].some((c) => can(platform, c));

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
  const none = h('div', { class: 'panel' });

  // ---------- 改动 ----------
  const replace = (next) => {
    const i = platform.accounts.findIndex((a) => a.id === next.id);
    if (i >= 0) platform.accounts[i] = next;
  };
  const drop = (ids) => { platform.accounts = platform.accounts.filter((a) => !ids.includes(a.id)); ids.forEach((id) => selected.delete(id)); };
  const path = (a) => `${base(platform)}/accounts/${encodeURIComponent(a.id)}`;

  async function change(a, body, done) {
    const res = await attempt(api.patch(path(a), body));
    if (!res.ok) return false;
    replace(res.data);
    paint();
    if (done) toast(done);
    return true;
  }
  async function refresh(a) {
    const res = await attempt(api.post(`${path(a)}/refresh`));
    if (!res.ok) return false;
    replace(res.data);
    paint();
    toast('已刷新');
    return true;
  }
  async function remove(ids) {
    const name = ids.length === 1 ? account(ids[0]).name : `${ids.length} 个账号`;
    if (!(await confirm({ title: `删除 ${name}？`, detail: '删除后要重新添加', action: '删除' }))) return false;
    if (ids.length === 1) {
      if (!(await attempt(api.del(path(account(ids[0]))))).ok) return false;
      drop(ids);
    } else if (!(await batch('delete', ids))) return false;
    paint();
    toast(`已删除 ${name}`);
    return true;
  }
  // 批量：{accounts: 改过的, removed: [编号], failed: [{id, message}]}
  async function batch(action, ids, extra) {
    bulk.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const res = await attempt(api.post(`${base(platform)}/accounts/batch`, { ids, action, ...extra }));
    bulk.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    if (!res.ok) return false;
    (res.data.accounts || []).forEach(replace);
    drop(res.data.removed || []);
    const failed = res.data.failed || [];
    if (failed.length) {
      selected.clear();
      failed.forEach((f) => selected.add(f.id));
      toast(`${failed.length} 个没成功：${failed[0].message}`, { bad: true });
    }
    paint();
    return !failed.length;
  }

  function groupDialog(ids) {
    const input = h('input', { maxlength: '30', list: 'groups', autocomplete: 'off', autofocus: true, 'aria-label': '分组名' });
    const m = modal({
      title: `${ids.length} 个账号的分组`,
      body: h('form', { onsubmit: async (e) => {
        e.preventDefault();
        if (await batch('group', ids, { group: input.value.trim() })) { m.close(); toast('已分组'); }
      } },
        input, h('datalist', { id: 'groups' }, (platform.groups || []).map((g) => h('option', { value: g }))),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => m.close() }, '取消'), h('button', { type: 'submit', class: 'btn solid' }, '保存'))),
    });
  }

  // ---------- 批量条 ----------
  function paintBulk() {
    bulk.hidden = !selected.size;
    if (!selected.size) return;
    const ids = () => [...selected];
    const button = (label, fn, cls = '') => h('button', { type: 'button', class: `btn small ${cls}`, 'data-key': label, onclick: fn }, label);
    const run = (action, done) => async () => { const n = selected.size; if (await batch(action, ids())) toast(`${done} ${n} 个`); };
    bulk.replaceChildren(...[
      h('strong', null, `已选 ${selected.size}`),
      can(platform, 'toggle') && button('启用', run('enable', '已启用')),
      can(platform, 'toggle') && button('停用', async () => {
        if (await confirm({ title: `停用 ${selected.size} 个账号？`, action: '停用' })) await run('disable', '已停用')();
      }),
      can(platform, 'refresh') && button('刷新', run('refresh', '已刷新')),
      can(platform, 'group') && button('分组', () => groupDialog(ids())),
      can(platform, 'delete') && button('删除', () => remove(ids()), 'danger'),
      button('取消选择', () => { selected.clear(); paint(); }, 'quiet'),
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
    const error = a.lastError?.message || a.message;
    return [
      canBulk() && check(selected.has(a.id), `选中 ${a.name}`, (on) => { if (on) selected.add(a.id); else selected.delete(a.id); paintSelection(); }),
      h('span', { class: 'aname' }, h('strong', { class: 'clip', title: a.name }, a.name), h('small', { class: 'clip' }, [a.plan, a.group, ...(a.tags || [])].filter(Boolean).join(' · '))),
      h('span', { class: 'astate' }, h('span', { class: `state-dot ${s}` }, STATES[s]),
        h('small', null, s === 'cooling' && a.resumesAt ? `${until(a.resumesAt)}恢复` : a.checkedAt ? `${ago(a.checkedAt)}查过` : '')),
      a.quota?.length ? windows(a.quota) : h('div', { class: 'windows' }),
      hasPriority && h('span', { class: 'aprio', title: '优先级' }, a.priority ?? ''),
      hasProxy && h('span', { class: 'aproxy clip', title: '代理' }, proxyName(a.proxyId)),
      h('span', { class: 'aerr clip', title: error || '' }, error && h('span', { class: s === 'expired' ? 'bad' : '' }, error)),
    ];
  }
  let hasPriority = false, hasProxy = false;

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
    const n = counts(platform.accounts);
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
    const groups = [...new Set(platform.accounts.map((a) => a.group).filter(Boolean))].sort();
    const tags = [...new Set(platform.accounts.flatMap((a) => a.tags || []))].sort();
    selects.replaceChildren(...[
      groups.length > 0 && pick('分组', 'group', groups.map((g) => [g, g]), '全部分组'),
      tags.length > 0 && pick('标签', 'tag', tags.map((g) => [g, g]), '全部标签'),
      pick('排序', 'sort', Object.entries(SORTS).filter(([k]) => k !== 'priority' || hasPriority).map(([k, [t]]) => [k, t])),
    ].filter(Boolean));
  }

  function paint() {
    const accounts = platform.accounts;
    hasPriority = accounts.some((a) => a.priority !== undefined && a.priority !== null);
    hasProxy = accounts.some((a) => a.proxyId);
    const focused = host.contains(document.activeElement) ? { id: document.activeElement.closest('.arow')?.dataset.id, check: document.activeElement.type === 'checkbox', key: document.activeElement.getAttribute('data-key') } : null;

    paintFilters();
    const text = state.text.trim().toLowerCase();
    shown = accounts.filter((a) => (state.status === 'all' || stateOf(a) === state.status)
      && (!state.group || a.group === state.group)
      && (!state.tag || a.tags?.includes(state.tag))
      && (!text || [a.name, a.plan, a.group, ...(a.tags || []), a.message, a.lastError?.message].filter(Boolean).join(' ').toLowerCase().includes(text)))
      .sort(SORTS[state.sort][1]);
    for (const id of selected) if (!shown.some((a) => a.id === id)) selected.delete(id);

    if (!accounts.length) {
      host.replaceChildren(none);
      none.replaceChildren(empty(platform.message || '还没有账号', ['web', 'device', 'paste', 'import'].some((m) => can(platform, m)) && h('button', { type: 'button', class: 'btn solid', onclick: () => addAccount(platform, ctx) }, '添加账号')));
      return;
    }
    table.className = `accounts panel${hasPriority ? '' : ' no-priority'}${hasProxy ? '' : ' no-proxy'}${canBulk() ? '' : ' no-select'}`;
    listHead.replaceChildren(...[
      canBulk() && check(false, '全选当前列表', (on) => { shown.forEach((a) => (on ? selected.add(a.id) : selected.delete(a.id))); paintSelection(); }),
      canBulk() && h('span', { class: 'head-label' }, '全选'),
      h('span', null, '账号'), h('span', null, '状态'), h('span', null, '额度已用'),
      hasPriority && h('span', { class: 'aprio' }, '优先级'), hasProxy && h('span', { class: 'aproxy' }, '代理'),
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
    else if (e.key === ' ' && e.target === node && canBulk()) {
      e.preventDefault();
      const id = node.dataset.id;
      if (selected.has(id)) selected.delete(id); else selected.add(id);
      paintSelection();
    } else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey) && canBulk()) {
      e.preventDefault();
      shown.forEach((a) => selected.add(a.id));
      paintSelection();
    } else if (e.key === 'Escape') { selected.clear(); paintSelection(); }
  });

  // ---------- 详情 ----------
  function detail(id) {
    const content = h('div', { tabindex: '-1', autofocus: true });
    const view = modal({ title: account(id).name, className: 'drawer', body: content });
    const draw = () => {
      const a = account(id);
      if (!a) { view.close(); return; }
      const s = stateOf(a);
      const focused = view.dialog.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
      const after = async (promise) => { await promise; draw(); };
      const field = (label, control) => h('label', { class: 'field' }, h('span', null, label), control);
      const priority = can(platform, 'priority') && h('input', { type: 'number', min: '0', max: '999', value: String(a.priority ?? 0), 'data-key': 'priority' });
      if (priority) priority.addEventListener('change', () => after(change(a, { priority: Number(priority.value) }, '优先级已改')));
      const proxy = can(platform, 'proxy') && h('select', { 'data-key': 'proxy' }, h('option', { value: '' }, '跟平台'), (platform.proxies || []).map((p) => h('option', { value: p.id }, p.name)));
      if (proxy) { proxy.value = a.proxyId || ''; proxy.addEventListener('change', () => after(change(a, { proxyId: proxy.value || null }, '代理已改'))); }
      const group = can(platform, 'group') && h('input', { maxlength: '30', value: a.group || '', autocomplete: 'off', 'data-key': 'group' });
      if (group) group.addEventListener('change', () => after(change(a, { group: group.value.trim() }, '分组已改')));
      const tags = can(platform, 'tags') && h('input', { value: (a.tags || []).join(' '), autocomplete: 'off', placeholder: '空格分开', 'data-key': 'tags' });
      if (tags) tags.addEventListener('change', () => after(change(a, { tags: [...new Set(tags.value.split(/[\s,，]+/).filter(Boolean))] }, '标签已改')));
      const error = a.lastError?.message || a.message;

      content.replaceChildren(...[
        h('p', null, h('span', { class: `state-dot ${s}` }, STATES[s]), a.plan && h('span', { class: 'faint' }, ` · ${a.plan}`)),
        h('dl', { class: 'kv' }, [
          s === 'cooling' && a.resumesAt && ['恢复', stamp(a.resumesAt)],
          error && ['最近错误', h('span', { class: s === 'expired' ? 'bad' : '' }, error, a.lastError?.at ? h('small', { class: 'faint' }, ` ${stamp(a.lastError.at)}`) : null)],
          ['上次检查', a.checkedAt ? ago(a.checkedAt) : '从未'],
        ].filter(Boolean).flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
        a.quota?.length > 0 && h('section', null, h('h3', null, '额度'), windows(a.quota)),
        (priority || proxy || group || tags) && h('section', null,
          priority && field('优先级', priority), proxy && field('代理', proxy), group && field('分组', group), tags && field('标签', tags)),
        h('div', { class: 'actions' },
          can(platform, 'delete') && h('button', { type: 'button', class: 'btn danger', 'data-key': 'delete', onclick: async () => { if (await remove([a.id])) view.close(); } }, icon('trash'), '删除'),
          s === 'expired' && ['web', 'device'].some((m) => can(platform, m)) && h('button', { type: 'button', class: 'btn', 'data-key': 'relogin', onclick: () => { view.close(); addAccount(platform, ctx); } }, '重新登录'),
          can(platform, 'refresh') && h('button', { type: 'button', class: 'btn', 'data-key': 'refresh', onclick: async (e) => { e.currentTarget.disabled = true; await after(refresh(a)); } }, icon('refresh'), '刷新'),
          can(platform, 'toggle') && h('button', { type: 'button', class: `btn ${a.enabled ? '' : 'solid'}`, 'data-key': 'flip', onclick: async () => {
            if (a.enabled && !(await confirm({ title: `停用 ${a.name}？`, detail: '停用后不再从这个账号取额度', action: '停用' }))) return;
            await after(change(a, { enabled: !a.enabled }, a.enabled ? '已停用' : '已启用'));
          } }, a.enabled ? '停用' : '启用'),
        ),
      ].filter(Boolean));
      if (focused) content.querySelector(`[data-key="${focused}"]`)?.focus();
    };
    draw();
  }

  paint();
  return {
    search,
    refresh: (next) => { if (next !== platform) { platform = next; paint(); } },
  };
}
