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

const greeting = {
  title: '新年快乐，别一个人跨年，碧琪来找你啦',
  message: `那些一个人熬夜学习、对着屏幕反复改想法，累得不想动却还是默默撑过来的夜晚——其实你已经走得很远啦。

谢谢你让才半岁的 Super Pinkie 一直待在你身边，也陪着碧琪慢慢长大。这张重置卡塞给你，新的一年，你想去的地方，碧琪陪你一起。`,
};
const signature = 'Super Pinkie · 碧琪';
const mailStats = mail => mail?.enabled
  ? `邮件已发 ${mail.sent} · 跳过 ${mail.skipped}` + (mail.failed ? ` · 失败 ${mail.failed}` : '') : '';

function giftPreviews(client) {
  const example = h('small', { hidden: true }, '示例收信人：小马');
  const frame = h('iframe', { class: 'gift-mail-frame', sandbox: '', title: '贺卡邮件预览', hidden: true });
  const status = h('span', { role: 'status' });
  const retry = h('button', { class: 'btn small', type: 'button', onclick: () => refresh() }, '重新预览');
  const notice = h('div', { class: 'gift-mail-notice' }, status, retry);
  const mail = h('div', { class: 'gift-mail-preview', hidden: true }, frame, notice);
  let draft, timer, revision = 0;
  const cancel = () => { clearTimeout(timer); revision++; };
  function refresh(delay = 0) {
    cancel();
    if (mail.hidden) return;
    const current = revision;
    status.textContent = '正在生成邮件预览…';
    retry.hidden = true;
    notice.hidden = !frame.hidden;
    timer = setTimeout(async () => {
      try {
        const { html } = await api.post('reset-gifts/preview-mail', { ...draft, recipientName: '小马' });
        if (current !== revision) return;
        if (typeof html !== 'string' || !html) throw new Error();
        frame.srcdoc = html;
        frame.hidden = false;
        notice.hidden = true;
      } catch {
        if (current !== revision) return;
        frame.hidden = true;
        status.textContent = '邮件预览暂时不可用，已保留你的草稿。';
        notice.hidden = retry.hidden = false;
      }
    }, delay);
  }
  const tabs = segmented([['client', '客户端弹窗'], ['mail', '邮件效果']], 'client', '贺卡预览', value => {
    client.hidden = value === 'mail';
    example.hidden = mail.hidden = !client.hidden;
    frame.hidden = true;
    refresh();
  });
  return {
    view: h('div', { class: 'gift-previews' }, h('div', { class: 'gift-preview-head' }, tabs, example), client, mail),
    update(fields) { draft = fields; refresh(250); },
    cancel,
  };
}

function composeGift(reload) {
  let scope = 'users';
  const title = h('input', { required: true, maxlength: '80', placeholder: '给这封信起个标题' });
  const sender = h('input', { required: true, maxlength: '60', value: signature });
  const message = h('textarea', { id: 'gift-message', required: true, rows: 6, maxlength: '600', placeholder: '写给会员的话，支持换行' });
  const email = h('input', { type: 'checkbox', name: 'sendEmail', autocomplete: 'off' });
  const delivery = h('label', { class: 'gift-email' }, email, h('span', null,
    h('strong', null, '同时发送到用户邮箱'), '（已绑邮箱的会员将同步收到同风格雕版信笺邮件）',
    h('small', null, '未绑定邮箱的会员自动跳过邮件，客户端弹窗照常弹出。')));
  const ids = h('input', { 'aria-label': '指定会员编号', placeholder: '会员编号，用逗号或空格隔开' });
  const choices = Object.keys(PLAN_NAMES).map(value => h('input', { type: 'checkbox', value }));
  const plans = h('div', { class: 'gift-checks', hidden: true }, choices.map(box => h('label', null, box, planName(box.value))));
  const scopes = segmented([['users', '指定会员'], ['plans', '按档位'], ['all', '全部启用会员']], scope, '推送对象', value => {
    scope = value; plans.hidden = value !== 'plans'; ids.hidden = value !== 'users';
  });
  const from = h('small'), subject = h('strong'), letter = h('p'), count = h('label', { for: 'gift-message' });
  const preview = h('div', { class: 'gift-sample' }, h('img', { src: ticket, alt: '' }),
    h('div', null, h('section', { tabindex: 0 }, from, subject, letter), h('aside', null, '本周已用', h('i', null, '85%')), h('footer', null, h('span', null, '先收进卡包'), h('b', null, '立即使用 · 恢复本周额度'))));
  const previews = giftPreviews(preview);
  const update = event => {
    if (event && ![title, sender, message].includes(event.target)) return;
    const author = sender.value.trim() || signature;
    from.textContent = '来自 ' + author;
    subject.textContent = title.value.trim() || '周额度重置卡';
    letter.textContent = message.value.trim() || '这里将显示你的祝福。';
    const length = [...message.value].length;
    count.textContent = `碧琪附言 · ${length} / 600`;
    preview.classList.toggle('compact', length > 100);
    previews.update({ title: subject.textContent, message: letter.textContent, sender: author });
  };
  const fill = h('button', { class: 'btn small', type: 'button', onclick: () => {
    title.value = greeting.title; message.value = greeting.message; update();
  } }, '填入新年模板');
  const error = h('p', { class: 'form-error', role: 'alert' });
  const send = h('button', { class: 'btn solid', type: 'submit' }, '确认推送');
  const form = h('form', { class: 'gift-compose', oninput: update, onsubmit: async event => {
    event.preventDefault();
    if (send.disabled) return;
    send.disabled = true; error.textContent = '';
    try {
      const body = { scope, title: title.value.trim(), message: message.value.trim(), sender: sender.value.trim(), sendEmail: email.checked };
      let target = '全部启用会员';
      if (scope === 'plans') {
        body.plans = choices.filter(box => box.checked).map(box => box.value);
        if (!body.plans.length) throw new Error('请至少选择一个档位。');
        target = body.plans.map(planName).join('、');
      } else if (scope === 'users') {
        const values = ids.value.trim().split(/[\s,，、]+/);
        if (!values.every(v => /^[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v)))) throw new Error('请填写有效的会员编号。');
        body.userIds = [...new Set(values.map(Number))];
        target = '会员编号 ' + body.userIds.join('、');
      }
      const notice = body.sendEmail ? '同时向已绑定邮箱的会员发送同风格邮件。' : '';
      if (!await confirm({ title: '送出这批重置卡？', detail: `「${body.title}」将发给${target}，每人一张。${notice}已用的卡不能撤回。`, action: '送出贺卡' })) return;
      const result = await api.post('reset-gifts', body);
      m.close(); toast(`已送出 ${result.sentCount} 张，跳过 ${result.skippedCount} 人。` + mailStats(result.mail)); reload();
    } catch (err) { error.textContent = err.message; }
    finally { send.disabled = false; }
  } },
  h('div', null, h('div', { class: 'field gift-audience' }, h('span', null, '推送对象'), scopes, plans, ids),
    h('label', { class: 'field' }, '署名', sender), h('label', { class: 'field' }, '标题', title),
    h('div', { class: 'gift-letter-head' }, count, fill), message),
  h('div', null, previews.view, h('div', { class: 'gift-delivery' }, delivery, send), error));
  update();
  const m = modal({ title: '推送重置卡（碧琪贺卡）', className: 'gift-editor', body: form, onClose: previews.cancel });
}

