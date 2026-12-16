// cle-core#623 把模型列表面迁成原生（chat-model-surface.ts，发布冻结的 Pinkie.modelPickerSurface）。#904 给
// laolao-model-picker.js 的 syncCatalogSurface 和 4 个 document 处理加了让位守卫，但每次打开选择器 sync()
// 还会调 renderFallbackCatalog：往弹层里追加一份旧的兜底目录并设 data-pinkie-folded-catalog="1"，
// laolao-model-picker.css:454 随即把原生列表整个藏掉（cle-core#623 run 48158430269：常用模型下 5 行全是
// 无样式的旧兜底行）。这里锁住：原生在时兜底目录不画、已画的撤掉、折叠标记清掉、不碰 DOM 创建；原生
// 不在时照旧画。守卫写在函数首行行尾，文件行数不变（ratchet）。不起浏览器。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../ui/injections/laolao-model-picker.js', import.meta.url), 'utf8');
const HEAD = '  function renderFallbackCatalog(details, browser, state) {';

function extract() {
  const start = SRC.indexOf(HEAD);
  assert.ok(start >= 0 && SRC.indexOf(HEAD, start + 1) < 0, 'renderFallbackCatalog must exist exactly once');
  let depth = 0;
  for (let i = SRC.indexOf('{', start); i < SRC.length; i += 1) {
    if (SRC[i] === '{') depth += 1;
    else if (SRC[i] === '}' && --depth === 0) return SRC.slice(start, i + 1);
  }
  throw new Error('unbalanced renderFallbackCatalog');
}

const flat = (kids) => kids.flatMap((k) => (k.tag === 'fragment' ? k.children : [k]));
function el(tag = 'div') {
  const node = {
    tag, className: '', dataset: {}, attrs: {}, children: [], textContent: '', removed: false,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    append(...kids) { this.children.push(...flat(kids)); },
    replaceChildren(...kids) { this.children = flat(kids); },
    remove() { this.removed = true; },
    querySelector(sel) { return sel === ':scope > .pinkie-fallback-catalog' ? this.children.find((c) => c.className === 'pinkie-fallback-catalog') || null : null; },
  };
  return node;
}

function load(window, document) {
  const ctx = vm.createContext({
    window, document, JSON, Set, String, Boolean,
    groupedPresentationModels: (models) => models,
    modelGroup: (model) => model.provider,
    modelBrand: (provider) => provider,
    formatModelContext: () => '',
  });
  return vm.runInContext(`${extract()}\nrenderFallbackCatalog`, ctx);
}

const untouchable = () => new Proxy({}, {get(_, key) { throw new Error(`document.${String(key)} touched after yield`); }});
const state = () => ({models: [{provider: 'openai', id: 'gpt-5.5', name: 'GPT-5.5', sources: ['openai/gpt-5.5']}], selectedModel: 'openai/gpt-5.5', surface: true});

test('原生列表面在时：撤掉已画的兜底目录、清折叠标记、不碰 DOM 创建', () => {
  const render = load({Pinkie: {modelPickerSurface: Object.freeze({version: 1})}}, untouchable());
  const browser = el();
  const stale = el();
  stale.className = 'pinkie-fallback-catalog';
  browser.append(stale);
  const details = {dataset: {pinkieFoldedCatalog: '1'}};
  render(details, browser, state());
  assert.equal(stale.removed, true);
  assert.equal(Object.hasOwn(details.dataset, 'pinkieFoldedCatalog'), false);
});

test('原生在但还没画过兜底目录：直接返回，不新建', () => {
  const render = load({Pinkie: {modelPickerSurface: {}}}, untouchable());
  const browser = el();
  const details = {dataset: {}};
  render(details, browser, state());
  assert.equal(browser.children.length, 0);
  assert.equal(Object.hasOwn(details.dataset, 'pinkieFoldedCatalog'), false);
});

test('原生不在：照旧画兜底目录并设折叠标记', () => {
  const document = {createElement: (tag) => el(tag), createDocumentFragment: () => el('fragment')};
  const render = load({Pinkie: {}}, document);
  const browser = el();
  const details = {dataset: {}};
  render(details, browser, state());
  assert.equal(details.dataset.pinkieFoldedCatalog, '1');
  const list = browser.children.find((c) => c.className === 'pinkie-fallback-catalog');
  assert.ok(list, 'fallback list appended');
  assert.ok(list.children.some((c) => c.dataset.chatModelOption === 'openai/gpt-5.5'));
});

test('守卫在函数首行行尾，是函数体第一条语句', () => {
  const line = SRC.split('\n').find((l) => l.startsWith(HEAD));
  assert.match(line, /\{ if \(window\.Pinkie\?\.modelPickerSurface\) \{ browser\?\.querySelector\?\.\(":scope > \.pinkie-fallback-catalog"\)\?\.remove\?\.\(\); if \(details\?\.dataset\) delete details\.dataset\.pinkieFoldedCatalog; return; \}$/);
});


// sync() 每次打开选择器都会调 ensureFallbackData：设 details 的 data-pinkie-fallback="1" 并发 RPC 拉兜底目录。
// 原生列表面在时这一步也得跳过（cle-core#623 脚本断言 data-pinkie-fallback 不存在、常用模型只剩原生 3 个）。
const SYNC_HEAD = '    const fallback = window.Pinkie?.modelPickerSurface ? ';
const BLOCK_END = '\n    }\n';
function syncFallbackStep(window) {
  const start = SRC.indexOf(SYNC_HEAD);
  assert.ok(start >= 0 && SRC.indexOf(SYNC_HEAD, start + 1) < 0, 'sync() fallback step must exist exactly once');
  const end = SRC.indexOf(BLOCK_END, start) + BLOCK_END.length;
  const calls = {ensure: 0, render: []};
  const ctx = vm.createContext({
    window,
    ensureFallbackData: () => { calls.ensure += 1; return {models: [{id: 'x'}]}; },
    renderFallbackCatalog: (details, browser, state) => { calls.render.push(state); },
  });
  const run = vm.runInContext(`(function (details, browser) {
${SRC.slice(start, end)}})`, ctx);
  return {run, calls};
}

test('sync()：原生列表面在时不调 ensureFallbackData、清掉 data-pinkie-fallback、只做撤除', () => {
  const {run, calls} = syncFallbackStep({Pinkie: {modelPickerSurface: Object.freeze({version: 1})}});
  const details = {dataset: {pinkieFallback: '1'}};
  run(details, {});
  assert.equal(calls.ensure, 0);
  assert.equal(Object.hasOwn(details.dataset, 'pinkieFallback'), false);
  assert.deepEqual(calls.render, [null]);
});

test('sync()：原生不在时照旧走兜底（ensureFallbackData + renderFallbackCatalog）', () => {
  const {run, calls} = syncFallbackStep({Pinkie: {}});
  const details = {dataset: {}};
  run(details, {});
  assert.equal(calls.ensure, 1);
  assert.equal(calls.render.length, 1);
  assert.equal(calls.render[0].surface, true);
});
