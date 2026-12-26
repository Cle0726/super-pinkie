import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerArtifacts} from '../services/mode-architecture/artifacts.mjs';

const session = 'agent:main:pinkie-phone';
const mobile = {connect:{device:{id:'paired'},client:{id:'openclaw-ios'}}};
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-shelf-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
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
    for (const handle of hooks[hook]) handle(event, {sessionKey:session, runId, workspaceDir:dir});
  }
  return {dir, store, call, emit, revoke() { enabled = false; }};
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
