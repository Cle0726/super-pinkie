import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRooms, createRoomTool, isMainChat, isRoom, oneLine} from '../services/mode-architecture/phone-rooms.mjs';
import {registerPhoneWork} from '../services/mode-architecture/phone-work.mjs';

const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-rooms-')); t.after(() => fs.rmSync(dir, {recursive: true, force: true})); return dir; };
const OLD = 'agent:main:pinkie-phone-11111111-2222-3333-4444-555555555555';

// 内核那边的会话名单，只模拟用到的几个方法。
function kernel(clock = () => 0) {
  const sessions = new Map(), sent = [], named = [];
  const used = (label, key) => [...sessions.values()].some(row => row.label === label && row.key !== key);
  const rpc = async (method, p) => {
    if (method === 'sessions.list') return {sessions: [...sessions.values()].filter(row => Boolean(row.archived) === (p.archived === true))};
    if (method === 'sessions.create') { if (p.label && used(p.label)) throw new Error('label already in use: x'); sessions.set(p.key, {key: p.key, label: p.label, updatedAt: clock()}); return {key: p.key}; }
    if (method === 'sessions.patch') { if (p.label && used(p.label, p.key)) throw new Error('label already in use: x'); Object.assign(sessions.get(p.key), p.label ? {label: p.label} : {}, 'archived' in p ? {archived: p.archived} : {}); return {}; }
    if (method === 'pinkie.session.rename') { if (used(p.title, p.key)) throw new Error('label already in use: x'); Object.assign(sessions.get(p.key), {label: p.title}); named.push(p.title); return {}; }
    if (method === 'chat.send') { sent.push(p); return {}; }
    return [];
  };
  return {sessions, sent, named, rpc};
}
function rig(t) {
  let at = 1_000_000; const k = kernel(() => at), asks = [], file = path.join(temp(t), 'rooms.json');
  const make = () => createRooms({file, rpc: (...args) => k.rpc(...args), waiting: async () => asks, now: () => at});
  return {...k, k, asks, file, make, rooms: make(), skip: ms => { at += ms; }};
}

test('fresh phone rooms leave the label unset until the conversation has a topic', async t => {
  const r = rig(t);
  const first = await r.rooms.create({autoTitle: true});
  const second = await r.rooms.create({autoTitle: true});
  assert.notEqual(first.room.key, second.room.key);
  assert.equal(first.room.title, '新对话');
  assert.equal(r.sessions.get(first.room.key).label, undefined);
  assert.deepEqual(r.named, []);
  r.sessions.get(first.room.key).label = '旅行计划';
  assert.equal((await r.make().list()).rooms.find(item => item.key === first.room.key).title, '旅行计划');
  await r.rooms.change({key: first.room.key, action: 'rename', title: '港赛'});
  assert.deepEqual(r.named, ['港赛']);
  await assert.rejects(r.rooms.create({autoTitle: 'true'}), /起个名字/);
});

test('rooms: one per name even when asked twice at once; a name used by another chat is explained', async t => {
  const r = rig(t), [one, two] = await Promise.all([r.rooms.create({title: ' 港赛 ', about: '比赛投稿'}), r.rooms.create({title: '港赛'})]);
  assert.deepEqual([one.existed, two.existed, one.room.key === two.room.key, r.sessions.size], [false, true, true, 1]);
  assert.ok(isRoom(one.room.key)); assert.equal(one.room.title, '港赛');
  r.sessions.set('agent:main:dashboard:1', {key: 'agent:main:dashboard:1', label: '作业'});
  await assert.rejects(r.rooms.create({title: '作业'}), /已经有别的对话在用/);
  await assert.rejects(r.rooms.create({title: ''}), /起个名字/); await assert.rejects(r.rooms.create({title: '长'.repeat(25)}), /最多 24/);
  assert.deepEqual((await r.rooms.list()).rooms.map(room => room.title), ['港赛'], '电脑上的对话不混进来');
});

