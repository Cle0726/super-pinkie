// R2 Wave 7 (real-browser QA round 2) regression tests.
// Each test pins one polish fix and is written to fail on the old code:
//   1. phrases: advanced-settings tabs, context-usage popover labels, "Copied!"
//   2. side-by-side: supported() gate flips on "unknown method" and message-actions honours it
//   3. mode-transition fx: night-mode progress/title rules, no new !important, line caps
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const lineCount = (text) => (text.match(/\n/g) || []).length;
const require = createRequire(import.meta.url);
const {createDocument} = require('./fixtures/mini-dom.cjs');

// ---------------------------------------------------------------- 1. phrases
function loadPhrases() {
  const source = read('ui/injections/laolao-phrases.js')
    .replace(/\}\)\(\);\s*$/, 'window.__phrasesTest = {localizeText};})();');
  const window = {addEventListener() {}, dispatchEvent() {}};
  const document = {readyState: 'loading', addEventListener() {}};
  class MutationObserver { observe() {} disconnect() {} }
  vm.runInNewContext(source, {
    window, document, MutationObserver, Node: {TEXT_NODE: 3, ELEMENT_NODE: 1}, NodeFilter: {SHOW_TEXT: 4},
    CustomEvent: class {}, console,
  });
  return window.__phrasesTest.localizeText;
}
const textNode = (nodeValue, parentElement) => ({nodeType: 3, nodeValue, parentElement});
function element(classes, parent = null, tag = 'span') {
  const node = {
    tagName: tag.toUpperCase(), classes: new Set(classes.split(/\s+/).filter(Boolean)), parentElement: parent,
    dataset: {}, setAttribute() {}, getAttribute() { return null; },
    matches(selector) { return selector.split(',').some((alt) => chain(node, alt.trim().split(/\s+/))); },
    closest(selector) {
      for (let current = node; current; current = current.parentElement) if (current.matches(selector)) return current;
      return null;
    },
  };
  return node;
}
function compound(node, part) {
  const match = /^([a-z-]*)((?:\.[\w-]+)*)$/i.exec(part);
  if (!match) return false;
  if (match[1] && node.tagName !== match[1].toUpperCase()) return false;
  return match[2].split('.').filter(Boolean).every((name) => node.classes.has(name));
}
function chain(node, parts) {
  if (!compound(node, parts.at(-1))) return false;
  let rest = parts.slice(0, -1);
  for (let ancestor = node.parentElement; rest.length && ancestor; ancestor = ancestor.parentElement) {
    if (compound(ancestor, rest.at(-1))) rest = rest.slice(0, -1);
  }
  return rest.length === 0;
}

test('R2-W7：高级设置 Tab、上下文用量浮层和「Copied!」都译成中文', () => {
  const localize = loadPhrases();
  const run = (text, parent = element('', null, 'div')) => {
    const node = textNode(text, parent); localize(node); localize(node); return node.nodeValue;
  };
  assert.equal(run('General'), '常规');
  assert.equal(run('Channels'), '频道');
  assert.equal(run('Debug'), '调试');
  assert.equal(run('Logs'), '日志');
  assert.equal(run('Copied!'), '已复制');
  assert.equal(run('Context window'), '上下文窗口');
  assert.equal(run('Latest run tokens'), '本轮用量');
  assert.equal(run('Cost by Type'), '分类费用');
  assert.equal(run('Cache read'), '缓存读取');
  assert.equal(run('Cache write'), '缓存写入');
  assert.equal(run('Provider:'), '服务商：');
  assert.equal(run('Model:'), '模型：');
});

test('R2-W7：Input/Output 只在上下文用量浮层里译，普通文字保持原样', () => {
  const localize = loadPhrases();
  const run = (text, parent) => { const node = textNode(text, parent); localize(node); return node.nodeValue; };
  const popover = element('context-usage__popover', null, 'div');
  assert.equal(run('Input', popover), '输入');
  assert.equal(run('Output', popover), '输出');
  const plain = element('', null, 'div');
  assert.equal(run('Input', plain), 'Input');
  assert.equal(run('Output', plain), 'Output');
});

// ---------------------------------------------------------------- 2. side-by-side support gate
function loadSideBySide(gwRequest, paints) {
  const document = createDocument();
  const queue = [];
  const window = {
    Pinkie: {},
    addEventListener() {},
    __laolaoSidebar: {gwRequest},
    __pinkieMessageActions: {paint: () => paints.count++},
  };
  vm.runInNewContext(read('ui/injections/laolao-side-by-side.js'), {
    window, document, location: {href: 'https://localhost/chat'},
    URL, localStorage: {getItem: () => null, setItem() {}},
    requestAnimationFrame: (fn) => { queue.push(fn); return queue.length; },
    console,
  });
  return {window, flush: () => queue.splice(0).forEach((fn) => fn(0))};
}

