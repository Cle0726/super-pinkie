import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {registerArtifacts, prepareComputerSave} from '../services/mode-architecture/artifacts.mjs';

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
  const {dir, call, emit} = fixture(t);
  const file = path.join(dir, 'demo.pdf');
  const content = Buffer.alloc(612345, 0x51);
  emit('before_agent_run', {prompt:'private prompt'});
  const tool = {toolName:'write',toolCallId:'a1',params:{path:file}};
  emit('before_tool_call', tool);
  assert.equal((await call('desk')).tasks[0].stage, '写入文件');
  fs.writeFileSync(file, content);
  emit('after_tool_call', tool);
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
  const event = {toolName:'computer',toolCallId:'gui-1',params:{action:'hotkey',outputFile:file}};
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
  const params = {action:'hotkey',outputFile:'note.txt'};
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
