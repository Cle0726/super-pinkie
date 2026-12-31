// 号池：每个账号是一瓶墨水，瓶里剩多少就是额度还剩多少。点瓶子看细节。
import { api } from '../api.js';
import { h, s, icon, load, empty, toast, confirm, attempt, modal, loading } from '../ui.js';
import { measure, elapsed } from '../measure.js';
import { ago, until, stamp } from '../fmt.js';

const HOUR = 3600e3;
// 额度窗口的长度（画时间指针用）；积分之类没有窗口
const spanOf = (name) => {
  if (name === '每周') return 7 * 24 * HOUR;
  const m = /^(\d+) (小时|天)$/.exec(name);
  return m ? Number(m[1]) * (m[2] === '天' ? 24 : 1) * HOUR : null;
};
const STATES = { ready: '可用', cooling: '冷却中', expired: '登录失效', off: '已停用' };
const FILTERS = [['all', '全部'], ['ready', '可用'], ['cooling', '冷却中'], ['expired', '登录失效'], ['off', '已停用']];
const stateOf = (a) => (a.enabled ? a.state : 'off');
// 剩余 = 最紧的那个额度
const remaining = (a) => (a.quota?.length ? Math.max(0, 100 - Math.max(...a.quota.map((q) => q.usedPercent))) : null);

const BODY = 'M22 20h20v7q0 3 5 5 9 4 9 13v24q0 7-7 7H15q-7 0-7-7V45q0-9 9-13 5-2 5-5Z';
let clipSeq = 0;
function bottle(a) {
  const state = stateOf(a);
  const left = remaining(a);
  const id = `bottle-${++clipSeq}`;
  // 瓶身从 y=32 到 y=76
  // 查不到额度的画一瓶淡墨
  const level = left ?? 100;
  const top = 76 - 44 * (level / 100);
  return s('svg', { viewBox: '0 0 64 82', class: `inkwell ${state}${left === null ? ' unknown' : state === 'ready' && left <= 20 ? ' low' : ''}`, 'aria-hidden': 'true' },
    s('clipPath', { id }, s('path', { d: BODY })),
    s('path', { d: BODY, class: 'glass' }),
    state !== 'expired' && level > 0 && s('g', { 'clip-path': `url(#${id})` },
      s('rect', { x: '0', y: String(top), width: '64', height: String(82 - top), class: 'liquid' }),
      s('line', { x1: '0', x2: '64', y1: String(top), y2: String(top), class: 'surface' })),
    s('path', { d: BODY, class: 'outline' }),
    s('path', { d: 'M18 42q-4 3-4 9v14', class: 'glint' }),
    s('rect', { x: '19', y: '14', width: '26', height: '7', rx: '2', class: 'lip' }),
    state === 'off' && s('path', { d: 'M24 14l1.5-10h13L40 14Z', class: 'cork' }),
    state === 'expired' && s('path', { d: 'M40 30l-9 14 7 6-10 13 4 13', class: 'crack' }),
    state === 'cooling' && s('g', { class: 'frost' }, s('circle', { cx: '47', cy: '26', r: '12' }), s('path', { d: 'M47 19v7l5 3' })),
  );
}

const caption = (a) => {
  const state = stateOf(a);
  if (state === 'cooling') return a.resumesAt ? `${until(a.resumesAt)}恢复` : '冷却中';
  if (state !== 'ready') return STATES[state];
  const left = remaining(a);
  return left === null ? '可用' : `剩 ${Math.round(left)}%`;
};

