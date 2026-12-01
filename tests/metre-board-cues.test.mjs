// K8-1 P209 第二段：总谱「等你」（board.pending）改读线程待办 pinkie.thread.pending，不再读账本里自己记的 ask_user。
// 这里的网关 rpc 桩背后是真的 createPendingRequestStore / 子会话投影：待办怎么进、怎么过期 / 取消，总谱就怎么显示。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerMetreBoard} from '../services/mode-architecture/metre-board.mjs';
import {createPendingRequestStore} from '../services/mode-architecture/pending-requests.mjs';

const PARENT = 'agent:metre:main-1';
const A = 'agent:project:pinkie-child:aaaa';
const B = 'agent:learning:pinkie-child:bbbb';

function setup(t, {failFor = new Set()} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-board-cues-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  let clock = 1_000_000;
  const store = createPendingRequestStore({now: () => clock});
  const calls = [];
  const lineageRecords = {
    [A]: {parentKey: PARENT, title: '页面骨架', mode: 'project', model: 'mm/glm-5', createdAt: clock, started: true, initiation: 'in_scope'},
    [B]: {parentKey: PARENT, title: '资料摘要', mode: 'learning', model: 'mm/kimi-k3', createdAt: clock, started: true, initiation: 'in_scope'},
  };
  const states = {[PARENT]: {cards: []}, [A]: {}, [B]: {}};
  const lineage = {
    lineage: () => lineageRecords,
    state: key => states[key] || {},
    familyRows: async () => new Map([[PARENT, {key: PARENT, totalTokens: 100}]]),
    busy: () => false,
    metreLimits: () => ({maxRunning: 8, requestCap: 24}),
    turns: new Map(),
    access: {rpc: async (name, params) => {
      calls.push({name, params});
      if (name !== 'pinkie.thread.pending') return {ok: true};
      if (failFor.has(params.threadId)) throw new Error('approval state is unavailable');
      return {requests: store.listPending(params.threadId)};
    }},
  };
  const hooks = {}, methods = new Map();
  const api = {on: (name, fn) => (hooks[name] ??= []).push(fn), registerGatewayMethod: (name, fn) => methods.set(name, fn)};
  const board = registerMetreBoard(api, {root, lineage});
  board.now = () => clock;
  board.schedule = fn => { fn(); return null; };
  const fire = (name, event, ctx) => hooks[name].forEach(fn => fn(event, ctx));
  const rpc = async (name, params) => {
    let out;
    await methods.get(name)({params, respond: (ok, payload, error) => { out = ok ? payload : {ok: false, error}; }});
    return out;
  };
  return {store, calls, states, fire, rpc, tick: ms => { clock += ms; }, now: () => clock};
}

const ask = (s, id, threadId, question) => s.store.registerPending({id, threadId, source: 'user_question', at: s.now(), payload: {question, options: []}});

test('「等你」读的是 pinkie.thread.pending：父会话和每个子会话各问一次', async t => {
  const s = setup(t);
  await s.rpc('pinkie.metre.board', {sessionKey: PARENT});
  const asked = s.calls.filter(c => c.name === 'pinkie.thread.pending').map(c => c.params.threadId).sort();
  assert.deepEqual(asked, [A, B, PARENT].sort());
});

test('子会话的提问上浮：带「来自子会话」标记、子会话标题，去回答跳到子会话', async t => {
  const s = setup(t);
  ask(s, 'q1', B, 'Baton 要不要中文名？');
  const view = await s.rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.equal(view.pending.length, 1);
  const item = view.pending[0];
  assert.equal(item.kind, 'ask_user');
  assert.equal(item.sessionKey, B);
  assert.equal(item.title, '资料摘要');
  assert.equal(item.fromChild, true);
  assert.equal(item.text, 'Baton 要不要中文名？');
  assert.match(view.overview.state, /等你/);
});

test('父会话自己的命令审批：算「等你确认」，不带来自子会话', async t => {
  const s = setup(t);
  s.store.registerPending({id: 'x1', threadId: PARENT, source: 'exec_approval', at: s.now(), payload: {sessionKey: PARENT, command: 'rm -rf build'}});
  const view = await s.rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.equal(view.pending.length, 1);
  assert.equal(view.pending[0].kind, 'confirm');
  assert.equal(view.pending[0].fromChild, false);
  assert.match(view.pending[0].text, /rm -rf build/);
});

test('会话管理确认卡片（session_action_approval）也算等你确认', async t => {
  const s = setup(t);
  s.store.registerPending({id: 'm1', threadId: A, source: 'session_action_approval', at: s.now(), payload: {kind: 'manage', actionName: '删除', targetTitle: '旧草稿', state: 'pending'}});
  const view = await s.rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.equal(view.pending[0].kind, 'confirm');
  assert.match(view.pending[0].text, /删除.*旧草稿/);
});

test('过期 / 取消 / 已答的待办不再出现；带过期时间的待办把 expiresAt 交给界面', async t => {
  const s = setup(t);
  ask(s, 'q1', A, '要不要继续？');
  s.store.registerPending({id: 'x1', threadId: B, source: 'exec_approval', at: s.now(), expiresAt: s.now() + 60_000, payload: {command: 'ls'}});
  s.store.registerPending({id: 'x2', threadId: B, source: 'exec_approval', at: s.now(), payload: {command: 'pwd'}});
  let view = await s.rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.equal(view.pending.length, 3);
  assert.equal(view.pending.find(item => item.id === 'x1').expiresAt, 1_060_000);
  s.store.cancel('q1');
  s.store.resolve('x2', {resolution: 'allow-once'});
  s.tick(61_000);
  view = await s.rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.deepEqual(view.pending, []);
});

test('反例：账本自己记的 ask_user 不再算数——线程待办里没有，总谱就不显示', async t => {
  const s = setup(t);
  s.fire('after_tool_call', {toolName: 'ask_user', toolCallId: 'q1', params: {question: '旧读法的提问'}}, {sessionKey: B});
  const view = await s.rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.deepEqual(view.pending, []);
});

test('Metre 自己提的提案卡片仍然算等你确认（不在线程待办里），和线程待办按时间混排', async t => {
  const s = setup(t);
  ask(s, 'q1', B, '先问这个');
  s.tick(5_000);
  s.states[PARENT].cards.push({kind: 'proposal', id: 'p1', state: 'pending', title: '补说明', prompt: '写 README', createdAt: s.now(), expiresAt: Infinity});
  const view = await s.rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.deepEqual(view.pending.map(item => item.id), ['p1', 'q1']);
});

test('某个线程待办读不出来：别的照常显示，runtime.errors 记一条「等你」读取失败', async t => {
  const s = setup(t, {failFor: new Set([A])});
  ask(s, 'q1', B, '还能问到');
  const view = await s.rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.deepEqual(view.pending.map(item => item.id), ['q1']);
  assert.equal(view.runtime.errors.length, 1);
  assert.match(view.runtime.errors[0].text, /等你.*读取失败/);
});
