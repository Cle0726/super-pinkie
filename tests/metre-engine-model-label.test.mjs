// W13（K5-2 真机走查）：Metre 选中外部引擎时，底栏模型按钮和下拉列表直接显示原始配置 ID
// （`mm/aws-quick/claude-opus-4-6-20260514`，被截成 `mm/aws-quick/claude-opus-…`）。
// 修法：复用 window.Pinkie.modelNameUtil.joinVersionDigits 的既有规则，去掉 provider 前缀
// 和日期尾巴、把版本号连字符转点号、美化大小写；**只改显示，发给后端的 modelId 一个字不动**。
//
// 本测试用 vm 跑真实的 ui/injections/laolao-metre-engine.js（不连网关、不碰页面），
// 只验 modelLabel 这一个纯函数，以及「显示名不等于原始 ID」这条契约。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => fs.readFileSync(path.join(root, 'ui', 'injections', name), 'utf8');

// 最小页面壳：metre-engine.js 在加载时就要 document/window，但 modelLabel 不碰网络。
function loadEngine() {
  const listeners = new Map();
  const noop = () => {};
  const el = () => ({
    className: '', innerHTML: '', textContent: '', hidden: false, dataset: {}, style: {},
    children: [], firstChild: null, nextElementSibling: null, parentElement: null, parentNode: null,
    classList: {add: noop, remove: noop, toggle: noop, contains: () => false},
    setAttribute: noop, removeAttribute: noop, getAttribute: () => null,
    append: noop, appendChild: noop, prepend: noop, replaceChildren: noop, remove: noop,
    addEventListener: noop, removeEventListener: noop, querySelector: () => null, querySelectorAll: () => [],
    closest: () => null, matches: () => false, getBoundingClientRect: () => ({width: 0, height: 0, left: 0, top: 0}),
    focus: noop, click: noop, scrollIntoView: noop, cloneNode() { return el(); },
  });
  const document = {
    documentElement: Object.assign(el(), {getAttribute: () => null, setAttribute: noop, style: {setProperty: noop}}),
    body: el(), hidden: false, visibilityState: 'visible',
    createElement: el, createTextNode: () => ({}), querySelector: () => null, querySelectorAll: () => [],
    addEventListener: noop, removeEventListener: noop, getElementById: () => null,
  };
  const window = {
    document,
    Pinkie: {},
    __laolaoSidebar: {gwRequest: async () => ({})},
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener: noop,
    setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
    requestAnimationFrame: () => 0, cancelAnimationFrame: noop,
    matchMedia: () => ({matches: false, addEventListener: noop, removeEventListener: noop}),
    location: {href: 'http://127.0.0.1/chat?session=agent%3Ametre%3Ax'},
    innerHeight: 900, innerWidth: 1440,
    getComputedStyle: () => ({getPropertyValue: () => ''}),
    CustomEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    Event: class { constructor(type) { this.type = type; } },
    navigator: {platform: 'Win32', userAgent: 'test'},
    URL, URLSearchParams, Intl, Date, Math, JSON, Promise, Map, Set, Array, Object, String, Number, Boolean, Error,
  };
  window.window = window;
  const context = vm.createContext({
    window, document, globalThis: window,
    navigator: window.navigator, location: window.location,
    setTimeout: window.setTimeout, clearTimeout: window.clearTimeout,
    setInterval: window.setInterval, clearInterval: window.clearInterval,
    requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame,
    matchMedia: window.matchMedia, getComputedStyle: window.getComputedStyle,
    CustomEvent: window.CustomEvent, Event: window.Event,
    URL, URLSearchParams, Intl, Date, Math, JSON, Promise, Map, Set, Array, Object, String, Number, Boolean, Error,
    console,
  });
  // 模型名工具是同一批注入里先加载的（头片段 59 行 < 引擎台 135 行），这里照实际顺序先跑它。
  vm.runInContext(read('laolao-model-name-util.js'), context, {filename: 'laolao-model-name-util.js'});
  // 美化规则在新文件里（主文件顶在行数例外上）；头片段先加载上游文件再加载主文件。
  vm.runInContext(read('laolao-metre-engine-upstream.js'), context, {filename: 'laolao-metre-engine-upstream.js'});
  vm.runInContext(read('laolao-metre-engine.js'), context, {filename: 'laolao-metre-engine.js'});
  return window;
}