function giftRecords(host, alive) {
  const records = h('div', { class: 'gift-records' });
  const revoke = async row => {
    if (!await confirm({ title: '撤回未用重置卡？', detail: `「${row.title}」中已使用或正在核实的卡片不会被撤回。`, action: '撤回未用卡' })) return;
    const result = await attempt(api.del('reset-gifts/' + encodeURIComponent(row.batchId)));
    if (!result.ok) return;
    toast(`已撤回 ${result.data.revokedCount} 张。` + (result.data.pendingCount ? '还有待核实的卡，请稍后再检查。' : ''));
    reload();
  };
  const reload = load(records, () => api.get('reset-gifts'), rows => rows.length ? rows.map(row =>
    h('article', null, h('details', null, h('summary', null, row.title), h('p', null, row.message), h('small', null, row.sender)),
      h('small', null, stamp(row.createdAt), ' · ', row.target),
      h('span', null, `已弹窗 ${row.seenCount} / 已用 ${row.usedCount} / 总数 ${row.sentCount} · 剩余 ${row.remainingCount}`,
        row.pendingCount ? `（${row.pendingCount} 张核实中）` : '',
        row.mail?.enabled && h('small', { class: 'gift-mail-stats' }, mailStats(row.mail))),
      row.revoked ? h('span', null, '已撤回') : row.remainingCount ? h('button', { type: 'button', class: 'btn small', onclick: () => revoke(row) }, '撤回未用卡') : h('span', null, '已用完')))
    : h('p', null, '还没有送过重置卡。'), alive);
  host.append(h('div', { class: 'toolbar' }, h('h2', null, '推送记录'),
    h('button', { type: 'button', class: 'btn small quiet', onclick: () => reload() }, '刷新')), records);
  return reload;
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

  const history = h('section', { class: 'gift-history' });
  const refreshGifts = giftRecords(history, alive);
  host.append(
    h('div', { class: 'page-head' }, h('h1', null, '兑换码'), h('div', { class: 'chips' },
      h('button', { type: 'button', class: 'btn solid', onclick: () => composeGift(refreshGifts) }, '推送重置卡（碧琪贺卡）'),
      h('button', { type: 'button', class: 'btn', onclick: create }, icon('plus'), '开兑换码'))),
    history,
    h('div', { class: 'toolbar' }, chips, segmented([['', '全部卡种'], ...KINDS], kindFilter, '筛选卡种', (id) => {
      kindFilter = id; reload();
    })),
    body,
  );
  reload = load(body, () => api.get(kindFilter ? 'codes?kind=' + kindFilter : 'codes'), (data) => { list = data; queueMicrotask(paint); return loading(); }, alive);
}
