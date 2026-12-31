// 记下来的东西用得上：换个话题也带得出偏好；规则只剩一个存的地方；记忆匣在 Metre 里读对那一份；碧琪能替用户写「指令」。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {LongTermMemoryStore, memorySystemRules, renderRetrievedMemory, shortId} from '../services/mode-architecture/memory.mjs';
import {metreDrawer, registerMemoryGateway} from '../services/mode-architecture/memory-gateway.mjs';
import {registerMetreMemory} from '../services/mode-architecture/metre-memory.mjs';
import {ModeArchitecture} from '../services/mode-architecture/mode-architecture-core.mjs';
import {createPhoneMemory} from '../services/mode-architecture/phone-memory.mjs';
import {ProjectSettings} from '../services/mode-architecture/project-settings.mjs';

const KEY = 'agent:main:dashboard:a';
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-memory-recall-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  for (const name of ['workspace', 'workspace-project']) fs.mkdirSync(path.join(home, '.openclaw', name), {recursive: true});
  let at = 1_900_000_000_000;
  const memory = new LongTermMemoryStore({home, stateRoot: path.join(home, 'state'), now: () => (at += 1000)});
  return {home, memory, ctx: memory.contextForSession(KEY)};
}
const texts = result => result.records.map(record => record.text);

test('没置顶的偏好，问别的事也带得出来；自己搜的时候只给对得上的', t => {
  const {memory, ctx} = fixture(t);
  memory.remember(ctx, {kind: 'preference', text: '回答先说结论'});
  memory.remember(ctx, {kind: 'fact', text: '小说主角叫林晚'});
  assert.deepEqual(texts(memory.retrieve(ctx, '帮我规划去杭州的行程')).sort(), ['回答先说结论', '小说主角叫林晚']);
  assert.deepEqual(texts(memory.retrieve(ctx, '帮我规划去杭州的行程', {relatedOnly: true})), []);
  assert.deepEqual(texts(memory.retrieve(ctx, '林晚', {relatedOnly: true})), ['小说主角叫林晚']);
});

test('记得再多，顺带的那一份也有上限；没带出来的告诉她还有几条', t => {
  const {memory, ctx} = fixture(t);
  const topics = ['做饭', '跑步', '摄影', '钢琴', '围棋', '露营', '写诗', '种花', '修车', '养猫', '看展', '滑雪', '骑行', '木工', '陶艺', '观鸟'];
  for (const topic of topics) memory.remember(ctx, {kind: 'fact', key: topic, text: `${topic}${'这件事的记录'.repeat(10)}`});
  memory.remember(ctx, {kind: 'preference', key: 'last', text: '回答先说结论'});
  const got = memory.retrieve(ctx, 'hello there');
  assert.ok(got.records.length <= 12 && got.records.reduce((sum, record) => sum + record.text.length, 0) <= 800);
  assert.equal(got.records[0].text, '回答先说结论', '关于用户的排在前面');
  assert.equal(got.total, 17);
  assert.match(renderRetrievedMemory(got), new RegExp(`还有 ${17 - got.records.length} 条没带出来`));
});

