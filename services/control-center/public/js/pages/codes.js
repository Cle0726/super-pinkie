// 兑换码表。开两下：「开兑换码」→「生成」。
import { api } from '../api.js';
import { h, icon, load, empty, toast, confirm, attempt, modal, segmented, secretOnce, loading, planName, PLAN_NAMES } from '../ui.js';
import { date, stamp } from '../fmt.js';

const PLAN_OPTIONS = Object.entries(PLAN_NAMES).filter(([id]) => id !== 'free');
const KINDS = [['membership', '会员卡'], ['weekly_reset', '周额度重置卡']];
const label = c => c.kind === 'weekly_reset' ? '周额度重置卡' : planName(c.plan);
const ticket = 'assets/reset-card-ticket.webp';

// 明码仅在开卡结果中保留。分享图在本机绘制，不把兑换码放进 URL 或上传服务端。
async function previewCard(code) {
  const image = new Image();
  image.src = ticket;
  try { await image.decode(); } catch { toast('卡面加载失败，请复制兑换码', { bad: true }); return; }
  const canvas = h('canvas', { class: 'reset-ticket', width: 1536, height: 1024, 'aria-label': '周额度重置卡' });
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#822744';
  ctx.font = '78px "Songti SC", SimSun, serif';
  ctx.fillText('周额度重置卡', 128, 356);
  ctx.font = 'italic 48px Georgia, serif';
  ctx.fillText('Super Pinkie', 130, 235);
  ctx.fillStyle = '#402d29';
  ctx.font = '38px monospace';
  ctx.fillText(code, 130, 504, 720);
  ctx.font = '34px "Songti SC", SimSun, serif';
  ctx.fillText('在会员页输入兑换码，恢复本周额度。', 130, 663);
  ctx.fillText('档位、到期日及自然重置时间不变。', 130, 728);
  const save = h('a', { class: 'btn solid', download: '碧琪-周额度重置卡.png', href: canvas.toDataURL() }, '保存分享图');
  modal({ title: '周额度重置卡', body: [canvas, h('p', { class: 'warn-line' }, '图片包含完整兑换码，请只发给领取人。'), h('div', { class: 'actions' }, save)] });
}

const FILTERS = [['unused', '未使用', (c) => !c.usedAt], ['used', '已使用', (c) => !!c.usedAt], ['all', '全部', () => true]];

