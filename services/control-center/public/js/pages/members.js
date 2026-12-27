// 会员名册。最常用的操作都在行内：改档位（点一下）、停用（开关）、重置（按钮 + 确认）、单删或勾选批量删除。
import { api } from '../api.js';
import { h, icon, load, empty, toast, confirm, choose, attempt, toggle, segmented, modal, secretOnce, planName, PLAN_NAMES, loading, failed } from '../ui.js';
import { measure, elapsed } from '../measure.js';
import { money, ago, date, until, inputDate, int } from '../fmt.js';

const DAY = 24 * 3600e3;
const PLAN_OPTIONS = Object.entries(PLAN_NAMES);
const isExpired = (m) => !!m.expiresAt && m.expiresAt < Date.now();
const paid = (m) => !!m.plan && m.plan !== 'free';
const isForever = (m) => paid(m) && !m.expiresAt;
const FILTERS = [
  ['all', '全部', () => true],
  ['high', '快用完', (m) => m.plan && m.enabled && m.usedPercent >= 80],
  ['soon', '快到期', (m) => !!m.expiresAt && m.expiresAt - Date.now() < 7 * DAY],
  ['none', '未开通', (m) => !m.plan],
  ['off', '已停用', (m) => !m.enabled],
];
const SORTS = {
  recent: ['最近使用', (a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0)],
  used: ['用得最多', (a, b) => b.usedPercent - a.usedPercent || b.used - a.used],
  name: ['名字', (a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN')],
  expiry: ['最早到期', (a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity)],
};

const monogram = (m) => h('span', { class: `monogram plan-${m.plan || 'none'}`, 'aria-hidden': 'true' }, [...m.displayName][0]?.toUpperCase() || '?');

const stamps = (m) => [
  !m.enabled && h('span', { class: 'badge' }, '停用'),
  isExpired(m) && h('span', { class: 'badge bad' }, '过期'),
];

const expiryText = (m) => {
  if (!m.plan) return '';
  if (!m.expiresAt) return '长期';
  if (isExpired(m)) return `${date(m.expiresAt)}过期`;
  if (m.expiresAt - Date.now() < 7 * DAY) return `${until(m.expiresAt)}到期`;
  // 跨年时写数字，免得一行放不下
  return new Date(m.expiresAt).getFullYear() === new Date().getFullYear() ? `到 ${date(m.expiresAt)}` : `到 ${inputDate(m.expiresAt)}`;
};

// ---------- 三个动作（名册和详情共用） ----------
// 换档 / 续期在后端是重开一期，本周用量从零算起
const startsOver = (m) => (m.used ? `本周已用的 ${money(m.used)} 不带过去` : null);

async function setPlan(m, plan, apply) {
  const term = await choose({
    title: `${m.displayName} ${m.plan ? '改为' : '开通'} ${planName(plan)}`,
    detail: startsOver(m),
    actions: plan === 'free'
      ? [{ value: 'month', label: '改为免费', solid: true, focus: true }]
      : [{ value: 'forever', label: '长期' }, { value: 'month', label: '一个月', solid: true, focus: true }],
  });
  if (!term) return false;
  const res = await attempt(api.patch(`members/${m.id}`, { plan, term }));
  if (!res.ok) return false;
  apply(res.data);
  toast(`${m.displayName} → ${planName(plan)}`);
  return true;
}
async function setTerm(m, term, apply) {
  const label = term === 'forever' ? '改为长期' : isForever(m) ? '改为一个月' : '续一个月';
  if (!(await confirm({ title: `${m.displayName} ${label}？`, detail: startsOver(m), action: label }))) return;
  const before = m.expiresAt;
  const res = await attempt(api.patch(`members/${m.id}`, { term }));
  if (!res.ok) return;
  apply(res.data);
  if (res.data.expiresAt === before) toast('有效期没有变化', { bad: true });
  else toast(res.data.expiresAt ? `到 ${date(res.data.expiresAt)}` : '已改为长期');
}
async function setEnabled(m, enabled, apply) {
  if (!enabled && !(await confirm({ title: `停用 ${m.displayName}？`, detail: '停用后立刻用不了，随时可以再打开', action: '停用' }))) return false;
  const res = await attempt(api.patch(`members/${m.id}`, { enabled }));
  if (!res.ok) return false;
  apply(res.data);
  toast(enabled ? `已启用 ${m.displayName}` : `已停用 ${m.displayName}`);
  return true;
}
async function resetUsage(m, apply) {
  if (!m.plan) { toast('这位会员还没有开通档位，先选档位', { bad: true }); return; }
  const mode = await choose({
    title: `重置 ${m.displayName} 的本周额度？`,
    detail: m.used > 0
      ? `当前已用 ${money(m.used)} / ${money(m.weekly)}；重置后立刻清零并同步最新档位周额度`
      : `当前已用 $0.00 / ${money(m.weekly)}；仍可立即向中转站执行重置并同步最新档位周额度`,
    actions: [
      { value: 'advance', label: '重置并顺延周期' },
      { value: 'reset', label: '立即重置额度', solid: true, focus: true },
    ],
  });
  if (!mode) return;
  const res = await attempt(api.post(`members/${m.id}/reset`, {
    advanceResetTime: mode === 'advance',
    syncPlan: true,
  }));
  if (!res.ok) return;
  apply(res.data);
  toast(`已重置 ${m.displayName} 本周额度（可用 ${money(res.data.weekly)}）`);
}

// 删除确认弹窗（支持单删与勾选批量删除；按中转站安全策略需二次验证管理员密码，绝不保存密码）
function deleteDialog(targets, onDeleted) {
  const many = targets.length > 1;
  const first = targets[0];
  const pwd = h('input', {
    type: 'password', required: true, autocomplete: 'current-password', autofocus: true,
    placeholder: '输入当前管理员登录密码',
  });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn danger-solid' }, icon('trash'), many ? `永久删除 ${targets.length} 位会员` : '永久删除');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const password = pwd.value;
      if (!password) { error.textContent = '请输入管理员密码以确认删除。'; pwd.focus(); return; }
      error.textContent = '';
      submit.disabled = true;
      try {
        if (!many) {
          await api.post(`members/${first.id}/delete`, { password });
          view.close();
          onDeleted([first.id]);
          toast(`已删除会员 ${first.displayName}（${first.username}）`);
        } else {
          const out = await api.post('members/remove', { ids: targets.map((t) => t.id), password });
          const doneIds = (out.done || []).map((x) => x.id);
          const failed = out.failed || [];
          if (!doneIds.length && failed.length) {
            error.textContent = failed[0].message || '删除没有成功。';
            return;
          }
          view.close();
          if (doneIds.length) onDeleted(doneIds);
          if (failed.length) toast(`已删除 ${doneIds.length} 位，${failed.length} 位未成功：${failed[0].message}`, { bad: true });
          else toast(`已批量删除 ${doneIds.length} 位会员`);
        }
      } catch (err) {
        error.textContent = err.message || '删除失败，请重试。';
        pwd.select();
        pwd.focus();
      } finally {
        submit.disabled = false;
      }
    },
  },
  h('p', { class: 'confirm-detail' },
    many
      ? `即将永久删除以下 ${targets.length} 位会员账号。中转站账号、有效订阅及已绑定设备将一并清理，无法恢复。`
      : `即将永久删除「${first.displayName}（${first.username}）」。中转站账号、有效订阅及已绑定设备将一并清理，无法恢复。`,
  ),
  many && h('ul', { class: 'del-targets' }, targets.map((t) => h('li', null, h('strong', null, t.displayName), h('small', null, t.username)))),
  h('label', { class: 'field' }, h('span', null, '管理员密码'), pwd),
  error,
  h('div', { class: 'actions' },
    h('button', { type: 'button', class: 'btn quiet', onclick: () => view.close() }, '取消'),
    submit,
  ));
  const view = modal({ title: many ? `删除 ${targets.length} 位会员？` : `删除 ${first.displayName}？`, className: 'confirm', body: form });
}

