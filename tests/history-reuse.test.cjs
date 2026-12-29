// 长会话卡顿的复发锁：空闲时的定时对账，记录没变就不能再把整段历史重拉一遍；
// 记录一变、换了连接、或隔得太久，必须照常整段重拉。
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui/injections', name), 'utf8');

function load() {
  let now = 1_000_000;
  const window = {Pinkie: {}};
  vm.runInNewContext(read('laolao-history-reuse.js'), {window, Date: {now: () => now}});
  const pane = {state: {}};
  const server = {total: 600, text: 'done'};
  const calls = {probe: 0, scan: 0};
  const run = (client = 'c1') => window.Pinkie.historyReuse.read({
    pane,
    sessionKey: 'agent:main:main',
    client,
    request: async (method, params) => {
      assert.equal(method, 'chat.history');
      assert.equal(params.limit, 8);
      assert.equal(params.offset, 0);
      calls.probe += 1;
      if (server.fail) throw new Error('probe failed');
      return {sessionId: 's', totalMessages: server.total, messages: [{role: 'assistant', content: server.text}]};
    },
    params: (sessionKey, offset) => ({sessionKey, offset, limit: 128}),
    scan: async () => {
      calls.scan += 1;
      return {messages: [{role: 'assistant', content: server.text}], totalMessages: server.total};
    },
    live: () => true,
  });
  return {run, server, calls, later: (ms) => { now += ms; }};
}

test('unchanged tail reuses the last full scan, as a copy', async () => {
  const {run, calls} = load();
  const first = await run();
  first.messages.push({role: 'user'});
  const second = await run();
  assert.equal(calls.scan, 1);
  assert.equal(calls.probe, 2);
  assert.equal(second.messages.length, 1);
});

test('a changed tail, a new connection or an old scan is read again in full', async () => {
  const {run, server, calls, later} = load();
  await run();
  server.total += 1;
  await run();
  assert.equal(calls.scan, 2);
  server.text = 'edited in place';
  assert.equal((await run()).messages[0].content, 'edited in place');
  assert.equal(calls.scan, 3);
  await run('c2');
  assert.equal(calls.scan, 4);
  later(60_000);
  await run('c2');
  assert.equal(calls.scan, 5);
});

test('a server that does not report the total is never reused', async () => {
  const {run, server, calls} = load();
  server.total = undefined;
  await run();
  await run();
  assert.equal(calls.scan, 2);
});

test('only the periodic checks ask for reuse, and the module loads before them', () => {
  const resume = read('laolao-resume.js');
  assert.match(resume, /fetchRecentHistory\(pane, key, gatewayClient\(\), true\)/);
  assert.match(resume, /fetchRecentHistory\(pane, sessionKey, client, reason === "idle-tail-check"\)/);
  const head = read('laolao-head.fragment.html');
  assert.ok(head.indexOf('laolao-history-reuse.js') > 0);
  assert.ok(head.indexOf('laolao-history-reuse.js') < head.indexOf('laolao-resume.js'));
});

test('looking a bubble up in the narrowed list answers exactly like the whole history', () => {
  const window = {Pinkie: {}};
  vm.runInNewContext(read('laolao-history-reuse.js'), {window, queueMicrotask, Date});
  const source = read('laolao-message-actions.js');
  const body = /function historyItem\(messageId, history\) \{[\s\S]*?\n  \}\n/.exec(source)[0];
  const historyItem = vm.runInNewContext(`(${body.replace(/^function historyItem/, 'function')})`);
  const retried = (id) => ({role: 'user', timestamp: 9, __openclaw: {id, idempotencyKey: 'send-1'}});
  const history = [
    retried('a1'), retried('a2'),
    {role: 'assistant', timestamp: 12, __openclaw: {id: 'b'}},
    {id: 'c', messageId: 'd'}, {messageId: 'e'},
    {role: 'user', timestamp: 20}, {role: 'user', timestamp: 20},
    {timestamp: 30}, {role: 'assistant'},
  ];
  const ids = ['msg:user:9:0', 'msg:assistant:12:3', 'msg:c', 'msg:d', 'msg:e', 'msg:user:20:0',
    'msg:unknown:30:1', 'msg:user:9:x', 'msg:missing', ''];
  for (const id of ids) {
    assert.equal(historyItem(id, window.Pinkie.historyReuse.narrow(history, id)), historyItem(id, history), id);
  }
  assert.match(source, /narrow\(history, id\) \?\? history/);
});

test('a session replaced while the tail is in flight gets nothing, and a window reset is not kept', async () => {
  const window = {Pinkie: {}};
  vm.runInNewContext(read('laolao-history-reuse.js'), {window, Date});
  const pane = {state: {currentSessionId: 'one'}};
  let scans = 0;
  let during = () => {};
  const run = (windowReset = false) => window.Pinkie.historyReuse.read({
    pane, sessionKey: 'k', client: 'c', live: () => true,
    params: () => ({}),
    request: async () => { during(); return {totalMessages: 3, messages: []}; },
    scan: async () => { scans += 1; return {messages: [], windowReset}; },
  });
  await run(true);
  await run();
  assert.equal(scans, 2);
  during = () => { pane.state.currentSessionId = 'two'; };
  assert.equal(await run(), null);
  assert.equal(scans, 2);
});

test('a failed probe still runs the regular scan', async () => {
  const {run, calls, server} = load();
  server.fail = true;
  await run();
  assert.equal(calls.scan, 1);
});

test('a direct id colliding with a timestamp keeps both candidates in order', () => {
  const window = {};
  vm.runInNewContext(read('laolao-history-reuse.js'), {window, queueMicrotask});
  const items = [{role:'user', timestamp:42}, {id:'user:42:0'}];
  assert.deepEqual([...window.Pinkie.historyReuse.narrow(items, 'msg:user:42:0')], items);
});
