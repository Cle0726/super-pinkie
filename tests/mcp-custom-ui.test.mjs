// K7-2c：连接器「其他服务」弹层加「本地命令」输入（command + args + env）。
// 纯 DOM/逻辑测试：用一个最小的假 DOM 跑真实的 ui/injections/laolao-capabilities.js，
// 只调 connectorPanel 的 openSheet('custom') 这一段，不需要真浏览器。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = fs.readFileSync(path.join(root, 'ui', 'injections', 'laolao-capabilities.js'), 'utf8');
const CHINESE = /[一-龥]/;

// ── 最小假 DOM ────────────────────────────────────────────────
// 只实现 laolao-capabilities.js 用到的部分：createElement、append/replaceChildren、
// classList、dataset、querySelector/All（按 class / id / 属性）、事件监听、hidden。
class El {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.parentNode = null;
    this._classes = new Set();
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {};
    this.value = '';
    this.textContent = '';
    this.hidden = false;
    this.type = '';
    this.disabled = false;
    this.classList = {
      add: (...names) => names.forEach(n => { this._classes.add(n); this._syncClass(); }),
      remove: (...names) => names.forEach(n => { this._classes.delete(n); this._syncClass(); }),
      toggle: (name, force) => {
        const on = force === undefined ? !this._classes.has(name) : !!force;
        if (on) this._classes.add(name); else this._classes.delete(name);
        this._syncClass();
        return on;
      },
      contains: name => this._classes.has(name),
    };
  }
  // 模块里的 node() 直接写 className 字符串，classList 又按集合改：两边要保持一致。
  get className() { return [...this._classes].join(' '); }
  set className(value) {
    this._classes = new Set(String(value || '').split(/\s+/).filter(Boolean));
  }
  _syncClass() {}
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...nodes) {
    for (const n of nodes) {
      if (n == null) continue;
      if (typeof n === 'string') { const t = new El('span'); t.textContent = n; this.append(t); continue; }
      n.parentNode = this; this.children.push(n);
    }
  }
  prepend(...nodes) { const list = nodes.filter(n => n != null); for (const n of list) n.parentNode = this; this.children.unshift(...list); }
  before(node) {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    node.parentNode = this.parentNode;
    this.parentNode.children.splice(i, 0, node);
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }
  addEventListener(type, fn) { (this.listeners.get(type) || this.listeners.set(type, []).get(type)).push(fn); }
  async dispatch(type, event) { for (const fn of this.listeners.get(type) || []) await fn(event); }
  get text() {
    let out = this.textContent || '';
    for (const c of this.children) out += c.text || '';
    return out;
  }
  // 简易选择器：支持 tag、.class、#id、[attr]，以及后代组合（空格）。
  matches(selector) { return this._matchFull(selector); }
  _matchFull(selector) {
    const parts = selector.trim().split(/\s+/);
    if (!this._matchSimple(parts[parts.length - 1])) return false;
    // 从右往左找祖先，逐段匹配
    let node = this.parentNode, i = parts.length - 2;
    while (i >= 0) {
      while (node && !node._matchSimple(parts[i])) node = node.parentNode;
      if (!node) return false;
      node = node.parentNode; i--;
    }
    return true;
  }
  _matchSimple(sel) {
    let s = sel;
    const attrs = [...s.matchAll(/\[([^\]=]+)(?:=["']?([^"'\]]*)["']?)?\]/g)];
    for (const [, name, val] of attrs) {
      const have = name.startsWith('data-') ? this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] : this.attributes.get(name);
      if (have == null) return false;
      if (val !== undefined && String(have) !== val) return false;
      s = s.replace(/\[[^\]]*\]/g, '');
    }
    const idMatch = s.match(/#([\w-]+)/);
    // 模块里既有 box.id = 'x' 这样的属性赋值，也有 setAttribute('id', …)，两处都认。
    if (idMatch && String(this.id ?? this.attributes.get('id') ?? '') !== idMatch[1]) return false;
    s = s.replace(/#[\w-]+/g, '');
    const classes = [...s.matchAll(/\.([\w-]+)/g)].map(m => m[1]);
    for (const c of classes) if (!this._classes.has(c)) return false;
    s = s.replace(/\.[\w-]+/g, '');
    const tag = s.trim();
    if (tag && tag !== '*' && this.tagName !== tag.toUpperCase()) return false;
    return true;
  }
  querySelectorAll(selector) {
    const results = [];
    const visit = node => {
      for (const c of node.children) { if (c._matchFull(selector)) results.push(c); visit(c); }
    };
    visit(this);
    return results;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) {
    let n = this;
    while (n) { if (n._matchFull(selector)) return n; n = n.parentNode; }
    return null;
  }
  focus() {}
}