// ---------- 名册一行 ----------
function row(m, { apply, remove, checked, onPick }) {
  const off = !m.plan;
  return h('li', { class: `entry${m.enabled ? '' : ' disabled'}${checked ? ' selected' : ''}`, 'data-id': m.id },
    h('label', { class: 'mcheck', 'aria-label': `选择 ${m.displayName}` },
      h('input', { type: 'checkbox', checked, onchange: (e) => onPick(m.id, e.target.checked) }),
    ),
    h('a', { class: 'who', href: `#/members/${encodeURIComponent(m.id)}` },
      monogram(m),
      h('span', { class: 'names' }, h('strong', { title: m.displayName }, m.displayName), h('small', { title: m.username }, m.username)),
      stamps(m),
    ),
    segmented(PLAN_OPTIONS, m.plan, `${m.displayName} 的档位`, (plan) => setPlan(m, plan, apply)),
    h('div', { class: 'usage' },
      h('div', { class: 'usage-text' },
        off ? h('span', { class: 'faint' }, '未开通') : [h('strong', null, `${m.usedPercent}%`), h('span', null, `${money(m.used)} / ${money(m.weekly).replace('.00', '')}`)],
      ),
      measure(m.usedPercent, { off, pace: off ? null : elapsed(m.resetsAt), label: `${m.displayName} 本周用量` }),
    ),
    h('div', { class: 'seen' }, h('span', null, ago(m.lastSeenAt)), h('small', { class: isExpired(m) ? 'bad' : '' }, expiryText(m))),
    h('div', { class: 'row-actions' },
      h('button', { type: 'button', class: 'btn small quiet', disabled: off, 'aria-label': `重置 ${m.displayName} 的本周额度`, onclick: () => resetUsage(m, apply) }, icon('reset'), h('span', null, '重置')),
      h('button', { type: 'button', class: 'icon-btn danger', title: `删除 ${m.displayName}`, 'aria-label': `删除 ${m.displayName}`, onclick: () => deleteDialog([m], remove) }, icon('trash')),
      toggle(m.enabled, `启用 ${m.displayName}`, async (next) => (await setEnabled(m, next, apply)) && false),
    ),
  );
}

