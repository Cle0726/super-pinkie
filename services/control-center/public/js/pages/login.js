import { api } from '../api.js';
import { h } from '../ui.js';

export function loginView({ themeButton, onDone }) {
  const username = h('input', { name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false' });
  const password = h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn solid wide' }, '进入');
  const form = h('form', { class: 'login-card', onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    try {
      onDone((await api.post('session', { username: username.value.trim(), password: password.value })).user);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  } },
    h('span', { class: 'seal', 'aria-hidden': 'true' }),
    h('h1', null, h('span', null, 'Super'), h('em', null, 'Pinkie')),
    h('p', { class: 'login-sub' }, '中控台'),
    h('label', { class: 'field' }, h('span', null, '账号'), username),
    h('label', { class: 'field' }, h('span', null, '密码'), password),
    error, submit,
  );
  queueMicrotask(() => username.focus());
  return h('div', { class: 'login' },
    h('div', { class: 'login-tools' }, themeButton()),
    h('div', { class: 'login-art' }, h('img', { src: 'assets/pinkie.webp', alt: '' })),
    h('main', null, form),
    h('div', { class: 'login-street', 'aria-hidden': 'true' }),
  );
}
