// 注册：开放注册的开关、发信设置、邀请码。没填发信设置时开不了，直接给表单。
import { api } from '../api.js';
import { h, icon, load, empty, toast, attempt, modal, toggle, secretOnce, loading, failed } from '../ui.js';
import { date, stamp } from '../fmt.js';

// [键, 名字, 服务器, 端口]
const PRESETS = [['qq', 'QQ 邮箱', 'smtp.qq.com', 465], ['163', '163 邮箱', 'smtp.163.com', 465], ['gmail', 'Gmail', 'smtp.gmail.com', 465], ['outlook', 'Outlook', 'smtp-mail.outlook.com', 587], ['other', '其他', '', 465]];

const field = (label, control) => h('label', { class: 'field' }, h('span', null, label), control);

function mailForm(mail, onSaved) {
  const preset = h('select', null, PRESETS.map(([id, name]) => h('option', { value: id }, name)));
  const host = h('input', { required: true, value: mail.host, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  const port = h('select', null, [465, 587].map((p) => h('option', { value: String(p) }, String(p))));
  const account = h('input', { required: true, value: mail.account, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
  // 密码只写不读，每次改都要重填
  const password = h('input', { type: 'password', required: true, autocomplete: 'new-password' });
  const from = h('input', { type: 'email', value: mail.from === mail.account ? '' : mail.from, placeholder: '默认同账号', autocomplete: 'off' });
  const to = h('input', { type: 'email', required: true, autocomplete: 'off' });
  port.value = String(mail.port === 587 ? 587 : 465);
  preset.value = (PRESETS.find((p) => p[2] && p[2] === mail.host) || (mail.host ? PRESETS.at(-1) : PRESETS[0]))[0];
  const usePreset = () => {
    const [, , server, at] = PRESETS.find((p) => p[0] === preset.value);
    host.value = server;
    port.value = String(at);
  };
  preset.addEventListener('change', usePreset);
  if (!mail.host) usePreset();

  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '发测试邮件并保存');
  return h('form', { class: 'mail', onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    submit.textContent = '发送中…';
    try {
      const next = await api.put('signup/mail', { host: host.value.trim(), port: Number(port.value), account: account.value.trim(), password: password.value, from: from.value.trim(), testTo: to.value.trim() });
      password.value = '';
      toast('已保存');
      onSaved(next);
    } catch (failure) {
      if (failure.status !== 401) error.textContent = failure.message;
    } finally {
      submit.disabled = false;
      submit.textContent = '发测试邮件并保存';
    }
  } },
    field('邮箱服务', preset), field('服务器', host), field('端口', port), field('账号', account), field('密码（授权码）', password), field('发件地址', from), field('测试收件', to),
    error, h('div', { class: 'actions' }, submit));
}

function createInvite(onDone, size) {
  const room = h('input', { type: 'number', min: '1', max: '1000', value: String(size), required: true, inputmode: 'numeric', class: 'amount', autofocus: true });
  const note = h('input', { maxlength: '60', autocomplete: 'off' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid' }, '生成');
  const view = modal({
    title: '新邀请码',
    body: h('form', { onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      submit.disabled = true;
      try {
        const { code } = await api.post('invites', { room: Number(room.value), note: note.value.trim() });
        view.close();
        onDone();
        secretOnce({ title: '邀请码', lines: [code] });
      } catch (failure) {
        error.textContent = failure.message;
      } finally {
        submit.disabled = false;
      }
    } },
      h('div', { class: 'field' }, h('span', null, '可用人数'), h('div', { class: 'chips' }, room, [1, 5, 20].map((n) => h('button', { type: 'button', class: 'chip', onclick: () => { room.value = String(n); } }, `${n} 人`)))),
      field('备注', note), error,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => view.close() }, '取消'), submit)),
  });
}

// 谁用了这个码
function people(invite) {
  const body = h('div', null, loading());
  modal({ title: `尾号 ${invite.tail}`, className: 'drawer', body });
  const run = async () => {
    try {
      const list = await api.get(`invites/${encodeURIComponent(invite.id)}/people`);
      body.replaceChildren(list.length
        ? h('ul', { class: 'plain' }, list.map((p) => h('li', null, h('span', null, p.username), h('small', null, stamp(p.at)))))
        : empty('还没有人用'));
    } catch (error) {
      if (error.status !== 401) body.replaceChildren(failed(error, run));
    }
  };
  run();
}

