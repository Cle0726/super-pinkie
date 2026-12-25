// 首页现写的句子：只走官方服务、只用轻量模型（用不了就换下一个）、每个时段一次、只读本模式记忆、不合格的句子不出。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {HomeLines, bucketOf, cleanLines, homeRules} from '../services/mode-architecture/home-lines.mjs';

const official = {baseUrl: 'https://relay.test/v1', apiKey: 'sk-test', models: [{id: 'glm-5.3'}, {id: 'hy4-flash'}]};
const stream = (lines, {done = true} = {}) => {
  const text = JSON.stringify({lines});
  const rows = [...text.match(/.{1,7}/gsu)].map(part => `data: ${JSON.stringify({choices: [{delta: {content: part}}]})}\n\n`);
  return new Response(rows.join('') + (done ? 'data: [DONE]\n\n' : ''), {status: 200});
};
function env(t, {providers = {official}, health = null, reply = () => stream(['周报那页还开着，喝口热的再写']), locked = false} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'home-lines-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const calls = [], reads = [];
  let now = new Date(2026, 11, 24, 19, 0).getTime();
  const make = () => new HomeLines({
    health, config: () => ({models: {providers}}), file: path.join(root, 'state', 'home-lines.json'), now: () => now, lock: () => ({isLocked: () => locked}),
    memory: {
      workspaceForMode: mode => { reads.push(mode); const dir = path.join(root, mode); fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(path.join(dir, 'USER.md'), `${mode} 的用户喜欢热可可\napi_key: sk-abcdefghijklmnopqrstuvwxyz123456`); return dir; },
      list: ({mode}) => ({records: [{text: `${mode} 在做毕业展的海报`}]}),
    },
    fetchImpl: async (url, init) => { calls.push({url, init, body: JSON.parse(init.body)}); return reply(calls.length, calls.at(-1).body.model); },
  });
  return {make, home: make(), calls, reads, tick: ms => { now += ms; }};
}
const ask = {mode: 'project', date: '2026-12-24', hour: 19, recent: [{title: '毕业展海报', when: '今天'}]};

test('writes with a light official model, from this mode\'s memory, recent work and the festival', async t => {
  const e = env(t);
  assert.deepEqual(await e.home.lines(ask), {ok: true, source: 'model', lines: ['周报那页还开着，喝口热的再写']});
  const {url, init, body} = e.calls[0], input = JSON.parse(body.messages[1].content);
  assert.equal(url, 'https://relay.test/v1/chat/completions');
  assert.equal(init.headers.Authorization, 'Bearer sk-test');
  assert.equal(body.model, 'hy4-flash');
  assert.equal(body.stream, true);
  assert.equal(body.reasoning_effort, 'none');
  assert.deepEqual(e.reads, ['project'], '只读当前模式的记忆');
  assert.match(input.memory, /毕业展的海报/);
  assert.match(input.memory, /热可可/);
  assert.doesNotMatch(JSON.stringify(input), /sk-abcdefghijkl/, '密钥样子的内容不发出去');
  assert.deepEqual(input.recentWork, [{title: '毕业展海报', when: '今天'}]);
  assert.equal(input.weekday, '周四');
  assert.equal(input.time, '晚上');
  assert.ok(Array.isArray(input.festivals));
});

test('one call per mode and time of day, kept across restarts; earlier lines are passed on to avoid', async t => {
  const e = env(t, {reply: n => stream([`第${'一二三'[n - 1]}次写的这句话`])});
  await Promise.all([e.home.lines(ask), e.home.lines(ask)]);
  await e.make().lines({...ask, hour: 22});
  assert.equal(e.calls.length, 1);
  await e.make().lines({...ask, date: '2026-12-25', hour: 9});
  assert.equal(e.calls.length, 2);
  assert.deepEqual(JSON.parse(e.calls[1].body.messages[1].content).avoid, ['第一次写的这句话']);
});

test('nothing leaves the machine without an official sign-in, and Metre stays closed while locked', async t => {
  const out = env(t, {providers: {mm: {...official}}});
  assert.deepEqual(await out.home.lines(ask), {ok: true, source: 'none', lines: []});
  const locked = env(t, {locked: true});
  assert.equal((await locked.home.lines({...ask, mode: 'metre'})).source, 'none');
  assert.equal(out.calls.length + locked.calls.length + out.reads.length + locked.reads.length, 0);
});

