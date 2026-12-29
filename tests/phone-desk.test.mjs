import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {registerArtifacts, prepareComputerSave} from '../services/mode-architecture/artifacts.mjs';
import {CompletionIntegrityGuard} from '../services/mode-architecture/completion-integrity.mjs';

const session = 'agent:main:pinkie-phone';
const mobile = {connect:{device:{id:'paired'},client:{id:'openclaw-ios'}}};
function fixture(t, workspace = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-shelf-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const active = path.join(dir, workspace);
  if (workspace) fs.mkdirSync(active);
  const methods = {}, hooks = {};
  let enabled = true;
  const store = registerArtifacts({
    on(name, callback) { (hooks[name] ??= []).push(callback); },
    registerGatewayMethod(name, handle, options) { methods[name] = {handle, options}; },
  }, {root:path.join(dir, 'state'), phoneAllowed:() => enabled});
  async function call(method, params = {}, client = mobile) {
    const {handle, options} = methods['pinkie.phone.' + method];
    assert.equal(options.scope, 'operator.approvals');
    let out;
    await handle({params:{session,...params},client,respond:(ok,value) => { out = ok ? value : null; }});
    return out;
  }
  function emit(hook, event = {}, runId = 'a') {
    for (const handle of hooks[hook]) handle(event, {sessionKey:session, runId, workspaceDir:active});
  }
  return {dir, active, store, call, emit, revoke() { enabled = false; }};
}

test('phone: an observed turn produces an immutable multi-part document, not a path', async t => {
  const {dir, store, call, emit} = fixture(t);
  const file = path.join(dir, 'demo.pdf');
  const content = Buffer.alloc(612345, 0x51);
  emit('before_agent_run', {prompt:'private prompt'});
  const tool = {toolName:'write',toolCallId:'a1',params:{path:file}};
  emit('before_tool_call', tool);
  assert.equal((await call('desk')).tasks[0].stage, '写入文件');
  fs.writeFileSync(file, content);
  emit('after_tool_call', tool);
  // 写出来还不算作品：回复里交付了才进列表。
  assert.equal((await call('desk')).files.length, 0);
  store.recordDelivery({files:[file], sessionKey:session, runId:'a'});
  emit('after_tool_call', {toolName:'exec', error:'secret args'});
  emit('agent_end', {success:true});
  const board = await call('desk');
  assert.equal(board.files.length, 1);
  const item = board.files[0];
  assert.equal(item.run, board.tasks[0].id);
  assert.equal(board.tasks[0].state, 'done');
  assert.equal(board.tasks[0].stage, 'demo.pdf · 已结束');
  assert.equal(board.tasks[0].steps, 1);
  assert.equal(board.tasks[0].failed, 1);
  assert.equal(JSON.stringify(board).includes('private prompt'), false);
  assert.equal(JSON.stringify(board).includes('secret args'), false);
  assert.equal('path' in item, false);
  fs.writeFileSync(file, 'new contents');
  const parts = [];
  for (let offset = 0; offset < item.size;) {
    const reply = await call('chunk', {id:item.id,v:item.v,offset});
    assert.equal(reply.offset, offset);
    const data = Buffer.from(reply.data, 'base64');
    assert.ok(data.length > 0 && data.length <= 262144);
    parts.push(data);
    offset += data.length;
  }
  assert.equal(parts.length,3);
  assert.deepEqual(Buffer.concat(parts), content);
});

test('phone: pin each version to its actual chat; no arbitrary path, admin fallback, or stale permissions', async t => {
  const {dir, store, call, revoke} = fixture(t);
  const file = path.join(dir, 'plan.md');
  fs.writeFileSync(file, 'first');
  const {id} = store.record({file, sessionKey:session, runId:'a'});
  fs.writeFileSync(file, 'second');
  store.record({file, sessionKey:'agent:main:main', runId:'b'});
  assert.equal((await call('desk')).files[0].v, 1);
  const args = {id, v:1, offset:0};
  assert.equal(await call('chunk',{...args,v:2}), null);
  assert.equal(await call('chunk',{...args,id:file}), null);
  assert.equal(await call('chunk',{...args,offset:-1}), null);
  assert.equal(await call('desk',{session:'agent:main:subagent:x'}), null);
  assert.equal(await call('desk',{},{}), null);
  assert.equal(await call('desk',{},{connect:{...mobile.connect, client:{id:'other'}}}), null);
  fs.unlinkSync(store.snapshotPath(id, 2, 'md'));
  assert.equal(await call('chunk',{...args, session:'agent:main:main', v:2}), null);
  revoke();
  assert.equal(await call('chunk',args), null);
  assert.equal(await call('desk'), null);
});