export function signup(host, { alive }) {
  const body = h('div', { class: 'signup' });
  let info = null;
  let invites = [];
  let reload;
  let size = 1;
  api.get('settings').then(({ groups }) => { size = groups.flatMap((g) => g.items).find((x) => x.id === 'invite.room')?.value ?? 1; }).catch(() => {});
  const head = h('div', { class: 'page-head' }, h('h1', null, '注册'),
    h('button', { type: 'button', class: 'btn solid', onclick: () => createInvite(() => reload(true), size) }, icon('plus'), '新邀请码'));
  host.append(head, body);

  // ---------- 开关和发信设置 ----------
  const top = h('section', { class: 'panel' });
  function paintTop() {
    const flip = toggle(info.open, '开放注册', async (next) => {
      const res = await attempt(api.patch('signup', { open: next }));
      if (!res.ok) return false;
      info = res.data;
      toast(next ? '已开放注册' : '已关闭注册');
      return true;
    });
    flip.disabled = !info.mailReady;
    const edit = info.mailReady && h('button', { type: 'button', class: 'btn small', 'data-key': 'mail', onclick: () => {
      const view = modal({ title: '发信设置', body: mailForm(info.mail, (next) => { view.close(); info = next; paintTop(); }) });
    } }, '改发信设置');
    top.replaceChildren(...[
      h('div', { class: 'open-row' }, h('strong', null, '开放注册'), flip),
      info.mailReady && h('div', { class: 'mail-row' }, h('span', null, '发信'), h('span', { class: 'clip', title: `${info.mail.host}:${info.mail.port}` }, `${info.mail.account} · ${info.mail.host}:${info.mail.port}`), edit),
      !info.mailReady && h('div', { class: 'mail-new' }, h('h2', null, '发信设置'), mailForm(info.mail, (next) => { info = next; paintTop(); })),
    ].filter(Boolean));
  }

  // ---------- 邀请码 ----------
  const list = h('section', { class: 'panel' });
  function paintInvites() {
    const row = (invite) => {
      const flip = toggle(invite.enabled, `启用尾号 ${invite.tail}`, async (next) => {
        const res = await attempt(api.patch(`invites/${encodeURIComponent(invite.id)}`, { enabled: next }));
        if (!res.ok) return false;
        Object.assign(invite, res.data);
        toast(next ? '已启用' : '已停用');
        paintInvites();
        list.querySelector(`[data-id="${CSS.escape(invite.id)}"] .switch`)?.focus();
        return false;
      });
      flip.addEventListener('click', (e) => e.stopPropagation());
      const full = invite.used >= invite.room;
      return h('tr', { class: invite.enabled && !full ? '' : 'used', 'data-id': invite.id, tabindex: '0',
        onclick: () => people(invite), onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) people(invite); } },
        h('td', { class: 'mono' }, `…${invite.tail}`),
        h('td', { class: 'num' }, `${invite.used} / ${invite.room}`),
        h('td', { class: 'note-cell' }, h('span', { class: 'clip', title: invite.note }, invite.note)),
        h('td', { class: 'num faint when' }, date(invite.createdAt)),
        h('td', { class: 'num' }, flip));
    };
    list.replaceChildren(h('h2', null, '邀请码'), invites.length
      ? h('table', { class: 'table invites' },
        h('thead', null, h('tr', null, ['尾号', '已用', '备注', '创建', '启用'].map((t, i) => h('th', { scope: 'col', class: i === 1 || i > 2 ? 'num' : '' }, t)))),
        h('tbody', null, invites.map(row)))
      : empty('还没有邀请码'));
  }

  reload = load(body, () => Promise.all([api.get('signup'), api.get('invites')]), ([next, codes]) => {
    info = next;
    invites = codes;
    paintTop();
    paintInvites();
    return [top, list];
  }, alive);
}
