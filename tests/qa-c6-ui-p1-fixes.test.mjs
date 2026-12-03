import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const {createDocument} = require('./fixtures/mini-dom.cjs');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------- 1. QA-1 [P1-3] Process-card live completion duration ----------

function processDurationHarness({session = 'agent:main:c6-dur'} = {}) {
  const document = createDocument();
  const proto = Object.getPrototypeOf(document.createElement('div'));
  if (!Object.getOwnPropertyDescriptor(proto, 'parentNode')) {
    Object.defineProperty(proto, 'parentNode', {get() { return this.parentElement; }});
  }
  const clock = {t: 1_796_301_500_000};
  class FakeDate extends Date { static now() { return clock.t; } }
  const frames = [], timers = [], listeners = new Map();
  let observer = null;
  const pane = document.createElement('openclaw-chat-pane');
  pane.state = {sessionKey: session, chatMessages: []};
  pane.updates = 0;
  pane.requestUpdate = () => { pane.updates += 1; };
  document.body.append(pane);
  const window = {
    addEventListener(name, fn) { listeners.set(name, fn); },
    Pinkie: {domWatch: {createObserver(fn) { observer = fn; return {watch() {}}; }, poll: () => ({stop() {}})}},
    __pinkieChatViewport: {preserve(_p, change) { return change(); }},
  };
  const location = {href: `http://127.0.0.1:28789/chat?session=${encodeURIComponent(session)}`};
  vm.runInNewContext(read('ui/injections/laolao-process-card.js'), {
    window, document, location, URL, console,
    localStorage: {getItem: () => '{}', setItem() {}},
    Image: class {}, CSS: {escape: (v) => v}, Date: FakeDate,
    performance: {now: () => clock.t},
    matchMedia: () => ({matches: true}),
    requestAnimationFrame(fn) { frames.push(fn); return frames.length; }, cancelAnimationFrame() {},
    setTimeout(fn, ms) { timers.push({fn, ms}); return timers.length; }, clearTimeout() {}, setInterval() {},
  });
  const flushFrames = () => { for (let i = 0; i < 6 && frames.length; i += 1) for (const fn of frames.splice(0)) fn(); };
  const flushTimers = () => { for (const t of timers.splice(0)) t.fn(); };
  const fire = (event, payload) => listeners.get('pinkie:gateway-event')({detail: {event, payload: {sessionKey: session, ...payload}}});
  const addCard = (key, {live = true, metaText = '', cleText = ''} = {}) => {
    const card = document.createElement('div');
    card.className = 'chat-group chat-group--process';
    card.dataset.pinkieProcess = key;
    card.dataset.pinkieRowCount = '0';
    const details = document.createElement('details');
    details.className = 'pinkie-process';
    if (live) details.dataset.live = '1';
    const summary = document.createElement('summary');
    summary.className = 'pinkie-process__summary';
    const meta = document.createElement('span');
    meta.className = 'pinkie-process__meta';
    meta.textContent = metaText;
    const statusLab = document.createElement('span');
    statusLab.className = 'cle-status';
    statusLab.dataset.kind = 'done';
    const wrap = document.createElement('span');
    const em = document.createElement('em');
    em.textContent = cleText;
    wrap.append(em);
    const right = document.createElement('i');
    statusLab.append(wrap, right);
    summary.append(meta, statusLab);
    const think = document.createElement('div');
    think.dataset.pinkieThinking = key;
    think.dataset.pinkieThinkingSeg = '0';
    details.append(summary, think);
    card.append(details);
    document.body.append(card);
    observer([{type: 'childList', target: document.body, addedNodes: [card], removedNodes: []}]);
    flushFrames();
    return {card, details, meta, em, right};
  };
  return {window, document, pane, clock, fire, flushFrames, flushTimers, addCard};
}