export function codes(host, { alive }) {
  let list = [];
  let filter = 'unused', kindFilter = '';
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '筛选' });
  const body = h('div');
  let reload;

  let defaults = { 'code.plan': 'plus', 'code.count': 1 };
  api.get('settings').then(({ groups }) => { for (const item of groups.flatMap((g) => g.items)) if (item.id in defaults) defaults[item.id] = item.value; }).catch(() => {});

  const create = () => {
    let plan = defaults['code.plan'], kind = 'membership';
    const plans = h('div', { class: 'field' }, h('span', null, '档位'), segmented(PLAN_OPTIONS, plan, '档位', (p) => { plan = p; }));
    const preview = h('div', { hidden: true, class: 'reset-preview' },
      h('img', { src: ticket, alt: '', class: 'reset-ticket' }), h('strong', null, '周额度重置卡'),
      h('p', null, '适用于免费及所有付费档。仅清零本周已用额度，不改变档位、到期日或自然重置时间。'));
    const kinds = segmented(KINDS, kind, '卡种', (value) => {
      kind = value;
      plans.hidden = kind === 'weekly_reset';
      preview.hidden = !plans.hidden;
    });
    const amount = h('input', { type: 'number', min: '1', max: '200', value: String(defaults['code.count']), required: true, inputmode: 'numeric', 'aria-label': '张数', class: 'amount' });
    const note = h('input', { maxlength: '60', autocomplete: 'off' });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'submit', class: 'btn solid', autofocus: true }, '生成');
    const form = h('form', { onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      submit.disabled = true;
      try {
        const count = Number(amount.value);
        const reset = kind === 'weekly_reset', title = reset ? '周额度重置卡' : planName(plan) + ' 兑换码';
        const res = await api.post('codes', { kind, plan: reset ? undefined : plan, count, note: note.value.trim() });
        m.close();
        filter = 'unused';
        reload(true);
        secretOnce({ title: `${res.codes.length} 张 ${title}`, lines: res.codes, onPreview: reset ? previewCard : null });
      } catch (err) {
        error.textContent = err.message;
      } finally {
        submit.disabled = false;
      }
    } },
      h('div', { class: 'field' }, h('span', null, '卡种'), kinds), plans, preview,
      h('div', { class: 'field' }, h('span', null, '张数'),
        h('div', { class: 'chips' }, amount, [1, 5, 10].map((n) => h('button', { type: 'button', class: 'chip', onclick: () => { amount.value = String(n); } }, `${n} 张`)))),
      h('label', { class: 'field' }, h('span', null, '备注'), note),
      error,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => m.close() }, '取消'), submit),
    );
    const m = modal({ title: '开兑换码', body: form });
  };

  const remove = async (c) => {
    if (!(await confirm({ title: '作废这张兑换码？', detail: `${label(c)} · ${date(c.createdAt)}开出${c.note ? ` · ${c.note}` : ''}。作废后不能恢复`, action: '作废' }))) return;
    if (!(await attempt(api.del(`codes/${encodeURIComponent(c.id)}`))).ok) return;
    list = list.filter((x) => x.id !== c.id);
    toast('已作废');
    paint();
  };

  const row = (c) => h('tr', { class: c.usedAt ? 'used' : '' },
    h('td', null, h('span', { class: 'plan' }, c.kind === 'weekly_reset' && h('img', { class: 'reset-emblem', src: 'assets/reset-card-emblem.webp', alt: '' }), label(c))),
    h('td', { class: 'note-cell' }, h('span', { class: 'clip', title: c.note }, c.note)),
    h('td', { class: 'num faint' }, stamp(c.createdAt)),
    h('td', { class: 'by' }, c.usedAt ? `${c.usedBy || '—'} · ${stamp(c.usedAt)}` : ''),
    h('td', { class: 'num' }, c.usedAt ? h('span', { class: 'badge' }, c.pending ? '待核实' : '已用') : h('button', { type: 'button', class: 'btn small quiet', 'aria-label': `作废 ${label(c)} 兑换码`, onclick: () => remove(c) }, icon('trash'), '作废')),
  );

  function paint() {
    chips.replaceChildren(...FILTERS.map(([id, name, test]) => h('button', {
      type: 'button', class: 'chip', 'data-filter': id, 'aria-pressed': String(filter === id),
      onclick: () => { filter = id; paint(); chips.querySelector(`[data-filter="${id}"]`).focus(); },
    }, name, h('b', null, String(list.filter(test).length)))));
    const shown = list.filter(FILTERS.find((f) => f[0] === filter)[2]).sort((a, b) => b.createdAt - a.createdAt);
    body.replaceChildren(shown.length
      ? h('div', { class: 'ledger' }, h('table', { class: 'table codes' },
        h('thead', null, h('tr', null, ['卡种 / 档位', '备注', '开出', '使用人', ''].map((t, i) => h('th', { scope: 'col', class: i === 2 ? 'num' : '' }, t)))),
        h('tbody', null, shown.map(row))))
      : empty(list.length ? '这一类没有' : '还没开过兑换码', h('button', { type: 'button', class: 'btn solid', onclick: create }, '开兑换码')));
  }

  host.append(
    h('div', { class: 'page-head' }, h('h1', null, '兑换码'), h('button', { type: 'button', class: 'btn solid', onclick: create }, icon('plus'), '开兑换码')),
    h('div', { class: 'toolbar' }, chips, segmented([['', '全部卡种'], ...KINDS], kindFilter, '筛选卡种', (id) => {
      kindFilter = id; reload();
    })),
    body,
  );
  reload = load(body, () => api.get(kindFilter ? 'codes?kind=' + kindFilter : 'codes'), (data) => { list = data; queueMicrotask(paint); return loading(); }, alive);
}
