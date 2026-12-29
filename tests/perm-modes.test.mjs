// 项目 / 无限制模式的权限档位（services/mode-architecture/metre-plan-mode.mjs 后半段）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ASK_TITLE, PLAN_BLOCKED_TOOLS, askAbout, isReadOnlyCommand, registerPermModes} from '../services/mode-architecture/metre-plan-mode.mjs';
import {createTrust, registerTrust} from '../services/mode-architecture/trust.mjs';

const KEY = 'agent:project:dashboard:abc';
const CHILD = 'agent:project:pinkie-child:one';

function fakeApi() {
  const methods = new Map(), hooks = new Map();
  return {
    methods, hooks,
    registerGatewayMethod(name, fn, opts) { methods.set(name, {fn, scope: opts?.scope}); },
    on(name, fn) { hooks.set(name, fn); },
    async call(name, params) {
      let out;
      await methods.get(name).fn({params, respond: (ok, payload, error) => { out = {ok, payload, error}; }});
      return out;
    },
  };
}
function setup(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'perm-modes-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const api = fakeApi();
  registerPermModes(api, {root, ...options});
  const tool = (toolName, params, sessionKey = KEY) => api.hooks.get('before_tool_call')({toolName, params}, {sessionKey});
  const set = (mode, sessionKey = KEY) => api.call('pinkie.perm.set', {sessionKey, mode});
  return {root, api, tool, set};
}

test('default is auto and changes nothing; only project and unrestricted sessions have levels', async t => {
  const {api, tool, set} = setup(t);
  assert.equal(api.methods.get('pinkie.perm.set').scope, 'operator.admin');
  assert.deepEqual((await api.call('pinkie.perm.get', {sessionKey: KEY})).payload, {sessionKey: KEY, supported: true, mode: 'auto'});
  assert.equal(tool('write', {path: 'a'}), undefined);
  assert.equal(tool('exec', {command: 'rm -rf x'}), undefined);
  assert.equal((await set('ask', 'agent:metre:dashboard:x')).ok, false);
  assert.equal((await set('yolo')).ok, false);
});

test('ask mode puts a card in front of edits and commands, not in front of reading', async t => {
  const {tool, set, root} = setup(t);
  await set('ask');
  const edit = tool('code_edit', {path: 'src/a.ts', old_text: 'a', new_text: 'b'}).requireApproval;
  assert.equal(edit.title, `${ASK_TITLE}：要改文件`);
  assert.equal(edit.description, 'src/a.ts');
  assert.equal(edit.timeoutBehavior, 'deny');
  assert.ok(edit.timeoutMs > 0 && edit.timeoutMs <= 2 * 60_000, '审批超时必须短于内核会话锁与卡死中止阈值');
  assert.equal(tool('apply_patch', {input: '*** Begin Patch\n*** Update File: x.js\n*** Add File: y.js\n*** End Patch'}).requireApproval.description, 'x.js、y.js');
  assert.equal(tool('exec', {command: 'npm install'}).requireApproval.description, 'npm install');
  assert.equal(tool('exec', {command: 'git status --short'}), undefined);
  assert.equal(tool('read', {path: 'a'}), undefined);
  assert.equal(tool('process', {action: 'poll'}), undefined);
  assert.ok(tool('process', {action: 'kill'}).requireApproval);
  assert.ok(tool('exec', {command: 'x'.repeat(900)}).requireApproval.description.length <= 500);

  // 「本对话都允许」只放行同一类，改过档位就清掉。
  edit.onResolution('allow-always');
  assert.equal(tool('write', {path: 'b'}), undefined);
  assert.ok(tool('exec', {command: 'npm test'}).requireApproval);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'perm-modes.json'), 'utf8')).sessions[KEY], {mode: 'ask', always: ['edit']});
  await set('ask');
  assert.ok(tool('write', {path: 'b'}).requireApproval);
});

