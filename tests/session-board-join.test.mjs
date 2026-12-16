// S6 第 2、3 步接上第 1 步：linux2 的数据层（laolao-session-board-data.js，#231）和 engines 的两种皮（laolao-session-board.js，#229）
// 按 laolao-head.fragment.html 的顺序装进同一个页面环境，用假网关验接线。不起浏览器。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (name) => fs.readFileSync(new URL(`../ui/injections/${name}`, import.meta.url), 'utf8');
const DATA = read('laolao-session-board-data.js');
const UI = read('laolao-session-board.js');
const HEAD = read('laolao-head.fragment.html');

function el(tag = 'div') {
  return {
    classList: {add() {}}, tag, className: '', type: '', dataset: {}, hidden: false, textContent: '', innerHTML: '', title: '', nextElementSibling: null,
    style: {props: {}, setProperty(k, v) { this.props[k] = String(v); }}, attrs: {}, listeners: {},
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }, removeEventListener() {},
    querySelector(sel) { return ((this.kids ||= {})[sel] ||= el()); }, querySelectorAll: () => [], closest: () => null,
    append() {}, remove() { this.removed = true; }, focus() { this.focused = true; },
    before(other) { other.nextElementSibling = this; this.prev = other; },
  };
}

function page({orderDataFirst = true, mode = 'chat', running = 2, native = {}, nativePill = false} = {}) {
  const created = [];
  // cle-core 原生看板的胶囊（session-board-controller.ts 带 data-native）在不在页面上。
  let nativeOn = nativePill;
  class FakeElement { constructor(selector = '[data-sb-fold]', key = '') { this.selector = selector; this.dataset = {sbKey: key}; } closest(sel) { return sel === this.selector ? this : null; } }
  const box = (id) => (native[id] ? {getBoundingClientRect: () => native[id]} : null);
  let clock = Date.UTC(2026, 10, 26, 12, 0, 0);
  const calls = [];
  const sessions = [
    ...Array.from({length: running}, (_, i) => ({key: `agent:project:s${i}`, label: `会话 ${i}`, status: 'running', hasActiveRun: true, updatedAt: clock})),
    {key: 'agent:main:idle', label: '闲着', status: 'done', updatedAt: clock - 3_600_000},
  ];
  const gwRequest = async (method, params) => {
    calls.push({method, params});
    if (method === 'sessions.list') return {sessions};
    if (method === 'sessions.usage') return {cost: 0.25};
    return [];
  };
  const opened = [];
  const controls = el('div');
  const filled = [];
  const window = new EventTarget();
  window.Pinkie = {};
  window.__laolaoSidebar = {gwRequest};
  window.__pinkieNativeBridge = {openSession: (key) => opened.push(key)};
  window.__pinkieMetreBoard = {isOpen: false, fill: (slot, node) => filled.push({slot, node})};
  const document = {
    readyState: 'complete', activeElement: null,
    documentElement: {getAttribute: (k) => (k === 'data-laolao-mode' ? mode : null)},
    body: el('body'),
    addEventListener() {}, createElement: (tag) => { const node = el(tag); created.push(node); return node; }, getElementById: box,
    querySelector: (sel) => (sel === 'aside.sidebar .laolao-session-controls' ? controls : sel === '.topbar' ? box('topbar') : sel === '.pk-sb-pill[data-native]' ? (nativeOn ? el('button') : null) : null),
  };
  class FakeDate extends Date { static now() { return clock; } }
  const ctx = vm.createContext({
    window, document, CustomEvent, Event, EventTarget, Promise, Date: FakeDate, Math, Number, String, Object, JSON, Array, Map, Set, Boolean, Error,
    setTimeout: () => 0, clearTimeout() {}, Element: FakeElement,
  });
  for (const src of orderDataFirst ? [DATA, UI] : [UI, DATA]) vm.runInContext(src, ctx);
  const tick = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
  return {
    window, calls, opened, filled, controls, tick, created, FakeElement,
    pill: () => (controls.prev?.className === 'pk-sb-pill' ? controls.prev : null),
    advance: (ms) => { clock += ms; },
    setNative: (on) => { nativeOn = on; },
    fire: (type) => window.dispatchEvent(new Event(type)),
    lists: () => calls.filter((c) => c.method === 'sessions.list').length,
  };
}

test('头片段先装数据层再装界面，数据层登记在 sidebar 区域', () => {
  const data = HEAD.indexOf('/laolao-session-board-data.js?v=@hash');
  const ui = HEAD.indexOf('/laolao-session-board.js?v=@hash');
  assert.ok(data > 0 && ui > data, '数据层排在界面前面');
  const regions = JSON.parse(read('regions.json'));
  const owner = regions.regions.find((r) => (r.files || []).includes('laolao-session-board-data.js'));
  assert.equal(owner?.id, 'sidebar');
});

