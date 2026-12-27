import { api, whenUnauthorized } from './api.js';
import { h, icon, toast, attempt, confirm } from './ui.js';
import { overview } from './pages/overview.js';
import { members } from './pages/members.js';
import { memories } from './pages/memories.js';
import { codes } from './pages/codes.js';
import { signup } from './pages/signup.js';
import { channels } from './pages/channels.js';
import { pools } from './pages/pools.js';
import { logs } from './pages/logs.js';
import { services } from './pages/services.js';
import { params } from './pages/params.js';
import { loginView } from './pages/login.js';

const PAGES = [
  ['overview', '总览', overview],
  ['members', '会员', members],
  ['memories', '记忆', memories],
  ['codes', '兑换码', codes],
  ['signup', '注册', signup],
  ['channels', '线路', channels],
  ['pools', '账号', pools],
  ['params', '参数', params],
  ['logs', '记录', logs],
  ['services', '服务', services],
];

const app = document.getElementById('app');
let user = null;
let current = null; // { id, alive, update, dispose }
let shell = null;

const parse = () => {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [id, arg] = path.split('/');
  return { id: PAGES.some((p) => p[0] === id) ? id : 'overview', arg: arg ? decodeURIComponent(arg) : null, query: new URLSearchParams(query) };
};

function dispose() {
  if (!current) return;
  current.alive = false;
  current.dispose?.();
  current = null;
  document.querySelectorAll('dialog:not(.secret)').forEach((d) => d.close());
}

function themeButton() {
  const names = { auto: '跟随系统', day: '日间', night: '夜间' };
  const icons = { auto: 'auto', day: 'sun', night: 'moon' };
  const btn = h('button', { type: 'button', class: 'icon-btn' });
  const paint = () => {
    const t = window.pinkieTheme.get();
    btn.replaceChildren(icon(icons[t]));
    btn.setAttribute('aria-label', `外观：${names[t]}`);
    btn.title = `外观：${names[t]}`;
  };
  btn.addEventListener('click', () => { window.pinkieTheme.cycle(); paint(); });
  paint();
  return btn;
}

function buildShell() {
  const links = PAGES.map(([id, label], i) => h('a', { class: 'nav', href: `#/${id}`, 'data-page': id, 'aria-keyshortcuts': String(i + 1) }, label, h('kbd', { 'aria-hidden': 'true' }, String(i + 1))));
  const main = h('main', { id: 'page', tabindex: '-1' });
  const logout = h('button', { type: 'button', class: 'icon-btn', 'aria-label': `退出 ${user.name}`, title: `退出 ${user.name}`, onclick: async () => {
    if (!(await confirm({ title: '退出登录', action: '退出' }))) return;
    if ((await attempt(api.del('session'))).ok) { user = null; showLogin(); }
  } }, icon('out'));
  app.replaceChildren(
    h('a', { class: 'skip', href: '#page', onclick: (e) => { e.preventDefault(); main.focus(); } }, '跳到内容'),
    h('div', { class: 'shell' },
      h('header', { class: 'side' },
        h('a', { class: 'brand', href: '#/overview' }, h('img', { src: 'assets/mark.svg', alt: '' }), '中控台'),
        h('nav', { 'aria-label': '页面' }, links),
        h('div', { class: 'tools' }, themeButton(), logout),
      ),
      main,
    ),
  );
  return { main, links };
}

// 数字键直接换页
function shortcuts(e) {
  if (!user || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select, dialog')) return;
  const page = PAGES[Number(e.key) - 1];
  if (page) location.hash = `#/${page[0]}`;
}

function route() {
  if (!user) return;
  const { id, arg, query } = parse();
  if (!shell) shell = buildShell();
  // 同一页内换参数（打开会员详情）不重画整页
  if (current?.id === id && current.update) { current.update(arg, query); return; }
  dispose();
  const [, label, view] = PAGES.find((p) => p[0] === id);
  document.title = `${label} · Super Pinkie 中控台`;
  for (const link of shell.links) {
    const on = link.dataset.page === id;
    if (on) { link.setAttribute('aria-current', 'page'); link.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    else link.removeAttribute('aria-current');
  }
  const host = h('div', { class: `page page-${id}` });
  shell.main.replaceChildren(host);
  window.scrollTo(0, 0);
  const ctx = { id, alive: true };
  current = ctx;
  Object.assign(ctx, view(host, { alive: () => ctx.alive, arg, query }) || {});
}

function showLogin() {
  dispose();
  document.querySelectorAll('dialog').forEach((d) => d.close());
  shell = null;
  document.title = '登录 · Super Pinkie 中控台';
  app.replaceChildren(loginView({ themeButton, onDone: (next) => { user = next; route(); } }));
}

async function start() {
  whenUnauthorized(() => { if (user) { user = null; showLogin(); toast('登录过期了，请重新登录', { bad: true }); } });
  window.addEventListener('hashchange', route);
  document.addEventListener('keydown', shortcuts);
  try {
    user = (await api.get('session')).user;
    route();
  } catch (error) {
    showLogin();
    if (error.status !== 401) toast(error.message, { bad: true });
  }
}
start();
