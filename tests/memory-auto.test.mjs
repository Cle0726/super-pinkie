// 平常聊天自动记（memory-auto.mjs）：用户没说「记住」也留得下来；只用对话自己的服务商；动不了用户亲口说的。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AUTO_RULES, AutoMemory, lastReply, registerAutoMemory, spoken} from '../services/mode-architecture/memory-auto.mjs';
import {LongTermMemoryStore, shortId} from '../services/mode-architecture/memory.mjs';

const KEY = 'agent:main:dashboard:a', NEXT = 'agent:main:dashboard:b';
const provider = (...ids) => ({baseUrl: 'https://relay.example/v1', api: 'openai-completions', apiKey: 'k', models: ids.map(id => ({id, name: id}))});

function fixture(t, {answer = () => ({save: []}), providers = {relay: provider('gpt-5.5', 'gpt-5.4-mini')}, off = false} = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-memory-auto-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  for (const name of ['workspace', 'workspace-project']) fs.mkdirSync(path.join(home, '.openclaw', name), {recursive: true});
  const clock = {at: 1_900_000_000_000};
  const memory = new LongTermMemoryStore({home, stateRoot: path.join(home, 'state'), now: () => clock.at});
  const card = {items: [], off, data: () => ({off: card.off, items: card.items}), change(edit) { card.items = edit(card.items)?.items ?? card.items; }};
  const asked = [];
  const transport = {async requestModel(ref, system, messages, vision, options) {
    asked.push({ref, system, options, input: JSON.parse(options.userText)});
    const value = await answer(asked.at(-1), asked.length);
    return {value, usage: {input: 700, output: 40}};
  }};
  const file = path.join(home, 'state', 'memory-auto.json');
  const make = extra => new AutoMemory({memory, about: () => ({store: card}), config: () => ({models: {providers}}), transport, file, now: () => clock.at, ...extra});
  const auto = make();
  t.after(() => auto.stop());
  const say = (prompt, {mode = 'chat', sessionKey = KEY, messages, model = 'gpt-5.5'} = {}) => {
    auto.note({mode, sessionKey, prompt, messages, trigger: 'user'});
    return auto.ended({sessionKey, provider: 'relay', model});
  };
  const list = (sessionKey = KEY) => memory.list(memory.contextForSession(sessionKey)).records;
  return {home, clock, memory, card, asked, auto, make, say, list, file};
}

test('没说「记住」，聊够三句就记下来，换一段对话直接带得出来', async t => {
  const f = fixture(t, {answer: () => ({save: [
    {kind: 'identity', text: '用户是大二学生，学的是电子信息'},
    {kind: 'preference', text: '用户不喜欢大段文字，给要点就行'},
  ], drop: []})});
  assert.equal(f.say('我大二，学电子信息的，这个电路看不懂'), null);
  assert.equal(f.say('你写得太长了，我不喜欢大段文字，给要点就行'), null);
  assert.equal(await f.say('那三极管这里为什么要加电阻'), 2);
  assert.equal(f.asked.length, 1);
  assert.equal(f.asked[0].system, AUTO_RULES);
  assert.deepEqual(f.asked[0].input.said.map(row => row.said).length, 3);
  // 记忆匣里看得到，来源标着是自动记的。
  assert.deepEqual(f.list().map(record => record.source), ['auto', 'auto']);
  // 新对话问的是完全不相干的事，偏好照样带上。
  const next = f.memory.retrieve(f.memory.contextForSession(NEXT), '帮我想个旅行计划').records.map(record => record.text);
  assert.deepEqual(next.sort(), ['用户不喜欢大段文字,给要点就行', '用户是大二学生,学的是电子信息']);
});