test('QA-1 P1-3: live finished turn stamps recordTimestampMs so elapsed includes thinking time', async () => {
  const h = processDurationHarness();
  const key = 'pinkie:process:agent:main:c6-dur:turn-1';
  const card = h.addCard(key, {live: true});
  const userTs = h.clock.t;
  h.pane.state.chatMessages.push({role: 'user', content: '测试问题', timestamp: userTs});

  // Model starts 400ms after user send, thinks for 14s, writes for 1.6s, ends at +16s.
  h.clock.t += 400;
  h.fire('agent', {stream: 'lifecycle', data: {phase: 'start'}});
  h.clock.t += 14_000;
  h.fire('agent', {stream: 'thinking', data: {delta: '逐步分析中…'}});
  h.fire('agent', {stream: 'assistant', data: {delta: '回答正文'}});
  h.clock.t += 1_600;
  h.fire('agent', {stream: 'lifecycle', data: {phase: 'end'}});

  // Live WS `chat` final event arrives without __openclaw.recordTimestampMs (only model start timestamp).
  const assistantMsg = {role: 'assistant', content: [{type: 'text', text: '回答正文'}], timestamp: userTs + 400};
  h.fire('chat', {state: 'final', message: assistantMsg});
  h.pane.state.chatMessages.push(assistantMsg);
  await Promise.resolve();
  h.flushTimers();
  h.flushFrames();

  const stamped = assistantMsg.__openclaw?.recordTimestampMs;
  assert.ok(stamped > userTs, 'must stamp __openclaw.recordTimestampMs on live terminal assistant message');
  const elapsedSec = Math.round((stamped - userTs) / 1000);
  assert.ok(elapsedSec >= 15 && elapsedSec <= 17, `expected ~16s total elapsed (including 14s thinking), got ${elapsedSec}s`);
  assert.ok(h.pane.updates >= 1, 'must requestUpdate so Lit recomputes processMeta');

  // Verify stale .cle-status during DONE_HOLD also syncs once processMeta reflects real duration.
  delete card.details.dataset.live;
  card.meta.textContent = `用时 ${elapsedSec} 秒`;
  card.em.textContent = '用时 1 秒';
  h.window.__laolaoProcessCard.schedule();
  h.flushFrames();
  assert.equal(card.em.textContent, `用时 ${elapsedSec} 秒`);
});

test('QA-1 P1-3: chat final arriving before lifecycle.end still stamps full duration and never overwrites server recordTimestampMs', async () => {
  const h = processDurationHarness();
  const key = 'pinkie:process:agent:main:c6-dur:turn-2';
  h.addCard(key, {live: true});
  const userTs = h.clock.t;
  h.pane.state.chatMessages.push({role: 'user', content: '二轮提问', timestamp: userTs});
  h.clock.t += 300;
  h.fire('agent', {stream: 'lifecycle', data: {phase: 'start'}});
  h.clock.t += 7_000;
  h.fire('agent', {stream: 'thinking', data: {delta: '思考 7 秒'}});
  h.clock.t += 500;
  // Error retry message + final stop message (like Turn 1 fallback).
  const errMsg = {role: 'assistant', stopReason: 'error', content: [{type: 'text', text: ''}], timestamp: userTs + 600};
  const finalMsg = {role: 'assistant', stopReason: 'stop', content: [{type: 'text', text: 'ok'}], timestamp: userTs + 900};
  h.fire('chat', {state: 'final', message: finalMsg});
  h.pane.state.chatMessages.push(errMsg, finalMsg);
  await Promise.resolve();
  h.flushTimers();
  h.fire('agent', {stream: 'lifecycle', data: {phase: 'end'}});
  h.flushFrames();

  const elapsedSec = Math.round((finalMsg.__openclaw.recordTimestampMs - userTs) / 1000);
  assert.ok(elapsedSec >= 7, `expected >= 7s including thinking, got ${elapsedSec}s`);

  // Existing server recordTimestampMs from chat.history must never be overwritten.
  const historyTs = userTs + 12_345;
  const histMsg = {role: 'assistant', content: [{type: 'text', text: 'from history'}], timestamp: userTs + 200, __openclaw: {recordTimestampMs: historyTs}};
  h.pane.state.chatMessages = [{role: 'user', content: 'old', timestamp: userTs}, histMsg];
  h.window.__laolaoProcessCard.schedule();
  h.flushFrames();
  assert.equal(histMsg.__openclaw.recordTimestampMs, historyTs);
});

