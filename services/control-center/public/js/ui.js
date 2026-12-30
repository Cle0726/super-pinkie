// 所有外来文字都走 textContent（h 的字符串子节点就是文本节点），不拼 HTML。
const SVG = 'http://www.w3.org/2000/svg';

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [k, v] of Object.entries(value)) el.style.setProperty(k, v);
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}
export function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== undefined && v !== null) el.setAttribute(k, v);
  append(el, children);
  return el;
}

const ICONS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14m5 12 5 5',
  plus: 'M12 5v14M5 12h14',
  close: 'm6 6 12 12M18 6 6 18',
  reset: 'M4 12a8 8 0 1 0 2.5-5.8M5 3v4h4',
  refresh: 'M20 12a8 8 0 1 1-2.5-5.8M19 3v4h-4',
  copy: 'M9 9h11v11H9zM15 9V5q0-1-1-1H5q-1 0-1 1v9q0 1 1 1h4',
  next: 'm9 5 7 7-7 7',
  back: 'M21 12H4m7-7-7 7 7 7',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8m0-6v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19',
  moon: 'M20 15A9 9 0 0 1 9 4a8 8 0 1 0 11 11Z',
  auto: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0v18M12 7h6.5M12 11h9M12 15h8.5',
  out: 'M10 4H5q-1 0-1 1v14q0 1 1 1h5M16 8l4 4-4 4m4-4H9',
  phone: 'M8 3h8q1 0 1 1v16q0 1-1 1H8q-1 0-1-1V4q0-1 1-1Zm3 15h2',
  desktop: 'M3 5h18v11H3zM9 20h6m-3-4v4',
  trash: 'M5 7h14M10 7V4h4v3m-7 0 1 13h8l1-13',
  link: 'M5 19c6 0 8-14 14-14M5 5h4v4H5zM15 15h4v4h-4z',
  upload: 'M12 16V4m-5 5 5-5 5 5M5 20h14',
  download: 'M12 4v12m-5-5 5 5 5-5M5 20h14',
  plug: 'M9 3v5m6-5v5M7 8h10v3a5 5 0 0 1-10 0V8Zm5 8v5',
  book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5Zm0 14.5A2.5 2.5 0 0 1 6.5 17.5H20',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2',
  save: 'M5 4h11l3 3v13H5V4Zm3 0v5h7V4M8 20v-6h8v6',
};
export const icon = (name) => s('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, s('path', { d: ICONS[name] }));

export const PLAN_NAMES = { free: '免费', plus: 'Plus', pro: 'Pro', max: 'Max', dev: '开发者' };
export const planName = (p) => (p ? PLAN_NAMES[p] || p : '未开通');
export const planTag = (p) => h('span', { class: `plan plan-${p || 'none'}` }, planName(p));

// 弹窗外面的东西点不到，所以提示要放进最上层的弹窗里
function toastHost() {
  const parent = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  return parent.querySelector(':scope > .toasts') || parent.appendChild(h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }));
}

export function toast(message, { bad = false } = {}) {
  const host = toastHost();
  const node = h('div', { class: `toast${bad ? ' bad' : ''}` }, h('span', null, message));
  host.append(node);
  setTimeout(() => node.remove(), bad ? 7000 : 3200);
}

// 弹窗：原生 dialog，自带焦点圈和 Esc。
export function modal({ title, body, className = '', onClose, dismissable = true }) {
  const dialog = h('dialog', { class: `sheet ${className}`, 'aria-label': title });
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    const pending = [...dialog.querySelectorAll(':scope > .toasts > *')];
    dialog.remove();
    if (pending.length) toastHost().append(...pending);
    onClose?.();
  };
  // close 事件要等下一帧（页面在后台时一直不来），自己关的就当场收尾；按 Esc 走事件
  const close = () => { dialog.close(); finish(); };
  dialog.append(
    h('header', { class: 'sheet-head' }, h('h2', null, title), h('button', { type: 'button', class: 'icon-btn', 'aria-label': '关闭', onclick: close }, icon('close'))),
    ...[body].flat().filter(Boolean),
  );
  dialog.addEventListener('close', finish);
  if (!dismissable) {
    dialog.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); });
    dialog.addEventListener('cancel', (e) => e.preventDefault());
  }
  if (dismissable) dialog.addEventListener('mousedown', (e) => { if (e.target === dialog) close(); });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}

