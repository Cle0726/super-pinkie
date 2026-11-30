// K8-1 P209 第二段：总谱「等你」卡片（laolao-metre-board-data.js 的 pendingNode）显示来源和过期，「去回答」跳到待办所在的会话。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

class Node {
  constructor(tag, cls = '', html = '') { this.tag = tag; this.className = cls; this.html = html; this.children = []; this.dataset = {}; this.listeners = {}; this.textContent = ''; }
  append(...nodes) { this.children.push(...nodes); }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  all() { return [this, ...this.children.flatMap(c => c.all())]; }
}

function render(pending, now = 2_000_000) {
  const src = fs.readFileSync(new URL('../ui/injections/laolao-metre-board-data.js', import.meta.url), 'utf8');
  const code = src.slice(src.indexOf('  function pendingNode'), src.indexOf('  function timelineNode'));
  const jumps = [];
  const context = {h: (tag, cls, html) => { const n = new Node(tag, cls, html ?? ''); if (html !== undefined) n.textContent = html; return n; },
    esc: x => x, empty: text => new Node('div', 'empty', text), clock: () => '09:00', span: ms => Math.round(ms / 60_000) + ' 分钟',
    Date: {now: () => now}, window: {__laolaoSidebar: {navigateSession: key => jumps.push(key)}}};
  const wrap = vm.runInNewContext(code + '\npendingNode(PENDING)', Object.assign(context, {PENDING: pending}));
  return {wrap, jumps, cues: wrap.children};
}

const own = {id: 'a', kind: 'ask_user', sessionKey: 'agent:metre:p', title: 'Metre', text: '问一句', askedAt: 1, fromChild: false};
const child = {id: 'b', kind: 'confirm', sessionKey: 'agent:learning:kid', title: '资料摘要', text: '想执行：ls', askedAt: 2, fromChild: true, expiresAt: 2_000_000 + 5 * 60_000};

test('子会话上浮的待办标「来自子会话」，父会话自己的不标', () => {
  const {cues} = render([own, child]);
  assert.equal(cues.length, 2);
  assert.ok(!cues[0].html.includes('来自子会话'));
  assert.ok(cues[1].html.includes('来自子会话'));
  assert.ok(cues[1].html.includes('资料摘要'));
});

test('带过期时间的待办显示还剩多久；没有的不显示', () => {
  const {cues} = render([own, child]);
  assert.ok(!/过期/.test(cues[0].html));
  assert.match(cues[1].html, /5 分钟后过期/);
});

test('去回答跳到待办所在的会话（子会话的跳子会话）', async () => {
  const {wrap, jumps} = render([own, child]);
  const buttons = wrap.all().filter(n => n.tag === 'button' && n.textContent === '去回答');
  assert.equal(buttons.length, 2);
  await buttons[1].listeners.click();
  await buttons[0].listeners.click();
  assert.deepEqual(jumps, ['agent:learning:kid', 'agent:metre:p']);
});