// ---------- 2 & 3. QA-2 [P1-2] & QA-3 [P2-4] Unrestricted theme/wand + tooltip ----------

function sidebarThemeTooltipHarness({agent = 'unrestricted', withRail = true, withRailLaser = true} = {}) {
  const document = createDocument();
  const docListeners = new Map();
  const winListeners = new Map();
  const origDocAdd = document.addEventListener?.bind(document);
  document.addEventListener = (type, fn, capture) => {
    const list = docListeners.get(type) || [];
    list.push({fn, capture: Boolean(capture)});
    docListeners.set(type, list);
    origDocAdd?.(type, fn, capture);
  };
  const dispatchDoc = (type, event = {}) => {
    for (const {fn} of docListeners.get(type) || []) fn(event);
  };
  const window = {
    innerWidth: 1440, innerHeight: 900,
    matchMedia: () => ({matches: false, addEventListener() {}}),
    addEventListener(name, fn) { const list = winListeners.get(name) || []; list.push(fn); winListeners.set(name, list); },
    dispatchEvent(event) { for (const fn of winListeners.get(event.type) || []) fn(event); },
  };
  const saved = new Map([['openclaw.control.settings.v1:ws://127.0.0.1:18789', JSON.stringify({themeMode: 'light'})]]);
  document.documentElement.setAttribute('data-theme-mode', 'light');
  let onThemeMutation = () => {};
  const shell = document.createElement('openclaw-app-shell');
  shell.context = {theme: {setMode(mode) {
    saved.set('openclaw.control.settings.v1:ws://127.0.0.1:18789', JSON.stringify({themeMode: mode}));
    document.documentElement.setAttribute('data-theme-mode', mode);
    onThemeMutation();
  }}};
  const sidebar = document.createElement('aside'); sidebar.className = 'sidebar';
  const footer = document.createElement('div'); footer.className = 'sidebar-shell__footer';
  const actions = document.createElement('div'); actions.className = 'sidebar-footer-actions';
  const footerLaser = document.createElement('button'); footerLaser.id = 'pinkie-laser-entry';
  const more = document.createElement('button'); more.className = 'laolao-footer-more';
  actions.append(footerLaser, more);
  footer.append(actions);
  sidebar.append(footer);
  document.body.append(shell, sidebar);

  let rail = null;
  if (withRail) {
    rail = document.createElement('aside');
    rail.className = 'chat-workspace-rail';
    if (withRailLaser) {
      const railLaser = document.createElement('button');
      railLaser.id = 'pinkie-laser-rail-entry';
      rail.append(railLaser);
    }
    document.body.append(rail);
  }

  const clock = {t: 1_800_000_000_000};
  class FakeDate extends Date { static now() { return clock.t; } }
  const src = read('ui/injections/laolao-sidebar.js');
  const allowStart = src.indexOf('  const drawerFocusFixAllowed=');
  const allowEnd = src.indexOf('\n', allowStart);
  const begin = src.indexOf('  function syncSidebarThemeButton()');
  const end = src.indexOf('\n  function run()', begin);
  const context = {
    window, document, Date: FakeDate,
    location: {protocol: 'http:', host: '127.0.0.1:18789', hostname: '127.0.0.1', href: `http://127.0.0.1:18789/chat?session=agent:${agent}:dashboard:1`},
    pageSessionKey: () => `agent:${agent}:dashboard:1`,
    localStorage: {getItem: (k) => saved.get(k) ?? null},
    matchMedia: () => ({matches: false, addEventListener() {}}),
    MutationObserver: class { constructor(fn) { onThemeMutation = fn; } observe() {} disconnect() {} },
    CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts?.detail; } },
    getComputedStyle: () => ({overflowY: 'visible'}),
    setTimeout: (fn) => fn(), console,
  };
  vm.runInNewContext(read('ui/injections/laolao-night.js'), context);
  vm.runInNewContext(
    src.slice(allowStart, allowEnd) + '\n' + src.slice(begin, end)
    + '\nthis.api={drawerFocusFixAllowed,ensureRailThemeButton,ensureSidebarThemeButton,syncSidebarThemeButton,hideSidebarTooltip};',
    context,
  );
  // Make buttons have simple geometry and Node.contains for tooltip tests.
  const proto = Object.getPrototypeOf(document.createElement('div'));
  if (!proto.contains) {
    proto.contains = function (other) {
      for (let n = other; n; n = n.parentElement) if (n === this) return true;
      return false;
    };
  }
  const ensureRect = (el) => {
    if (!el.getBoundingClientRect) el.getBoundingClientRect = () => ({left: 20, top: 820, bottom: 848, right: 48, width: 28, height: 28});
  };
  context.api.ensureSidebarThemeButton();
  context.api.ensureRailThemeButton();
  const sidebarBtn = actions.querySelector('.laolao-sidebar-theme-toggle');
  if (sidebarBtn) ensureRect(sidebarBtn);
  const origCreate = document.createElement.bind(document);
  document.createElement = (tag) => { const n = origCreate(tag); ensureRect(n); return n; };
  return {document, window, clock, rail, footerLaser, sidebarBtn, api: context.api, dispatchDoc};
}

