// 右侧工作栏入口顺序不随脚本加载快慢变化（cle-core C7 偶发红的根因）。
// 派对空间带 margin-top:auto 沉底，月亮 / 激光笔 / 网页这些图标都插在它前面；
// 圆桌以前直接 append。CI 机器忙时圆桌比派对空间先挂上，整列就变成
// [折叠, 圆桌, 进阶调节, 月亮, 激光笔, 网页, 派对空间]，真实页面截图右栏差 0.5–0.9%
// （cle-core runs 47974395630 / 47974832353 / 47986843167 / 48013938199 / 48013985364）。
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui/injections', name), 'utf8');
const SOURCES = {party: read('laolao-party-entry.js'), roundtable: read('laolao-roundtable-entry.js')};

class Element {
  constructor(tag, id = '') { this.tag = tag; this.id = id; this.children = []; this.parentElement = null; this.attributes = {}; }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parentElement = this; this.children.push(node); } }
  insertBefore(node, ref) {
    if (!ref) return this.append(node);
    node.remove(); node.parentElement = this; this.children.splice(this.children.indexOf(ref), 0, node);
  }
  after(node) { const p = this.parentElement; const next = p.children[p.children.indexOf(this) + 1]; p.insertBefore(node, next || null); }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((n) => n !== this); this.parentElement = null; }
  querySelector(selector) {
    const ids = selector.split(',').map((s) => s.trim().replace(/^#/, ''));
    for (const id of ids) { const hit = this.children.find((n) => n.id === id); if (hit) return hit; }
    return null;
  }
  setAttribute(k, v) { this.attributes[k] = v; }
}

function page() {
  const root = new Element('html'), head = new Element('head'), rail = new Element('aside');
  root.append(head, rail);
  rail.append(new Element('button', 'toggle'));
  const walk = (n) => [n, ...n.children.flatMap(walk)];
  const document = {
    head, documentElement: root, currentScript: {src: 'http://127.0.0.1:18789/x.js'},
    querySelector: (s) => (s === '.chat-workspace-rail' ? rail : null),
    getElementById: (id) => walk(root).find((n) => n.id === id),
    createElement: (tag) => new Element(tag),
  };
  const load = (name) => vm.runInNewContext(SOURCES[name], {
    document, location: {href: 'http://127.0.0.1:18789/'}, URL,
    window: {Pinkie: {domWatch: {poll: () => ({stop() {}})}}},
  });
  // 月亮 / 激光笔 / 网页：照 laolao-sidebar.js / laser-pointer / link-viewer 的挂法插在派对空间前面
  const native = (id) => rail.insertBefore(new Element('button', id), rail.querySelector('#pinkie-party-entry'));
  return {rail, load, native, order: () => rail.children.map((n) => n.id)};
}

const EXPECTED = ['toggle', 'moon', 'pinkie-party-entry', 'pinkie-roundtable-entry'];

test('party space mounted first: roundtable lands right after it', () => {
  const p = page();
  p.load('party'); p.load('roundtable'); p.native('moon');
  assert.deepEqual(p.order(), EXPECTED);
});

test('roundtable mounted first (busy machine): order is the same', () => {
  const p = page();
  p.load('roundtable'); p.load('party'); p.native('moon');
  assert.deepEqual(p.order(), EXPECTED);
});

test('进阶调节 already in the rail stays below both entries in either order', () => {
  for (const first of ['party', 'roundtable']) {
    const p = page();
    p.rail.append(new Element('button', 'pinkie-power-entry'));
    p.load(first); p.load(first === 'party' ? 'roundtable' : 'party'); p.native('moon');
    assert.deepEqual(p.order(), [...EXPECTED, 'pinkie-power-entry'], `${first} first`);
  }
});