test('rooms: chats opened before this existed are listed; one deleted elsewhere disappears', async t => {
  const r = rig(t); r.sessions.set(OLD, {key: OLD, label: '选题', updatedAt: 5}); r.sessions.set('agent:main:pinkie-phone', {key: 'agent:main:pinkie-phone', label: 'x'});
  const {room} = await r.rooms.create({title: '新的'});
  assert.deepEqual((await r.rooms.list()).rooms.map(item => item.title), ['新的', '选题']);
  r.sessions.delete(room.key); r.skip(61_000);
  assert.deepEqual((await r.rooms.list()).rooms.map(item => item.title), ['选题']);
});

test('rooms: working, waiting, failed and unread follow the runs, and survive a restart', async t => {
  const r = rig(t), {room: {key}} = await r.rooms.create({title: '港赛'}), now = async () => (await r.rooms.list()).rooms[0];
  r.rooms.began(key, 'a'); assert.equal((await now()).state, 'working');
  r.asks.push(key); assert.equal((await now()).state, 'waiting'); r.asks.length = 0;
  r.rooms.began(key, 'b'); r.rooms.ended(key, {success: true, lastAssistantMessage: '旧的'}, 'a'); assert.equal((await now()).state, 'working', '旧的一轮后到');
  r.rooms.ended(key, {success: true, messages: [{role: 'assistant', content: [{type: 'text', text: '## 结果\n- **10 页版**已发出，见[邮件](https://a.b)'}]}]}, 'b');
  assert.deepEqual([(await now()).state, (await now()).unread, (await now()).last], ['idle', true, '结果 10 页版已发出，见邮件']);
  assert.equal((await r.make().list()).rooms[0].last, '结果 10 页版已发出，见邮件');
  await r.rooms.change({key, action: 'read'}); assert.equal((await now()).unread, false);
  r.rooms.began(key, 'c'); r.rooms.ended(key, {success: false}, 'c'); assert.deepEqual([(await now()).state, (await now()).last], ['failed', '结果 10 页版已发出，见邮件']);
  // 模型报错时内核仍说 success: true。
  r.rooms.began(key, 'd'); r.rooms.ended(key, {success: true, messages: [{role: 'assistant', content: [], stopReason: 'error'}]}, 'd'); assert.equal((await now()).state, 'failed');
  r.rooms.began('agent:main:main', 'z'); assert.equal((await r.rooms.list()).rooms.length, 1);
});

test('rooms: rename, archive, restore and remove; a busy one is not archived; other chats cannot be touched', async t => {
  const r = rig(t), {room: {key}} = await r.rooms.create({title: '港赛'}); await r.rooms.create({title: '作业'});
  assert.equal((await r.rooms.change({key, action: 'rename', title: '香港比赛'})).room.title, '香港比赛');
  assert.deepEqual(r.named, ['港赛', '作业', '香港比赛'], '短名字也登记成用户起的，自动起标题不会盖掉');
  await assert.rejects(r.rooms.change({key, action: 'rename', title: '作业'}), /同名/);
  r.rooms.began(key, 'a'); await assert.rejects(r.rooms.change({key, action: 'archive'}), /正在干活/); r.rooms.ended(key, {success: true}, 'a');
  assert.equal((await r.rooms.change({key, action: 'archive'})).room.archived, true);
  assert.deepEqual([(await r.rooms.list()).rooms.length, (await r.rooms.list({archived: true})).rooms.length], [1, 2]);
  assert.equal((await r.rooms.change({key, action: 'restore'})).room.archived, false);
  r.sessions.delete(key); assert.deepEqual(await r.rooms.change({key, action: 'remove'}), {room: null}); assert.equal((await r.rooms.list()).rooms.length, 1);
  await assert.rejects(r.rooms.change({key: 'agent:main:main', action: 'archive'}), /没有找到/); await assert.rejects(r.rooms.change({key, action: 'x'}), /action/);
});