test('the model is routed, not fixed: light ones only, the next one when one fails, the one that worked first afterwards', async t => {
  const models = ['kimi-k3', 'glm-5.3', 'step-9-flash', 'claude-opus-9', 'gpt-9-mini', 'hy4-flash'].map(id => ({id}));
  const e = env(t, {providers: {official: {...official, models}}, reply: (n, model) => (model === 'gpt-9-mini' ? stream([`这是第${'零一二三四'[n]}回写的话`]) : new Response('{}', {status: 503}))});
  assert.equal((await e.home.lines(ask)).source, 'model');
  assert.deepEqual(e.calls.map(call => call.body.model), ['step-9-flash', 'gpt-9-mini']);
  await e.home.lines({...ask, mode: 'chat'});
  assert.equal(e.calls.at(-1).body.model, 'gpt-9-mini', '刚写成过的排最前');
  assert.equal(e.calls.length, 3);
  const heavy = env(t, {providers: {official: {...official, models: [{id: 'kimi-k3'}, {id: 'claude-opus-9'}]}}});
  assert.equal((await heavy.home.lines(ask)).source, 'none', '没有轻量模型就不写，不拿贵的顶');
  assert.equal(heavy.calls.length, 0);
  const id = 'official/step-9-flash';
  const known = env(t, {providers: {official: {...official, models}}, health: {models: new Map([[id, {failAt: 5, reason: '503'}]])}});
  await known.home.lines(ask);
  assert.notEqual(known.calls[0].body.model, 'step-9-flash', '聊天里刚失败过的排后面');
});

test('a model that refuses the no-thinking setting is asked again without it', async t => {
  const e = env(t, {reply: n => (n === 1 ? new Response('{}', {status: 400}) : stream(['去掉那个参数就写成了']))});
  assert.deepEqual((await e.home.lines(ask)).lines, ['去掉那个参数就写成了']);
  assert.deepEqual(e.calls.map(call => call.body.reasoning_effort), ['none', undefined]);
});

test('free mode sends no memory and no conversation names', async t => {
  const e = env(t);
  await e.home.lines({...ask, mode: 'unrestricted'});
  const input = JSON.parse(e.calls[0].body.messages[1].content);
  assert.equal(input.memory, '');
  assert.deepEqual(input.recentWork, []);
  assert.deepEqual(e.reads, []);
});

test('a failed, refused or cut-off answer gives no line and is not retried for ten minutes', async t => {
  for (const reply of [() => { throw new Error('offline'); }, () => new Response('{}', {status: 429}), () => stream(['写到一半的这句话'], {done: false}), () => stream(['加油'])]) {
    const e = env(t, {reply});
    assert.equal((await e.home.lines(ask)).source, 'none');
    await e.home.lines(ask);
    assert.equal(e.calls.length, 1);
    e.tick(11 * 60_000);
    await e.home.lines(ask);
    assert.equal(e.calls.length, 2);
  }
});

test('lines are checked: stock festival phrases, invented numbers, titles, paths, emoji and repeats are dropped', () => {
  const input = {recentWork: [{title: '第 3 章'}], avoid: ['昨天说过的那句话。']};
  const lines = ['今天是圣诞节，好好休息吧', '圣诞节快乐呀，海报做得怎样', '海报还差 7 张，一起赶', '先生，海报等着你呢', '去 C:\\work 看看海报吧', '海报真好看呀🎄', '昨天说过的那句话', '短', '第 3 章写到哪儿了，念给我听听'];
  assert.deepEqual(cleanLines({lines}, {mode: 'project', input, festivalNames: ['圣诞节']}), ['第 3 章写到哪儿了，念给我听听']);
  assert.deepEqual(cleanLines({lines: ['海报的[[留白]]还想再多一点吗']}, {mode: 'metre', input}), ['海报的[[留白]]还想再多一点吗']);
  assert.deepEqual(cleanLines({lines: ['海报的[[留白]]还想再多一点吗']}, {mode: 'project', input}), ['海报的留白还想再多一点吗']);
  assert.deepEqual(cleanLines({lines: 'x'}, {mode: 'chat', input}), []);
  assert.doesNotMatch(homeRules('metre'), /碧琪/);
  assert.deepEqual([6, 12, 15, 20, 2].map(bucketOf), ['morning', 'noon', 'afternoon', 'evening', 'night']);
});
