// 碧琪自己主动写「指令」：对话里没有「记住」「以后」「写进指令」也写；只管一次的不写；改主意换掉旧的；用户手写的不动。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AUTO_RULES, AutoMemory, RULE_PART} from '../services/mode-architecture/memory-auto.mjs';
import {LongTermMemoryStore, correctionNote, explicitMemoryCandidate, memorySystemRules, soundsLasting} from '../services/mode-architecture/memory.mjs';
import {ModeArchitecture} from '../services/mode-architecture/mode-architecture-core.mjs';
import {ProjectSettings, projectPrompt} from '../services/mode-architecture/project-settings.mjs';

const {talks} = JSON.parse(fs.readFileSync(new URL('./fixtures/memory-talks.json', import.meta.url), 'utf8'));
const all = talks.flatMap(talk => talk.lines);
const P = 'agent:project:dashboard:p', Q = 'agent:project:dashboard:q';

function fixture(t, answer = () => ({save: []}), bound = [P, Q]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-memory-rules-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  for (const name of ['', '-project', '-learning']) fs.mkdirSync(path.join(home, `.openclaw/workspace${name}`), {recursive: true});
  const folder = path.join(home, 'site'), stateRoot = path.join(home, 'state'), bindingsFile = path.join(stateRoot, 'project-scope/bindings.json');
  fs.mkdirSync(folder); fs.mkdirSync(path.dirname(bindingsFile), {recursive: true});
  fs.writeFileSync(bindingsFile, JSON.stringify(Object.fromEntries(bound.map(key => [key, {root: folder, name: '官网'}]))));
  const project = new ProjectSettings(path.join(stateRoot, 'projects'), {bindingsFile});
  const memory = new LongTermMemoryStore({home, stateRoot});
  const card = {items: [], data: () => ({items: card.items}), change(edit) { card.items = edit(card.items)?.items ?? card.items; }};
  const asked = [];
  const transport = {async requestModel(ref, system, messages, vision, options) {
    asked.push({system, input: JSON.parse(options.userText)});
    return {value: await answer(asked.at(-1).input), usage: {}};
  }};
  const auto = new AutoMemory({memory, project: () => project, about: () => ({store: card}), transport,
    config: () => ({models: {providers: {relay: {baseUrl: 'https://relay.example/v1', apiKey: 'k', models: [{id: 'mini-flash'}]}}}})});
  t.after(() => auto.stop());
  const mode = key => ({project: 'project', learning: 'learning', main: 'chat'})[key.split(':')[1]];
  const say = async (sessionKey, prompt) => {
    if (mode(sessionKey) === 'project') memory.captureExplicit(memory.contextForSession(sessionKey), prompt);
    auto.note({mode: mode(sessionKey), sessionKey, prompt, trigger: 'user'});
    return await auto.ended({sessionKey, provider: 'relay', model: 'mini-flash'});
  };
  const lines = () => project.get({folder}).instructions.split('\n').filter(Boolean).map(line => line.replace(/^- /, ''));
  const kept = key => memory.list(memory.contextForSession(key)).records.map(record => record.text);
  return {home, folder, project, memory, card, asked, auto, say, lines, kept};
}
/** 按语料作答的整理模型：该留的留，改主意的带上旧那行的编号。 */
const ideal = input => ({save: input.said.map(row => all.find(line => line.said === row.said)).filter(line => line?.to && line.to !== 'way').map(line => ({
  kind: line.to === 'card' ? line.kind : line.to, text: line.text, quote: line.quote,
  id: input.rules?.find(rule => rule.text === line.replaces)?.id}))});

test('平常对话，一句「记住」都没有：规矩进指令，别的进记忆，只管一次的都不留', async t => {
  for (const line of all) assert.equal(explicitMemoryCandidate(line.said), '', `语料里混进了固定说法：${line.said}`);
  const f = fixture(t, ideal, talks.filter(talk => talk.folder).map(talk => `agent:${talk.agent}:dashboard:${talk.id}`));
  for (const talk of talks) {
    const key = `agent:${talk.agent}:dashboard:${talk.id}`;
    for (const line of talk.lines) await f.say(key, line.said);
    await f.auto.flush(key);
  }
  const want = to => all.filter(line => line.to === to), replaced = new Set(all.map(line => line.replaces));
  assert.deepEqual(f.lines().sort(), want('rule').map(line => line.text).filter(text => !replaced.has(text)).sort(), '改主意的换掉旧那行，不是两条相反的');
  const memories = ['project:dashboard:site1', 'learning:dashboard:math', 'main:dashboard:daily'].flatMap(key => f.kept(`agent:${key}`));
  assert.deepEqual(memories.sort(), all.filter(line => line.to && !['rule', 'card'].includes(line.to)).map(line => line.text.normalize('NFKC')).sort());
  assert.deepEqual(f.card.items.map(item => item.text), want('card').map(line => line.text));
});