test('界面直接用数据层的现成实例：两种装载顺序都接得上（就绪事件），不包一层', () => {
  for (const orderDataFirst of [true, false]) {
    const p = page({orderDataFirst});
    const board = p.window.Pinkie.sessionBoard;
    for (const fn of ['start', 'stop', 'view', 'subscribe', 'open', 'usage', 'refreshBadge']) assert.equal(typeof board[fn], 'function', fn);
    assert.ok(p.pill(), `胶囊挂在快捷键那一组前面（数据层${orderDataFirst ? '先' : '后'}装）`);
    assert.ok(p.window.Pinkie.sessionBoardUi);
  }
});

test('看板关着：载入时一律不读；会话有变化后胶囊数字最多 5 秒读一次', async () => {
  const p = page({running: 2});
  await p.tick();
  assert.equal(p.calls.length, 0, '载入时不发请求');
  assert.equal(p.pill().hidden, true, '没读到之前 0 个在跑，不显示');
  p.fire('laolao:sessions-changed'); await p.tick();
  assert.equal(p.lists(), 1);
  assert.equal(p.pill().textContent, '在跑 2');
  assert.equal(p.pill().hidden, false);
  p.advance(2000); p.fire('laolao:sessions-changed'); await p.tick();
  assert.equal(p.lists(), 1, '5 秒内的变化不再读');
  p.advance(4000); p.fire('laolao:sessions-changed'); await p.tick();
  assert.equal(p.lists(), 2, '过了 5 秒再读');
});

test('Metre 总控台打开：数据层开始读，「全部会话」一栏画出数据层排好的行；关上就停，点行经原生桥跳过去', async () => {
  const p = page({mode: 'metre', running: 3});
  p.window.__pinkieMetreBoard.isOpen = true;
  p.fire('pinkie:metre-board-open'); await p.tick();
  const list = p.calls.find((c) => c.method === 'sessions.list');
  assert.deepEqual({...list.params}, {limit: 200, includeLastMessage: true});
  const last = p.filled.at(-1);
  assert.equal(last.slot, 'all');
  for (let i = 0; i < 3; i += 1) assert.match(last.node.innerHTML, new RegExp(`agent:project:s${i}`));
  assert.doesNotMatch(last.node.innerHTML, /agent:main:idle/, '一小时前做完的不出现');
  assert.equal(p.pill().textContent, '在跑 3', '开着时胶囊跟着数据层的 view');

  p.window.__pinkieMetreBoard.isOpen = false;
  p.fire('pinkie:metre-board-closed');
  const before = p.lists();
  p.window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {event: 'sessions.changed', payload: {sessionKey: 'agent:project:s0'}}}));
  await p.tick();
  assert.equal(p.lists(), before, '关上后网关事件不触发读列表');

  p.window.Pinkie.sessionBoard.open('agent:project:s1');
  assert.deepEqual(p.opened, ['agent:project:s1']);
  assert.deepEqual({...(await p.window.Pinkie.sessionBoard.usage('agent:project:s1'))}, {cost: 0.25});
});

test('胶囊提示和数字同一来源：看板关着时写「N 个在跑」，侧栏缓存的提示也跟着改（mac1 #229 WebKit）', async () => {
  const p = page({running: 2});
  p.fire('laolao:sessions-changed'); await p.tick();
  assert.equal(p.pill().textContent, '在跑 2');
  assert.equal(p.pill().title, '2 个在跑', '关着时不能写「都歇着呢」');
  // 侧栏第一次悬停把 title 挪进 data-pinkie-tooltip（laolao-sidebar.js showSidebarTooltip），之后优先读它
  p.pill().dataset.pinkieTooltip = '都歇着呢';
  p.advance(6000); p.fire('laolao:sessions-changed'); await p.tick();
  assert.equal(p.pill().dataset.pinkieTooltip, '2 个在跑');
});

test('面板顶边让到桌面壳窗口键 / 顶栏下面，「收起」不被盖住；横向不重叠的不算（mac1 #229 WebKit 820 宽）', () => {
  const rect = (left, top, width, height) => ({left, top, width, height, right: left + width, bottom: top + height});
  const panelOf = (native) => {
    const p = page({native});
    assert.equal(p.window.Pinkie.sessionBoardUi.open(), true);
    return p.created.find((n) => n.className === 'pk-sb-panel');
  };
  assert.equal(panelOf({}).style.props['--pk-sb-top'], '12px');
  const panel = panelOf({'pinkie-native-window-controls': rect(300, 7, 120, 27), 'pinkie-native-drag-strip': rect(900, 7, 74, 53)});
  assert.equal(panel.style.props['--pk-sb-top'], '42px', '窗口键和面板横向重叠就让；拖动条在面板右边外面不算');
  assert.equal(panelOf({topbar: rect(0, 0, 1440, 48)}).style.props['--pk-sb-top'], '56px');
});


