// 右侧工作栏入口顺序不随脚本挂载先后变化（cle-core C7 偶发红 / train#625 全场景红的根因）。
// 以前每个入口只认自己的几个锚点：谁先挂上、找不到锚点就 append 到尾巴，后挂的都插到它前面，
// 于是先挂的被挤到最后。CI 机器忙时出现过两种：
//   [折叠, 灵感圆桌, 进阶调节, 月亮, 激光笔, 网页, 派对空间]（runs 47974395630 / 48013985364 等，0.5–0.9%）
//   [折叠, 激光笔, 网页, 派对空间, 灵感圆桌, 进阶调节, 月亮]（train run 48025678431，0.65–0.89%）
// 现在都走 Pinkie.domWatch.placeInRail：一份固定顺序，插在第一个排在它后面的兄弟前。
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui/injections', name), 'utf8');
const SOURCES = {domWatch: read('laolao-dom-watch.js'), party: read('laolao-party-entry.js'), roundtable: read('laolao-roundtable-entry.js')};
const ORDER = ['pinkie-night-rail-entry', 'pinkie-laser-rail-entry', 'laolao-browser-workspace-entry', 'pinkie-party-entry', 'pinkie-roundtable-entry', 'pinkie-power-entry'];

class Element {
  constructor(tag, id = '') { this.tag = tag; this.id = id; this.children = []; this.parentElement = null; this.attributes = {}; }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parentElement = this; this.children.push(node); } }
  insertBefore(node, ref) {
    if (!ref) return this.append(node);
    node.remove(); node.parentElement = this; this.children.splice(this.children.indexOf(ref), 0, node);
    return node;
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

function page({withDomWatch = true} = {}) {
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
  const window = {setInterval: () => 0, clearInterval() {}};
  if (!withDomWatch) window.Pinkie = {domWatch: {poll: () => ({stop() {}})}};
  const ctx = vm.createContext({document, window, location: {href: 'http://127.0.0.1:18789/'}, URL, MutationObserver: class { observe() {} }});
  if (withDomWatch) vm.runInContext(SOURCES.domWatch, ctx);
  const load = (name) => vm.runInContext(SOURCES[name], ctx);
  // 月亮 / 激光笔 / 网页 / 进阶调节：laolao-sidebar / laser-pointer / link-viewer / power-settings 现在都这样挂
  const mount = (id) => window.Pinkie.domWatch.placeInRail(rail, new Element('button', id));
  return {rail, load, mount, order: () => rail.children.map((n) => n.id)};
}

function* permutations(items) {
  if (items.length <= 1) { yield items; return; }
  for (let i = 0; i < items.length; i += 1) {
    for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)])) yield [items[i], ...rest];
  }
}

test('every mount order of the six rail entries gives the same column', () => {
  let count = 0;
  for (const ids of permutations(ORDER)) {
    const p = page();
    for (const id of ids) p.mount(id);
    assert.deepEqual(p.order(), ['toggle', ...ORDER], `mount order ${ids.join(' > ')}`);
    count += 1;
  }
  assert.equal(count, 720);
});

test('moon mounted after roundtable alone (train#625 cold page) still lands on top', () => {
  const p = page();
  p.load('roundtable'); p.mount('pinkie-night-rail-entry'); p.mount('pinkie-power-entry'); p.load('party');
  p.mount('laolao-browser-workspace-entry'); p.mount('pinkie-laser-rail-entry');
  assert.deepEqual(p.order(), ['toggle', ...ORDER]);
});

test('real party / roundtable scripts use the shared order in both load orders', () => {
  for (const first of ['party', 'roundtable']) {
    const p = page();
    p.mount('pinkie-power-entry');
    p.load(first); p.load(first === 'party' ? 'roundtable' : 'party'); p.mount('pinkie-night-rail-entry');
    assert.deepEqual(p.order(), ['toggle', 'pinkie-night-rail-entry', 'pinkie-party-entry', 'pinkie-roundtable-entry', 'pinkie-power-entry'], `${first} first`);
  }
});

test('without domWatch.placeInRail the old anchors still keep party before roundtable', () => {
  for (const first of ['party', 'roundtable']) {
    const p = page({withDomWatch: false});
    p.load(first); p.load(first === 'party' ? 'roundtable' : 'party');
    assert.deepEqual(p.order(), ['toggle', 'pinkie-party-entry', 'pinkie-roundtable-entry'], `${first} first`);
  }
});