test('R2-W7：遇到 unknown method 时 supported() 变 false 并触发重绘', async () => {
  const paints = {count: 0};
  const {window} = loadSideBySide(async () => { throw new Error('unknown method: pinkie.chat.sideBySide.status'); }, paints);
  assert.equal(window.Pinkie.sideBySide.supported(), true);
  await window.Pinkie.sideBySide.refresh('agent:main:main');
  assert.equal(window.Pinkie.sideBySide.supported(), false);
  assert.ok(paints.count >= 1, '翻成不支持后要重绘一次');
});

// ---------------------------------------------------------------- 3. message actions honours supported()
function buildAssistantPane(document) {
  const pane = document.createElement('openclaw-chat-pane');
  pane.active = true;
  pane.state = {sessionKey: 'agent:main:main', chatMessages: [
    {id: 'u1', role: 'user', content: '你好', __openclaw: {id: 'E-u1'}},
    {id: 'a1', role: 'assistant', content: '你好呀', __openclaw: {id: 'E-a1'}},
  ]};
  const thread = document.createElement('div');
  thread.className = 'chat-thread-inner';
  const user = document.createElement('div'); user.className = 'chat-group user';
  const userBubble = document.createElement('div'); userBubble.className = 'chat-bubble'; userBubble.dataset.messageId = 'msg:u1';
  user.append(userBubble);
  const assistant = document.createElement('div'); assistant.className = 'chat-group assistant';
  const assistantBubble = document.createElement('div'); assistantBubble.className = 'chat-bubble'; assistantBubble.dataset.messageId = 'msg:a1';
  const footer = document.createElement('div'); footer.className = 'chat-group-footer';
  assistant.append(assistantBubble, footer);
  thread.append(user, assistant);
  pane.append(thread);
  document.body.append(pane);
  return {pane, group: assistant, footer};
}

test('R2-W7：动作条把 hasSbs 写进签名；不支持时不渲染并排按钮', () => {
  const document = createDocument();
  const proto = Object.getPrototypeOf(document.createElement('div'));
  if (!('previousElementSibling' in proto)) {
    Object.defineProperty(proto, 'previousElementSibling', {get() {
      const siblings = this.parentElement?.children || [];
      const index = siblings.indexOf(this);
      return index > 0 ? siblings[index - 1] : null;
    }});
  }
  const {group, footer} = buildAssistantPane(document);
  const queue = [];
  const window = {
    Pinkie: {sideBySide: {supported: () => false, active: () => false}},
    addEventListener() {},
    __pinkieMessageActions: null,
  };
  vm.runInNewContext(read('ui/injections/laolao-message-actions.js'), {
    window, document, location: {href: 'https://localhost/chat'}, URL,
    requestAnimationFrame: (fn) => { queue.push(fn); return queue.length; },
    setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {},
    console,
  });
  const flush = () => queue.splice(0).forEach((fn) => fn(0));
  flush();
  assert.match(group.dataset.pinkieActions, /\|false\|true$/);
  assert.equal(footer.querySelector('.pinkie-msg-btn--sbs'), null, '不支持内核时不渲染并排按钮');

  window.Pinkie.sideBySide = {supported: () => true, active: () => false};
  window.__pinkieMessageActions.paint();
  flush();
  assert.match(group.dataset.pinkieActions, /\|true\|true$/);
  assert.ok(footer.querySelector('.pinkie-msg-btn--sbs'), '支持内核时重新渲染并排按钮');
});

// ---------------------------------------------------------------- 4. css night rules + caps
test('R2-W7：原生转场补层保持夜间进度条/标题规则，且旧注入守住行数与 !important 上限', async () => {
  const {findSkinRules}=await import('./helpers/native-skin-style.mjs');
  const night=rules=>rules.filter(rule=>rule.selector.includes('[data-pinkie-night]'));
  const progress=night(await findSkinRules('.laolao-mode-transition--fx .laolao-mode-transition__progress'));
  const titles=night(await findSkinRules('.laolao-mode-transition--fx .laolao-mode-transition__title'));
  const compact=text=>String(text).replace(/\s/g,'').replace(/,\./g,',0.');
  assert.ok(progress.some(rule=>compact(rule.decl['background-color']||rule.decl.background)==='rgba(28,22,34,0.78)'), 'night progress has original exact rgba');
  assert.ok(titles.some(rule=>['#fff0f6','rgb(255,240,246)'].includes(compact(rule.decl.color))), 'night title retains exact color');
  assert.equal(fs.existsSync(path.join(ROOT,'ui/injections/laolao-mode-transition-fx.css')),false,'retired stylesheet contributes zero lines or !important');

  const files = {
    'ui/injections/laolao-phrases.js': {max: 747, important: 0},
    'ui/injections/laolao-message-actions.js': {max: 507, important: 0},
    'ui/injections/laolao-side-by-side.js': {max: 469, important: 0},
  };
  for (const [rel, cap] of Object.entries(files)) {
    const text = read(rel);
    assert.ok(lineCount(text) <= cap.max, `${rel} 超过 ${cap.max} 行`);
    const important = (text.match(/!\s*important/gi) || []).length;
    assert.ok(important <= cap.important, `${rel} 新增了 !important（${important} > ${cap.important}）`);
  }
});