const label = slug => loadEngine().Pinkie?.metreEngineUpstream?.modelLabel?.(slug);

test('外部引擎的原始配置 ID 显示成好看的名字：去掉 provider 前缀、日期尾巴，版本号连字符转点号', () => {
  // 协调者在 K5-2 真机截图里抓到的就是这一条。
  assert.equal(label('mm/aws-quick/claude-opus-4-6-20260514'), 'Claude Opus 4.6');
  assert.equal(label('mm/aws-quick/claude-sonnet-4-5'), 'Claude Sonnet 4.5');
  assert.equal(label('mm/gemini-3.8-flash'), 'Gemini 3.8 Flash');
  assert.equal(label('gw/aws-quick/gpt-5-5'), 'GPT 5.5');
});

test('没有 provider 前缀和日期的普通 slug 也照同一套规则美化', () => {
  assert.equal(label('claude-opus-5-5'), 'Claude Opus 5.5');
  assert.equal(label('gpt-oss-120b-medium'), 'GPT OSS 120b Medium');
  assert.equal(label('gemini-4-argon'), 'Gemini 4 Argon');
});

test('空值不炸，也不编造名字', () => {
  assert.equal(label(''), '');
  assert.equal(label(null), '');
  assert.equal(label(undefined), '');
});

test('显示名不再以 provider 前缀开头，也不再带原始日期尾巴', () => {
  for (const slug of ['mm/aws-quick/claude-opus-4-6-20260514', 'gw/aws-quick/claude-opus-5-5', 'mm/gemini-3.8-flash']) {
    const shown = label(slug);
    assert.ok(shown, `${slug} 应该有显示名`);
    assert.doesNotMatch(shown, /mm\/|gw\/|aws-quick/, `${slug} 的显示名不能带 provider 前缀：${shown}`);
    assert.doesNotMatch(shown, /\b20\d{6}\b/, `${slug} 的显示名不能带日期尾巴：${shown}`);
    assert.doesNotMatch(shown, /-/, `${slug} 的显示名不该再有连字符：${shown}`);
  }
});

test('发给后端的 modelId 保持原样：显示名只用在渲染，不写回 pref', () => {
  const js = read('laolao-metre-engine.js');
  // choose() 收到的 model 是 slug 本身；modelLabel 只出现在渲染模板里。
  assert.match(js, /choose\(\{engine: [^}]*model: model\.slug/, 'the menu item still chooses the raw slug');
  assert.doesNotMatch(js, /model:\s*modelLabel\(/, 'never send the pretty label back as the model id');
  assert.doesNotMatch(js, /p\.model\s*=\s*modelLabel\(/, 'never overwrite pref.model with the label');
});

test('底栏留白：滚动容器底部给最后一条消息留出空间，不和输入框上方的胶囊叠压', () => {
  const css = read('laolao-metre-engine.css');
  // 引擎台的滚动区自己要有底部的空间，别只靠外层 .chat-thread 的 --metre-run-space。
  assert.match(css, /\.pk-eng-col \{[^}]*padding: [^;]*40px/, 'the engine column keeps its bottom padding');
  // Metre 原生对话的底部留白跟着底栏高度走（--metre-run-space 由 laolao-run-status.js 按输入框实高算）。
  const skin = read('laolao-metre-skin.css');
  assert.match(skin, /\.chat-thread \{[^}]*padding-bottom: calc\(var\(--metre-run-space, \d+px\) \+ \d+px\)/,
    'Metre chat thread adds xtra clearance above the floating crew pill');
  assert.doesNotMatch(css, /\.pk-eng-scroll \{[^}]*padding-bottom:\s*0/);
});