export function pools(host, { alive }) {
  const body = h('div', { class: 'pools' });
  const filters = {};
  let reload;

  function detail(pool, account) {
    const content = h('div');
    modal({ title: account.name, className: 'account', body: content });
    const path = `pools/${encodeURIComponent(pool.id)}/accounts/${encodeURIComponent(account.id)}`;
    const set = (next) => {
      Object.assign(account, next);
      paint();
      paintPool(pool);
    };
    function paint() {
      const state = stateOf(account);
      const refresh = h('button', { type: 'button', class: 'btn', 'data-key': 'refresh', onclick: async () => {
        refresh.disabled = true;
        const res = await attempt(api.post(`${path}/refresh`));
        if (res.ok) { set(res.data); toast('额度已更新'); } else refresh.disabled = false;
        content.querySelector('[data-key="refresh"]')?.focus();
      } }, icon('refresh'), '刷新额度');
      const flip = pool.canToggle !== false && h('button', { type: 'button', class: `btn ${account.enabled ? 'danger' : 'solid'}`, 'data-key': 'flip', onclick: async () => {
        const next = !account.enabled;
        if (!next && !(await confirm({ title: `停用 ${account.name}？`, detail: '停用后不再从这个账号取额度', action: '停用' }))) return;
        const res = await attempt(api.patch(path, { enabled: next }));
        if (res.ok) { set(res.data); toast(next ? '已启用' : '已停用'); content.querySelector('[data-key="flip"]')?.focus(); }
      } }, account.enabled ? '停用' : '启用');

      content.replaceChildren(...[
        h('div', { class: 'account-top' }, bottle(account),
          h('div', null,
            h('p', { class: `account-state ${state}` }, STATES[state]),
            h('p', { class: 'faint' }, [pool.name, account.plan].filter(Boolean).join(' · ')),
            account.message && h('p', null, account.message),
            state === 'cooling' && account.resumesAt && h('p', null, `${stamp(account.resumesAt)} 恢复`),
          ),
        ),
        account.quota?.length
          ? h('ul', { class: 'quotas' }, account.quota.map((q) => h('li', null,
            h('p', null, h('span', null, q.name), h('strong', null, `${Math.round(q.usedPercent)}%`), h('small', null, q.resetsAt ? `${until(q.resetsAt)}重置` : '')),
            measure(q.usedPercent, { pace: spanOf(q.name) && q.resetsAt ? elapsed(q.resetsAt, spanOf(q.name)) : null, label: `${q.name}额度已用` }))))
          : h('p', { class: 'faint' }, '没有额度数据'),
        h('p', { class: 'faint checked' }, account.checkedAt ? `${ago(account.checkedAt)}查过` : '还没查过'),
        h('div', { class: 'actions' }, flip, refresh),
      ].filter(Boolean));
    }
    paint();
  }

  function addAccount(pool) {
    const content = h('div', null, loading());
    let timer = null, open = true;
    const view = modal({ title: `添加 ${pool.name} 账号`, body: content, onClose: () => { open = false; clearTimeout(timer); } });
    const fail = (message) => content.replaceChildren(h('p', { class: 'form-error', role: 'alert' }, message), h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => view.close() }, '关闭')));
    const base = `pools/${encodeURIComponent(pool.id)}/login`;
    (async () => {
      let start;
      try { start = await api.post(base); }
      catch (error) { fail(error.message); return; }
      const safe = /^https?:\/\//i.test(start.url);
      content.replaceChildren(
        ...[
          start.userCode && h('p', { class: 'user-code' }, start.userCode),
          safe
            ? h('a', { class: 'btn solid wide', href: start.url, target: '_blank', rel: 'noopener noreferrer' }, '打开登录页', icon('next'))
            : h('p', { class: 'login-url' }, start.url),
          h('p', { class: 'faint waiting', role: 'status' }, '等待登录完成…'),
        ].filter(Boolean),
      );
      const poll = async () => {
        if (!open) return;
        try {
          const res = await api.get(`${base}/${encodeURIComponent(start.loginId)}`);
          if (!open) return;
          if (res.state === 'done') { view.close(); toast(res.message || '已添加'); reload(true); return; }
          if (res.state === 'failed') { fail(res.message || '登录失败'); return; }
        } catch (error) {
          if (error.status && error.status < 500) { fail(error.message); return; }
        }
        timer = setTimeout(poll, 3000);
      };
      timer = setTimeout(poll, 3000);
    })();
  }

  function unlockForm(pool) {
    const password = h('input', { type: 'password', autocomplete: 'off', required: true, 'aria-label': `${pool.name} 面板密码`, placeholder: '面板密码', 'data-key': 'unlock' });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '解锁');
    return h('form', { class: 'unlock', onsubmit: async (e) => {
      e.preventDefault();
      submit.disabled = true;
      const res = await attempt(api.post(`pools/${encodeURIComponent(pool.id)}/unlock`, { password: password.value }));
      if (res.ok) reload(true);
      else { submit.disabled = false; password.select(); }
    } }, password, submit);
  }

  function paintPool(pool) {
    const node = body.querySelector(`[data-pool="${CSS.escape(pool.id)}"]`);
    if (!node) return;
    const filter = filters[pool.id] || 'all';
    const counts = { all: pool.accounts.length, ready: 0, cooling: 0, expired: 0, off: 0 };
    pool.accounts.forEach((a) => counts[stateOf(a)]++);
    const shown = pool.accounts.filter((a) => filter === 'all' || stateOf(a) === filter);
    const hadFocus = node.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
    // 正在输密码时后台刷新不重画
    if (hadFocus === 'unlock' && pool.locked) return;

    node.replaceChildren(
      ...[
        h('header', null,
          h('h2', null, pool.name),
          h('p', { class: 'tally' }, pool.locked ? h('span', { class: 'stamp' }, '已上锁') : [h('strong', null, String(counts.ready)), h('span', null, ` / ${counts.all} 可用`)]),
          pool.canLogin && !pool.locked && h('button', { type: 'button', class: 'btn small', onclick: () => addAccount(pool) }, icon('plus'), '添加账号'),
        ),
        pool.accounts.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': `${pool.name} 筛选` }, FILTERS.filter(([id]) => id === 'all' || counts[id]).map(([id, name]) => h('button', {
          type: 'button', class: 'chip', 'aria-pressed': String(filter === id), 'data-key': `f-${id}`,
          onclick: () => { filters[pool.id] = id; paintPool(pool); },
        }, name, h('b', null, String(counts[id]))))),
        pool.accounts.length
          ? h('ul', { class: 'shelf' }, shown.map((a) => h('li', null, h('button', {
            type: 'button', class: `bottle ${stateOf(a)}`, 'data-key': a.id,
            'aria-label': `${a.name}，${STATES[stateOf(a)]}，${caption(a)}`, title: a.name,
            onclick: () => detail(pool, a),
          }, bottle(a), h('span', { class: 'bottle-name' }, a.name.split('@')[0]), h('span', { class: 'bottle-note' }, caption(a))))))
          : pool.locked ? unlockForm(pool) : empty(pool.message || '这个号池还没有账号'),
      ].filter(Boolean),
    );
    if (hadFocus) node.querySelector(`[data-key="${CSS.escape(hadFocus)}"]`)?.focus();
  }

  host.append(h('div', { class: 'page-head' }, h('h1', null, '号池')), body);
  reload = load(body, () => api.get('pools'), (data) => {
    if (!data.length) return empty('还没有号池');
    queueMicrotask(() => data.forEach(paintPool));
    return data.map((p) => h('section', { class: 'card pool', 'data-pool': p.id }));
  }, alive);
  const timer = setInterval(() => { if (!document.hidden && !document.querySelector('dialog[open]') && !body.querySelector('.unlock :focus')) reload(true); }, 60e3);
  return { dispose: () => clearInterval(timer) };
}