test('computer only publishes a declared, changed GUI save in a paired before/after call', async t => {
  const {dir, call, emit} = fixture(t);
  const file = path.join(dir, 'notes.txt');
  fs.writeFileSync(file, 'other work');
  const tool = {toolName:'computer', toolCallId:'ui1', params:{action:'run_steps',outputFile:file}};
  emit('before_tool_call', tool);
  emit('after_tool_call', tool);
  emit('after_tool_call', tool);
  assert.deepEqual((await call('desk')).files, []);
  emit('before_tool_call', tool);
  fs.writeFileSync(file, 'new Windows document');
  emit('after_tool_call', tool);
  const [saved] = (await call('desk')).files;
  assert.equal(saved.title, 'notes.txt');
  assert.equal(saved.run, 'a');
  assert.equal(saved.ready, true);
  const payload = await call('chunk', {id:saved.id, v:saved.v, offset:0});
  assert.equal(Buffer.from(payload.data,'base64').toString(), 'new Windows document');
});

test('watching a window does not claim the final result is ready', async t => {
  const {call, emit} = fixture(t);
  const read = {toolName:'computer', params:{action:'get_window_state'}};
  emit('before_tool_call', read);
  assert.equal((await call('desk')).tasks[0].stage, '查看电脑画面');
  emit('after_tool_call', read);
  assert.equal((await call('desk')).tasks[0].stage, '已查看画面，分析下一步');
  emit('after_tool_call', {...read, result:{isError:true}});
  assert.equal((await call('desk')).tasks[0].stage, '操作未完成，检查结果');
});

test('a GUI save cannot deliver an adjacent agent workspace or a failed click', async t => {
  const {dir, active, call, emit} = fixture(t, 'workspace-phone');
  const other = path.join(dir, 'workspace-other');
  fs.mkdirSync(other);
  for (const [index, folder] of [other, active].entries()) {
    const file = path.join(folder, 'draft.txt');
    const tool = {toolName:'computer',toolCallId:'save'+index,params:{action:'click',outputFile:file}};
    emit('before_tool_call', tool);
    fs.writeFileSync(file, 'not a delivery');
    emit('after_tool_call', {...tool, result:{isError:folder === active}});
  }
  assert.deepEqual((await call('desk')).files, []);
});

test('computer waits for delayed UI writes and returns one local receipt without replaying the action', async t => {
  const {dir, call, emit} = fixture(t);
  const file = path.join(dir,'draft.txt'), stages = [];
  const event = {toolName:'computer',toolCallId:'gui-1',params:{action:'hotkey',arguments:{pid:1,window_id:2,keys:['ctrl','s']},outputFile:file}};
  let calls = 0;
  const computer = createCuaComputerTool({workspaceDir:dir},undefined,{}, {async run() {
    calls++;
    setTimeout(()=>fs.writeFileSync(file, 'draft'),50);
    setTimeout(()=>fs.appendFileSync(file, ' ready'),120);
    return {text:'ok'};
  }});
  emit('before_tool_call', event);
  assert.equal((await call('desk')).tasks[0].stage,'保存并核对文件');
  const result = await computer.execute('gui-1',event.params,undefined,v=>stages.push(v.details.stage));
  assert.equal(result.details.saveState,'changed');
  assert.ok(stages.includes('checking_file'));
  assert.equal(calls,1);
  emit('after_tool_call',{...event,result});
  const [saved] = (await call('desk')).files;
  assert.equal(saved.title,'draft.txt');
  const data = await call('chunk',{id:saved.id,v:saved.v,offset:0});
  assert.equal(Buffer.from(data.data,'base64').toString(),'draft ready');
});
test('a missing, cancelled, stale, or out-of-workspace save is not a delivery receipt', async t => {
  const {dir, call, emit} = fixture(t);
  const params = {action:'hotkey',arguments:{pid:1,window_id:2,keys:['ctrl','s']},outputFile:'note.txt'};
  const file = path.join(dir,'note.txt');
  fs.writeFileSync(file,'already here');
  assert.equal(prepareComputerSave({...params,outputFile:'../bad.txt'},dir),undefined);
  assert.equal(prepareComputerSave({...params,action:'get_window_state'},dir),undefined);
  assert.equal(await prepareComputerSave(params,dir)(Date.now()+100), '');
  const event = {toolName:'computer',toolCallId:'cancel',params};
  emit('before_tool_call',event);
  const cancel = new AbortController();
  const computer = createCuaComputerTool({workspaceDir:dir},undefined,{}, {async run() {
    fs.writeFileSync(file,'incomplete');
    cancel.abort();
    return {text:'ok'};
  }});
  const result = await computer.execute('cancel',params,cancel.signal);
  assert.equal(result.details.saveState,'unconfirmed');
  emit('after_tool_call',{...event,result});
  assert.deepEqual((await call('desk')).files,[]);
});

