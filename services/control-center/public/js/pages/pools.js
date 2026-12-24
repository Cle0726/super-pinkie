// 账号管理台：平台总览（要处理的排最前）→ 平台里的账号表 / 设置。
import { h, icon, load, empty, attempt, loading } from '../ui.js';
import { api } from '../api.js';
import { can, base, loadPlatforms, counts, platformWindows, todos, urgency, windows } from '../pools/model.js';
import { accountsView } from '../pools/accounts.js';
import { addAccount, customForm, channelForm } from '../pools/forms.js';
import { settingsView } from '../pools/settings.js';

export function pools(host, { alive, arg, query }) {
  let platforms = [];
  let id = arg;
  let tab = query.get('tab') || '';
  let view = null; // 当前子视图 { refresh, dispose }
  let text = '';
  const head = h('div', { class: 'page-head' });
  const body = h('div');
  host.append(head, body);

  const find = () => platforms.find((p) => p.id === id);
  const reload = () => run(true);
  const ctx = { alive, reload, platforms: () => platforms };

  // ---------- 总览 ----------
  const overviewRow = (p) => {
    const n = counts(p.accounts);
    const cell = (label, value, cls = '') => h('span', { class: `n ${cls}${value ? '' : ' zero'}`, 'data-label': label }, p.locked ? '—' : String(value));
    return h('li', null, h('a', { class: 'prow', href: `#/pools/${encodeURIComponent(p.id)}` },
      h('span', { class: 'pname' }, h('strong', { class: 'clip', title: p.name }, p.name), h('small', null, p.locked ? '' : `${n.all} 个账号`)),
      cell('可用', n.ready), cell('冷却', n.cooling), cell('失效', n.expired, 'expired'), cell('停用', n.off),
      windows(platformWindows(p.accounts), { reset: false }),
      h('span', { class: 'todo' }, todos(p).map((t) => h('span', { class: t.tone }, t.text))),
    ));
  };

  function paintOverview() {
    const list = h('ul');
    const paintList = () => {
      const shown = platforms
        .filter((p) => !text || p.name.toLowerCase().includes(text))
        .sort((a, b) => urgency(a) - urgency(b) || b.accounts.length - a.accounts.length);
      list.replaceChildren(...(shown.length ? shown.map(overviewRow) : [h('li', null, empty('没有找到'))]));
    };
    const search = h('input', { type: 'search', placeholder: '找平台  /', 'aria-label': '按名字找平台', value: text, autocomplete: 'off', 'data-search': true });
    search.addEventListener('input', () => { text = search.value.trim().toLowerCase(); paintList(); });
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('a')?.click(); } });
    const focused = head.contains(document.activeElement) && document.activeElement.matches('[data-search]');
    head.replaceChildren(...[
      h('h1', null, '账号'),
      platforms.length > 0 && h('div', { class: 'search' }, icon('search'), search),
      platforms.some((p) => can(p, 'custom')) && h('button', { type: 'button', class: 'btn', onclick: () => customForm(null, ctx) }, icon('plus'), '自定义平台'),
    ].filter(Boolean));
    if (focused) search.focus();
    if (!platforms.length) { body.replaceChildren(empty('还没有平台')); return; }
    paintList();
    body.replaceChildren(h('div', { class: 'panel platforms' },
      h('div', { class: 'prow head', 'aria-hidden': 'true' }, ['平台', '可用', '冷却', '失效', '停用', '额度已用', '待处理'].map((t, i) => h('span', { class: i && i < 5 ? 'n' : '' }, t))),
      list,
    ));
  }

  // ---------- 单个平台 ----------
  function unlockForm(p) {
    const password = h('input', { type: 'password', autocomplete: 'off', required: true, autofocus: true, 'aria-label': `${p.name} 面板密码`, placeholder: '面板密码' });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '解锁');
    return h('form', { class: 'state', onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      const res = await attempt(api.post(`${base(p)}/unlock`, { password: password.value }));
      if (res.ok) { view = null; await reload(); }
      else { submit.disabled = false; password.select(); }
    } }, h('p', null, '已上锁'), h('div', { class: 'selects' }, password, submit));
  }

  function paintPlatform() {
    const p = find();
    const back = h('a', { class: 'icon-btn', href: '#/pools', 'aria-label': '返回全部平台', title: '返回' }, icon('back'));
    if (!p) {
      head.replaceChildren(h('div', { class: 'crumb' }, back, h('h1', null, '账号')));
      body.replaceChildren(empty('没有这个平台'));
      return;
    }
    if (view && view.id === p.id && view.tab === tab) { view.refresh(p); paintHead(p, back); return; }
    view?.dispose?.();
    view = null;
    paintHead(p, back);
    if (p.locked) { body.replaceChildren(unlockForm(p)); return; }
    const tabs = can(p, 'settings') && h('nav', { class: 'tabs', 'aria-label': p.name }, [['', '账号'], ['settings', '设置']].map(([t, name]) => h('a', { href: `#/pools/${encodeURIComponent(p.id)}${t ? `?tab=${t}` : ''}`, 'aria-current': tab === t ? 'page' : null }, name)));
    const content = h('div');
    body.replaceChildren(...[tabs, content].filter(Boolean));
    view = tab === 'settings' && tabs ? settingsView(content, p, ctx) : accountsView(content, p, ctx);
    Object.assign(view, { id: p.id, tab });
  }

  function paintHead(p, back) {
    const keep = head.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
    const search = view?.search;
    const searching = search && document.activeElement === search.querySelector('input');
    head.replaceChildren(...[
      h('div', { class: 'crumb' }, back, h('h1', null, p.name)),
      !p.locked && tab !== 'settings' && search,
      !p.locked && p.custom && can(p, 'custom') && h('button', { type: 'button', class: 'btn', 'data-key': 'edit', onclick: () => customForm(p, ctx) }, '编辑平台'),
      !p.locked && can(p, 'channel') && h('button', { type: 'button', class: 'btn', 'data-key': 'channel', onclick: () => channelForm(platforms, p, ctx) }, icon('link'), '建线路'),
      !p.locked && ['web', 'device', 'paste', 'import'].some((m) => can(p, m)) && h('button', { type: 'button', class: 'btn solid', 'data-key': 'add', onclick: () => addAccount(p, ctx) }, icon('plus'), '添加账号'),
    ].filter(Boolean));
    if (keep) head.querySelector(`[data-key="${keep}"]`)?.focus();
    if (searching) search.querySelector('input').focus();
  }

  function paint() {
    if (id) paintPlatform();
    else { view?.dispose?.(); view = null; paintOverview(); }
    // 子视图建好后标题栏才拿得到搜索框
    if (id && view?.search && !head.contains(view.search)) paintPlatform();
  }

  const run = load(body, loadPlatforms, (data) => {
    platforms = data;
    queueMicrotask(paint);
    // 静默刷新时保留现在的内容，马上由 paint 接手
    return view ? [...body.childNodes] : loading();
  }, alive);

  const busy = () => document.querySelector('dialog[open]') || body.querySelector('input:not([type=checkbox]):focus, textarea:focus, select:focus') || tab === 'settings';
  const timer = setInterval(() => { if (!document.hidden && !busy()) run(true); }, 60e3);
  const onKey = (e) => {
    if (e.key !== '/' || e.target.closest?.('input, textarea, select, dialog')) return;
    const input = head.querySelector('input[type=search]');
    if (input) { e.preventDefault(); input.focus(); }
  };
  document.addEventListener('keydown', onKey);

  return {
    update: (next, q) => {
      const changed = next !== id || (q.get('tab') || '') !== tab;
      id = next; tab = q.get('tab') || '';
      if (changed) { paint(); window.scrollTo(0, 0); }
    },
    dispose: () => { clearInterval(timer); document.removeEventListener('keydown', onKey); view?.dispose?.(); },
  };
}