test('QA-2 P1-2: unrestricted mode mounts Day/Night toggle and deduplicates bottom-left magic wand when rail wand exists', () => {
  const h = sidebarThemeTooltipHarness({agent: 'unrestricted', withRail: true, withRailLaser: true});
  assert.equal(h.api.drawerFocusFixAllowed(), true);
  assert.ok(h.document.querySelector('#pinkie-night-rail-entry'), 'unrestricted rail must have Day/Night toggle');
  assert.ok(h.sidebarBtn, 'unrestricted footer must have Day/Night toggle');
  assert.equal(h.footerLaser.hidden, true, 'footer magic wand must be hidden while rail wand exists');
  assert.equal(h.footerLaser.dataset.laolaoFooterSecondary, '1');

  // Clicking the rail toggle switches to night and updates both buttons.
  const railBtn = h.document.querySelector('#pinkie-night-rail-entry');
  railBtn.click();
  assert.equal(h.window.__pinkieNight.on, true);
  assert.equal(railBtn.getAttribute('aria-label'), '切换到浅色模式');
  assert.equal(h.sidebarBtn.getAttribute('aria-label'), '切换到浅色模式');

  // Removing the rail (e.g. navigating to /settings) restores footer magic wand availability.
  h.rail.remove();
  h.api.ensureRailThemeButton();
  assert.equal(h.document.querySelector('#pinkie-night-rail-entry'), null);
  assert.equal(h.footerLaser.hidden, false);
  assert.equal(h.footerLaser.dataset.laolaoFooterSecondary, undefined);
});