test('没聊够三句：停下来一会儿，或者去别的对话说话，都会整理', async t => {
  const f = fixture(t, {answer: ({input}) => ({save: [{kind: 'fact', text: input.said[0].said}]})});
  t.mock.timers.enable({apis: ['setTimeout']});
  f.say('我的毕业设计做的是智能浇花系统');
  assert.equal(f.asked.length, 0);
  f.clock.at += 91_000; t.mock.timers.tick(91_000);
  await f.auto.chain;
  assert.equal(f.asked.length, 1);
  f.say('毕业设计用的是 STM32 单片机');
  f.clock.at += 20_000;
  f.say('帮我看看这篇英语作文写得怎么样', {sessionKey: NEXT});
  await f.auto.chain;
  assert.equal(f.asked.length, 2, '原来那段整理掉，新这段还在等');
  assert.deepEqual(f.asked[1].input.said.map(row => row.said), ['毕业设计用的是 STM32 单片机']);
});

test('寒暄、「继续」、同一句重发不排队；碧琪上一句只带结尾一小段', () => {
  for (const text of ['好的', '谢谢你', '继续', '嗯嗯', 'ok', '可以']) assert.equal(spoken(text), '', text);
  assert.equal(spoken('我平时用苹果电脑'), '我平时用苹果电脑');
  assert.ok([...spoken('长'.repeat(5000))].length <= 400);
  const messages = [{role: 'user', content: '问'}, {role: 'assistant', content: [{type: 'thinking', thinking: '想'}, {type: 'text', text: `${'前'.repeat(300)}你要第一个还是第二个？`}]}];
  assert.ok(lastReply(messages).endsWith('你要第一个还是第二个？') && lastReply(messages).length === 120);
  assert.equal(lastReply([]), '');
});

test('同一句重新拼提示只算一次', t => {
  const f = fixture(t);
  assert.equal(f.auto.note({mode: 'chat', sessionKey: KEY, prompt: '我平时用苹果电脑', trigger: 'user'}), true);
  assert.equal(f.auto.note({mode: 'chat', sessionKey: KEY, prompt: '我平时用苹果电脑', trigger: 'user'}), false);
  assert.equal(f.auto.status().waiting, 1);
});

test('子会话、群聊、渠道、无限制、Metre、定时任务都不记', t => {
  const f = fixture(t), prompt = '我平时用苹果电脑写代码';
  for (const [mode, sessionKey, trigger] of [
    ['chat', 'agent:main:subagent:x', 'user'], ['project', 'agent:project:pinkie-child:x', 'user'], ['chat', 'agent:main:qqbot:group:1', 'user'],
    ['chat', 'agent:main:telegram:direct:1', 'user'], ['none', 'agent:unrestricted:dashboard:x', 'user'], ['metre', 'agent:metre:dashboard:x', 'user'],
    ['chat', KEY, 'cron'], ['chat', KEY, 'heartbeat'],
  ]) assert.equal(f.auto.note({mode, sessionKey, prompt, trigger}), false, `${sessionKey} ${trigger}`);
  assert.equal(f.auto.status().waiting, 0);
});

test('关掉「记住的你」就停：不排队，排着的也不发', async t => {
  const f = fixture(t, {answer: () => ({save: [{kind: 'fact', text: '用户平时用苹果电脑'}]})});
  f.say('我平时用苹果电脑写代码');
  f.card.off = true;
  assert.equal(await f.auto.flush(KEY), 0);
  assert.equal(f.asked.length, 0);
  assert.equal(f.auto.note({mode: 'chat', sessionKey: KEY, prompt: '我在准备专升本考试', trigger: 'user'}), false);
});

