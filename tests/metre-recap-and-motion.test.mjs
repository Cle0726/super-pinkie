// Metre 月度回顾顶部细条（不遮挡底部音乐厅舞台）+ 控制栏触感微动效与思考速度记号 + 侧栏「最近」折叠钮对齐。
// 纯静态 + 轻量 VM 沙盒测试（不启动浏览器），覆盖正例、反例、三组视口垂直几何与健康度棘轮。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const RECAP_JS = read('ui/injections/laolao-recap.js');
const RECAP_CSS = read('ui/injections/laolao-recap.css');
const SKIN_JS = read('ui/injections/laolao-metre-skin.js');
const SKIN_CSS = read('ui/injections/laolao-metre-skin.css');

// 最小 DOM 节点，供 VM 沙盒验证 laolao-recap.js 和 laolao-metre-skin.js 的 DOM 交互行为。
function makeNode(tag, attrs = {}) {
  const listeners = new Map();
  const styles = new Map();
  const node = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    parentElement: null,
    children: [],
    attrs: new Map(Object.entries(attrs)),
    dataset: new Proxy({}, {
      get: (_, k) => node.attrs.get('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())),
      set: (_, k, v) => { node.attrs.set('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()), String(v)); return true; },
      deleteProperty: (_, k) => node.attrs.delete('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())),
    }),
    className: attrs.class || '',
    textContent: '',
    disabled: false,
    focused: false,
    offsetWidth: 40,
    style: {
      setProperty: (k, v) => styles.set(k, String(v)),
      getPropertyValue: (k) => styles.get(k) || '',
      removeProperty: (k) => styles.delete(k),
    },
    classList: {
      toggle: (cls, force) => {
        const set = new Set(node.className.split(/\s+/).filter(Boolean));
        const on = force === undefined ? !set.has(cls) : Boolean(force);
        if (on) set.add(cls); else set.delete(cls);
        node.className = [...set].join(' ');
      },
      contains: (cls) => node.className.split(/\s+/).includes(cls),
    },
    setAttribute(k, v) {
      if (k === 'class') node.className = String(v);
      node.attrs.set(k, String(v));
    },
    getAttribute(k) { return node.attrs.has(k) ? node.attrs.get(k) : null; },
    hasAttribute(k) { return node.attrs.has(k); },
    removeAttribute(k) { node.attrs.delete(k); },
    append(...items) {
      for (const item of items) { item.parentElement = node; node.children.push(item); }
    },
    before(item) {
      if (!node.parentElement) return;
      const list = node.parentElement.children;
      const idx = list.indexOf(node);
      item.parentElement = node.parentElement;
      if (idx >= 0) list.splice(idx, 0, item); else list.push(item);
    },
    remove() {
      if (!node.parentElement) return;
      const list = node.parentElement.children;
      const idx = list.indexOf(node);
      if (idx >= 0) list.splice(idx, 1);
      node.parentElement = null;
    },
    replaceChildren(...items) { node.children = []; node.append(...items); },
    focus() { node.focused = true; },
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatchEvent(evt) {
      evt.target ??= node;
      for (const fn of listeners.get(evt.type) || []) fn(evt);
    },
    matches(sel) {
      return sel.split(',').some((raw) => {
        const s = raw.trim();
        if (s.startsWith('.')) return node.classList.contains(s.slice(1));
        if (s.startsWith('#')) return node.id === s.slice(1);
        return node.tagName.toLowerCase() === s.toLowerCase();
      });
    },
    closest(sel) {
      for (let cur = node; cur; cur = cur.parentElement) if (cur.matches(sel)) return cur;
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          const scope = sel.startsWith(':scope > ');
          const clean = scope ? sel.slice(9) : sel;
          if (!scope || c.parentElement === node) {
            if (clean.split(',').some((part) => {
              const segs = part.trim().split(/\s+/);
              const last = segs.at(-1);
              if (!c.matches(last)) return false;
              if (segs.length === 1) return true;
              return Boolean(c.parentElement?.closest(segs[0]));
            })) out.push(c);
          }
          if (!scope) walk(c);
        }
      };
      walk(node);
      return out;
    },
    querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
  };
  return node;
}

test('Metre 月度回顾 CSS：顶部细条（order: -1）、不覆盖舞台、非 Metre 五模式不受影响、保持实底与零 !important', () => {
  assert.doesNotMatch(RECAP_CSS, /!important/, 'laolao-recap.css 不得新增 !important');
  assert.doesNotMatch(RECAP_JS + RECAP_CSS, /Claude|OpenClaw|Artifacts/i);
  // 非 Metre 模式维持原 order: 2 且隐藏展开键
  assert.match(RECAP_CSS, /^\.laolao-startup-home__recap \{[^}]*\border: 2;/m);
  assert.match(RECAP_CSS, /\.laolao-startup-home__recap-more \{ display: none; \}/);
  // Metre 首页：顶部单行细条、实底 --metre-surface（兼容 recap-ui.test.mjs 的实底断言）、淡入 180ms
  assert.match(RECAP_CSS, /html\[data-laolao-mode="metre"\] \.laolao-startup-home__recap \{[^}]*background: var\(--metre-surface\);/);
  assert.match(RECAP_CSS, /html\[data-laolao-mode="metre"\] \.chat-main > \.laolao-startup-home__recap \{[^}]*order: -1;[^}]*animation: laolao-recap-metre-in 180ms ease both;/);
  // 展开正文为绝对定位浮层，不把输入框往下顶进舞台
  assert.match(RECAP_CSS, /html\[data-laolao-mode="metre"\] \.chat-main > \.laolao-startup-home__recap\[data-expanded="1"\] \.laolao-startup-home__recap-body \{[^}]*position: absolute;/);
  // 通过 --metre-recap-h 由 .laolao-startup-home 吸收顶部条高度，确保输入框与舞台垂直几何不变
  assert.match(RECAP_CSS, /html\[data-laolao-mode="metre"\] \.chat-main:has\(> \.laolao-startup-home__recap\) \{[^}]*--metre-recap-h: 52px;/);
  assert.match(SKIN_CSS, /\.laolao-startup-home \{ height: min\(calc\(50vh - 44px - var\(--metre-recap-h, 0px\)\), calc\(100vh - 404px - var\(--metre-recap-h, 0px\)\)\) !important;/);
  // 减少动效同时兼容媒体查询和根属性
  assert.match(RECAP_CSS, /html\[data-laolao-mode="metre"\]\[data-pinkie-reduce-motion\] \.chat-main > \.laolao-startup-home__recap/);
  assert.match(RECAP_CSS, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*animation: none;/);

  // 垂直几何核对（1440×900 / 1280×720 / 1024×700）：顶部条占 52px，被 .laolao-startup-home 吸收，
  // 输入框下方（col.bottom 以下）回顾卡占 0px，且舞台剩余高度 ≥ 180px（不触发 lowBand 退化）。
  const RECAP_H = 52, COMPOSER_H = 156, TOPBAR_H = 44, STAGE_GAP = 16;
  for (const [w, h] of [[1440, 900], [1280, 720], [1024, 700]]) {
    const homeH = Math.min(h * 0.5 - 44 - RECAP_H, h - 404 - RECAP_H);
    const composerTop = RECAP_H + homeH;
    const composerBottom = TOPBAR_H + composerTop + COMPOSER_H;
    const stageRoom = h - composerBottom - STAGE_GAP;
    assert.ok(homeH >= 240, `${w}×${h} 引导语区高度 ${homeH}px 足够容纳标题`);
    assert.ok(RECAP_H < composerTop, `${w}×${h} 回顾条完全在输入框之上（0px 遮挡舞台）`);
    assert.ok(stageRoom >= 180, `${w}×${h} 舞台净高 ${stageRoom}px ≥ 180px，保持完整像素音乐厅`);
  }
});

test('月度回顾 JS 行为：短句无展开键；多行默认折叠、可展开 / 收拢与 Esc 折叠；预览卡无首页操作键', async () => {
  async function runRecap({sessions, study, mode = 'metre'}) {
    const html = makeNode('html', {'data-laolao-mode': mode, 'data-laolao-startup-home': '1', 'data-laolao-startup-ready': '1'});
    const main = makeNode('div', {class: 'chat-main'});
    const home = makeNode('section', {class: 'laolao-startup-home'});
    const recent = makeNode('section', {class: 'laolao-startup-home__recent'});
    main.append(home, recent);
    const settingsScroll = makeNode('div', {class: 'pinkie-user-settings__scroll'});
    const footer = makeNode('footer', {class: 'pinkie-user-settings__footer'});
    settingsScroll.append(footer);
    const body = makeNode('body'); body.append(main, settingsScroll);
    html.append(body);
    const storage = new Map();
    let pollFn = null;
    const winListeners = new Map();
    const doc = {
      documentElement: html,
      readyState: 'complete',
      createElement: (tag) => makeNode(tag),
      querySelector: (sel) => sel === '.chat-main' ? main : sel.includes('scroll') ? settingsScroll : null,
      addEventListener: () => {},
    };
    const win = {
      document: doc,
      localStorage: {getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v))},
      __laolaoSidebar: {gwRequest: async (m) => m === 'sessions.list' ? {sessions} : study},
      Pinkie: {domWatch: {poll: (fn) => { pollFn = fn; }}},
      addEventListener: (t, fn) => winListeners.set(t, fn),
    };
    // 固定在 2026-12-03（1–7 日窗口内）
    const FixedDate = class extends Date {
      constructor(...a) { super(...(a.length ? a : [2026, 11, 3, 10, 0, 0])); }
    };
    const ctx = {window: win, document: doc, Date: FixedDate, Promise, JSON, Number, String, Boolean, Object, Array, Math, setTimeout, clearTimeout};
    vm.createContext(ctx);
    vm.runInContext(RECAP_JS, ctx);
    await new Promise((r) => setTimeout(r, 15));
    return {main, settingsScroll, storage, pollFn};
  }

  // 短句场景：仅 1 条会话 -> data-short="1"，无「展开」键，仅有「收起」键
  const nov = new Date(2026, 10, 5, 10, 0, 0).getTime();
  const shortRun = await runRecap({sessions: [{key: 'agent:metre:1', updatedAt: nov}], study: null});
  const shortCard = shortRun.main.querySelector('.laolao-startup-home__recap');
  assert.ok(shortCard, '12 月 3 日首页生成短回顾条');
  assert.equal(shortCard.getAttribute('data-short'), '1');
  assert.equal(shortCard.getAttribute('data-multiline'), null);
  assert.equal(shortCard.querySelector('.laolao-startup-home__recap-more'), null, '短句不需要展开键');
  assert.equal(shortCard.querySelector('.laolao-startup-home__recap-close')?.textContent, '收起');

  // 多行场景：4 条会话 + 学习记录 -> data-multiline="1"，默认未展开，点击展开/收拢与 Esc 均可切换
  const multiRun = await runRecap({
    sessions: [1, 2, 3, 4].map((i) => ({key: `agent:metre:s${i}`, updatedAt: nov})),
    study: {study: {activeDays: 4, minutes: 90, answered: 20, wrong: 3, reviews: 5}, vocab: {added: 8, reviewed: 12}, streak: {current: 3, best: 5}},
  });
  const card = multiRun.main.querySelector('.laolao-startup-home__recap');
  assert.equal(card.getAttribute('data-multiline'), '1');
  assert.equal(card.getAttribute('data-expanded'), null, '多行默认折叠为单行预告');
  const more = card.querySelector('.laolao-startup-home__recap-more');
  assert.ok(more && more.textContent === '展开' && more.getAttribute('aria-expanded') === 'false');
  more.dispatchEvent({type: 'click'});
  assert.equal(card.getAttribute('data-expanded'), '1');
  assert.equal(more.textContent, '收拢');
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  // Esc 收拢并把焦点还给展开键
  card.dispatchEvent({type: 'keydown', key: 'Escape'});
  assert.equal(card.getAttribute('data-expanded'), null);
  assert.equal(more.textContent, '展开');
  assert.equal(more.focused, true);
  // 设置预览卡不挂展开/收起键
  const openPreview = multiRun.settingsScroll.querySelector('.laolao-recap-open');
  openPreview.dispatchEvent({type: 'click'});
  await new Promise((r) => setTimeout(r, 15));
  const previewCard = multiRun.settingsScroll.querySelector('.laolao-startup-home__recap');
  assert.ok(previewCard);
  assert.equal(previewCard.querySelector('.laolao-startup-home__recap-more'), null);
  assert.equal(previewCard.querySelector('.laolao-startup-home__recap-close'), null);
});

