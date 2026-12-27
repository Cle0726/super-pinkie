import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import plugin, {ProjectScope} from '../services/project-scope/index.mjs';
import {formatResult, searchCode} from '../services/mode-architecture/code-tools.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-choice-'));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  const workspaceDir = fs.realpathSync(root);
  const stateRoot = path.join(root, 'state');
  const previous = process.env.PINKIE_STATE_ROOT;
  process.env.PINKIE_STATE_ROOT = stateRoot;
  t.after(() => {
    if (previous === undefined) delete process.env.PINKIE_STATE_ROOT;
    else process.env.PINKIE_STATE_ROOT = previous;
  });
  const hooks = {};
  plugin.register({on(name, fn) { hooks[name] = fn; }, registerGatewayMethod() {}});
  const ctx = {sessionKey: 'agent:project:sample', agentId: 'project', workspaceDir, runId: 'first'};
  const prompt = (message, extra) => hooks.before_prompt_build({prompt: message}, {...ctx, ...extra})?.appendSystemContext || '';
  return {prompt, ctx, hooks, workspaceDir, guard: new ProjectScope()};
}

test('single root creation: supply an exact snapshot without reading contents; recheck each turn', t => {
  const {prompt, workspaceDir} = fixture(t);
  const task = '请在当前工作区创建一个独立的 note.html 小作品，完成后说明。';
  assert.match(prompt(task), /新建核对.*note\.html.*尚不存在.*write/);
  fs.writeFileSync(path.join(workspaceDir, 'note.html'), 'private-content');
  const text = prompt(task, {runId: 'next'});
  assert.match(text, /新建核对.*已存在.*read/);
  assert.doesNotMatch(text, /private-content|尚不存在/);
  assert.match(prompt('在当前目录新建 清单.md。'), /清单\.md.*尚不存在/);
});

test('tool hook has no workspaceDir: preserve normal writes and detect a file arriving mid-run', t => {
  const {prompt, ctx, hooks, workspaceDir} = fixture(t);
  const toolCtx = {sessionKey:ctx.sessionKey, runId:ctx.runId};
  const write = {toolName:'write',params:{path:'a.md'}};
  prompt('在当前目录创建 a.md');
  assert.equal(hooks.before_tool_call(write,toolCtx),undefined);
  prompt('在当前目录创建 a.md');
  fs.writeFileSync(path.join(workspaceDir,'a.md'),'another writer');
  assert.equal(hooks.before_tool_call(write,toolCtx).block,true);
  assert.equal(hooks.before_tool_call(write,toolCtx).block,true);
  hooks.agent_end({},toolCtx);
  assert.equal(hooks.before_tool_call(write,toolCtx),undefined);
  assert.equal(fs.readFileSync(path.join(workspaceDir,'a.md'),'utf8'),'another writer');
});

test('no guesses about nested paths, mixed instructions, non-project turns or inaccessible roots', t => {
  const {prompt, workspaceDir, guard} = fixture(t);
  fs.mkdirSync(path.join(workspaceDir, 'folder.md'));
  const task = '在当前工作区创建 a.md';
  for (const msg of ['读 a.md', '在当前工作区创建 folder.md', task+' 和 b.md', task+'.bak',
    ...['x/a.md','..\\a.md','C:\\a.md','https://site/a.md','.a.md','*.md','NUL.md','$HOME/a.md','a.md/sub'].map(x => '在当前目录新建 '+x),
    '不要'+task, '如何'+task+'？', '示例：'+task, '[pinkie-watchdog] '+task]) assert.doesNotMatch(prompt(msg), /新建核对/, msg);
  for (const ctx of [{workspaceDir: path.join(workspaceDir, 'missing')}, {sessionKey: 'agent:main:sample'},
    {sessionKey: 'agent:project:subagent:1'}, {sessionKey: 'agent:project:cron:1'}]) {
    assert.doesNotMatch(prompt(task,ctx), /新建核对/);
  }
  fs.mkdirSync(guard.stateRoot, {recursive: true});
  fs.writeFileSync(guard.file, '{');
  assert.doesNotMatch(prompt(task), /新建核对/);
});

test('bound project wins over workspace, disconnected drive is not an empty project', t => {
  const {prompt, guard, ctx, workspaceDir} = fixture(t);
  const project = path.join(workspaceDir, 'with space');
  fs.mkdirSync(project);
  guard.bind(ctx.sessionKey, project);
  fs.writeFileSync(path.join(project, 'hello.py'), 'private-content');
  const task = '在当前项目新建 hello.py';
  assert.match(prompt(task), /新建核对.*已存在/);
  fs.renameSync(project, project + '-offline');
  assert.doesNotMatch(prompt(task), /新建核对/);
});

test('native approvals, nested and background commands stay untouched; regular exec uses bound cwd', t => {
  const {guard, ctx, workspaceDir, hooks} = fixture(t);
  const root = path.join(workspaceDir, 'with space');
  fs.mkdirSync(root);
  guard.bind(ctx.sessionKey, root);
  for (const toolName of ['exec','exec_command','functions.exec_command','apply_patch','code_mode','process',
    'bash','shell','sh','zsh','cmd','powershell','pwsh','terminal','run_tests','code_check']) {
    const params = Object.freeze({cmd:'example', value:'unchanged', sessionId:'abc', background:true});
    assert.equal(hooks.before_tool_call({toolName, params}, ctx), undefined, toolName);
  }
  const params = Object.freeze({command:'example', background:true});
  assert.deepEqual(hooks.before_tool_call({toolName:'exec', params}, ctx), {params:{...params, workdir:root}});
});

test('incomplete search cannot be reported as absence or trigger a broader retry', () => {
  for (const mode of ['files', 'content']) {
    const result = {mode, timedOut:true, files:[], results:[], total:0, hint:'换个关键词'};
    assert.match(formatResult(result), /没搜完.*path/);
    assert.doesNotMatch(formatResult(result), /换个关键词|没找到/);
  }
  const partial = formatResult({mode:'files', timedOut:true, files:['a.js'], total:1});
  assert.match(partial, /a\.js/);
  assert.match(partial, /没搜完/);
});

test('suggestions respect case, deduplicate split words and do not start after deadline', t => {
  const {workspaceDir} = fixture(t);
  fs.writeFileSync(path.join(workspaceDir,'a.txt'),'Card');
  assert.match(searchCode(workspaceDir,{query:'Card Card'}).hint,/「Card」1 处——/);
  assert.doesNotMatch(searchCode(workspaceDir,{query:'card none',caseSensitive:true}).hint,/拆开搜有/);
  const expired = searchCode(workspaceDir,{query:'Card none',timeoutMs:-1});
  assert.equal(expired.timedOut,true);
  assert.equal(expired.hint,undefined);
});
