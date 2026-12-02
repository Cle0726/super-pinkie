// K5 R2 wave4：真机复测出的五处前端问题（夜配色输入栏悬停白字、窄抽屉渗色、设置 Form/Raw 对比、
// 侧栏提示气泡、底栏「更多工具」）各配一条回归测试。只读源码/在 vm 里跑小段函数，不碰正式 App。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const rules = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((m) => ({sel: m[1].trim().replace(/\s+/g, ' '), body: m[2].replace(/\s+/g, ' ').trim()}));
const importantCount = (css) => [...css.matchAll(/!\s*important\b/gi)].length;

// ── 1. laolao-night.css：夜间输入栏第 2 行全部 10 类控件悬停统一暗底+强调色 ───────
test('night composer toolbar hover overrides all 10 day white-wash buttons', () => {
  const css = read('ui/injections/laolao-night.css');
  const hover = rules(css).find((r) => r.sel.startsWith('html[data-pinkie-night]:not(#_n) .agent-chat__input :is(')
    && r.sel.endsWith(':hover'));
  assert.ok(hover, 'night composer toolbar hover rule present');
  for (const part of [
    '.agent-chat__input-btn--attach', '.chat-settings-chip', '.chat-open-split-view',
    '.laolao-web-gpt-collab', '.laolao-deep-think-btn', '.laolao-desensitize-btn',
    '.laolao-learning-notebook-button', '.laolao-learning-toggle',
    '.chat-controls__inline-select-trigger', '.laolao-context-viewer > summary',
  ]) {
    assert.ok(hover.sel.includes(part), `night hover missing ${part}`);
  }
  assert.match(hover.body, /background:\s*rgba\(255,\s*255,\s*255,\s*\.07\)\s*!important;/);
  assert.match(hover.body, /color:\s*var\(--accent\)\s*!important;/);
});