function makeDocument() {
  const doc = new El('html');
  doc.documentElement = new El('html');
  doc.body = new El('body');
  doc.readyState = 'complete';
  doc.createElement = tag => new El(tag);
  doc.addEventListener = () => {};
  doc.querySelector = sel => doc.documentElement.querySelector(sel) || doc.body.querySelector(sel);
  doc.querySelectorAll = sel => [...doc.documentElement.querySelectorAll(sel), ...doc.body.querySelectorAll(sel)];
  return doc;
}

// vm 里的对象有自己的原型：结构化比较前先搬到本域，否则 deepEqual 会判「结构相同但不是同一个」。
const plain = value => (value == null ? value : JSON.parse(JSON.stringify(value)));

// 跑真实模块，拿到 window.__pinkieCapabilities；同时记下所有发往网关的请求。
function boot() {
  const doc = makeDocument();
  const requests = [];
  const settings = new El('div'); settings.setAttribute('id', 'laolao-user-settings');
  const scroll = new El('div'); scroll.className = 'pinkie-user-settings__scroll';
  const footer = new El('div'); footer.className = 'pinkie-user-settings__footer';
  scroll.append(footer); settings.append(scroll); doc.body.append(settings);

  const gwRequest = async (name, params) => {
    requests.push({name, params});
    if (name === 'pinkie.connectors.list') return {catalog: [], servers: []};
    if (name === 'pinkie.connectors.save') return {ok: true};
    return {};
  };
  const window = {
    __laolaoSidebar: {gwRequest},
    location: {href: 'https://example.test/'},
    addEventListener: () => {},
    Pinkie: {domWatch: {poll: () => {}}},
  };
  const sandbox = {window, document: doc, location: window.location, Intl, URL, Date, Math, JSON, crypto: {randomUUID: () => 'id'},
    setTimeout: () => 0, clearTimeout: () => {}, CSS: {escape: s => String(s)}, console, structuredClone};
  vm.runInNewContext(SOURCE, sandbox, {filename: 'laolao-capabilities.js'});
  return {doc, requests, window};
}

// 打开「其他服务」弹层（点 RECIPES 里的 custom 卡片）
async function openCustom({doc}) {
  // 页面上有两个卡片（定时任务 / 连接器），各自的 .pk-cap__sheet 不同，必须限定在 #pinkie-connectors 里。
  const panel = doc.body.querySelector('#pinkie-connectors');
  assert.ok(panel, '连接器卡片应该挂载');
  const grid = panel.querySelector('.pk-cap__grid');
  assert.ok(grid, '连接器卡片应该渲染出选项网格');
  const tile = grid.children.find(b => b.dataset.id === 'custom');
  assert.ok(tile, '应该有「其他服务」这一项');
  await tile.dispatch('click');
  return panel.querySelector('.pk-cap__sheet');
}

const sheetInputs = sheet => sheet.querySelectorAll('.pk-cap__input');
const byLabel = (sheet, label) => {
  // 每个输入框外面是 .pk-cap__line > .pk-cap__line-label > span（标签文字）
  for (const rowEl of sheet.querySelectorAll('.pk-cap__line')) {
    const text = rowEl.querySelector('.pk-cap__line-label')?.text || '';
    if (text.includes(label)) return rowEl.querySelector('.pk-cap__input');
  }
  return null;
};

// 点「接入」并等它跑完（button() 会包一层 async）
async function submit(sheet) {
  const btn = sheet.querySelectorAll('button').find(b => b.text === '接入');
  assert.ok(btn, '弹层里应该有「接入」按钮');
  btn.disabled = false;
  await btn.dispatch('click');
}

const statusOf = (sheet) => sheet.querySelector('.pinkie-user-settings__status') || sheet.querySelector('.pk-cap__status');