test('tool: opens, sends once, will not interrupt, reads the last answer and hands back a link', async t => {
  const r = rig(t), tool = createRoomTool(r.rooms), run = async (params, id = 'call-1') => { const out = await tool.execute(id, params); return out.isError ? out.content[0].text : JSON.parse(out.content[0].text); };
  const {room} = await run({action: 'open', title: '港[赛]'});
  assert.equal(room.link, `[港赛](pinkie://room/${room.key})`);
  await run({action: 'send', key: room.key, message: '查投稿有没有回信'});
  assert.deepEqual(r.sent, [{sessionKey: room.key, message: '查投稿有没有回信', deliver: false, idempotencyKey: 'pinkie-room:call-1'}]);
  r.rooms.began(room.key, 'pinkie-room:call-1'); assert.match(await run({action: 'send', key: room.key, message: 'x'}), /等它做完/);
  r.rooms.ended(room.key, {success: true, lastAssistantMessage: '还没回信。'}, 'pinkie-room:call-1');
  assert.equal((await run({action: 'read', key: room.key})).reply, '还没回信。');
  assert.match(await run({action: 'send', key: 'agent:main:main', message: 'x'}), /没有找到/); assert.equal(r.sent.length, 1);
  assert.match(await r.rooms.context(), /不是指令[\s\S]*pinkie:\/\/room\/[\s\S]*停着/);
  r.k.rpc = async () => { throw new Error('secret detail'); }; assert.equal(await run({action: 'list'}), '子聊天没有处理成功，请重试。');
});

test('wiring: only the main chat gets the tool and the list; a dispatched run does not answer a waiting question', async t => {
  const dir = temp(t), k = kernel(), tools = new Map(), methods = new Map(), hooks = [];
  const api = {registerGatewayMethod: (name, fn) => methods.set(name, fn), registerTool: (factory, {name}) => tools.set(name, factory), on: (name, fn) => hooks.push([name, fn])};
  const work = registerPhoneWork(api, {phone: {status: () => ({enabled: true}), notify: async () => true}, stateDir: dir, sharedDir: dir, access: {rpc: k.rpc}, platform: 'linux', slot: {}});
  t.after(() => work.stop());
  const fire = (name, ...args) => Promise.all(hooks.filter(([on]) => on === name).map(([, fn]) => fn(...args)));
  assert.equal((await fire('before_prompt_build', {}, {sessionKey: 'agent:main:main'})).some(Boolean), false, '没有子聊天就不加字');
  let reply; await methods.get('pinkie.rooms.create')({params: {title: '港赛'}, respond: (...args) => { reply = args; }}); const {key} = reply[1].room;
  for (const [session, has] of [['agent:main:main', true], ['agent:main:pinkie-phone', true], [key, false], ['agent:project:main', false], ['', false]]) {
    assert.equal(Boolean(tools.get('phone_room')({sessionKey: session})), has, session);
    assert.equal((await fire('before_prompt_build', {}, {sessionKey: session})).some(Boolean), has, session);
  }
  assert.equal(isMainChat(key), false);
  const state = async () => (await work.rooms.list()).rooms[0].state;
  await fire('before_agent_run', {prompt: 'x', runId: 'r1'}, {sessionKey: key}); assert.equal(await state(), 'working');
  await fire('after_tool_call', {toolName: 'ask_user', toolCallId: 'c', params: {question: '选哪个？', options: ['甲', '乙']}}, {sessionKey: key}); assert.equal(await state(), 'waiting');
  await fire('agent_end', {success: true, runId: 'r1', lastAssistantMessage: '选一个'}, {sessionKey: key}); assert.equal(await state(), 'waiting');
  await fire('before_agent_run', {prompt: 'y'}, {sessionKey: key, runId: 'pinkie-room:1'}); assert.equal(work.cards.asking(key), true);
  await fire('before_agent_run', {prompt: '甲'}, {sessionKey: key, runId: 'r2'}); assert.equal(await state(), 'working');
});

test('one line: code, marks and addresses are dropped', () => {
  assert.equal(oneLine('```js\nx\n```\n> 好了\n1. `a`'), '好了 a'); assert.equal(oneLine('字'.repeat(200)).length, 80); assert.equal(oneLine(null), '');
});
