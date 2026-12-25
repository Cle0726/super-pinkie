'use strict';
// 碧琪首页问候：登录了官方服务用现写的句子，其余时候用普通句子；没有固定的节日套话。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ui/injections/laolao-startup-home.js'), 'utf8');
function data() {
  const window = {__laolaoStartupHome: true};
  vm.runInNewContext(source, {window, document: {}, Object, Map, Math, Date, URL});
  return window.PinkieStartupHomeData;
}

test('fallback greetings: the ordinary table, one steady line per mode and hour, no canned festival lines', () => {
  const {lines, greeting, festivalLines} = data();
  assert.equal(festivalLines, undefined);
  assert.doesNotMatch(source, /今天是\{f\}|festival/i);
  const date = new Date(2026, 10, 18, 9, 0);
  for (const mode of Object.keys(lines)) {
    const cache = new Map();
    assert.equal(greeting(mode, date, () => 0, cache), lines[mode].morning[0]);
    assert.equal(greeting(mode, date, () => 0.99, cache), lines[mode].morning[0]);
    assert.equal(greeting(mode, date, () => 1, new Map()), lines[mode].morning.at(-1));
  }
});

function liveEnv({stored = null, reply}) {
  const start = source.indexOf("  const LIVE_KEY = "), end = source.indexOf('  const when = at =>', start);
  const store = new Map(stored === null ? [] : [['laolao:startup-home-live', stored]]);
  const timers = [], calls = [];
  const localStorage = {getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key)};
  const liveLine = vm.runInNewContext(`(() => {${source.slice(start, end)}; return liveLine;})()`, {
    localStorage, Map, Array, Math, setTimeout: work => timers.push(work), clock: () => new Date(2026, 11, 24, 19, 0), dayOf: () => '2026-12-24',
    timeBucket: () => 'evening', random: () => 0, schedule() {}, when: () => '今天', recent: new Map([['chat', [{title: '写周报', at: 1}]]]),
    window: {__laolaoSidebar: {gwRequest: (method, params) => { calls.push([method, params]); return reply(); }}},
  });
  return {liveLine, store, timers, calls};
}

test('home line: a written line shows once it comes back, asked once with the recent work', async () => {
  const env = liveEnv({stored: '昨天那句', reply: async () => ({lines: ['昨天那句', '周报那页还开着，喝口热的再写']})});
  assert.equal(env.liveLine('chat', true), null, '上次写成过：先空着等');
  assert.equal(env.liveLine('chat', false), null);
  await new Promise(setImmediate);
  assert.equal(env.liveLine('chat', false), '周报那页还开着，喝口热的再写', '不连着出同一句');
  assert.equal(env.calls.length, 1);
  assert.equal(env.calls[0][0], 'pinkie.home.lines');
  assert.deepEqual(JSON.parse(JSON.stringify(env.calls[0][1])), {mode: 'chat', date: '2026-12-24', hour: 19, recent: [{title: '写周报', when: '今天'}]});
});

test('home line: never swapped in front of the user, used at the next opening; no wait without a written line', async () => {
  const late = liveEnv({reply: async () => ({lines: ['新的一句']})});
  assert.equal(late.liveLine('chat', true), '', '从没写成过：马上出普通句子');
  await new Promise(setImmediate);
  assert.equal(late.liveLine('chat', false), '');
  assert.equal(late.liveLine('chat', true), '新的一句');
  const gone = liveEnv({stored: '旧句', reply: async () => ({lines: []})});
  assert.equal(gone.liveLine('chat', true), null);
  await new Promise(setImmediate);
  assert.equal(gone.liveLine('chat', false), '');
  assert.equal(gone.store.size, 0, '退出登录后下次不再等');
  const slow = liveEnv({stored: '旧句', reply: () => new Promise(() => {})});
  assert.equal(slow.liveLine('chat', true), null);
  slow.timers[0]();
  assert.equal(slow.liveLine('chat', false), '', '等满 6 秒就用普通句子');
  assert.equal(slow.liveLine('metre', true), '');
});

test('home fallback keeps the Metre strategy on the actual new session and rejects a failed write', async () => {
  const start = source.indexOf('  async function carrySettings(');
  const end = source.indexOf('\n  const leave =', start);
  const from = 'agent:metre:old', to = 'agent:metre:new';
  const calls = [];
  let acknowledge = 'solo';
  const carry = vm.runInNewContext('(' + source.slice(start, end).trim() + ')', {
    agentFor: mode => mode, localStorage: {getItem: () => null},
    window: {__laolaoSidebar: {gwRequest: async (method, params) => {
      calls.push([method, {...params}]);
      if (method === 'sessions.list') return {sessions: []};
      if (method === 'pinkie.session.prefs.get') return {ok: true, dispatch: 'solo'};
      return {ok: true, dispatch: acknowledge};
    }}},
  });
  await carry(from, to, 'metre');
  assert.deepEqual(calls.slice(1), [
    ['pinkie.session.prefs.get', {key: from}], ['pinkie.session.prefs.set', {key: to, dispatch: 'solo'}],
  ]);
  acknowledge = 'dispatch';
  await assert.rejects(carry(from, to, 'metre'), /没能保存 Baton \/ Virtuoso/);
});