test('plan mode blocks edits, commands and dispatch, and says so in the prompt', async t => {
  const {api, tool, set} = setup(t);
  await set('plan');
  for (const name of ['write', 'edit', 'code_edit', 'apply_patch', 'exec', 'run_tests', 'pinkie_session_start', 'sessions_spawn']) {
    assert.equal(tool(name, {}).block, true, name);
  }
  assert.equal(tool('read', {}), undefined);
  assert.equal(tool('plan_update', {}), undefined);
  assert.match(api.hooks.get('before_prompt_build')({}, {sessionKey: KEY}).appendSystemContext, /先出方案/);
  await set('auto');
  assert.equal(api.hooks.get('before_prompt_build')({}, {sessionKey: KEY}), undefined);
  // Metre 的「先出方案」也要拦得住改代码和跑测试这两个工具。
  assert.ok(PLAN_BLOCKED_TOOLS.has('code_edit') && PLAN_BLOCKED_TOOLS.has('run_tests'));
});

test('a dispatched task follows its parent unless it has its own level', async t => {
  const {tool, set} = setup(t, {parentOf: key => (key === CHILD ? KEY : '')});
  await set('ask');
  const card = tool('write', {path: 'a'}, CHILD).requireApproval;
  assert.ok(card);
  card.onResolution('allow-always');
  assert.equal(tool('write', {path: 'a'}), undefined);
  await set('auto', CHILD);
  assert.equal(tool('exec', {command: 'npm test'}, CHILD), undefined);
});

test('only plain read commands skip the card', () => {
  for (const ok of ['ls', 'ls -la src', 'cat a.txt', 'git diff HEAD~1', 'rg foo src', 'grep -rn x .']) assert.equal(isReadOnlyCommand(ok), true, ok);
  for (const no of ['ls; rm x', 'cat a > b', 'git push', 'git diff --output=x', 'rg --pre ./x foo', 'ls $(rm x)', 'ls\nrm x', 'find . -delete', 'git branch -D main', 'lsx'])
    assert.equal(isReadOnlyCommand(no), false, no);
  assert.equal(askAbout('web_search', {}), null);
  assert.equal(askAbout('exec', {command:'git status', workdir:'src', timeout:10}), null);
  for (const extra of [{env:{LANG:'C'}}, {host:'node'}, {elevated:true}, {cmd:'another command'}, {command:['ls']}])
    assert.equal(askAbout('exec', {command:'ls', ...extra}).kind, 'run');
});

test('full trust does not click through the card of a session set to ask', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perm-trust-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'trust.json');
  createTrust({file}).set({full: true});
  const resolved = [];
  const trust = registerTrust(fakeApi(), {file, rpc: async (method, params) => { resolved.push(params.id); }});
  assert.equal(trust.settle({id: '1', state: 'pending', source: 'session_action_approval', payload: {title: `${ASK_TITLE}：要改文件`}}), false);
  assert.equal(trust.settle({id: '2', state: 'pending', source: 'session_action_approval', payload: {title: '别的确认'}}), true);
  assert.deepEqual(resolved, ['2']);
});

test('别名、子会话、转派、未知工具和过期批准都不能静默放行', async t => {
  const child = 'agent:main:subagent:child';
  const {tool,set} = setup(t, {parentOf:key => key === child ? KEY : ''});
  await set('ask');
  const old = tool('multiedit', {}).requireApproval;
  for (const command of ['git diff -Ofile','git log --output out','rg --pre=x','cat a\t>out','ls (echo x)'])
    assert.ok(tool('exec',{command}).requireApproval,command);
  await set('plan');
  for (const name of ['multiEdit','nodes','computer','sessions_send','pinkie_session_message','subagents','unknown_tool'])
    assert.equal(tool(name, {}, child).block, true, name);
  await set('ask');
  old.onResolution('allow-always');
  assert.ok(tool('write', {}).requireApproval);
});

test('修改模型配置或切换会话模型不能伪装成只读查询', async t => {
  const {tool, set} = setup(t);
  for (const [name, params] of [['pinkie_model_capability',{action:'add'}], ['session_status',{model:'other'}]]) {
    await set('ask');
    assert.ok(tool(name, params).requireApproval);
    await set('plan');
    assert.equal(tool(name, params).block, true);
  }
  assert.equal(isReadOnlyCommand('git diff -o patch'), false);
});