// ---------- 新建 ----------
function createDialog(onCreated) {
  let plan = 'plus';
  let term = 'month';
  const termField = h('div', { class: 'field' }, h('span', null, '时长'), segmented([['month', '一个月'], ['forever', '长期']], term, '时长', (t) => { term = t; }));
  const username = h('input', { required: true, autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off', autofocus: true, pattern: '[A-Za-z0-9._\\-]{3,20}', title: '3 到 20 个字母、数字、点、横线或下划线' });
  const displayName = h('input', { autocomplete: 'off', maxlength: '40' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '开通');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    try {
      const res = await api.post('members', { username: username.value.trim(), displayName: displayName.value.trim() || username.value.trim(), plan, term: plan === 'free' ? 'month' : term });
      m.close();
      onCreated(res.member);
      secretOnce({ title: `${res.member.displayName} 的登录信息`, lines: [`账号 ${res.member.username}`, `密码 ${res.password}`] });
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  } },
    h('label', { class: 'field' }, h('span', null, '账号'), username),
    h('label', { class: 'field' }, h('span', null, '名字'), displayName),
    h('div', { class: 'field' }, h('span', null, '档位'), segmented(PLAN_OPTIONS, plan, '档位', (p) => { plan = p; termField.hidden = p === 'free'; })),
    termField,
    error,
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => m.close() }, '取消'), submit),
  );
  const m = modal({ title: '新会员', body: form });
}