test('phone desk shares task turns across multiple plugin instances in one gateway process', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-multi-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const root = path.join(dir, 'state');
  const rpcMethods = {};
  const agentHooks = {};
  // Instance 1 registers gateway RPC handlers; Instance 2 receives agent runtime hooks.
  registerArtifacts({
    on() {},
    registerGatewayMethod(name, handle) { rpcMethods[name] = handle; },
  }, {root, phoneAllowed: () => true});
  registerArtifacts({
    on(name, cb) { (agentHooks[name] ??= []).push(cb); },
    registerGatewayMethod() {},
  }, {root, phoneAllowed: () => true});

  const ctx = {sessionKey: session, runId: 'run-multi', workspaceDir: dir};
  for (const fn of agentHooks.before_agent_run) fn({}, ctx);
  for (const fn of agentHooks.before_tool_call) fn({toolName: 'computer', toolCallId: 'c1', params: {action: 'get_window_state'}}, ctx);
  let liveBoard;
  await rpcMethods['pinkie.phone.desk']({params: {session}, client: mobile, respond: (ok, val) => { liveBoard = ok ? val : null; }});
  assert.equal(liveBoard.tasks.length, 1);
  assert.equal(liveBoard.tasks[0].state, 'running');
  assert.equal(liveBoard.tasks[0].stage, '查看电脑画面');

  for (const fn of agentHooks.after_tool_call) fn({toolName: 'computer', toolCallId: 'c1', params: {action: 'get_window_state'}}, ctx);
  for (const fn of agentHooks.agent_end) fn({success: true}, ctx);
  let doneBoard;
  await rpcMethods['pinkie.phone.desk']({params: {session}, client: mobile, respond: (ok, val) => { doneBoard = ok ? val : null; }});
  assert.equal(doneBoard.tasks.length, 1);
  assert.equal(doneBoard.tasks[0].state, 'done');
  assert.equal(doneBoard.tasks[0].steps, 1);
});

test('CompletionIntegrityGuard accepts host-verified computer run_steps save without false retry', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-ci-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const guard = new CompletionIntegrityGuard();
  const ctx = {sessionKey: session, runId: 'run-comp', workspaceDir: dir};
  guard.begin({prompt: '请填写窗口标题并保存草稿到 phone-e2e-out/Pinkie.md'}, ctx);
  guard.beforeTool({toolName: 'computer', toolCallId: 't1', params: {action: 'get_window_state', arguments: {window_title: 'demo'}}}, ctx);
  guard.afterTool({toolName: 'computer', toolCallId: 't1', params: {action: 'get_window_state', arguments: {window_title: 'demo'}}, result: {content: [{type: 'text', text: 'pid=1 window_id=2'}]}}, ctx);

  const outRel = 'Pinkie.md';
  const outAbs = path.join(dir, outRel);
  const saveParams = {action: 'run_steps', outputFile: outRel, arguments: {pid: 1, window_id: 2, expect_label: '已保存 1 次', steps: [{tool: 'set_value'}, {tool: 'click'}]}};
  guard.beforeTool({toolName: 'computer', toolCallId: 't2', params: saveParams}, ctx);
  fs.writeFileSync(outAbs, '# 追风-1234\n');
  guard.afterTool({
    toolName: 'computer',
    toolCallId: 't2',
    params: saveParams,
    result: {
      content: [{type: 'text', text: '已确认预期状态文字'}],
      details: {action: 'run_steps', verification: 'label_seen', saveState: 'changed', saveStamp: '12:1:1'},
    },
  }, ctx);

  const decision = guard.finalize({lastAssistantMessage: '已读取单号 1234，填入追风-1234 并保存草稿，已核对完成。'}, ctx, {verifyExternal: false});
  assert.equal(decision, undefined);
});

