// K8-4 总谱重做 · 后端契约（briefs/cle-core-1120/METRE-BOARD-SPEC.md 第五节）。
// 锁住两条：runtime.errors 只留基础设施错误（网关 / 存储 / 角色卡读取），不混业务态（声部工具出错、一轮出错）；
// 用量只认账本自己的累加，不再退回网关行，避免同一份数据两个来源对不上。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {registerMetreBoard} from '../services/mode-architecture/metre-board.mjs';

const PARENT = 'agent:metre:main-1';
const A = 'agent:project:pinkie-child:aaaa';

function journalPath(root, parent) {
  return path.join(root, createHash('sha256').update(parent).digest('hex').slice(0, 24) + '.json');
}

function setup(t, {metreRoleCatalog = () => null, familyRows} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-board-spec-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  let clock = 1_000_000;
  const lineageRecords = {
    [A]: {parentKey: PARENT, title: '页面骨架', mode: 'project', model: 'mm/glm-5', createdAt: clock, started: true, initiation: 'in_scope'},
  };
  const states = {[PARENT]: {cards: [], metreStarts: 1}, [A]: {}};
  const busy = new Set();
  const lineage = {
    lineage: () => lineageRecords,
    state: key => states[key] || {},
    familyRows: familyRows || (async () => new Map([[PARENT, {key: PARENT, totalTokens: 12000, contextTokens: 200000}],
      [A, {key: A, totalTokens: 900, inputTokens: 700, outputTokens: 200}]])),
    busy: key => busy.has(key),
    metreLimits: () => ({maxRunning: 8, requestCap: 24}),
    turns: new Map(),
    setPaused: () => ({ok: true}),
    access: {rpc: async name => name === 'pinkie.thread.pending' ? {requests: []} : {ok: true}},
  };
  const hooks = {}, methods = new Map();
  const api = {on: (name, fn) => (hooks[name] ??= []).push(fn), registerGatewayMethod: (name, fn) => methods.set(name, fn)};
  const board = registerMetreBoard(api, {root, lineage, metreRoleCatalog});
  board.now = () => clock;
  board.schedule = fn => { fn(); return null; };
  const fire = (name, event, ctx) => hooks[name].forEach(fn => fn(event, ctx));
  const rpc = async (name, params) => {
    let out;
    await methods.get(name)({params, respond: (ok, payload, error) => { out = ok ? payload : {ok: false, error}; }});
    return out;
  };
  return {root, board, fire, rpc, busy, states, tick: ms => { clock += ms; }};
}

test('工具出错是业务态：只在那个声部自己说，不进 runtime.errors', async t => {
  const {fire, rpc, busy} = setup(t);
  fire('before_agent_run', {}, {sessionKey: A}); busy.add(A);
  fire('after_tool_call', {toolName: 'write', params: {path: 'a.txt'}, error: 'disk full'}, {sessionKey: A});
  const view = await rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.deepEqual(view.runtime.errors, []);
});

test('一轮出错（agent_end）是业务态：不进 runtime.errors，声部自己的 error 字段说原因', async t => {
  const {fire, rpc, busy, states} = setup(t);
  fire('before_agent_run', {}, {sessionKey: A}); busy.add(A);
  busy.delete(A); states[A] = {phase: 'error', at: 2_000_000};
  fire('agent_end', {success: false, error: 'upstream 429 rate limit'}, {sessionKey: A});
  const view = await rpc('pinkie.metre.board', {sessionKey: PARENT});
  const a = view.sessions.find(s => s.key === A);
  assert.equal(a.status, 'failed');
  assert.match(a.error, /\S/);
  assert.deepEqual(view.runtime.errors, []);
});

test('网关会话列表读不到：runtime.errors 报基础设施错误，总谱其余部分照常给', async t => {
  const {rpc} = setup(t, {familyRows: async () => { throw new Error('gateway unavailable'); }});
  const view = await rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.equal(view.ok, true);
  assert.ok(view.runtime.errors.some(item => /网关/.test(item.text) && /gateway unavailable/.test(item.text)));
  assert.equal(view.sessions.length, 1);
});