// ---------- 详情（会员证） ----------
function usageBars(usage) {
  const max = Math.max(...usage.map((u) => u.cost), 0.01);
  return h('div', { class: 'spark', role: 'img', 'aria-label': '每天花费：' + usage.map((u) => `${u.day} ${money(u.cost)}`).join('，') },
    usage.map((u) => h('i', { style: { '--v': `${(u.cost / max) * 100}%` }, title: `${u.day}　${money(u.cost)}　${u.requests} 次` })),
  );
}

function detailDrawer(id, { apply, remove, onClose, alive }) {
  const body = h('div', { class: 'pass-body' }, loading());
  const view = modal({ title: '会员', className: 'drawer', body, onClose });
  let member = null;

  const update = (next) => { member = { ...member, ...next }; apply(next); paint(); };
  const patch = async (data, done) => {
    const res = await attempt(api.patch(`members/${member.id}`, data));
    if (res.ok) { update(res.data); if (done) toast(done); }
    return res.ok;
  };

  function paint() {
    const m = member;
    const focused = view.dialog.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
    const scroll = view.dialog.scrollTop;
    const nameInput = h('input', { value: m.displayName, maxlength: '40', 'aria-label': '名字', 'data-key': 'name', class: 'name-input' });
    nameInput.addEventListener('change', () => { const v = nameInput.value.trim(); if (v && v !== m.displayName) patch({ displayName: v }, '名字已改'); else nameInput.value = m.displayName; });
    body.replaceChildren(...[
      h('div', { class: 'pass' },
        nameInput,
        h('p', { class: 'handle' }, m.username),
        h('div', { class: 'stamps' }, stamps(m)),
        segmented(PLAN_OPTIONS, m.plan, '档位', (plan) => setPlan(m, plan, update)),
        m.plan && h('div', { class: 'big-usage' },
          h('p', null, h('strong', null, money(m.used)), h('span', null, ` / ${money(m.weekly)}`), h('em', null, `${m.usedPercent}%`)),
          measure(m.usedPercent, { pace: elapsed(m.resetsAt), label: '本周用量' }),
          h('p', { class: 'faint' }, `${until(m.resetsAt)}重置`),
        ),
      ),
      h('div', { class: 'actions spread' },
        h('button', { type: 'button', class: 'btn', disabled: !m.plan, 'data-key': 'reset', onclick: () => resetUsage(m, update) }, icon('reset'), '重置额度'),
        h('button', { type: 'button', class: `btn ${m.enabled ? 'danger' : 'solid'}`, 'data-key': 'enabled', onclick: () => setEnabled(m, !m.enabled, update) }, m.enabled ? '停用' : '启用'),
        h('button', { type: 'button', class: 'btn danger', 'data-key': 'delete', onclick: () => deleteDialog([m], (goneIds) => { view.close(); remove(goneIds); }) }, icon('trash'), '删除账号'),
      ),
      h('section', null, h('h3', null, '有效期'),
        h('p', { class: `validity${isExpired(m) ? ' bad' : ''}` }, m.plan ? expiryText(m) : '未开通'),
        paid(m) && h('div', { class: 'chips' },
          h('button', { type: 'button', class: 'chip', 'data-key': 'month', onclick: () => setTerm(m, 'month', update) }, isForever(m) ? '改为一个月' : '续一个月'),
          !isForever(m) && h('button', { type: 'button', class: 'chip', 'data-key': 'forever', onclick: () => setTerm(m, 'forever', update) }, '改为长期'),
        ),
      ),
      h('section', null, h('h3', null, `近 ${m.usage?.length || 30} 天`), m.usage?.some((u) => u.requests) ? usageBars(m.usage) : h('p', { class: 'faint' }, '没有用过')),
      m.models?.length > 0 && h('section', null, h('h3', null, '模型'),
        h('ul', { class: 'plain' }, m.models.map((x) => h('li', null, h('span', null, x.model), h('small', null, `${int(x.requests)} 次`), h('strong', null, money(x.cost))))),
      ),
      h('section', null, h('h3', null, '设备'),
        m.devices?.length
          ? h('ul', { class: 'plain' }, m.devices.map((d) => h('li', { class: 'device' }, icon(d.kind === 'phone' ? 'phone' : 'desktop'), h('span', null, d.name), h('small', null, `${date(d.addedAt)}添加`))))
          : h('p', { class: 'faint' }, '没有设备'),
      ),
      h('a', { class: 'btn quiet wide', href: `#/memories/${encodeURIComponent(m.id)}` }, icon('book'), '管理 MD 记忆与备份', icon('next')),
      h('a', { class: 'btn quiet wide', href: `#/logs?member=${encodeURIComponent(m.id)}` }, '看请求记录', icon('next')),
    ].filter(Boolean));
    if (focused) body.querySelector(`[data-key="${focused}"]`)?.focus();
    view.dialog.scrollTop = scroll;
  }

  const fetchIt = async () => {
    body.replaceChildren(loading());
    try {
      const data = await api.get(`members/${encodeURIComponent(id)}`);
      if (!alive()) return;
      member = data;
      paint();
    } catch (error) {
      if (error.status !== 401) body.replaceChildren(failed(error, fetchIt));
    }
  };
  fetchIt();
  return view;
}