test('Metre unfold shows hidden sessions and folds again; other modes stay unchanged', async () => {
  const p = page({mode: 'metre', running: 15});
  p.window.__pinkieMetreBoard.isOpen = true;
  p.fire('pinkie:metre-board-open'); await p.tick();
  const latest = () => p.filled.at(-1).node;
  const count = () => (latest().innerHTML.match(/class="pk-sb-row"/g) || []).length;
  const click = () => latest().listeners.click[0]({target: new p.FakeElement()});
  assert.equal(count(), 12);
  assert.match(latest().innerHTML, /data-sb-fold/);
  const calls = p.lists();
  click();
  assert.equal(count(), 15, 'expansion must recover data-layer hidden rows');
  assert.match(latest().innerHTML, /aria-expanded="true"/);
  assert.match(latest().innerHTML, /agent:project:s14/);
  assert.equal(p.lists(), calls, 'expanding uses cached data');
  assert.equal(latest().querySelector('[data-sb-fold]').focused, true, 'keyboard focus survives repaint');
  latest().listeners.click[0]({target: new p.FakeElement('.pk-sb-row', 'agent:project:s14')});
  assert.deepEqual(p.opened, ['agent:project:s14'], 'a formerly hidden row can be opened');
  p.fire('pinkie:sidebar-gateway-lost');
  assert.equal(count(), 15, 'refresh and disconnection preserve expansion');
  assert.match(latest().innerHTML, /data-offline="1"/);
  click();
  assert.equal(count(), 12);
  assert.doesNotMatch(latest().innerHTML, /agent:project:s14/);
  assert.equal(p.window.Pinkie.sessionBoard.view().rows.length, 12);
  click();
  p.window.__pinkieMetreBoard.isOpen = false;
  p.fire('pinkie:metre-board-closed');
  p.window.__pinkieMetreBoard.isOpen = true;
  p.fire('pinkie:metre-board-open'); await p.tick();
  assert.equal(count(), 12, 'reopening resets the fold state');
  const other = page({mode: 'project', running: 15});
  other.window.__pinkieMetreBoard.isOpen = true;
  other.fire('pinkie:metre-board-open'); await other.tick();
  assert.equal(other.filled.length, 0);
  assert.equal(other.window.Pinkie.sessionBoard.view().rows.length, 12);
});

test('Metre list does not offer unfold when there are at most 12 active sessions', async () => {
  const p = page({mode: 'metre', running: 12});
  p.window.__pinkieMetreBoard.isOpen = true;
  p.fire('pinkie:metre-board-open'); await p.tick();
  assert.doesNotMatch(p.filled.at(-1).node.innerHTML, /data-sb-fold/);
});

// cle-core#731：main 上 cle-core 原生看板和本注入各画一颗「在跑 N」。原生胶囊带 data-native，本注入见到它就全部让位。
test('原生看板在：不画胶囊、不读数字、不开面板、不填 Metre「全部会话」', async () => {
  const p = page({running: 2, nativePill: true});
  await p.tick();
  p.fire('laolao:sessions-changed'); await p.tick();
  assert.equal(p.pill(), null, '侧栏只剩原生那颗');
  assert.equal(p.lists(), 0, '不在原生背后重复读');
  assert.equal(p.window.Pinkie.sessionBoardUi.open(), false);
  assert.equal(p.created.filter((n) => n.className === 'pk-sb-panel').length, 0);

  const m = page({mode: 'metre', running: 3, nativePill: true});
  m.window.__pinkieMetreBoard.isOpen = true;
  m.fire('pinkie:metre-board-open'); await m.tick();
  assert.equal(m.filled.length, 0, '「全部会话」由原生填');
  assert.equal(m.lists(), 0);
  assert.equal(m.pill(), null);
});

test('原生看板晚到：下一次画就撤掉自己的胶囊，开着的面板收起', async () => {
  const p = page({running: 2});
  p.fire('laolao:sessions-changed'); await p.tick();
  assert.equal(p.pill().textContent, '在跑 2');
  assert.equal(p.window.Pinkie.sessionBoardUi.open(), true);
  assert.equal(p.window.Pinkie.sessionBoardUi.isOpen, true);
  p.setNative(true);
  // 侧栏观察器（domWatch.watch）见到原生胶囊插进来会再叫 paintPill；这里用 modechange 走同一条路。
  p.fire('laolao:modechange'); await p.tick();
  assert.equal(p.window.Pinkie.sessionBoardUi.isOpen, false, '面板收起');
  assert.equal(p.pill().removed, true, '自己的胶囊撤掉');
  p.advance(6000); const before = p.lists();
  p.fire('laolao:sessions-changed'); await p.tick();
  assert.equal(p.lists(), before, '让位后不再读数字');
});
