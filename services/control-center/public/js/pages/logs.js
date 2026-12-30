// 记录：请求流水 / 失败请求 / 管理操作。
import { api } from '../api.js';
import { h, load, empty, attempt, segmented, loading } from '../ui.js';
import { int, stamp } from '../fmt.js';

const cost = (n) => '$' + (Number(n) || 0).toFixed(n && n < 0.01 ? 4 : 2);

export function logs(host, { alive, query }) {
  const initial = query.get('kind');
  let kind = ['request', 'failed', 'admin'].includes(initial) ? initial : 'request';
  let member = query.get('member') || '';
  let turn = 0; // 切换筛选时丢掉旧请求
  const body = h('div');

  const who = h('select', { 'aria-label': '会员' }, h('option', { value: '' }, '全部会员'));
  who.addEventListener('change', () => { member = who.value; show(); });
  api.get('members').then((list) => {
    who.append(...list.slice().sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN')).map((m) => h('option', { value: m.id }, m.displayName)));
    who.value = member;
  }).catch(() => {});

  const cell = (label, value, cls) => h('td', { 'data-label': label, class: cls }, value);
  const requestRow = (x) => h('tr', { class: x.ok ? '' : 'failed' },
    cell('时间', stamp(x.at), 'time'),
    cell('会员', x.member, 'member'),
    cell('模型', x.model, 'model'),
    cell('输入', int(x.tokensIn), 'num'),
    cell('输出', int(x.tokensOut), 'num'),
    cell('费用', cost(x.cost), 'num'),
    cell('耗时', `${x.seconds} 秒`, 'num'),
    cell('结果', x.ok ? h('span', { class: 'ok-mark' }, '成功') : h('span', { class: 'bad' }, x.message || '失败'), 'result'),
  );
  const failedRow = (x) => h('tr', { class: 'failed' },
    cell('时间', stamp(x.at), 'time'),
    cell('请求模型', x.model, 'model'),
    cell('状态', h('span', { class: 'bad mono' }, x.status ? `HTTP ${x.status}` : 'ERR'), 'num'),
    cell('耗时', `${x.seconds} 秒`, 'num'),
    cell('尝试链路', x.chain || x.model, 'model'),
    cell('失败原因', h('span', { class: 'bad' }, x.reason || '请求失败'), 'result'),
  );
  const adminRow = (x) => h('tr', null, cell('时间', stamp(x.at), 'time'), cell('操作人', x.who, 'member'), cell('操作', x.what, 'what'));

  function table(rows) {
    const head = kind === 'admin'
      ? ['时间', '操作人', '操作']
      : kind === 'failed'
        ? ['时间', '请求模型', '状态', '耗时', '尝试链路', '失败原因']
        : ['时间', '会员', '模型', '输入', '输出', '费用', '耗时', '结果'];
    return h('table', { class: `table log ${kind}` }, h('thead', null, h('tr', null, head.map((t, i) => h('th', { scope: 'col', class: (kind === 'request' && i >= 3 && i <= 6) || (kind === 'failed' && (i === 2 || i === 3)) ? 'num' : '' }, t)))), rows);
  }

  function show() {
    const mine = ++turn;
    who.hidden = kind !== 'request';
    const shownKind = kind, shownMember = member;
    const path = (before) => `logs?${new URLSearchParams({ kind: shownKind, ...(shownMember && shownKind === 'request' ? { member: shownMember } : {}), ...(before ? { before } : {}) })}`;
    load(body, () => api.get(path()), (page) => {
      if (!page.items.length) return empty(shownKind === 'failed' ? '目前没有失败请求记录' : '没有记录');
      const rows = h('tbody');
      const toRow = shownKind === 'admin' ? adminRow : shownKind === 'failed' ? failedRow : requestRow;
      let next = null;
      const more = h('button', { type: 'button', class: 'btn more', onclick: async () => {
        more.disabled = true;
        const res = await attempt(api.get(path(next)));
        more.disabled = false;
        if (res.ok && mine === turn) add(res.data);
      } }, '更早');
      const add = (p) => {
        rows.append(...p.items.map(toRow));
        next = p.next;
        more.hidden = !next;
      };
      add(page);
      return [h('div', { class: 'ledger log-box' }, table(rows)), more];
    }, () => alive() && mine === turn);
  }

  host.append(
    h('div', { class: 'page-head' }, h('h1', null, '记录')),
    h('div', { class: 'toolbar' }, segmented([['request', '请求'], ['failed', '失败请求'], ['admin', '操作']], kind, '记录类型', (k) => { kind = k; show(); }), h('div', { class: 'selects' }, who)),
    body,
  );
  body.append(loading());
  show();
}
