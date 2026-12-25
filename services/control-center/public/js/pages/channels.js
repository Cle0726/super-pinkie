// 线路：上面是分级表（哪一档走哪条线路，点一下就改），下面是每条线路。延迟条满格 5 秒。
import { api } from '../api.js';
import { h, icon, load, empty, toast, confirm, attempt, toggle, modal, planName, PLAN_NAMES } from '../ui.js';
import { measure } from '../measure.js';
import { ago, money } from '../fmt.js';
import { channelForm } from '../pools/forms.js';

const SCALE = 5000;
const TIERS = Object.keys(PLAN_NAMES);
const tierName = (t) => (t === 'free' ? '免费档' : `${planName(t)} 档`);
const path = (ch) => `channels/${encodeURIComponent(ch.id)}`;

export function channels(host, { alive }) {
  const body = h('div', { class: 'routing' });
  const board = h('section', { class: 'panel tiers' });
  const cards = new Map(); // 线路编号 → 重画那张卡
  let list = [];
  let weekly = {}; // 档位 → 周额度（美元）

  // 如果 ch 不再服务这些档，哪几档就一条开着的线路都没有了
  const stranded = (ch, tiers) => (ch.enabled ? tiers.filter((t) => !list.some((o) => o !== ch && o.enabled && o.plans.includes(t))) : []);

  async function save(ch, change) {
    const res = await attempt(api.patch(path(ch), change));
    if (!res.ok) return false;
    Object.assign(ch, res.data);
    paintBoard();
    cards.get(ch.id)?.();
    return true;
  }

  // ---------- 分级表 ----------
  async function flip(ch, tier) {
    const has = ch.plans.includes(tier);
    const next = TIERS.filter((t) => (t === tier ? !has : ch.plans.includes(t)));
    if (has && stranded(ch, [tier]).length && !(await confirm({ title: `${tierName(tier)}会没有可用线路`, detail: `它现在只剩 ${ch.name} 这一条`, action: '仍然去掉' }))) return;
    if (!(await save(ch, { plans: next }))) return;
    toast(`${tierName(tier)}${has ? '不再走' : '可以走'} ${ch.name}`);
    board.querySelector(`[data-key="${ch.id}-${tier}"]`)?.focus();
  }

  async function flipRow(ch) {
    const allOn = TIERS.every((t) => ch.plans.includes(t));
    const next = allOn ? [] : [...TIERS];
    if (allOn) {
      const lost = stranded(ch, ch.plans);
      if (lost.length && !(await confirm({ title: `清空 ${ch.name} 的全部分级？`, detail: `${lost.map(tierName).join('、')}会没有可用线路`, action: '仍然清空' }))) return;
    }
    if (!(await save(ch, { plans: next }))) return;
    toast(allOn ? `已清空 ${ch.name} 的全部分级` : `已为 ${ch.name} 全选全部档位`);
    board.querySelector(`[data-row="${ch.id}"]`)?.focus();
  }

  const assignable = () => list.filter((ch) => !ch.selfUse);

  async function flipColumn(tier) {
    const targets = assignable();
    const checked = targets.filter((ch) => ch.plans.includes(tier)).length;
    const next = !(targets.length > 0 && checked === targets.length);
    if (!next && list.some((ch) => ch.enabled && ch.plans.includes(tier))) {
      if (!(await confirm({ title: `清空${tierName(tier)}的全部线路？`, detail: `${tierName(tier)}将暂时没有可用线路`, action: '仍然清空' }))) return;
    }
    const res = await attempt(api.post('channels/plans', { tier, enabled: next }));
    if (!res.ok) return;
    for (const fresh of res.data.channels) {
      const old = list.find((item) => item.id === fresh.id);
      if (old) Object.assign(old, fresh);
    }
    paintBoard();
    for (const id of res.data.updated) cards.get(id)?.();
    const skipped = res.data.skipped?.length ? `，跳过 ${res.data.skipped.length} 条仅自用线路` : '';
    toast(res.data.updated.length ? `${next ? '已全选' : '已清空'}${tierName(tier)}（${res.data.updated.length} 条线路${skipped}）` : `${tierName(tier)}没有需要改动的线路${skipped}`);
    board.querySelector(`[data-col="${tier}"]`)?.focus();
  }

  const triState = (count, total) => (!total || count === 0 ? 'false' : count === total ? 'true' : 'mixed');

  function paintBoard() {
    const served = (tier) => list.filter((ch) => ch.enabled && ch.plans.includes(tier));
    board.replaceChildren(
      h('table', { class: 'tier-table' },
        h('thead', null, h('tr', null,
          h('th', { scope: 'col' }, h('span', { class: 'tier-corner' }, '线路', h('small', null, '可按行/列全选'))),
          TIERS.map((t) => {
            const targets = assignable();
            const count = targets.filter((ch) => ch.plans.includes(t)).length;
            const state = triState(count, targets.length);
            return h('th', { scope: 'col' },
              h('div', { class: 'tier-th' },
                h('span', null, planName(t)),
                weekly[t] ? h('small', null, `$${weekly[t]}/周`) : null,
                h('button', {
                  type: 'button', class: 'cell col-all', 'aria-pressed': state,
                  'aria-label': `${state === 'true' ? '取消全选' : '全选'}${tierName(t)}全部线路`,
                  title: `${state === 'true' ? '清空' : '全选'}${tierName(t)}`,
                  'data-col': t, onclick: () => flipColumn(t),
                }, h('i', { 'aria-hidden': 'true' })),
              ),
            );
          }),
        )),
        h('tbody', null, list.map((ch) => {
          const rowState = triState(ch.plans.length, TIERS.length);
          return h('tr', { class: ch.enabled ? '' : 'closed' },
            h('th', { scope: 'row' }, h('div', { class: 'tier-row-head' },
              h('button', {
                type: 'button', class: 'cell row-all', 'aria-pressed': rowState,
                'aria-label': `${rowState === 'true' ? '清空' : '全选'} ${ch.name} 全部档位`,
                title: `${rowState === 'true' ? '清空' : '全选'}这一行`,
                'data-row': ch.id, onclick: () => flipRow(ch),
              }, h('i', { 'aria-hidden': 'true' })),
              h('span', { class: 'tier-row-name' }, h('span', { title: ch.name }, ch.name), !ch.enabled && h('small', null, '已关闭')),
            )),
            TIERS.map((t) => {
              const on = ch.plans.includes(t);
              return h('td', null, h('button', {
                type: 'button', class: 'cell', 'aria-pressed': String(on), 'aria-label': `${tierName(t)}走 ${ch.name}`,
                'data-key': `${ch.id}-${t}`, onclick: () => flip(ch, t),
              }, h('i', { 'aria-hidden': 'true' })));
            }),
          );
        })),
        h('tfoot', null, h('tr', null, h('th', { scope: 'row' }, '能用的模型'), TIERS.map((t) => {
          const models = [...new Set(served(t).flatMap((ch) => ch.models))];
          return h('td', { class: models.length ? '' : 'bad', title: models.join('\n') }, models.length ? String(models.length) : '没有');
        }))),
      ),
    );
  }

  // ---------- 改一条线路挂哪些模型 ----------
  function editModels(ch) {
    const area = h('textarea', { rows: '8', spellcheck: 'false', autocapitalize: 'none', autofocus: true, 'aria-label': '模型名，一行一个' });
    area.value = ch.models.join('\n');
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存');
    const m = modal({
      title: `${ch.name} 的模型`,
      body: h('form', { onsubmit: async (e) => {
        e.preventDefault();
        const models = [...new Set(area.value.split(/[\n,，]/).map((x) => x.trim()).filter(Boolean))];
        if (!models.length) { error.textContent = '至少留一个模型'; return; }
        submit.disabled = true;
        if (await save(ch, { models })) { m.close(); toast('模型已保存'); }
        else submit.disabled = false;
      } }, area, h('p', { class: 'faint hint' }, '一行一个'), error, h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => m.close() }, '取消'), submit)),
    });
  }

  // ---------- 这条线路自己的参数 ----------
  function editParams(ch) {
    const num = (value, min, max, label) => { const el = h('input', { type: 'number', min: String(min), max: String(max), class: 'amount', inputmode: 'numeric', 'aria-label': label }); el.value = value ?? ''; return el; };
    const priority = num(ch.priority, -1000, 1000, '优先级');
    const weight = num(ch.weight, 0, 1000, '权重');
    const cap = num(ch.maxOutput, 16, 1000000, '回复长度上限');
    cap.placeholder = '不限';
    const rows = h('div');
    const addRow = (m = { from: ch.models[0], to: '' }) => {
      const from = h('select', { 'aria-label': '会员叫的模型' }, ch.models.map((x) => h('option', { value: x }, x)));
      from.value = m.from;
      const to = h('input', { 'aria-label': '实际发给上游的模型', spellcheck: 'false', autocapitalize: 'none' });
      to.value = m.to;
      const row = h('div', { class: 'map-row' }, from, h('span', { 'aria-hidden': 'true' }, '→'), to, h('span'),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '删掉这一行', onclick: () => row.remove() }, icon('close')));
      row.read = () => ({ from: from.value, to: to.value.trim() });
      rows.append(row);
    };
    ch.mapping.forEach(addRow);
    const own = h('textarea', { rows: '4', maxlength: '8000', 'aria-label': '这条线路单独的提示词', placeholder: '留空用总的预设提示词' });
    own.value = ch.prompt ?? '';
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'submit', class: 'btn solid' }, '保存');
    const field = (label, range, el) => h('label', { class: 'field' }, h('span', null, label, h('small', { class: 'faint' }, ` ${range}`)), el);
    const m = modal({
      title: `${ch.name} 的参数`,
      className: 'line-set',
      body: h('form', { onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        const whole = (el) => Number(el.value || 0);
        const change = {
          priority: whole(priority), weight: whole(weight),
          maxOutput: cap.value.trim() ? Number(cap.value) : null,
          mapping: [...rows.children].map((r) => r.read()).filter((r) => r.to),
          prompt: own.value.trim() ? own.value : null,
        };
        submit.disabled = true;
        try {
          const next = await api.patch(path(ch), change);
          Object.assign(ch, next);
          cards.get(ch.id)?.();
          m.close();
          toast('已生效');
        } catch (failure) {
          error.textContent = failure.message;
          submit.disabled = false;
        }
      } },
        field('优先级', '大的先用', priority),
        field('权重', '同级按比例分', weight),
        field('回复最长', 'token', cap),
        h('div', { class: 'field top' }, h('span', null, '模型路由'), h('div', null, rows, h('button', { type: 'button', class: 'btn small', onclick: () => addRow() }, icon('plus'), '加一条'))),
        h('div', { class: 'field top' }, h('span', null, '单独提示词'), own),
        error,
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => m.close() }, '取消'), submit)),
    });
  }

  // ---------- 单条线路 ----------
  const card = (ch) => {
    const node = h('li', { class: 'route' });
    let failure = '';
    let picked = '';

    const paint = () => {
      const known = ch.latencyMs !== null && ch.latencyMs !== undefined;
      const speed = measure(known ? (ch.latencyMs / SCALE) * 100 : 0, { off: !known, label: `${ch.name} 延迟` });
      speed.classList.remove('full', 'high');
      if (known && ch.latencyMs > 3000) speed.classList.add('high');
      speed.setAttribute('aria-valuetext', known ? `${(ch.latencyMs / 1000).toFixed(2)} 秒` : '没测过');
      node.classList.toggle('closed', !ch.enabled);
      const model = h('select', { 'aria-label': `${ch.name} 测哪个模型` }, ch.models.map((x) => h('option', { value: x }, x)));
      if (ch.models.includes(picked)) model.value = picked;
      model.addEventListener('change', () => { picked = model.value; });
      const test = h('button', { type: 'button', class: 'btn small', onclick: async () => {
        test.disabled = true;
        test.lastChild.textContent = '测试中';
        const res = await attempt(api.post(`${path(ch)}/test`, { model: model.value }));
        if (res.ok) {
          ch.latencyMs = res.data.ok ? res.data.latencyMs : null;
          ch.testedAt = Date.now();
          failure = res.data.ok ? '' : res.data.message || '测试失败';
          toast(res.data.ok ? `${ch.name} 正常` : `${ch.name}：${failure}`, { bad: !res.data.ok });
        }
        paint();
        node.querySelector('.route-test .btn')?.focus();
      } }, icon('refresh'), h('span', null, '测试'));

      node.replaceChildren(
        h('div', { class: 'route-head' },
          h('h2', null, ch.name),
          h('span', { class: 'badge', hidden: ch.enabled }, '关闭'),
          toggle(ch.enabled, `打开 ${ch.name}`, async (next) => {
            if (!next) {
              const lost = stranded(ch, ch.plans);
              const detail = lost.length ? `${lost.map(tierName).join('、')}会没有可用线路` : '关掉后，这条线路不再接请求';
              if (!(await confirm({ title: `关闭 ${ch.name}？`, detail, action: '关闭' }))) return false;
            }
            if (!(await save(ch, { enabled: next }))) return false;
            toast(next ? `已打开 ${ch.name}` : `已关闭 ${ch.name}`);
            node.querySelector('.switch')?.focus();
            return false;
          }),
        ),
        h('ul', { class: 'route-models', 'aria-label': '模型' }, ch.models.map((x) => h('li', null, x))),
        h('div', { class: 'route-speed' },
          h('p', null,
            h('strong', { class: failure ? 'bad' : '' }, failure || (known ? `${(ch.latencyMs / 1000).toFixed(2)} 秒` : '没测过')),
            h('span', null, ch.testedAt ? `${ago(ch.testedAt)}测过` : ''),
          ),
          speed,
        ),
        h('div', { class: 'route-foot' },
          h('button', { type: 'button', class: 'btn small quiet route-edit', 'aria-label': `改 ${ch.name} 的模型`, onclick: () => editModels(ch) }, '改模型'),
          h('button', { type: 'button', class: 'btn small quiet route-params', 'aria-label': `改 ${ch.name} 的参数`, onclick: () => editParams(ch) }, '参数'),
          h('span', null, '累计 ', h('b', null, money(ch.used))),
          h('div', { class: 'route-test' }, ch.models.length > 1 ? model : '', test),
        ),
      );
    };
    cards.set(ch.id, paint);
    paint();
    return node;
  };

  const head = h('div', { class: 'page-head' }, h('h1', null, '线路'));
  host.append(head, body);
  let reload;
  // 平台能建线路时才有「新线路」
  api.get('platforms').then(({ platforms }) => {
    if (!alive() || !platforms.some((p) => p.can.models)) return;
    head.append(h('button', { type: 'button', class: 'btn solid', 'data-key': 'new', onclick: () => channelForm(platforms, null, { reload: () => reload(true) }) }, icon('plus'), '新线路'));
  }).catch(() => {});
  // 周额度只是表头的参考，取不到就不写
  reload = load(body, () => Promise.all([api.get('channels'), api.get('plans').catch(() => [])]), ([data, plans]) => {
    list = data;
    weekly = Object.fromEntries(plans.map((x) => [x.id, x.weekly]));
    cards.clear();
    if (!list.length) return empty('还没有线路');
    paintBoard();
    return [board, h('ul', { class: 'routes' }, list.map(card))];
  }, alive);
}