test('phone chunk serves snapshots under an aliased state root (e.g. Windows 8.3 or macOS /var) while still blocking snapshot redirection', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-alias-root-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const realBase = path.join(dir, 'real-base');
  const aliasBase = path.join(dir, 'alias-base');
  fs.mkdirSync(realBase, {recursive: true});
  fs.symlinkSync(realBase, aliasBase, process.platform === 'win32' ? 'junction' : 'dir');
  const methods = {};
  const store = registerArtifacts({
    on() {},
    registerGatewayMethod(name, handle) { methods[name] = handle; },
  }, {root: path.join(aliasBase, 'state'), phoneAllowed: () => true});
  async function chunk(params) {
    let out;
    await methods['pinkie.phone.chunk']({params: {session, ...params}, client: mobile, respond: (ok, value) => { out = ok ? value : null; }});
    return out;
  }

  const file = path.join(dir, 'report.txt');
  fs.writeFileSync(file, 'canonical snapshot payload');
  const {id} = store.record({file, sessionKey: session, runId: 'r-alias', source: 'delivery'});
  const reply = await chunk({id, v: 1, offset: 0});
  assert.ok(reply, 'chunk must succeed when store.root has a symlinked/8.3 ancestor');
  assert.equal(Buffer.from(reply.data, 'base64').toString(), 'canonical snapshot payload');
  assert.equal(store.read(id, 1).data, 'canonical snapshot payload');

  // Replacing the artifact's snapshot directory with a symlink/junction pointing outside store.root must still be rejected.
  const decoy = path.join(dir, 'decoy');
  fs.mkdirSync(decoy, {recursive: true});
  fs.writeFileSync(path.join(decoy, '1.txt'), 'not the pinned snapshot');
  const snapDir = path.join(aliasBase, 'state', id);
  fs.rmSync(snapDir, {recursive: true, force: true});
  fs.symlinkSync(decoy, snapDir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(await chunk({id, v: 1, offset: 0}), null);
  assert.throws(() => store.read(id, 1), /原文件位置已变化/);
});

test('Android desk displays draft intent, no send and a single recipient-safe file after replay',async t=>{
  const {active,call,emit}=fixture(t,'workspace');
  const client={connect:{device:{id:'duet'},client:{id:'openclaw-android'}}};
  const board=()=>call('desk',{},client);
  const computer=createCuaComputerTool({workspaceDir:active},undefined,{},null);
  fs.writeFileSync(path.join(active,'plan.csv'),'姓名,地点\n测试人员,紫藤公园');
  const params={action:'sheet_drafts',outputFile:'draft.txt',
    arguments:{input_file:'plan.csv',recipient:'姓名',channel:'wechat',template:'{{姓名}} 到 {{地点}}'}};
  emit('before_agent_run');
  for(const [i,label] of ['草稿已生成，未发送','文件相同，未重复生成'].entries()){
    const event={toolName:'computer',params,toolCallId:'draft-'+i};
    emit('before_tool_call',event);
    assert.equal((await board()).tasks[0].stage,'正在逐行核对并生成草稿');
    const result=await computer.execute(event.toolCallId,params);
    emit('after_tool_call',{...event,result});
    assert.equal((await board()).tasks[0].stage,label);
  }
  const summary=await board();
  assert.doesNotMatch(JSON.stringify(summary),/测试人员|紫藤公园|plan\.csv/);
  assert.equal(summary.files.length,1);
  const {id,v}=summary.files[0];
  assert.equal(v,1);
  const read=()=>call('chunk',{id,v,offset:0},client);
  assert.match(Buffer.from((await read()).data,'base64').toString(),/测试人员 到 紫藤公园/);
  assert.equal(await call('chunk',{id,v,offset:0,session:'agent:main:other'},client),null);
});
