// 账号管理台：平台总览（要处理的排最前）→ 平台里的账号表 / 模型映射；自定义平台看地址和模型。
import { h, icon, load, empty, failed, attempt, loading, toast, segmented } from '../ui.js';
import { api } from '../api.js';
import { base, isCustom, isCore, canAdd, todos, urgency, windows, platforms as fetchPlatforms } from '../pools/model.js';
import { accountsView } from '../pools/accounts.js';
import { addAccount, importAccounts, exportAccounts, customForm, channelForm } from '../pools/forms.js';
import { aliasView, customView } from '../pools/settings.js';

export function pools(host, { alive, arg, query }) {
  let platforms = [];
  let message = '';
  let strategy = null; // 调度方式是全局的，取不到就不显示
  let id = arg;
  let tab = query.get('tab') || '';
  let view = null; // 当前子视图 { id, tab, update, dispose, search }
  let text = '';
  let soon = null;
  const head = h('div', { class: 'page-head' });
  const body = h('div');
  host.append(head, body);

  const find = () => platforms.find((p) => p.id === id);
  const reload = () => run(true);
  const ctx = { alive, reload, platforms: () => platforms };

  // ---------- 总览 ----------
  const overviewRow = (p) => {
    const custom = isCustom(p);
    const cell = (label, value, cls = '') => h('span', { class: `n ${cls}${value ? '' : ' zero'}`, 'data-label': label }, p.locked || custom ? '' : String(value));
    return h('li', null, h('a', { class: 'prow', href: `#/pools/${encodeURIComponent(p.id)}` },
      h('span', { class: 'pname' }, h('strong', { class: 'clip', title: p.name }, p.name, p.selfUse && h('span', { class: 'badge' }, '仅自用')), h('small', null, p.locked ? '' : custom ? `${p.keys} 把钥匙 · ${p.models.length ? `${p.models.length} 个模型` : '全部模型'}` : `${p.total} 个账号`)),
      cell('可用', p.ready), cell('冷却', p.cooling), cell('失效', p.expired, 'expired'), cell('停用', p.off),
      windows(p.windows, { reset: false }),
      h('span', { class: 'todo' }, todos(p).map((t) => h('span', { class: t.tone }, t.text))),
    ));
  };

  function paintOverview() {
    const list = h('ul');
    const paintList = () => {
      const shown = platforms
        .filter((p) => !text || p.name.toLowerCase().includes(text))
        .sort((a, b) => urgency(a) - urgency(b) || b.total - a.total);
      list.replaceChildren(...(shown.length ? shown.map(overviewRow) : [h('li', null, empty('没有找到'))]));
    };
    const search = h('input', { type: 'search', placeholder: '找平台  /', 'aria-label': '按名字找平台', value: text, autocomplete: 'off', 'data-search': true });
    search.addEventListener('input', () => { text = search.value.trim().toLowerCase(); paintList(); });
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('a')?.click(); } });
    const focused = head.contains(document.activeElement) && document.activeElement.matches('[data-search]');
    const pick = strategy && segmented([['turns', '轮流'], ['first', '用完一个再换']], strategy, '调度方式', async (next) => {
      const res = await attempt(api.patch('platforms/settings', { strategy: next }));
      if (!res.ok) return false;
      strategy = res.data.strategy;
      toast('已保存');
      return true;
    });
    if (pick) pick.classList.add('strategy');
    head.replaceChildren(...[
      h('h1', null, '账号'),
      pick,
      platforms.length > 0 && h('div', { class: 'search' }, icon('search'), search),
      !message && h('button', { type: 'button', class: 'btn', 'data-key': 'custom', onclick: () => customForm(null, ctx) }, icon('plus'), '添加钥匙'),
      !message && platforms.some((p) => isCore(p) && p.total) && h('button', { type: 'button', class: 'btn', 'data-key': 'export', onclick: () => exportAccounts({}, '全部账号') }, icon('download'), '导出'),
      !message && h('button', { type: 'button', class: 'btn solid', 'data-key': 'import', onclick: () => importAccounts(ctx) }, icon('upload'), '导入'),
    ].filter(Boolean));
    if (focused) search.focus();
    const notice = message && h('p', { class: 'notice', role: 'alert' }, message, h('button', { type: 'button', class: 'btn small', onclick: () => run() }, '重试'));
    if (!platforms.length) { body.replaceChildren(...[notice, empty('还没有平台')].filter(Boolean)); return; }
    paintList();
    body.replaceChildren(...[notice, h('div', { class: 'panel platforms' },
      h('div', { class: 'prow head', 'aria-hidden': 'true' }, ['平台', '可用', '冷却', '失效', '停用', '额度已用', '待处理'].map((t, i) => h('span', { class: i && i < 5 ? 'n' : '' }, t))),
      list,
    )].filter(Boolean));
  }

  // ---------- 单个平台 ----------
  function unlockForm(p) {
    const password = h('input', { type: 'password', autocomplete: 'off', required: true, autofocus: true, 'aria-label': `${p.name} 面板密码`, placeholder: '面板密码' });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '解锁');
    return h('form', { class: 'state', onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      const res = await attempt(api.post(`${base(p)}/unlock`, { password: password.value }));
      if (res.ok) { view = null; await run(); }
      else { submit.disabled = false; password.select(); }
    } }, h('p', null, '已上锁'), h('div', { class: 'selects' }, password, submit));
  }

  function drop() { view?.dispose?.(); view = null; }

  function paintPlatform() {
    const p = find();
    const back = h('a', { class: 'icon-btn', href: '#/pools', 'aria-label': '返回全部平台', title: '返回' }, icon('back'));
    if (!p) {
      drop();
      head.replaceChildren(h('div', { class: 'crumb' }, back, h('h1', null, '账号')));
      body.replaceChildren(message ? failed(new Error(message), () => run()) : empty('没有这个平台'));
      return;
    }
    if (view && view.id === p.id && view.tab === tab && !p.locked) { view.update(p); paintHead(p, back); return; }
    drop();
    if (p.locked) { paintHead(p, back); body.replaceChildren(unlockForm(p)); return; }
    const tabs = isCore(p) && p.can.aliases !== false && h('nav', { class: 'tabs', 'aria-label': p.name }, [['', '账号'], ['aliases', '模型映射']].map(([t, name]) => h('a', { href: `#/pools/${encodeURIComponent(p.id)}${t ? `?tab=${t}` : ''}`, 'aria-current': tab === t ? 'page' : null }, name)));
    const content = h('div');
    body.replaceChildren(...[p.message && h('p', { class: 'notice', role: 'alert' }, p.message), tabs, content].filter(Boolean));
    view = isCustom(p) ? customView(content, p, ctx) : tab === 'aliases' && tabs ? aliasView(content, p, ctx) : accountsView(content, p, ctx);
    Object.assign(view, { id: p.id, tab });
    paintHead(p, back);
  }

  function paintHead(p, back) {
    const keep = head.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
    const search = view?.search;
    const searching = search && document.activeElement === search.querySelector('input');
    head.replaceChildren(...[
      h('div', { class: 'crumb' }, back, h('h1', null, p.name)),
      search,
      !p.locked && isCustom(p) && h('button', { type: 'button', class: 'btn', 'data-key': 'edit', onclick: () => customForm(p, ctx) }, '编辑'),
      !p.locked && p.can.models && h('button', { type: 'button', class: 'btn', 'data-key': 'channel', onclick: () => channelForm(platforms, p, ctx) }, icon('link'), '建线路'),
      isCore(p) && p.total > 0 && h('button', { type: 'button', class: 'btn', 'data-key': 'export', onclick: () => exportAccounts({ platform: p.id }, ` ${p.name} 的全部账号`) }, icon('download'), '导出'),
      !p.locked && canAdd(p) && h('button', { type: 'button', class: 'btn solid', 'data-key': 'add', onclick: () => addAccount(p, ctx) }, icon('plus'), '添加账号'),
    ].filter(Boolean));
    if (keep) head.querySelector(`[data-key="${keep}"]`)?.focus();
    if (searching) search.querySelector('input').focus();
  }

  function paint() {
    if (id) paintPlatform();
    else { drop(); paintOverview(); }
  }

  const fetchAll = async () => {
    const [data, settings] = await Promise.all([fetchPlatforms(), strategy ? { strategy } : api.get('platforms/settings').catch(() => null)]);
    return { ...data, strategy: settings?.strategy ?? null };
  };
  const run = load(body, fetchAll, (data) => {
    platforms = data.platforms;
    message = data.message;
    strategy = data.strategy;
    queueMicrotask(paint);
    // 静默刷新时保留现在的内容，马上由 paint 接手
    return view ? [...body.childNodes] : loading();
  }, alive);

  // 额度是后面慢慢补的，头一次进总览过几秒再取一次
  soon = setTimeout(() => { if (!id && !document.querySelector('dialog[open]')) run(true); }, 5000);
  const busy = () => document.querySelector('dialog[open]') || body.querySelector('input:not([type=checkbox]):focus, textarea:focus, select:focus') || tab;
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
    dispose: () => { clearInterval(timer); clearTimeout(soon); document.removeEventListener('keydown', onKey); drop(); },
  };
}