test('Metre 速度记号 JS：--metre-tempo-period 随 BPM 平滑夹紧、off 为 0s、切档播 360ms 扫线、Baton 切换播 260ms 钴蓝提示', () => {
  const html = makeNode('html', {'data-laolao-mode': 'metre'});
  const trigger = makeNode('button', {class: 'pinkie-effort-trigger'});
  const tier = makeNode('span', {class: 'pinkie-external-tier'}); tier.textContent = 'High';
  trigger.append(tier);
  const panel = makeNode('div', {class: 'chat-controls__reasoning-panel'});
  const current = makeNode('span', {class: 'pinkie-reasoning-current'}); current.textContent = 'High';
  panel.append(current);
  const baton = makeNode('div', {class: 'pinkie-baton'});
  const segBaton = makeNode('button', {class: 'pinkie-baton__seg', 'aria-checked': 'true'});
  const segVirtuoso = makeNode('button', {class: 'pinkie-baton__seg', 'aria-checked': 'false'});
  baton.append(segBaton, segVirtuoso);
  const body = makeNode('body'); body.append(trigger, panel, baton); html.append(body);

  const docListeners = new Map();
  const timers = [];
  let nextId = 1;
  const fakeSetTimeout = (fn, ms) => { const id = nextId++; timers.push({id, fn, ms, cleared: false}); return id; };
  const fakeClearTimeout = (id) => { const t = timers.find((x) => x.id === id); if (t) t.cleared = true; };
  const doc = {
    documentElement: html,
    head: makeNode('head'),
    body,
    title: '超級碧琪',
    readyState: 'complete',
    querySelectorAll: (sel) => {
      if (sel.includes('.pinkie-reasoning-current')) return [current, tier];
      return [];
    },
    querySelector: () => null,
    addEventListener: (type, fn) => { const l = docListeners.get(type) || []; l.push(fn); docListeners.set(type, l); },
    createTreeWalker: () => ({nextNode: () => null}),
  };
  const win = {
    document: doc,
    location: {href: 'http://127.0.0.1/chat'},
    sessionStorage: {getItem: () => null},
    localStorage: {getItem: () => 'metre'},
    addEventListener: () => {},
    requestAnimationFrame: () => {},
    Pinkie: {domWatch: {createObserver: () => ({watch: () => {}, disconnect: () => {}}), watch: () => ({disconnect: () => {}})}},
  };
  class FakeMO { observe() {} disconnect() {} }
  const ctx = {
    window: win, document: doc, location: win.location, sessionStorage: win.sessionStorage, localStorage: win.localStorage,
    MutationObserver: FakeMO, URL, NodeFilter: {SHOW_TEXT: 4}, WeakSet, WeakMap, Map, Set, Math, String, Number, Object, Array, JSON,
    setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout, requestAnimationFrame: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(SKIN_JS, ctx);

  const {tempoOf, tempoPeriod, syncTempo} = win.__pinkieMetreSkin;
  // 节拍周期映射：off 静止，高思考更慢沉，低思考更轻快，严格落在 [0.75s, 2.60s]
  assert.equal(tempoPeriod(tempoOf('off')), '0s');
  assert.equal(tempoPeriod(tempoOf('minimal')), '0.75s');
  assert.equal(tempoPeriod(tempoOf('low')), '0.91s');
  assert.equal(tempoPeriod(tempoOf('medium')), '1.11s');
  assert.equal(tempoPeriod(tempoOf('high')), '1.36s');
  assert.equal(tempoPeriod(tempoOf('xhigh')), '1.82s');
  assert.equal(tempoPeriod(tempoOf('adaptive')), '1.90s');
  assert.equal(tempoPeriod(tempoOf('max')), '2.31s');
  assert.equal(tempoPeriod(tempoOf('ultra')), '2.60s');

  // 首次同步：写速度属性和周期，但不触发切换扫线
  syncTempo(tier);
  syncTempo(current);
  assert.equal(tier.getAttribute('data-metre-tempo'), 'Andante');
  assert.equal(trigger.style.getPropertyValue('--metre-tempo-period'), '1.36s');
  assert.equal(trigger.getAttribute('data-metre-tempo-level'), 'high');
  assert.equal(trigger.getAttribute('data-metre-tempo-shift'), null, '首帧加载不闪扫线');
  assert.equal(panel.style.getPropertyValue('--metre-tempo-period'), '1.36s');

  // 切换档位 High -> XHigh：触发 360ms 扫线并在到期后清除
  tier.textContent = 'XHigh';
  syncTempo(tier);
  assert.equal(tier.getAttribute('data-metre-tempo'), 'Adagio');
  assert.equal(trigger.style.getPropertyValue('--metre-tempo-period'), '1.82s');
  assert.equal(trigger.getAttribute('data-metre-tempo-shift'), '1');
  const shiftTimer = timers.findLast((t) => !t.cleared && t.ms === 360);
  assert.ok(shiftTimer, '360ms 定时清除 data-metre-tempo-shift');
  shiftTimer.fn();
  assert.equal(trigger.getAttribute('data-metre-tempo-shift'), null);

  // 切到 off：周期变为 0s，level="off"
  tier.textContent = '关闭';
  syncTempo(tier);
  assert.equal(trigger.style.getPropertyValue('--metre-tempo-period'), '0s');
  assert.equal(trigger.getAttribute('data-metre-tempo-level'), 'off');
  timers.findLast((t) => !t.cleared && t.ms === 360).fn();
  assert.equal(trigger.getAttribute('data-metre-tempo-shift'), null);

  // 非 Metre 模式切档不触发扫线
  html.setAttribute('data-laolao-mode', 'chat');
  tier.textContent = 'Low';
  syncTempo(tier);
  assert.equal(trigger.getAttribute('data-metre-tempo-shift'), null, '非 Metre 模式不播 Metre 扫线');
  html.setAttribute('data-laolao-mode', 'metre');

  // Baton / Virtuoso 点击切换：未选中段播 260ms 钴蓝提示，已选中段不重播
  const fireClick = (target) => { for (const fn of docListeners.get('click') || []) fn({target}); };
  fireClick(segBaton);
  assert.equal(segBaton.getAttribute('data-metre-cadence'), null, '点已选中的 Baton 不重播');
  fireClick(segVirtuoso);
  assert.equal(segVirtuoso.getAttribute('data-metre-cadence'), '1', '点未选中的 Virtuoso 触发 260ms 钴蓝提示');
  const batonTimer = timers.findLast((t) => !t.cleared && t.ms === 260);
  assert.ok(batonTimer);
  batonTimer.fn();
  assert.equal(segVirtuoso.getAttribute('data-metre-cadence'), null);
});

test('Metre CSS 触感与动效契约：Andante 斜体衬线/脉动点/旋转三角/扫线、Baton 轨线、全控制栏、侧栏最近折叠钮、减少动效', () => {
  // Andante 恢复优雅斜体衬线（不再是扁平 13px sans）
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger \.pinkie-external-tier\[data-metre-tempo\]::before \{[^}]*font: italic 500 13\.5px\/1\.2 var\(--metre-serif\) !important;/);
  // 4px 钴蓝节拍脉动点 + off 静止 + 下拉三角展开旋转 180deg + 360ms 钴蓝扫线
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger::before \{[^}]*width: 4px; height: 4px; border-radius: 50%; background: var\(--metre-cobalt\);[^}]*pk-metre-tempo-pulse var\(--metre-tempo-period/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[data-metre-tempo-level="off"\]::before \{[^}]*animation: none;/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[aria-expanded="true"\]::after \{ transform: rotate\(180deg\);/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[data-metre-tempo-shift="1"\] \.pinkie-external-tier\[data-metre-tempo\]::after \{[^}]*pk-metre-tempo-sweep 360ms/);
  // 思考弹层入场动效、拍点、刻度平滑过渡、摆锤悬停提亮
  assert.match(SKIN_CSS, /details\.chat-controls__model\[open\] \.chat-controls__reasoning-panel \{ animation: pk-metre-panel-in 160ms cubic-bezier\(0\.22, 1, 0\.36, 1\) both; \}/);
  assert.match(SKIN_CSS, /\.chat-controls__reasoning-panel\[data-metre-tempo-level\]::before \{[^}]*pk-metre-tempo-pulse/);
  assert.match(SKIN_CSS, /\.chat-controls__reasoning-range:hover::-webkit-slider-thumb \{ --pk-thumb-f: brightness\(1\.12\); \}/);
  // Baton / Virtuoso 细线外框（box-shadow 零位移）、按压微缩 0.975、::before 260ms 钴蓝提示（不碰窄屏 ::after）
  assert.match(SKIN_CSS, /\.pinkie-baton \{[^}]*box-shadow: inset 0 0 0 1px var\(--pk-baton-rail, transparent\) !important;/);
  assert.match(SKIN_CSS, /\.pinkie-baton__seg:active:not\(:disabled\) \{ transform: scale\(0\.975\); \}/);
  assert.match(SKIN_CSS, /\.pinkie-baton__seg\[data-metre-cadence="1"\]::before \{[^}]*pk-metre-cadence 260ms/);
  assert.match(SKIN_CSS, /@media \(max-width: 840px\) \{[^\n]*\.pinkie-baton__seg::after \{ content: attr\(data-short\);/);
  // 输入框聚焦钴蓝细线与其余控件统一触感
  assert.match(SKIN_CSS, /\.agent-chat__composer-combobox:focus-within \{ border-color: color-mix\(in srgb, var\(--metre-cobalt/);
  assert.match(SKIN_CSS, /:is\(\.pinkie-tray-btn, \.chat-controls__inline-select-trigger, \.pinkie-effort-trigger, \.laolao-deep-think-btn, \.laolao-context-viewer > summary, \.pk-eng-chip, \.pk-metre-backstage, \.pk-stash__btn\):active:not\(:disabled\):not\(\[aria-disabled="true"\]\) \{ transform: translateY\(0\.5px\); \}/);
  // QA-2 P2-2：侧栏「最近」折叠钮收紧为 22×22 无边框方键
  assert.match(SKIN_CSS, /aside\.sidebar #laolao-session-manager \.laolao-group__toggle \{ width: 22px; min-width: 22px; height: 22px; min-height: 22px; padding: 0; border: 0;/);
  // 严格尊重 prefers-reduced-motion 与 data-pinkie-reduce-motion
  assert.match(SKIN_CSS, /\[data-pinkie-reduce-motion\] :is\(\.pinkie-effort-trigger::before,[^}]*animation: none; transition: none;/);
  assert.match(SKIN_CSS, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.pinkie-effort-trigger::before,[^}]*animation: none; transition: none;/);
  // 悬停/聚焦/展开三态右侧让出呼吸间距，箭头随之内缩，避免遮住 Andante 尾字 e；静息态（基础规则）维持 right: 1px 不变
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger \{ position: relative;[^}]*transition: background-color 160ms ease, box-shadow 160ms ease, color 160ms ease, transform 90ms ease, padding-right 160ms ease; \}/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger:is\(:hover, :focus-visible\):not\(:disabled\) \{ --pk-ctl-edge: var\(--metre-line-strong\); padding-right: 16px; \}/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[aria-expanded="true"\] \{[^}]*padding-right: 16px; \}/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger::after \{ content: ""; position: absolute; right: 1px;/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger:is\(:hover, :focus-visible\)::after \{ opacity: 0\.85; right: 4px; \}/);
  assert.match(SKIN_CSS, /\.pinkie-effort-trigger\[aria-expanded="true"\]::after \{ transform: rotate\(180deg\); opacity: 1; right: 4px; \}/);
});