// ---------- 页面 ----------
export function members(host, { alive, arg, query }) {
  let list = [];
  let shown = [];
  const selected = new Set();
  let filter = 'all';
  let plan = PLAN_NAMES[query.get('plan')] ? query.get('plan') : '';
  let sort = 'recent';
  let text = '';
  let drawer = null;
  let ready = false;

  const search = h('input', { type: 'search', placeholder: '找人  /', 'aria-label': '按名字或账号找', autocomplete: 'off' });
  search.addEventListener('input', () => { text = search.value.trim().toLowerCase(); paint(); });
  const chips = h('div', { class: 'chips filters', role: 'group', 'aria-label': '筛选' });
  const planSelect = h('select', { 'aria-label': '档位' }, h('option', { value: '' }, '全部档位'), PLAN_OPTIONS.map(([id, name]) => h('option', { value: id }, name)));
  planSelect.value = plan;
  planSelect.addEventListener('change', () => { plan = planSelect.value; paint(); });
  const sortSelect = h('select', { 'aria-label': '排序' }, Object.entries(SORTS).map(([id, [name]]) => h('option', { value: id }, name)));
  sortSelect.addEventListener('change', () => { sort = sortSelect.value; paint(); });
  const count = h('p', { class: 'count', role: 'status' });
  const roster = h('ul', { class: 'roster' });
  const bulk = h('div', { class: 'bulk', hidden: true });
  const body = h('div');

  host.append(
    h('div', { class: 'page-head' },
      h('h1', null, '会员'),
      h('div', { class: 'search' }, icon('search'), search),
      h('button', { type: 'button', class: 'btn solid', onclick: () => createDialog((m) => { list.unshift(m); paint(); }) }, icon('plus'), '新会员'),
    ),
    h('div', { class: 'toolbar' }, chips, h('div', { class: 'selects' }, planSelect, sortSelect)),
    body,
    bulk,
  );

  function remove(ids) {
    const gone = new Set(ids);
    list = list.filter((m) => !gone.has(m.id));
    for (const id of gone) selected.delete(id);
    if (drawer && gone.has(Number(drawer.id))) { const old = drawer; drawer = null; old.view.close(); }
    paint();
  }

  function onPick(id, on) {
    if (on) selected.add(id); else selected.delete(id);
    const el = roster.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (el) el.classList.toggle('selected', on);
    paintBulk();
  }

  function paintBulk() {
    const picked = list.filter((m) => selected.has(m.id));
    bulk.hidden = picked.length === 0;
    if (bulk.hidden) return;
    const allShownPicked = shown.length > 0 && shown.every((m) => selected.has(m.id));
    bulk.replaceChildren(
      h('strong', null, `已选 ${picked.length} 位会员`),
      h('button', {
        type: 'button', class: 'btn small quiet',
        onclick: () => {
          if (allShownPicked) for (const m of shown) selected.delete(m.id);
          else for (const m of shown) selected.add(m.id);
          paint();
        },
      }, allShownPicked ? '取消全选' : `全选当前 (${shown.length})`),
      h('button', { type: 'button', class: 'btn small quiet', onclick: () => { selected.clear(); paint(); } }, '清空选择'),
      h('button', { type: 'button', class: 'btn small danger-solid', onclick: () => deleteDialog(picked, remove) }, icon('trash'), `删除所选 (${picked.length})`),
    );
  }

  // 只换改过的那一行，列表不跳动、焦点不丢
  function apply(next) {
    const i = list.findIndex((m) => m.id === next.id);
    if (i < 0) return;
    list[i] = { ...list[i], ...next };
    const old = roster.querySelector(`[data-id="${CSS.escape(next.id)}"]`);
    if (old) {
      const hadFocus = old.contains(document.activeElement);
      const selector = hadFocus ? (document.activeElement.getAttribute('role') === 'radio' ? `[role="radio"][data-id="${list[i].plan}"]` : document.activeElement.classList.contains('switch') ? '.switch' : '.who') : null;
      const node = row(list[i], { apply, remove, checked: selected.has(list[i].id), onPick });
      old.replaceWith(node);
      if (selector) node.querySelector(selector)?.focus();
    }
    paintChips();
    paintBulk();
  }

  function paintChips() {
    chips.replaceChildren(...FILTERS.map(([id, name, test]) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(filter === id), 'data-filter': id,
      onclick: () => { filter = id; paint(); chips.querySelector(`[data-filter="${id}"]`).focus(); },
    }, name, h('b', null, String(list.filter(test).length)))));
  }

  function paint() {
    paintChips();
    const test = FILTERS.find((f) => f[0] === filter)[2];
    shown = list
      .filter((m) => test(m) && (!plan || m.plan === plan) && (!text || `${m.displayName} ${m.username}`.toLowerCase().includes(text)))
      .sort(SORTS[sort][1]);
    count.textContent = `${shown.length} 人`;
    roster.replaceChildren(...shown.map((m) => row(m, { apply, remove, checked: selected.has(m.id), onPick })));
    body.replaceChildren(
      shown.length ? h('div', { class: 'ledger' }, roster, count)
        : list.length ? empty('没有找到', h('button', { type: 'button', class: 'btn', onclick: () => { filter = 'all'; plan = ''; planSelect.value = ''; search.value = ''; text = ''; paint(); } }, '清除筛选'))
          : empty('还没有会员', h('button', { type: 'button', class: 'btn solid', onclick: () => createDialog((m) => { list.unshift(m); paint(); }) }, '新会员')),
    );
    paintBulk();
  }

  function openDetail(id) {
    if (drawer && drawer.id !== id) { const old = drawer; drawer = null; old.view.close(); }
    if (!id || drawer) return;
    const entry = { id };
    entry.view = detailDrawer(id, {
      apply, remove, alive,
      onClose: () => {
        if (drawer !== entry) return;
        drawer = null;
        if (alive() && location.hash.startsWith('#/members/')) location.hash = '#/members';
      },
    });
    drawer = entry;
  }

  load(body, () => api.get('members'), (data) => {
    list = data;
    ready = true;
    queueMicrotask(paint);
    return loading();
  }, alive);

  const onKey = (e) => {
    if (e.key === '/' && !e.target.closest?.('input, textarea, select, dialog')) { e.preventDefault(); search.focus(); }
  };
  document.addEventListener('keydown', onKey);
  openDetail(arg);
  return {
    update: (id, q) => {
      if (!id && PLAN_NAMES[q.get('plan')]) { plan = q.get('plan'); planSelect.value = plan; if (ready) paint(); }
      openDetail(id);
    },
    dispose: () => {
      document.removeEventListener('keydown', onKey);
      if (drawer) { const old = drawer; drawer = null; old.view.close(); }
    },
  };
}
