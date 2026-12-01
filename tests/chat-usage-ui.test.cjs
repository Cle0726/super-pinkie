const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const js = fs.readFileSync('ui/injections/laolao-chat-usage.js', 'utf8');

// ---------- a tiny CSS-selector-ish fake DOM, just enough for this file's queries ----------
function parseSimple(part) {
  // one simple selector: TAG?, .class.class2, [attr], repeatable, no combinators inside
  const m = part.match(/^([a-zA-Z][\w-]*)?((?:\.[\w-]+)*)((?:\[[\w-]+\])*)$/);
  if (!m) throw new Error('unsupported selector part: ' + part);
  const [, tag, classes, attrs] = m;
  return {
    tag: tag || null,
    classes: (classes.match(/\.[\w-]+/g) || []).map((c) => c.slice(1)),
    attrs: (attrs.match(/\[[\w-]+\]/g) || []).map((a) => a.slice(1, -1)),
  };
}
function matchesSimple(node, simple) {
  if (simple.tag && node.tag !== simple.tag) return false;
  for (const c of simple.classes) if (!node.classList.has(c)) return false;
  for (const a of simple.attrs) if (!(a in node.attrs)) return false;
  return true;
}
function matchesDescendant(root, parts) {
  // parts: array of simple selectors, descendant combinator (space) between each
  let candidates = [root];
  for (const part of parts) {
    const next = [];
    for (const c of candidates) {
      const walk = (n) => { for (const child of n.children) { if (matchesSimple(child, part)) next.push(child); walk(child); } };
      walk(c);
    }
    candidates = next;
    if (!candidates.length) return [];
  }
  return candidates;
}
class El {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.classList = this.makeClassList();
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.textContent = '';
    this.listeners = {};
    this.parentElement = null;
  }
  get className() { return [...this.classList].join(' '); }
  set className(v) { this.classList = this.makeClassList(String(v || '').split(/\s+/).filter(Boolean)); }
  makeClassList(initial) {
    const set = new Set(initial || []);
    set.contains = (c) => set.has(c);
    return set;
  }
  append(...xs) { for (const x of xs) { x.parentElement = this; this.children.push(x); } }
  prepend(...xs) { for (const x of xs) x.parentElement = this; this.children.unshift(...xs); }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((c) => c !== this); this.parentElement = null; }
  replaceChildren() { for (const c of this.children) c.parentElement = null; this.children = []; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); }
  closest(sel) {
    const simple = parseSimple(sel.trim());
    let node = this;
    while (node) { if (matchesSimple(node, simple)) return node; node = node.parentElement; }
    return null;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const alts = sel.split(',').map((s) => s.trim());
    const out = [];
    const seen = new Set();
    for (const alt of alts) {
      if (alt.startsWith(':scope >')) {
        const simple = parseSimple(alt.replace(/^:scope\s*>\s*/, ''));
        for (const c of this.children) if (matchesSimple(c, simple) && !seen.has(c)) { out.push(c); seen.add(c); }
        continue;
      }
      const parts = alt.split(/\s+/).filter(Boolean).map(parseSimple);
      for (const m of matchesDescendant(this, parts)) if (!seen.has(m)) { out.push(m); seen.add(m); }
    }
    return out;
  }
}

function harness() {
  const fakeDoc = new El('document');
  const documentEl = new El('html');
  const watches = [];
  const window = {
    Pinkie: {domWatch: {
      poll: () => {},
      watch: (selector, handler) => { watches.push({selector, handler}); return {disconnect() {}}; },
    }},
    addEventListener: () => {},
    history: {pushState: () => {}},
    dispatchEvent: () => {},
    location: {href: 'https://x/'},
  };
  const document = {
    documentElement: documentEl,
    querySelector: (sel) => fakeDoc.querySelector(sel),
    querySelectorAll: (sel) => fakeDoc.querySelectorAll(sel),
    createElement: (tag) => new El(tag),
    addEventListener: () => {},
  };
  vm.runInNewContext(js, {window, document, module: {exports: {}}, PopStateEvent: function () {}});
  return {window, fakeDoc, documentEl, watches};
}

function makePaneWithReplies(fakeDoc, messages, groupsSpec) {
  const pane = new El('openclaw-chat-pane');
  pane.tag = 'openclaw-chat-pane';
  pane.active = true;
  pane.state = {chatMessages: messages};
  for (const spec of groupsSpec) {
    const group = new El('div'); group.classList.add('chat-group'); group.classList.add('assistant');
    const meta = new El('div'); meta.classList.add('chat-group-footer__meta'); group.append(meta);
    const bubble = new El('div'); bubble.classList.add('chat-bubble'); bubble.attrs['data-message-id'] = spec.id; bubble.dataset.messageId = spec.id; group.append(bubble);
    pane.append(group);
    spec.meta = meta;
  }
  fakeDoc.append(pane);
  return pane;
}