// ── 2a. laolao-night.css：窄抽屉给侧栏补实底，桌面夜配色保持像素一致 ───────────
test('night sidebar appends the drawer solid base after both gradients', () => {
  const css = read('ui/injections/laolao-night.css');
  const rule = rules(css).find((r) => r.sel === 'html[data-pinkie-night]:not(#_n) .sidebar');
  assert.ok(rule, 'night sidebar background rule present');
  assert.match(rule.body, /var\(--sb-base, transparent\) !important;$/, 'solid colour goes at the end without a comma');
  assert.match(rule.body, /linear-gradient\(90deg/, 'first gradient kept');
  assert.match(rule.body, /linear-gradient\(180deg/, 'second gradient kept');
  // 桌面（--sb-base 未定义）解析成 transparent，夜配色基线不漂移。
  assert.ok(!rule.body.includes(', var(--sb-base'), 'no comma before the solid layer');
  const surface = read('ui/injections/laolao-sidebar-surface.css');
  assert.match(surface, /var\(--sb-base, transparent\) !important;/, 'same shorthand syntax as the day surface rule');
});

// ── 2b. laolao-night.css：Form/Raw 激活键用深色前景，且不加 !important ─────────
test('night Form/Raw active toggle uses the accent foreground without a new !important', () => {
  const css = read('ui/injections/laolao-night.css');
  const matches = rules(css).filter((r) => r.sel.includes('.config-mode-toggle .config-mode-toggle__btn.active'));
  assert.equal(matches.length, 1);
  const {sel, body} = matches[0];
  assert.match(body, /color: var\(--accent-foreground\);?$/);
  assert.doesNotMatch(body, /!\s*important/);
  // 权重 (1 id, 4 class 级, 1 type) 压过 upstream 的 .config-mode-toggle__btn.active (0,2,0)。
  const specificity = (selector) => {
    const ids = (selector.match(/#[A-Za-z_][\w-]*/g) || []).length;
    const classes = (selector.match(/\.[A-Za-z_-][\w-]*|\[[^\]]*\]/g) || []).length;
    const types = (selector.match(/(^|[\s>+~(])([a-z][a-z0-9]*)/gi) || []).length;
    return [ids, classes, types];
  };
  const greater = (a, b) => a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];
  assert.ok(greater(specificity(sel), [0, 2, 0]), `${sel} should outrank .config-mode-toggle__btn.active`);
  // 夜色的 --accent-foreground 是深梅子色（#2a0f1d），落在 #ff7fb3 上够读。
  assert.match(css, /--accent-foreground: #2a0f1d !important;/);
});

// ── 2c. laolao-night.css：侧栏提示气泡用深色面 ─────────────────────────────────
test('night sidebar tooltip gets a dark surface and no new !important', () => {
  const css = read('ui/injections/laolao-night.css');
  const matches = rules(css).filter((r) => r.sel === 'html[data-pinkie-night]:not(#_n) .pinkie-sidebar-tooltip');
  assert.equal(matches.length, 1);
  const {body} = matches[0];
  assert.match(body, /background: rgba\(36, 27, 41, \.96\);/);
  assert.match(body, /color: #f6ebf0;/);
  assert.match(body, /border-color: rgba\(255, 255, 255, \.14\);/);
  assert.doesNotMatch(body, /!\s*important/);
  // 上游 laolao-sidebar.css 的夜间规则是浅粉白底，靠选择器权重（html[data-pinkie-night]:not(#_n) > html[data-pinkie-night]）盖住。
  assert.match(read('ui/injections/laolao-sidebar.css'), /html\[data-pinkie-night\] \.pinkie-sidebar-tooltip\{background:#f5e9ef/);
});

// ── 3a. laolao-sidebar.js：无限模式也算进抽屉焦点修复，昼夜开关保留 ─────────────
function drawerAllows(agent) {
  const source = read('ui/injections/laolao-sidebar.js');
  const line = source.split('\n').find((l) => l.includes('const drawerFocusFixAllowed='));
  assert.ok(line, 'drawerFocusFixAllowed helper present');
  const context = {pageSessionKey: () => `agent:${agent}:session-1`};
  vm.createContext(context);
  vm.runInContext(`${line}\nthis.allowed = drawerFocusFixAllowed();`, context);
  return context.allowed;
}

test('unrestricted mode keeps the drawer focus fix and the night toggle entry points', () => {
  assert.equal(drawerAllows('unrestricted'), true);
  for (const mode of ['main', 'project', 'thinking', 'learning']) assert.equal(drawerAllows(mode), true, mode);
  for (const mode of ['metre', 'other']) assert.equal(drawerAllows(mode), false, mode);
  const source = read('ui/injections/laolao-sidebar.js');
  // 两个昼夜入口所在的两个 ensure*ThemeButton 都以 drawerFocusFixAllowed() 为闸门：无限模式放开后它们都会出现。
  for (const fn of ['function ensureRailThemeButton()', 'function ensureSidebarThemeButton()']) {
    const start = source.indexOf(fn);
    assert.ok(start > 0, `${fn} present`);
    const body = source.slice(start, source.indexOf('\n  }', start));
    assert.match(body, /!drawerFocusFixAllowed\(\)/, `${fn} is gated by drawerFocusFixAllowed()`);
  }
  assert.match(source, /button\.id = 'pinkie-night-rail-entry'/, 'rail night entry present');
  assert.match(source, /laolao-sidebar-theme-toggle/, 'sidebar night entry present');
});

// ── 3b. laolao-sidebar.js：展开中的按钮不弹提示；pointerdown 立即收起提示 ────────
function tooltipHarness() {
  const source = read('ui/injections/laolao-sidebar.js');
  const start = source.indexOf('  function tooltipPosition(');
  const end = source.indexOf('  function ensureConnectionStatus(', start);
  assert.ok(start >= 0 && end > start, 'tooltip helpers present');
  const appended = [], documentListeners = [], windowListeners = [];
  const document = {
    documentElement: {getAttribute: () => null},
    body: {append: (node) => appended.push(node)},
    createElement: () => ({className: '', style: {}, textContent: '', setAttribute() {}, getBoundingClientRect: () => ({width: 80, height: 24}), remove() {}}),
    addEventListener(name, fn, capture) { documentListeners.push({name, fn, capture}); },
  };
  const window = {innerWidth: 1200, innerHeight: 800, addEventListener(name, fn, capture) { windowListeners.push({name, fn, capture}); }};
  const context = {document, window, getComputedStyle: () => ({overflowY: 'visible'})};
  vm.createContext(context);
  vm.runInContext(`${source.slice(start, end)}\nthis.api = {showSidebarTooltip, hideSidebarTooltip};`, context);
  return {api: context.api, appended, documentListeners, windowListeners};
}

function anchorFor({expanded = null, text = '打开更多工具'} = {}) {
  return {
    dataset: {pinkieTooltip: text}, textContent: '', scrollWidth: 10, clientWidth: 10, scrollHeight: 10, clientHeight: 10,
    getAttribute(name) { return name === 'aria-expanded' ? expanded : null; },
    hasAttribute() { return false; },
    removeAttribute() {},
    closest() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return {left: 10, top: 10, bottom: 30, right: 50}; },
    contains() { return false; },
  };
}

test('tooltip never lingers over a button whose menu is expanded', () => {
  const h = tooltipHarness();
  h.api.showSidebarTooltip({closest: () => anchorFor({expanded: 'true'})});
  assert.equal(h.appended.length, 0, 'expanded 更多工具 must not spawn a tooltip');
  // 普通按钮照常弹一次，确认没有一刀切掉。
  h.api.showSidebarTooltip({closest: () => anchorFor({expanded: 'false'})});
  assert.equal(h.appended.length, 1);
  assert.equal(h.appended[0].className, 'pinkie-sidebar-tooltip');
});

test('pointerdown anywhere hides the current tooltip immediately', () => {
  const h = tooltipHarness();
  const pointerdown = h.documentListeners.find((l) => l.name === 'pointerdown');
  assert.ok(pointerdown, 'pointerdown listener registered');
  assert.equal(pointerdown.capture, true, 'capture phase so it runs before button handlers');
  assert.equal(pointerdown.fn, h.api.hideSidebarTooltip);
});

// ── 4. laolao-classic-shell.js：打开「更多工具」先清残留提示、滚回顶部；英文字标本地化 ──
function classicHarness() {
  const source = read('ui/injections/laolao-classic-shell.js');
  const make = (className = '', attrs = {}) => {
    const map = new Map(Object.entries(attrs)), listeners = new Map();
    const classes = new Set(className.split(/\s+/).filter(Boolean));
    const node = {
      className, dataset: {}, parentElement: null, children: [], hidden: false, isConnected: true, innerHTML: '',
      textContent: '', style: {}, scrollTop: 99, title: '',
      classList: {contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c)},
      setAttribute(k, v) { map.set(k, String(v)); }, getAttribute(k) { return map.has(k) ? map.get(k) : null; },
      addEventListener(name, fn) { listeners.set(name, fn); }, click() { listeners.get('click')?.({preventDefault() {}, stopPropagation() {}}); },
      append(...nodes) { for (const n of nodes) { n.parentElement = this; this.children.push(n); } },
      replaceChildren(...nodes) { this.children = []; this.append(...nodes); },
      remove() {
        this.isConnected = false;
        if (this.parentElement) { const i = this.parentElement.children.indexOf(this); if (i >= 0) this.parentElement.children.splice(i, 1); }
      },
      matches() { return false; },
      contains(n) { return n === this || this.children.some((c) => c.contains?.(n)); },
      getBoundingClientRect() { return {left: 20, top: 800, bottom: 832, right: 52}; },
      querySelector(sel) {
        const want = sel.startsWith('.') ? sel.slice(1) : null;
        const walk = (n) => { for (const c of n.children) { if (want && c.className.split(/\s+/).includes(want)) return c; const hit = walk(c); if (hit) return hit; } return null; };
        return walk(this);
      },
      querySelectorAll(sel) {
        if (!sel.includes('.nav-item')) return [];
        const out = [];
        const walk = (n) => { for (const c of n.children) { if (c.className.split(/\s+/).includes('nav-item')) out.push(c); walk(c); } };
        walk(this);
        return out;
      },
      closest(sel) { for (const part of sel.split(',').map((s) => s.trim())) { if (!part.startsWith('.')) continue; for (let n = this; n; n = n.parentElement) if (n.className.split(/\s+/).includes(part.slice(1))) return n; } return null; },
    };
    return node;
  };

  const footer = make('sidebar-shell__footer');
  const bar = make('sidebar-footer-actions');
  footer.append(bar);
  const home = make('nav-item nav-item--home', {href: '/overview'});
  const homeText = make('nav-item__text'); homeText.textContent = 'Overview'; home.append(homeText);
  const moreSection = make('nav-section nav-section--more');
  const moreItems = make('nav-section__items');
  const pages = ['Workboard', 'Logbook', 'Skills'].map((label) => {
    const node = make('nav-item', {href: `/${label.toLowerCase()}`});
    const text = make('nav-item__text'); text.textContent = label; node.append(text);
    return node;
  });
  moreItems.append(...pages); moreSection.append(moreItems);
  const nav = make('sidebar-nav');
  nav.children.push(moreSection);
  nav.querySelector = (sel) => sel === ':scope > .nav-section.nav-section--more' ? moreSection : null;

  const shell = make('shell');
  const body = make('body');
  const tooltip = make('pinkie-sidebar-tooltip'); body.append(tooltip);
  const root = new Map([['data-laolao-mode', 'chat']]);
  const document = {
    body, readyState: 'complete',
    documentElement: {getAttribute: (k) => (root.has(k) ? root.get(k) : null), setAttribute: (k, v) => root.set(k, String(v))},
    querySelector(sel) {
      if (sel === '.sidebar-shell__footer') return footer;
      if (sel.includes('a.nav-item[href$="/overview"]')) return home;
      if (sel === 'aside.sidebar .sidebar-nav') return nav;
      if (sel.includes('shell--chat')) return null;
      if (/(^|[\s,])\.shell\b/.test(sel)) return shell;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '.pinkie-sidebar-tooltip') return body.children.filter((n) => n.className === 'pinkie-sidebar-tooltip');
      return [];
    },
    createElement(tag) { const n = make(''); n.tagName = tag.toUpperCase(); return n; },
    addEventListener() {},
  };
  vm.runInNewContext(source, {
    document,
    window: {addEventListener() {}, innerWidth: 1440, innerHeight: 900, Pinkie: {domWatch: {createObserver: () => ({watch() {}}), poll() {}}}},
    location: {search: '', pathname: '/'}, localStorage: {getItem() { return null; }},
    URLSearchParams, requestAnimationFrame: (cb) => { cb(); return 1; }, setInterval() { return 1; },
  });
  return {body, bar, footerMenu: body.children.find((n) => n.className.includes('laolao-footer-overflow')), moreSection};
}

test('opening 更多工具 clears a stuck tooltip and resets the menu scroll', () => {
  const h = classicHarness();
  assert.ok(h.footerMenu, 'overflow menu mounted');
  const button = h.bar.children.find((n) => n.className?.includes('laolao-footer-more'));
  assert.ok(button, '更多工具 trigger mounted');
  h.footerMenu.hidden = true;
  h.footerMenu.scrollTop = 88;
  button.click();
  assert.equal(h.footerMenu.hidden, false, 'menu opens');
  assert.equal(h.footerMenu.scrollTop, 0, 'scroll resets to the top after positioning');
  assert.equal(h.body.children.filter((n) => n.className === 'pinkie-sidebar-tooltip').length, 0, 'stuck tooltip removed');
});

test('overflow menu localizes Workboard / Logbook but leaves other labels untouched', () => {
  const h = classicHarness();
  h.bar.children.find((n) => n.className?.includes('laolao-footer-more')).click(); // 打开时才会构建行
  const labels = h.footerMenu.children
    .filter((n) => n.className.includes('laolao-footer-overflow__page'))
    .map((n) => n.children.find((c) => c.tagName === 'SPAN')?.textContent);
  assert.deepEqual(labels, ['概览', '工作板', '日志本', 'Skills']);
  assert.ok(!labels.includes('Workboard') && !labels.includes('Logbook'));
});