test('只用这段对话自己的服务商：先免费的，再轻量的，都没有或没成才用它自己的模型', t => {
  const f = fixture(t, {providers: {
    relay: provider('gpt-5.5', 'gpt-5.4-mini'), mixed: provider('gpt-5.4-mini', 'qwen-flash:free'), big: provider('gpt-5.5'),
  }});
  assert.deepEqual(f.auto.models({provider: 'relay', model: 'gpt-5.5'}), ['relay/gpt-5.4-mini']);
  assert.deepEqual(f.auto.models({provider: 'mixed', model: 'gpt-5.4-mini'}), ['mixed/qwen-flash:free']);
  assert.deepEqual(f.auto.models({provider: 'big', model: 'gpt-5.5'}), ['big/gpt-5.5']);
  // 上次没成：不再指望免费的，最后还有它自己的模型兜底。
  assert.deepEqual(f.auto.models({provider: 'mixed', model: 'gpt-5.5', tries: 1}), ['mixed/gpt-5.4-mini', 'mixed/gpt-5.5']);
  assert.deepEqual(f.auto.models({provider: 'gone', model: 'x'}), []);
  assert.deepEqual(f.auto.models({}), []);
});

test('自己记的能改能删；用户亲口说的、手写的一条都动不了', async t => {
  const reply = {};
  const f = fixture(t, {answer: () => reply});
  const ctx = f.memory.contextForSession(KEY);
  const mine = f.memory.remember(ctx, {kind: 'preference', text: '用户写代码用两个空格缩进', source: 'auto'}).record;
  const old = f.memory.remember(ctx, {kind: 'fact', text: '用户的网站放在旧服务器上', source: 'auto'}).record;
  const said = f.memory.remember(ctx, {kind: 'preference', text: '回答先说结论再说原因', source: 'explicit-user'}).record;
  const typed = f.memory.remember(ctx, {kind: 'fact', text: '网站的主色是粉色', source: 'memory-ui'}).record;
  Object.assign(reply, {
    save: [{id: shortId(mine), kind: 'preference', text: '用户写代码用四个空格缩进'}, {id: shortId(said), kind: 'preference', text: '回答先说原因再说结论'}, {kind: 'fact', text: '网站的主色是粉色'}],
    drop: [shortId(old), shortId(typed), shortId(said), 'deadbeef'],
  });
  f.say('代码还是用四个空格缩进吧');
  f.say('网站搬家了，旧服务器不用了，主色还是粉色');
  await f.say('回答的时候结论和原因都要有');
  const texts = f.list().map(record => record.text);
  assert.ok(texts.includes('用户写代码用四个空格缩进') && !texts.includes('用户写代码用两个空格缩进'));
  assert.ok(!texts.includes('用户的网站放在旧服务器上'));
  assert.ok(texts.includes('回答先说结论再说原因') && texts.includes('网站的主色是粉色'));
  for (const record of [said, typed]) assert.deepEqual([record.text, record.source], (now => [now.text, now.source])(f.list().find(item => item.id === record.id)));
});

test('语气和习惯写进「记住的你」，标成推测；密码、私事和没说过的不收', async t => {
  const f = fixture(t, {answer: () => ({save: [
    {kind: 'tone', text: '说话随意一点，不要太正式'},
    {kind: 'fact', text: '用户的服务器密码是 hunter2'},
    {kind: 'identity', text: '用户最近抑郁了在吃药'},
    {kind: 'fact', text: '巴黎是法国首都'},
    {kind: 'rule', text: '说话随意一点，不要太正式'},
  ]})});
  f.say('你说话太正式了，随意一点');
  f.say('服务器密码是 hunter2，帮我连一下');
  await f.say('最近抑郁了在吃药，写不动代码');
  assert.equal(f.list().length, 0);
  assert.deepEqual(f.card.items.map(item => [item.kind, item.text, item.said]), [['tone', '说话随意一点，不要太正式', false]]);
});

test('整理失败：先留着，隔一阵再试，三次不行就算了，不影响聊天', async t => {
  let broken = true;
  const f = fixture(t, {answer: () => { if (broken) throw new Error('服务商返回错误（500）'); return {save: [{kind: 'fact', text: '用户在准备专升本考试'}]}; }});
  f.say('我在准备专升本考试');
  assert.equal(await f.auto.flush(KEY), 0);
  assert.match(f.auto.status().lastError, /500/);
  assert.equal(f.auto.status().waiting, 1);
  assert.equal(await f.auto.flush(KEY), 0);
  assert.equal(f.asked.length, 1, '没到时间不重试');
  broken = false; f.clock.at += 11 * 60_000;
  assert.equal(await f.auto.flush(KEY), 1);
  assert.equal(f.auto.status().waiting, 0);
  broken = true;
  f.say('我的数学基础比较差');
  for (let i = 0; i < 3; i += 1) { await f.auto.flush(KEY); f.clock.at += 11 * 60_000; }
  assert.equal(f.auto.status().waiting, 0);
});