test('每条助手回复底下拼出一行用量小字，缺字段的回复不加', () => {
  const {window, fakeDoc} = harness();
  const groups = [{id: 'msg:a1:2:0'}, {id: 'msg:a2:3:0'}];
  makePaneWithReplies(fakeDoc, [
    {role: 'user', id: 'u1', timestamp: 1},
    {role: 'assistant', id: 'a1', timestamp: 2, usage: {input: 1000, output: 200, cacheRead: 500, cacheWrite: 0}},
    {role: 'assistant', id: 'a2', timestamp: 3},
  ], groups);

  window.Pinkie.chatUsage.paint();

  const line1 = groups[0].meta.querySelector('.pk-chat-usage-line');
  assert.ok(line1);
  assert.equal(line1.textContent, '输入 1k · 输出 200 · 缓存读 500 (33%) · 缓存写 0');
  assert.equal(groups[1].meta.querySelector('.pk-chat-usage-line'), null);
});

test('Metre 模式下不插手（自己的用量展示在 laolao-metre-perm.js）', () => {
  const {window, fakeDoc, documentEl} = harness();
  documentEl.attrs['data-laolao-mode'] = 'metre';
  const groups = [{id: 'msg:a1:1:0'}];
  makePaneWithReplies(fakeDoc, [
    {role: 'assistant', id: 'a1', timestamp: 1, usage: {input: 10, output: 1}},
  ], groups);

  window.Pinkie.chatUsage.paint();

  assert.equal(groups[0].meta.querySelector('.pk-chat-usage-line'), null);
});

test('本会话合计胶囊挂在 composer meta 上，点击会调用原生路由', () => {
  const {window, fakeDoc} = harness();
  makePaneWithReplies(fakeDoc, [
    {role: 'assistant', id: 'a1', timestamp: 1, usage: {input: 1000, output: 200, cacheRead: 500, cacheWrite: 0}},
  ], [{id: 'msg:a1:1:0'}]);
  const meta = new El('div'); meta.classList.add('agent-chat__composer-meta');
  let navigated = '';
  const shell = new El('openclaw-app-shell'); shell.tag = 'openclaw-app-shell';
  shell.navigate = (route) => { navigated = route; };
  fakeDoc.append(meta, shell);

  window.Pinkie.chatUsage.paint();

  const chip = meta.querySelector('.pk-chat-usage-total');
  assert.ok(chip);
  assert.equal(chip.textContent, '本会话 输入 1k · 输出 200 · 缓存命中 33%');
  chip.listeners.click[0]();
  assert.equal(navigated, 'usage');
});

test('其他五个模式侧栏加一颗「用量」入口，和搜索/作品同一类条目；重复 paint 不加第二颗', () => {
  const {window, fakeDoc} = harness();
  const controls = new El('aside'); controls.tag = 'aside'; controls.classList.add('sidebar');
  const inner = new El('div'); inner.classList.add('laolao-session-controls'); controls.append(inner);
  fakeDoc.append(controls);

  window.Pinkie.chatUsage.paint();
  window.Pinkie.chatUsage.paint();

  const entries = inner.querySelectorAll('.pk-chat-usage-nav');
  assert.equal(entries.length, 1);
  const btn = entries[0];
  assert.ok(btn.classList.contains('pinkie-sidebar-entry'));
  assert.equal(btn.tag, 'button');
});

test('Metre 模式下侧栏不加「用量」入口（Metre 已有自己的那颗）', () => {
  const {window, fakeDoc, documentEl} = harness();
  documentEl.attrs['data-laolao-mode'] = 'metre';
  const controls = new El('aside'); controls.tag = 'aside'; controls.classList.add('sidebar');
  const inner = new El('div'); inner.classList.add('laolao-session-controls'); controls.append(inner);
  fakeDoc.append(controls);

  window.Pinkie.chatUsage.paint();

  assert.equal(inner.querySelectorAll('.pk-chat-usage-nav').length, 0);
});

test('侧栏会话列表重画清空控件组后，靠 domWatch.watch 当帧补回「用量」入口，不用等 1200ms 轮询', () => {
  const {window, fakeDoc, watches} = harness();
  const controls = new El('aside'); controls.tag = 'aside'; controls.classList.add('sidebar');
  const inner = new El('div'); inner.classList.add('laolao-session-controls'); controls.append(inner);
  fakeDoc.append(controls);

  window.Pinkie.chatUsage.paint();
  assert.equal(inner.querySelectorAll('.pk-chat-usage-nav').length, 1, '首绘就有入口');

  // 只注册了一个 watch，目标就是这个控件组选择器（和 laolao-session-board.js:277 共用同一个 domWatch.watch API）
  assert.equal(watches.length, 1);
  assert.equal(watches[0].selector, 'aside.sidebar .laolao-session-controls');

  // 模拟 laolao-session-list.js 的 render()：每次重画把控件组整个清空重建
  inner.replaceChildren();
  assert.equal(inner.querySelectorAll('.pk-chat-usage-nav').length, 0, '清空后入口确实消失了（复现 bug 现场）');

  // domWatch 的 MutationObserver 回调触发：不等 1200ms 轮询，当帧调用注册的 handler
  watches[0].handler();

  assert.equal(inner.querySelectorAll('.pk-chat-usage-nav').length, 1, 'watch 触发后入口立刻补回，不留空档');
});
