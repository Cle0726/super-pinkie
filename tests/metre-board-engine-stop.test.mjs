// K8-4 第三节 3.2 / 第六节第 2 条：总谱声部行的「停止」。
// 外部引擎声部不吃 chat.abort（engines-dispatch.mjs 注释），要走 pinkie.engines.stop {threadId}；网关声部仍走 chat.abort。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

class Node {
  constructor(tag, cls = '') {
    this.tag = tag; this.className = cls; this.children = []; this.dataset = {}; this.listeners = {}; this.disabled = false;
    this.style = {setProperty() {}}; this.classList = {add() {}}; this.textContent = '';
  }
  set innerHTML(html) { this.html = html; }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute() {}
  addEventListener(type, fn) { this.listeners[type] = fn; }
  all() { return [this, ...this.children.flatMap(c => c.all())]; }
}

async function stopButton(session) {
  const src = fs.readFileSync(new URL('../ui/injections/laolao-metre-board-data.js', import.meta.url), 'utf8');
  const code = src.slice(src.indexOf('  function sessionsNode'), src.indexOf('  function messageBox'));
  const calls = []; let refreshes = 0;
  const context = {
    h: (tag, cls, text) => { const n = new Node(tag, cls); if (text !== undefined && !String(text).includes('<')) n.textContent = text; return n; },
    esc: x => x, span: () => '1m', tokens: () => '0', empty: () => new Node('div'), prevGeo: null, prevNow: null, QUIET_MS: 90_000,
    messageBox: () => {}, refreshSoon: () => { refreshes++; },
    rpc: async (method, params, timeout) => { calls.push({method, params: JSON.parse(JSON.stringify(params)), timeout}); return {ok: true}; },
  };
  const tree = vm.runInNewContext(code + '\nsessionsNode(SESSIONS, 1_000_000)', Object.assign(context, {SESSIONS: [session]}));
  const button = tree.all().find(n => n.tag === 'button' && n.textContent === '停止');
  return {button, calls, refreshes: () => refreshes, press: async () => { const ev = {currentTarget: button}; await button.listeners.click(ev); }};
}

const base = {title: '活', state: 'run', status: 'running', statusText: '在奏', startedAt: 900_000, lastActiveAt: 999_000, spans: [{from: 900_000, to: 1_000_000, kind: 'run'}], usage: {}, modeName: '', model: ''};

test('外部引擎声部点「停止」：走 pinkie.engines.stop，参数带 threadId，不调 chat.abort', async () => {
  const s = await stopButton({...base, key: 'agent:metre:pinkie-child:ext1', external: true, engine: 'codex', threadId: 'thr-42'});
  assert.ok(s.button, '在跑的声部要有「停止」');
  await s.press();
  assert.deepEqual(s.calls.map(c => c.method), ['pinkie.engines.stop']);
  assert.deepEqual(s.calls[0].params, {threadId: 'thr-42'});
  assert.equal(s.button.disabled, true);
  assert.equal(s.refreshes(), 1);
});

test('反例：网关声部点「停止」仍走 chat.abort，不碰引擎接口', async () => {
  const s = await stopButton({...base, key: 'agent:project:pinkie-child:aaaa'});
  await s.press();
  assert.deepEqual(s.calls.map(c => c.method), ['chat.abort']);
  assert.deepEqual(s.calls[0].params, {sessionKey: 'agent:project:pinkie-child:aaaa', preserveSideRuns: false});
});

test('外部声部没有 threadId（交出去还没返回）时不乱发请求', async () => {
  const s = await stopButton({...base, key: 'agent:metre:pinkie-child:ext2', external: true, engine: 'codex'});
  await s.press();
  assert.deepEqual(s.calls, []);
  assert.equal(s.refreshes(), 1);
});