// 确认框。actions: [{ value, label, solid, focus }]；返回选中的 value，取消返回 false。
export function choose({ title, detail, actions }) {
  return new Promise((resolve) => {
    let picked = false;
    const focus = actions.some((a) => a.focus);
    const cancel = h('button', { type: 'button', class: 'btn quiet', autofocus: !focus }, '取消');
    const buttons = actions.map((a) => h('button', { type: 'button', class: `btn${a.solid ? ' solid' : ''}`, autofocus: !!a.focus, onclick: () => { picked = a.value; m.close(); } }, a.label));
    const m = modal({
      title, className: 'confirm',
      body: [detail && h('p', { class: 'confirm-detail' }, detail), h('div', { class: 'actions' }, cancel, buttons)],
      onClose: () => resolve(picked),
    });
    cancel.addEventListener('click', m.close);
  });
}
// 危险操作确认。默认焦点在「取消」。
export const confirm = ({ title, detail, action }) => choose({ title, detail, actions: [{ value: true, label: action, solid: true }] });

// 只显示一次的内容（密码、兑换码）
export function secretOnce({ title, lines, note, onPreview }) {
  const text = lines.join('\n');
  const copy = h('button', { type: 'button', class: 'btn solid', autofocus: true, onclick: async () => {
    try { await navigator.clipboard.writeText(text); copy.lastChild.textContent = '已复制'; }
    catch { const range = document.createRange(); range.selectNodeContents(list); getSelection().removeAllRanges(); getSelection().addRange(range); toast('请手动复制', { bad: true }); }
  } }, icon('copy'), h('span', null, '复制'));
  const list = h('ul', { class: 'secrets' }, lines.map((l) => h('li', null, l,
    onPreview && h('button', { type: 'button', class: 'btn quiet small', onclick: () => onPreview(l) }, '预览 / 分享'))));
  const m = modal({
    title, className: 'secret', dismissable: false,
    body: [h('p', { class: 'warn-line' }, note || '只显示这一次，关掉前先复制'), list, h('div', { class: 'actions' }, copy, h('button', { type: 'button', class: 'btn quiet', onclick: () => m.close() }, '已保存，关闭'))],
  });
}

export function toggle(checked, label, onChange) {
  const btn = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(checked), 'aria-label': label, title: label }, h('i'));
  btn.addEventListener('click', async () => {
    const next = btn.getAttribute('aria-checked') !== 'true';
    btn.disabled = true;
    try { if ((await onChange(next)) !== false) btn.setAttribute('aria-checked', String(next)); }
    finally { btn.disabled = false; }
  });
  return btn;
}

// 单选分段按钮。onPick 返回 false 表示不改。
export function segmented(options, value, label, onPick) {
  const box = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label });
  const buttons = options.map(([id, text]) => h('button', { type: 'button', role: 'radio', 'data-id': String(id) }, text));
  const set = (v) => {
    value = v;
    const any = options.some(([id]) => id === v);
    buttons.forEach((b, i) => {
      const on = options[i][0] === v;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on || (!any && i === 0) ? 0 : -1;
    });
  };
  buttons.forEach((b, i) => {
    b.addEventListener('click', async () => {
      const id = options[i][0];
      if (id === value) return;
      const prev = value;
      set(id);
      if ((await onPick?.(id, prev)) === false) set(prev);
    });
    b.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      // 方向键只移动焦点，回车 / 空格才选，免得误改档位
      const next = buttons[(i + step + buttons.length) % buttons.length];
      next.focus();
    });
  });
  box.append(...buttons);
  set(value);
  box.set = set;
  return box;
}

export const loading = () => h('div', { class: 'state loading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, '加载中'));
export const empty = (text, action) => h('div', { class: 'state' }, h('p', null, text), action);
export const failed = (error, retry) => h('div', { class: 'state bad', role: 'alert' }, h('p', null, error.message), h('button', { type: 'button', class: 'btn', onclick: retry }, icon('refresh'), '重试'));

// 加载 → 内容 / 出错。返回 reload。
export function load(host, fetcher, render, alive) {
  const focusable = () => [...host.querySelectorAll('a[href], button, input, select')];
  // silent：后台刷新。失败就留着旧内容，焦点回到原来的位置
  const run = async (silent) => {
    if (!silent) host.replaceChildren(loading());
    try {
      const data = await fetcher();
      if (!alive()) return;
      const at = silent ? focusable().indexOf(document.activeElement) : -1;
      host.replaceChildren(...[render(data)].flat().filter(Boolean));
      if (at >= 0) queueMicrotask(() => focusable()[at]?.focus({ preventScroll: true }));
    } catch (error) {
      if (!silent && alive() && error.status !== 401) host.replaceChildren(failed(error, () => run()));
    }
  };
  run();
  return run;
}

export async function attempt(promise) {
  try { return { ok: true, data: await promise }; }
  catch (error) { if (error.status !== 401) toast(error.message, { bad: true }); return { ok: false, error }; }
}