test('整理模型看走眼，把只管一次的也报成规矩：拦下来，不写进指令', async t => {
  const f = fixture(t, input => ({save: input.said.map(row => ({kind: 'rule', text: row.said, quote: row.said}))}));
  for (const line of all.filter(item => !item.to)) { await f.say(P, line.said); await f.auto.flush(P); }
  const slipped = f.lines();
  assert.ok(slipped.length <= 1, `漏进去的：${slipped}`);
  for (const text of ['这次先用英文写，后面再换', '今天先不测手机了', '这个标题再大一点', '把第二张图换成合照', '页脚那行字去掉']) assert.ok(!slipped.includes(text), text);
  // 说的是「这个项目」、或者明说一律的，不算只管一次。
  for (const text of ['这个项目的注释写中文', '这个按钮和别的按钮都用直角']) { await f.say(Q, text); await f.auto.flush(Q); }
  assert.ok(f.lines().includes('这个项目的注释写中文') && f.lines().includes('这个按钮和别的按钮都用直角'));
});

test('引不出用户原话的、像密码的，不写进指令', async t => {
  const f = fixture(t, () => ({save: [{kind: 'rule', text: '提交前先跑测试'}, {kind: 'rule', text: '提交前先跑测试', quote: '每次都要跑测试'}, {kind: 'rule', text: '登录密码是 abc123456', quote: '密码是 abc123456'}]}));
  await f.say(P, '注释都写中文，密码是 abc123456');
  assert.deepEqual(f.lines(), []);
});

test('像在立规矩的，这一轮答完马上写；随口一说的照旧攒着', async t => {
  const f = fixture(t, ideal);
  assert.equal(await f.say(P, '社团名字叫星火，明年三月招新要用这个网站'), null);
  assert.equal(f.asked.length, 0);
  await f.say(P, '按钮怎么又是圆角的，我们这边都是直角');
  assert.deepEqual([f.asked.length, f.lines()], [1, ['按钮都用直角，不用圆角']]);
  assert.equal(f.asked[0].system, AUTO_RULES + RULE_PART);
  for (const text of ['怎么又把标题弄大了', '注释统一写中文', '改完必须先跑一遍', '不对，是三月不是四月']) assert.ok(soundsLasting(text), text);
  for (const text of ['这个标题再大一点', '帮我看看首页', '社团叫星火']) assert.ok(!soundsLasting(text), text);
});

test('没绑项目文件夹：没有指令可写，提示里也不提，规矩照样进记忆', async t => {
  const f = fixture(t, input => ({save: [{kind: 'rule', text: '按钮都用直角', quote: '都用直角'}, {kind: 'feedback', text: '按钮用直角，不用圆角'}], drop: []}), []);
  await f.say(P, '按钮都用直角，别弄圆角');
  assert.equal(f.asked[0].system, AUTO_RULES);
  assert.equal('rules' in f.asked[0].input, false);
  assert.deepEqual(f.kept(P), ['按钮用直角,不用圆角']);
  assert.throws(() => f.project.write(P, {text: '甲乙丙'}), /没有绑定项目文件夹/);
});

test('用户手写的一行都不动；用户删掉的不加回来，亲口再说可以', async t => {
  const reply = {};
  const f = fixture(t, () => reply);
  f.project.set({folder: f.folder, name: '官网', instructions: '用中文写注释\n标题用黑体'});
  Object.assign(reply, {save: [{kind: 'rule', id: 'r1', text: '注释改用英文写', quote: '注释都改用英文'}], drop: ['r2']});
  await f.say(P, '注释都改用英文吧');
  assert.deepEqual(f.lines(), ['用中文写注释', '标题用黑体', '注释改用英文写']);
  assert.match(f.project.promptFor(P), /前后说法不一样时以靠后的为准/);
  assert.doesNotMatch(projectPrompt('官网', '用中文写注释'), /碧琪|靠后/);
  // 用户在界面里把碧琪写的那行删了。
  f.project.set({folder: f.folder, name: '官网', instructions: '用中文写注释\n标题用黑体'});
  Object.assign(reply, {save: [{kind: 'rule', text: '注释改用英文写。', quote: '注释都用英文'}], drop: []});
  await f.say(P, '刚才那份注释都用英文写的');
  assert.deepEqual(f.lines(), ['用中文写注释', '标题用黑体']);
  f.project.write(P, {action: 'rules_add', text: '注释改用英文写'});
  assert.equal(f.lines().at(-1), '注释改用英文写');
});

test('说不要了就删掉那行；自己写的最多三十行', async t => {
  const reply = {};
  const f = fixture(t, () => reply);
  f.project.write(P, {text: '按钮都用直角', quiet: true});
  Object.assign(reply, {save: [], drop: ['r1', 'r9']});
  await f.say(P, '按钮不一定都要直角了，你看着办');
  assert.deepEqual(f.lines(), []);
  for (let i = 0; i < 35; i += 1) f.project.write(P, {text: `第 ${i} 条规矩`, quiet: true});
  assert.equal(f.lines().length, 30);
});