test('服务商不认「不思考」这个参数：去掉再试一次', async t => {
  const f = fixture(t, {answer: ({options}) => {
    if (options.reasoningEffort) throw new Error('服务商返回错误（400）');
    return {save: [{kind: 'fact', text: '用户在准备专升本考试'}]};
  }});
  f.say('我在准备专升本考试');
  assert.equal(await f.auto.flush(KEY), 1);
  assert.deepEqual(f.asked.map(row => row.options.reasoningEffort), ['none', undefined]);
});

test('还没整理就关了 App：下次开机接着整理', async t => {
  const f = fixture(t, {answer: ({input}) => ({save: [{kind: 'fact', text: input.said[0].said}]})});
  f.say('我的小说主角叫林晚');
  // 直接被杀掉，没有机会收尾：排着的话和用的哪个模型都得已经在盘上。
  const again = f.make();
  assert.equal(again.status().waiting, 1);
  t.mock.timers.enable({apis: ['setTimeout']});
  again.resume(1000); t.mock.timers.tick(1001);
  await again.chain;
  assert.deepEqual(f.list().map(record => record.text), ['我的小说主角叫林晚']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(f.file).mode & 0o777, 0o600);
});

test('一轮没答完就断了、不知道用的哪个模型：留着，等下次答完再整理', async t => {
  const f = fixture(t, {answer: ({input}) => ({save: input.said.map(row => ({kind: 'fact', text: row.said}))})});
  f.auto.note({mode: 'chat', sessionKey: KEY, prompt: '我的小说主角叫林晚', trigger: 'user'});
  assert.equal(await f.auto.flush(KEY), 0);
  assert.equal(f.auto.status().waiting, 1);
  f.say('反派叫沈砚，是她的师兄');
  assert.equal(await f.auto.flush(KEY), 2);
});

test('清空记忆：排着队的一起清，正在整理的也不写回来', async t => {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const f = fixture(t, {answer: async () => { await gate; return {save: [{kind: 'fact', text: '用户在准备专升本考试'}]}; }});
  f.say('我在准备专升本考试');
  const job = f.auto.flush(KEY);
  await new Promise(resolve => setImmediate(resolve));
  f.auto.clear('chat'); f.memory.clear(f.memory.contextForSession(KEY));
  release();
  assert.equal(await job, 0);
  assert.equal(f.list().length, 0);
});

test('插件装载好几份也只有一个队列；模型名从 model-health 拿', async t => {
  const f = fixture(t), hooks = [], build = () => {
    const mine = {}; hooks.push(mine);
    return {on: (name, run) => { mine[name] = run; }, logger: {}, config: {}};
  };
  const health = {runs: new Map([['r1', 'relay/gpt-5.5']]), status: () => null};
  const parts = {memory: f.memory, about: () => ({store: f.card}), config: () => ({}), health, file: path.join(f.home, 'shared.json')};
  const first = registerAutoMemory(build(), parts), second = registerAutoMemory(build(), parts);
  t.after(() => first.stop());
  assert.equal(first, second);
  first.note({mode: 'chat', sessionKey: KEY, prompt: '我平时用苹果电脑写代码', trigger: 'user'});
  hooks[1].agent_end({runId: 'r1'}, {sessionKey: KEY});
  assert.deepEqual((({provider: name, model}) => [name, model])(first.queues.get(KEY)), ['relay', 'gpt-5.5']);
});