test('给模型看的是短编号，带回来改得到、删得到；两条撞了就不认', t => {
  const {home, memory, ctx} = fixture(t);
  const first = memory.remember(ctx, {kind: 'fact', text: '网站放在旧服务器上'}).record;
  assert.match(renderRetrievedMemory(memory.retrieve(ctx, '网站')), new RegExp(`记忆ID ${shortId(first)}[，）]`));
  assert.equal(memory.remember(ctx, {id: shortId(first), kind: 'fact', text: '网站放在新服务器上'}).record.id, first.id);
  assert.equal(memory.forget(ctx, {id: shortId(first).slice(0, 4)}).deleted, false);
  assert.equal(memory.forget(ctx, {id: shortId(first)}).deleted, true);
  for (const n of [1, 2]) memory.remember(ctx, {kind: 'fact', key: `twin${n}`, text: `第 ${n} 件事`});
  const file = path.join(home, '.openclaw/workspace/memory/.clekk/records.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.records.forEach((record, index) => { record.id = `aaaaaaaa-0000-4000-8000-00000000000${index}`; });
  fs.writeFileSync(file, JSON.stringify(data));
  assert.equal(memory.forget(ctx, {id: 'aaaaaaaa'}).deleted, false);
});

test('规则只给一个存的地方；开着自动记时不再为平常的话多调一次工具', t => {
  for (const mode of ['chat', 'project', 'ideas', 'learning']) {
    const rules = memorySystemRules(mode, {auto: true});
    assert.match(rules, /只有 clekk_memory 这一处/);
    assert.match(rules, /自动整理进来，不用为它多调一次工具/);
    assert.doesNotMatch(memorySystemRules(mode), /自动整理进来/);
  }
  assert.match(memorySystemRules('project'), /rules_add/);
  assert.doesNotMatch(memorySystemRules('chat'), /rules_add/);
  const {memory, home} = fixture(t);
  const runtime = new ModeArchitecture(null, memory), noted = [];
  runtime.autoMemory = {enabled: () => true, note: row => noted.push(row)};
  const ctx = {mode: 'chat', agentId: 'main', sessionKey: KEY, trigger: 'user', workspaceDir: path.join(home, '.openclaw/workspace')};
  const {appendSystemContext} = runtime.prompt({prompt: '我平时用苹果电脑写代码'}, ctx);
  assert.match(appendSystemContext, /自动整理进来/);
  assert.doesNotMatch(appendSystemContext, /写 memory\/episodic|更新 memory\/identity\.md/);
  assert.deepEqual(noted.map(row => [row.mode, row.sessionKey, row.prompt, row.trigger]), [['chat', KEY, '我平时用苹果电脑写代码', 'user']]);
});

test('手机上也一样：没置顶的偏好换个话题带得出来', t => {
  const {home} = fixture(t);
  const phone = createPhoneMemory({file: path.join(home, 'phone.json'), owner: () => 'me', guardEnabled: () => false});
  phone.remember({kind: 'preference', text: '回答先说结论'}, {sessionKey: 'agent:main:phone-1'});
  assert.deepEqual(texts(phone.retrieve('明天天气怎么样')), ['回答先说结论']);
  assert.deepEqual(texts(phone.retrieve('明天天气怎么样', {relatedOnly: true})), []);
});

test('记忆匣：Metre 里读写的是 Metre 自己那份，别的模式照旧；清空连排队的一起清', async t => {
  const {home, memory, ctx} = fixture(t);
  const folder = path.join(home, 'work'); fs.mkdirSync(folder);
  const methods = new Map(), cleared = [];
  const api = {on() {}, registerTool() {}, logger: {}, registerGatewayMethod: (name, run) => methods.set(name, run)};
  const metre = registerMetreMemory(api, {root: path.join(home, 'metre-memory'), stateRoot: home, bindingsFile: path.join(home, 'bindings.json')});
  const locked = {on: false};
  registerMemoryGateway(api, {memory, lock: {assertSessionAllowed(key) { if (locked.on && /^agent:metre:/.test(key)) throw new Error('Metre 还没解锁'); }},
    metre: metreDrawer(metre, () => metre.keyFor(folder)), metreFolder: () => folder, auto: () => ({clear: mode => cleared.push(mode), status: () => ({on: true, waiting: 2})})});
  const call = (name, params) => new Promise((resolve, reject) => methods.get(`pinkie.memory.${name}`)({params, respond: (ok, value, error) => (ok ? resolve(value) : reject(new Error(error.message)))}));
  const M = 'agent:metre:dashboard:x';
  metre.remember(metre.keyFor(folder), {category: 'pitfalls', text: '打包前要先清缓存', confidence: 'verified', source: {}}, {folder});
  let {records} = await call('list', {sessionKey: M});
  assert.deepEqual(records.map(row => [row.kind, row.text]), [['feedback', '打包前要先清缓存']]);
  await call('remember', {sessionKey: M, id: records[0].id, kind: 'feedback', text: '打包前先清缓存和日志'});
  assert.deepEqual(metre.items(metre.keyFor(folder)).map(item => [item.category, item.text]), [['pitfalls', '打包前先清缓存和日志']], '没改分类就留着原来那一类');
  await call('remember', {sessionKey: M, kind: 'decision', text: '先做移动端'});
  assert.equal((await call('list', {sessionKey: M, query: '移动端'})).records.length, 1);
  assert.equal((await call('forget', {sessionKey: M, id: records[0].id})).deleted, true);
  await assert.rejects(call('clear', {sessionKey: M}), /确认/);
  assert.equal((await call('clear', {sessionKey: M, confirm: 'CLEAR_CURRENT_MEMORY'})).deleted, 1);
  locked.on = true;
  await assert.rejects(call('list', {sessionKey: M}), /解锁/);
  await call('remember', {sessionKey: KEY, kind: 'preference', text: '回答先说结论'});
  assert.deepEqual(memory.list(ctx).records.map(row => [row.text, row.source]), [['回答先说结论', 'memory-ui']]);
  await call('clear', {sessionKey: KEY, confirm: 'CLEAR_CURRENT_MEMORY'});
  assert.deepEqual([memory.list(ctx).records.length, cleared], [0, ['chat']]);
  assert.deepEqual(await call('auto', {}), {on: true, waiting: 2});
});

test('「写进指令」：加一条、整份重写都落到这个文件夹的项目说明，旧的留一份；没绑文件夹、子会话写不了', t => {
  const {home} = fixture(t);
  const folder = path.join(home, 'site'), bindingsFile = path.join(home, 'bindings.json'), P = 'agent:project:dashboard:p';
  fs.mkdirSync(folder);
  fs.writeFileSync(bindingsFile, JSON.stringify({[P]: {root: folder, name: '官网'}, 'agent:project:subagent:c': {root: folder, name: '官网'}}));
  const settings = new ProjectSettings(home, {bindingsFile}), now = () => settings.get({folder}).instructions;
  settings.set({folder, name: '官网', instructions: '用中文写注释'});
  settings.write(P, {action: 'rules_add', text: '改完先跑测试'});
  settings.write(P, {action: 'rules_add', text: '- 改完先跑测试'});
  assert.equal(now(), '用中文写注释\n- 改完先跑测试', '同一条不重复加');
  settings.write(P, {action: 'rules_write', text: '一、用中文写注释\n二、改完先跑测试'});
  assert.equal(now(), '一、用中文写注释\n二、改完先跑测试');
  assert.equal(settings.load()[fs.realpathSync(folder)].previousInstructions, '用中文写注释\n- 改完先跑测试');
  assert.throws(() => settings.write('agent:project:dashboard:none', {action: 'rules_add', text: '甲'}), /没有绑定项目文件夹/);
  assert.throws(() => settings.write('agent:project:subagent:c', {action: 'rules_add', text: '甲'}), /子会话/);
  assert.throws(() => settings.write(P, {action: 'rules_write', text: ' '}), /不能为空/);
});