test('QA-3 P2-4: sidebar theme tooltip updates after toggle and hides on click, pointerdown, blur and route change', () => {
  const h = sidebarThemeTooltipHarness({agent: 'main', withRail: false, withRailLaser: false});
  const btn = h.sidebarBtn;
  assert.ok(btn);

  // 1. Hover in day mode -> tooltip shows 切换到深色模式.
  h.dispatchDoc('pointerover', {target: btn});
  let tip = h.document.querySelector('.pinkie-sidebar-tooltip');
  assert.equal(tip?.textContent, '切换到深色模式');

  // 2. Click toggle (pointerdown -> focusin -> click): tooltip hides and does NOT stick or re-pop on focusin.
  h.dispatchDoc('pointerdown', {target: btn});
  assert.equal(h.document.querySelector('.pinkie-sidebar-tooltip'), null);
  h.dispatchDoc('focusin', {target: btn});
  assert.equal(h.document.querySelector('.pinkie-sidebar-tooltip'), null, 'mouse-click focusin must not re-pop tooltip');
  h.dispatchDoc('click', {target: btn});
  btn.click();
  assert.equal(h.document.querySelector('.pinkie-sidebar-tooltip'), null, 'tooltip stays hidden after click');
  assert.equal(btn.dataset.pinkieTooltip, '切换到浅色模式');
  assert.equal(btn.getAttribute('aria-label'), '切换到浅色模式');

  // Synthetic pointerover on same button right after click stays suppressed.
  h.dispatchDoc('pointerover', {target: btn});
  assert.equal(h.document.querySelector('.pinkie-sidebar-tooltip'), null);

  // 3. Pointer leaves and later re-hovers -> shows fresh 切换到浅色模式 (never stale 切换到深色模式).
  h.dispatchDoc('pointerout', {target: btn, relatedTarget: null});
  h.clock.t += 500;
  h.dispatchDoc('pointerover', {target: btn});
  tip = h.document.querySelector('.pinkie-sidebar-tooltip');
  assert.equal(tip?.textContent, '切换到浅色模式');

  // 4. Route change (popstate / modechange) and window blur dismiss tooltip cleanly.
  h.window.dispatchEvent({type: 'popstate'});
  assert.equal(h.document.querySelector('.pinkie-sidebar-tooltip'), null);

  h.dispatchDoc('pointerover', {target: btn});
  assert.ok(h.document.querySelector('.pinkie-sidebar-tooltip'));
  h.window.dispatchEvent({type: 'blur'});
  assert.equal(h.document.querySelector('.pinkie-sidebar-tooltip'), null);

  h.dispatchDoc('pointerover', {target: btn});
  assert.ok(h.document.querySelector('.pinkie-sidebar-tooltip'));
  h.window.dispatchEvent({type: 'laolao:modechange'});
  assert.equal(h.document.querySelector('.pinkie-sidebar-tooltip'), null);
});

// ---------- 4. QA-1/2/3 [P2-3] Sidebar 「用量」 leading SVG icon ----------

test('QA-1/2/3 P2-3: sidebar 用量 button renders a leading 24x24 SVG bar-chart icon before its label', () => {
  const document = createDocument();
  document.createElementNS = (_ns, tag) => document.createElement(tag);
  const aside = document.createElement('aside'); aside.className = 'sidebar';
  const controls = document.createElement('div'); controls.className = 'laolao-session-controls';
  aside.append(controls);
  document.body.append(aside);
  const window = {
    Pinkie: {domWatch: {poll() {}, watch() { return {disconnect() {}}; }}},
    addEventListener() {}, history: {pushState() {}}, dispatchEvent() {}, location: {href: 'http://127.0.0.1:28789/chat'},
  };
  vm.runInNewContext(read('ui/injections/laolao-chat-usage.js'), {window, document, module: {exports: {}}, PopStateEvent: function () {}});

  const btn = controls.querySelector('.pk-chat-usage-nav');
  assert.ok(btn);
  assert.equal(btn.children.length, 2);
  const [svg, span] = btn.children;
  assert.equal(svg.tagName, 'svg');
  assert.equal(svg.getAttribute('viewBox'), '0 0 24 24');
  assert.equal(svg.getAttribute('aria-hidden'), 'true');
  assert.equal(svg.getAttribute('class'), 'pinkie-ic');
  assert.ok(svg.querySelector('path')?.getAttribute('d'), 'icon must have bar-chart path geometry');
  assert.equal(span.tagName, 'span');
  assert.equal(span.textContent, '用量');
});

// ---------- 5. QA-2 [P2-3] Workbench badge does not clip viewport top edge ----------

