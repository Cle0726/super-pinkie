const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui/injections', name), 'utf8');

test('模型和上下文初次显示只读一次，只共享本会话，重连、切换、强刷都不沿用', async () => {
  let now = 1000;
  const window = new EventTarget();
  vm.runInNewContext(read('laolao-session-display.js'), {window, Date: {now: () => now}});
  const displayList = window.Pinkie.sessionDisplay;
  const a = 'agent:learning:dashboard:a', b = 'agent:learning:dashboard:b';
  let calls = 0;
  const rpc = async (method, params, ms) => {
    assert.equal(method, 'sessions.list');
    assert.equal(params.agentId, 'learning');
    assert.equal(params.limit, 1000);
    assert.equal(ms, 15000);
    return {sessions: [{key: a}, {key: b}], defaults: {seq: ++calls}};
  };
  const initial = displayList(rpc, a, 'picker');
  const meter = displayList(rpc, a, 'context');
  assert.equal(initial, meter);
  assert.equal((await meter).sessions.length, 1);
  assert.equal((await initial).sessions[0].key, a);
  assert.equal(calls, 1);
  assert.equal((await displayList(rpc, a, 'context')).defaults.seq, 2);
  assert.equal((await displayList(rpc, b, 'picker')).defaults.seq, 3);
  assert.equal((await displayList(rpc, b, 'picker')).defaults.seq, 4);
  now += 251;
  assert.equal((await displayList(rpc, b, 'context')).defaults.seq, 5);
  window.dispatchEvent(new Event('pinkie:sidebar-gateway-lost'));
  assert.equal((await displayList(rpc, b, 'picker')).defaults.seq, 6);
  window.dispatchEvent(new Event('laolao:sessions-changed'));
  assert.equal((await displayList(rpc, b, 'context')).defaults.seq, 7);
  assert.equal((await displayList(rpc.bind(null), b, 'picker')).defaults.seq, 8);
});

test('失败的展示请求可以立即重试', async () => {
  const window = {};
  vm.runInNewContext(read('laolao-session-display.js'), {window});
  let calls = 0;
  const rpc = async () => { if (++calls === 1) throw Error('offline'); return {sessions: []}; };
  const displayList = window.Pinkie.sessionDisplay;
  await assert.rejects(displayList(rpc, 'agent:main:main', 'context'), /offline/);
  await displayList(rpc, 'agent:main:main', 'picker');
  assert.equal(calls, 2);
});