test('默认停在「远程服务」：服务地址 + 访问令牌，提交时传 url 和 headers', async () => {
  const ctx = boot();
  const sheet = await openCustom(ctx);
  const url = byLabel(sheet, '服务地址');
  assert.ok(url, '默认应该看到「服务地址」');
  assert.equal(byLabel(sheet, '启动命令'), null, '默认不该出现「启动命令」');

  url.value = 'https://mcp.example.com/mcp';
  byLabel(sheet, '访问令牌').value = 'tok';
  await submit(sheet);

  const save = ctx.requests.find(r => r.name === 'pinkie.connectors.save');
  assert.ok(save, '应该调用了 pinkie.connectors.save');
  assert.equal(save.params.config.url, 'https://mcp.example.com/mcp');
  assert.equal(save.params.config.transport, 'streamable-http');
  assert.deepEqual(plain(save.params.config.headers), {Authorization: 'Bearer tok'});
});

test('切到「本地命令」后看到三个输入：启动命令、参数、环境变量', async () => {
  const ctx = boot();
  const sheet = await openCustom(ctx);
  const local = sheet.querySelectorAll('button').find(b => b.text === '本地命令');
  assert.ok(local, '应该有「本地命令」切换');
  await local.dispatch('click');

  assert.ok(byLabel(sheet, '启动命令'), '应该有「启动命令」');
  assert.ok(byLabel(sheet, '参数'), '应该有「参数」');
  assert.ok(byLabel(sheet, '环境变量'), '应该有「环境变量」');
});

test('本地命令：命令 + 参数「a b c」+ 环境变量「A=1\\nB=2」提交成 command/args/env', async () => {
  const ctx = boot();
  const sheet = await openCustom(ctx);
  await sheet.querySelectorAll('button').find(b => b.text === '本地命令').dispatch('click');

  byLabel(sheet, '启动命令').value = 'npx';
  byLabel(sheet, '参数').value = 'a b c';
  byLabel(sheet, '环境变量').value = 'A=1\nB=2';
  await submit(sheet);

  const save = ctx.requests.find(r => r.name === 'pinkie.connectors.save');
  assert.ok(save, '应该调用了 pinkie.connectors.save');
  assert.equal(save.params.config.command, 'npx');
  assert.deepEqual(plain(save.params.config.args), ['a', 'b', 'c']);
  assert.deepEqual(plain(save.params.config.env), {A: '1', B: '2'});
  assert.equal(save.params.config.url, undefined);
});

test('本地命令留空提交报中文错「填一下启动命令」', async () => {
  const ctx = boot();
  const sheet = await openCustom(ctx);
  await sheet.querySelectorAll('button').find(b => b.text === '本地命令').dispatch('click');
  await submit(sheet);

  assert.equal(ctx.requests.some(r => r.name === 'pinkie.connectors.save'), false, '命令为空不该调 save');
  const status = statusOf(sheet);
  assert.ok(status, '应该有状态行');
  assert.match(status.textContent, /填一下启动命令/);
  assert.match(status.textContent, CHINESE);
});

test('「高级（JSON）」填了就用它，忽略其他框', async () => {
  const ctx = boot();
  const sheet = await openCustom(ctx);
  const json = sheet.querySelectorAll('textarea').find(t => (t.placeholder || '').includes('command'));
  assert.ok(json, '应该有高级 JSON 文本框');
  json.value = '{"command":"node","args":["x.js"]}';
  byLabel(sheet, '服务地址').value = 'https://ignored.example.com/mcp';
  await submit(sheet);

  const save = ctx.requests.find(r => r.name === 'pinkie.connectors.save');
  assert.ok(save, '应该调用了 pinkie.connectors.save');
  assert.equal(save.params.config.command, 'node');
  assert.deepEqual(plain(save.params.config.args), ['x.js']);
  assert.equal(save.params.config.url, undefined);
});

test('名称框填非法名字时报中文错，不调 save', async () => {
  const ctx = boot();
  const sheet = await openCustom(ctx);
  await sheet.querySelectorAll('button').find(b => b.text === '本地命令').dispatch('click');
  byLabel(sheet, '名称').value = 'bad name!';
  byLabel(sheet, '启动命令').value = 'node';
  await submit(sheet);

  assert.equal(ctx.requests.some(r => r.name === 'pinkie.connectors.save'), false, '非法名字不该调 save');
  assert.match(statusOf(sheet).textContent, /名称请用/);
});

test('名称框留空时按命令名起名', async () => {
  const ctx = boot();
  const sheet = await openCustom(ctx);
  await sheet.querySelectorAll('button').find(b => b.text === '本地命令').dispatch('click');
  byLabel(sheet, '启动命令').value = 'node';
  await submit(sheet);
  const save = ctx.requests.find(r => r.name === 'pinkie.connectors.save');
  assert.equal(save.params.name, 'node');
});