test('写了指令，下一轮让碧琪顺口说一句；只说一次，另一段对话不说', async t => {
  const f = fixture(t, ideal), runtime = new ModeArchitecture(null, f.memory);
  runtime.autoMemory = f.auto; runtime.projectSettings = f.project;
  const ctx = {mode: 'project', agentId: 'project', sessionKey: P, trigger: 'user', workspaceDir: path.join(f.home, '.openclaw/workspace-project')};
  const turn = (prompt, sessionKey = P) => runtime.prompt({prompt}, {...ctx, sessionKey}).appendContext || '';
  await f.say(P, '按钮怎么又是圆角的，我们这边都是直角');
  assert.doesNotMatch(turn('看看首页的样子', Q), /刚写进/);
  assert.match(turn('看看首页的样子'), /【刚写进这个项目的「指令」】\n- 按钮都用直角，不用圆角\n/);
  assert.match(turn('看看首页的样子'), /刚写进/, '同一句重新拼提示照样给');
  assert.doesNotMatch(turn('再看看页脚的样子'), /刚写进/);
});

test('项目里「以后……」那句原话：整理成指令以后，记忆里不再留一份', async t => {
  const f = fixture(t, () => ({save: [{kind: 'rule', text: '按钮都用直角', quote: '按钮都用直角'}]}));
  f.memory.captureExplicit(f.memory.contextForSession(P), '以后按钮都用直角');
  f.memory.captureExplicit(f.memory.contextForSession(P), '记住：招新在三月');
  await f.say(P, '以后按钮都用直角');
  assert.deepEqual([f.lines(), f.kept(P)], [['按钮都用直角'], ['记住:招新在三月']]);
});

test('换了说法、正好反过来的，换掉自己那行，不越堆越多；两件不同的事各留一行', t => {
  const f = fixture(t);
  for (const text of ['按钮都用直角，不用圆角', '按钮都要用直角，不用圆角', '按钮都用圆角，不用直角', '标题用黑体', '正文用黑体']) f.project.write(P, {text, quiet: true});
  assert.deepEqual(f.lines(), ['按钮都用圆角，不用直角', '标题用黑体', '正文用黑体']);
  f.project.set({folder: f.folder, name: '官网', instructions: '标题用黑体'});
  f.project.write(P, {text: '标题都用黑体', quiet: true});
  assert.equal(f.lines()[0], '标题用黑体', '用户留着的那行不换');
});

test('主模型当轮已经写进指令的，答完以后不再写一遍，也不再通报', async t => {
  const f = fixture(t, () => ({save: [{kind: 'rule', text: '弹窗一律不用，写在页面里', quote: '别动不动就弹窗'}]}));
  f.auto.note({mode: 'project', sessionKey: P, prompt: '别动不动就弹窗，提示写在页面里就行', trigger: 'user'});
  f.project.write(P, {action: 'rules_add', text: '提示用页内文字，不弹窗'});
  f.auto.ruled(f.memory.contextForSession(P), '提示用页内文字，不弹窗');
  await f.auto.ended({sessionKey: P, provider: 'relay', model: 'mini-flash'});
  assert.deepEqual([f.asked.length, f.lines(), f.auto.notice(P, '看看')], [1, ['提示用页内文字，不弹窗'], '']);
  assert.deepEqual(Object.keys(f.asked[0].input.said[0]), ['said']);
});

test('主模型的规矩：两处都主动写，绑了文件夹才提指令；工具加一条、换一条', t => {
  const bound = memorySystemRules('project', {auto: true, folder: true}), free = memorySystemRules('project', {auto: true});
  assert.match(bound, /记忆和指令都由你主动写，不等用户说「记住」「写进指令」/);
  assert.match(bound, /只管这一次的要求两边都不写/);
  assert.match(bound, /回答最后用一句话说写了什么/);
  assert.doesNotMatch(free, /指令|rules_add/);
  assert.match(free, /记忆由你主动写，不等用户说「记住」/);
  assert.match(correctionNote('不对，按钮是直角不是圆角', {folder: true}), /rules_add/);
  assert.doesNotMatch(correctionNote('不对，按钮是直角不是圆角'), /rules_add/);
  const f = fixture(t);
  f.project.write(P, {action: 'rules_add', text: '按钮都用直角'});
  f.project.write(P, {action: 'rules_add', text: '按钮都用圆角', old: '- 按钮都用直角'});
  assert.deepEqual(f.lines(), ['按钮都用圆角']);
  assert.throws(() => f.project.write(P, {action: 'rules_add', text: '甲乙丙', old: '没有这一行'}), /没有 old 这一行/);
});