test('QA-2 P2-3: .pk-wb-badge never uses negative top offsets that clip the top viewport edge', () => {
  const css = read('ui/injections/laolao-workbench.css');
  const rules = [...css.matchAll(/\.pk-wb-badge\s*\{([^}]*)\}/g)];
  assert.ok(rules.length >= 1);
  for (const [, body] of rules) {
    const topMatch = body.match(/\btop\s*:\s*([^;]+)/);
    if (topMatch) {
      assert.doesNotMatch(topMatch[1].trim(), /^-/, `.pk-wb-badge top must be non-negative, got: ${topMatch[1]}`);
    }
  }
});

// ---------- 6. QA-4 [P2-3] Session board Markdown stripping ----------

test('QA-4 P2-3: session board strips raw Markdown syntax from recent session summaries', () => {
  const previous = Object.prototype.hasOwnProperty.call(globalThis, 'window') ? globalThis.window : Symbol.for('none');
  const prevMod = Object.prototype.hasOwnProperty.call(globalThis, 'module') ? globalThis.module : Symbol.for('none');
  const window = Object.assign(new EventTarget(), {Pinkie: {}});
  const mod = {exports: {}};
  globalThis.window = window;
  globalThis.module = mod;
  try {
    vm.runInThisContext(read('ui/injections/laolao-session-board-data.js'));
  } finally {
    if (previous === Symbol.for('none')) delete globalThis.window; else globalThis.window = previous;
    if (prevMod === Symbol.for('none')) delete globalThis.module; else globalThis.module = prevMod;
  }
  const {describeRow, stripMarkdown} = mod.exports;

  // Exact QA-4 screenshot cases:
  assert.equal(
    describeRow({lastMessagePreview: '1. **历史可完整还原**: 系统存的是一串发生过的事件'}),
    '1. 历史可完整还原: 系统存的是一串发生过的事件',
  );
  assert.equal(
    describeRow({lastMessagePreview: '| 引擎 | 核心特性 | macOS 表现 | | --- | --- | -'}),
    '引擎 · 核心特性 · macOS 表现',
  );
  assert.equal(
    stripMarkdown('| 引擎 | 核心特性 | macOS 表现 |\n| --- | --- | --- |\n| WebKit | Safari | 省电 |'),
    '引擎 · 核心特性 · macOS 表现 WebKit · Safari · 省电',
  );
  assert.equal(
    stripMarkdown('### 小结\n查看 [文档](https://example.com) 并运行 `npm test`，保留 my_var_name 和 *重点* 与 ~~旧值~~'),
    '小结 查看 文档 并运行 npm test，保留 my_var_name 和 重点 与 旧值',
  );
  assert.equal(
    stripMarkdown('```js\nconst total = 1;\n```'),
    'const total = 1;',
  );
  assert.equal(
    stripMarkdown('1. **半截未闭合粗体'),
    '1. 半截未闭合粗体',
  );
  // Waiting approval command must stay verbatim (not Markdown-stripped).
  assert.equal(describeRow({}, {waiting: true, command: 'rm -rf /tmp/*'}), '等你确认：rm -rf /tmp/*');
});

// ---------- 7. QA-3 [P2-5] /nodes Auto-allow skill CLIs checkbox alignment ----------

test('QA-3 P2-5: laolao-redesign.css fixes openclaw-nodes-page checkbox clipping cleanly without !important', () => {
  const css = read('ui/injections/laolao-redesign.css');
  const m = css.match(/openclaw-nodes-page\s+\.list-meta\s+\.field\s+input\[type="checkbox"\]\s*\{([^}]*)\}/);
  assert.ok(m, 'must define openclaw-nodes-page checkbox reset rule');
  assert.doesNotMatch(m[1], /!important/);
  assert.match(m[1], /width:\s*16px/);
  assert.match(m[1], /padding:\s*0/);
  assert.match(m[1], /border:\s*0/);
  assert.match(m[1], /justify-self:\s*end/);
});