test('角色卡读不到：runtime.errors 报基础设施错误，不是业务错误', async t => {
  const {rpc} = setup(t, {metreRoleCatalog: () => { throw new Error('catalog unavailable'); }});
  const view = await rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.equal(view.ok, true);
  assert.ok(view.runtime.errors.some(item => /角色卡/.test(item.text)));
  assert.equal(view.runtime.metreRoles, null);
});

test('账本文件损坏读不出来：runtime.errors 报基础设施错误（存储），总谱不崩', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'metre-board-spec-corrupt-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  fs.mkdirSync(root, {recursive: true});
  fs.writeFileSync(journalPath(root, PARENT), '{not json');
  const lineageRecords = {};
  const states = {[PARENT]: {cards: []}};
  const lineage = {
    lineage: () => lineageRecords, state: key => states[key] || {},
    familyRows: async () => new Map(), busy: () => false,
    metreLimits: () => ({maxRunning: 8, requestCap: 24}), turns: new Map(),
    setPaused: () => ({ok: true}), access: {rpc: async name => name === 'pinkie.thread.pending' ? {requests: []} : {ok: true}},
  };
  const hooks = {}, methods = new Map();
  const api = {on: (name, fn) => (hooks[name] ??= []).push(fn), registerGatewayMethod: (name, fn) => methods.set(name, fn)};
  registerMetreBoard(api, {root, lineage, metreRoleCatalog: () => null});
  const rpc = async (name, params) => {
    let out;
    await methods.get(name)({params, respond: (ok, payload, error) => { out = ok ? payload : {ok: false, error}; }});
    return out;
  };
  const view = await rpc('pinkie.metre.board', {sessionKey: PARENT});
  assert.equal(view.ok, true);
  assert.ok(view.runtime.errors.some(item => /账本/.test(item.text)));
});

test('同一份用量不再两处读：账本没记过用量时不退回网关行，避免对不上', async t => {
  const {fire, rpc, busy} = setup(t, {familyRows: async () => new Map([
    [A, {key: A, totalTokens: 900, inputTokens: 700, outputTokens: 200}],
  ])});
  fire('before_agent_run', {}, {sessionKey: A}); busy.add(A);
  const view = await rpc('pinkie.metre.board', {sessionKey: PARENT});
  const a = view.sessions.find(s => s.key === A);
  assert.deepEqual(a.usage, {input: 0, output: 0, total: 0});
});

test('账本记过用量：就用账本自己的累加，不混网关行的数', async t => {
  const {fire, rpc, busy} = setup(t);
  fire('before_agent_run', {}, {sessionKey: A}); busy.add(A);
  fire('llm_output', {usage: {input: 10, output: 5}}, {sessionKey: A});
  const view = await rpc('pinkie.metre.board', {sessionKey: PARENT});
  const a = view.sessions.find(s => s.key === A);
  assert.deepEqual(a.usage, {input: 10, output: 5, total: 15});
});

// K8-4 第三节 3.2：外部引擎声部的「停止」要走 pinkie.engines.stop({threadId})，所以总谱行得带 threadId；网关声部不带。
test('外部引擎声部行带 threadId，网关声部行不带', async t => {
  const E = 'agent:metre:pinkie-child:ext1';
  const ctx = setup(t);
  ctx.board.lineage.lineage = () => ({
    [A]: {parentKey: PARENT, title: '页面骨架', mode: 'project', model: 'mm/glm-5', createdAt: 1_000_000, started: true, initiation: 'in_scope'},
    [E]: {parentKey: PARENT, title: '外部活', kind: 'external', engine: 'codex', engineName: 'Codex', threadId: 'thr-42', createdAt: 1_000_000, started: true, initiation: 'in_scope'},
  });
  const view = await ctx.rpc('pinkie.metre.board', {sessionKey: PARENT});
  const ext = view.sessions.find(s => s.key === E), own = view.sessions.find(s => s.key === A);
  assert.equal(ext.external, true);
  assert.equal(ext.threadId, 'thr-42');
  assert.ok(!('threadId' in own), '网关声部不该带 threadId');
});
