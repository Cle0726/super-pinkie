import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

class Element {
  constructor(tag, cls = '', html = '') {
    this.tag = tag; this.className = cls; this.children = []; this.dataset = {}; this.listeners = {}; this.parent = null;
    this.textContent = html; if (tag === 'li' && html.includes('<span')) this.append(new Element('span', '', '原记忆'));
  }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  setAttribute(key, value) { this[key] = value; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  querySelector(selector) { return this.children.find(n => n.tag === selector) || null; }
  replaceWith(next) { const siblings = this.parent.children; siblings[siblings.indexOf(this)] = next; next.parent = this.parent; }
  focus() {}
  remove() { const siblings = this.parent.children; siblings.splice(siblings.indexOf(this), 1); }
  async fire(type, values = {}) { return this.listeners[type]?.({currentTarget: this, stopPropagation() {}, ...values}); }
}

async function setup(outcome, pinned = false) {
  const src = fs.readFileSync(new URL('../ui/injections/laolao-metre-board-data.js', import.meta.url), 'utf8');
  const code = src.slice(src.indexOf('  async function memoryNode(key)'), src.indexOf('  async function fillMemory(key)'));
  const calls = []; let refreshes = 0;
  const context = {h: (tag, cls, html) => new Element(tag, cls, html), esc: x => x, memoryQuery: '', RULE_FILES: [],
    MEMORY_CATS: {overview: '概况'}, MEMORY_FULL: {overview: '项目概况'}, rulesNode: () => new Element('div'),
    empty: () => new Element('div'), fillMemory: () => { refreshes++; },
    rpc: async (method, params) => {
      calls.push(params); if (method === 'pinkie.fs.stat') return {};
      if (params.action === 'stats') return {ok: true, folder: '/demo', byCategory: {}};
      if (params.action === 'list') return {ok: true, items: [{id: 'a', category: 'overview', text: '原记忆', pinned}]};
      if (typeof outcome === 'function') return outcome(params);
      if (outcome === 'reject') throw new Error('offline');
      if (outcome === 'timeout') throw new Error('timeout');
      return outcome === 'false' ? {ok: false} : {ok: true};
    }};
  const node = await vm.runInNewContext(code + '\nmemoryNode("agent:metre:x")', context);
  const side = node.children[1], li = side.children[1].children[0], acts = li.children.at(-1);
  return {side, li, acts, calls, refreshes: () => refreshes};
}

for (const action of ['pin', 'unpin', 'edit', 'delete']) for (const outcome of ['reject', 'false', 'timeout', 'success']) {
  test(`${action} ${outcome}: 失败提示且不刷新，成功才刷新`, async () => {
    const s = await setup(outcome, action === 'unpin');
    const button = s.acts.children[action === 'pin' || action === 'unpin' ? 0 : action === 'edit' ? 1 : 2];
    if (action === 'edit') { await button.fire('click'); const input = s.li.querySelector('input'); input.value = '新记忆'; await input.fire('keydown', {key: 'Enter'}); }
    else if (action === 'delete') { await button.fire('click'); assert.equal(s.calls.filter(c => c.action === 'delete').length, 0); await button.fire('click'); }
    else await button.fire('click');
    assert.equal(s.calls.at(-1).action, action === 'unpin' ? 'pin' : action);
    if (outcome === 'success') { assert.equal(s.refreshes(), 1); assert.ok(!s.side.children.some(n => n.role === 'alert')); }
    else {
      assert.equal(s.refreshes(), 0);
      const notice = s.side.children.find(n => n.role === 'alert');
      assert.ok(notice, '应在记忆区提示失败');
      assert.match(notice.textContent, /没.+再试一次/);
      assert.equal(s.li.querySelector('span').textContent, '原记忆');
      if (action === 'delete') assert.equal(button.textContent, '删除');
      if (action === 'pin' || action === 'unpin') assert.equal(button.textContent, action === 'pin' ? '钉住' : '取消钉住');
    }
  });
}

test('失败后重试：旧提示消失，成功时刷新', async () => {
  let attempts = 0;
  const s = await setup(() => ++attempts < 2 ? {ok: false} : {ok: true});
  const button = s.acts.children[0];
  await button.fire('click');
  assert.equal(s.side.children.filter(n => n.role === 'alert').length, 1);
  await button.fire('click');
  assert.equal(s.side.children.filter(n => n.role === 'alert').length, 0);
  assert.equal(s.refreshes(), 1);
});
