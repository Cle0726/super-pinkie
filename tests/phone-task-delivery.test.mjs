import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerArtifacts} from '../services/mode-architecture/artifacts.mjs';
import {SessionLineage} from '../services/mode-architecture/session-lineage.mjs';
import {registerPhoneWork} from '../services/mode-architecture/phone-work.mjs';
import {registerPhoneMeter} from '../services/mode-architecture/phone-meter.mjs';

const parent = 'agent:main:pinkie-phone';
const other = parent + '-12345678-1234-1234-1234-123456789abc';
const client = {connect:{device:{id:'paired'},client:{id:'openclaw-android'}}};
function fixture(t) {
  const sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb1-'));
  t.after(() => fs.rmSync(sharedDir, {recursive:true, force:true}));
  const stateDir = path.join(sharedDir, 'state');
  let owner = 'one', allowed = true;
  const memoryOwner = () => owner;
  const methods = {}, hooks = {}, sent = [];
  const entries = new Map([parent, other].map(key => [key,{key,sessionId:key}]));
  const access = {
    entry: async key => entries.get(key),
    async rpc(method, p) {
      if (method === 'pinkie.project.bind') return {binding:null};
      if (method === 'sessions.list') return {sessions:[...entries.values()]};
      if (method === 'chat.history') return {messages:[]};
      if (method === 'sessions.patch') return {ok:true};
      if (method === 'sessions.create') {
        const child = {key:p.key, label:p.label, sessionId:p.key};
        entries.set(p.key,child);
        return child;
      }
      if (method === 'chat.send') { sent.push(p); return {runId:p.idempotencyKey}; }
      throw Error(method);
    },
  };
  const noop = () => {};
  const api = {on:noop,registerTool:noop,registerGatewayMethod:noop};
  const latest = registerPhoneMeter({on(name,cb) {hooks[name]=cb;}},stateDir,memoryOwner);
  registerPhoneWork(api,{stateDir,sharedDir,memoryOwner,access,phone:{status:()=>({enabled:true})},slot:{}});
  const store = registerArtifacts({on:noop,registerGatewayMethod(n,cb){methods[n]=cb;}},
    {root:path.join(sharedDir,'artifacts'),stateDir,home:sharedDir,phoneAllowed:()=>allowed});
  const line = new SessionLineage(api,{root:path.join(sharedDir,'sessions'),titles:{access,record:noop},schedule:noop});
  const ctx = (sessionKey,runId) => ({sessionKey,runId});
  async function rpc(method, p = {}) {
    let response;
    await methods['pinkie.phone.'+method]({client,params:{session:parent,...p},respond(ok,out){response=ok?out:null;}});
    return response;
  }
  function write(c,name,content,source='tool') {
    const file=path.join(sharedDir,name);
    fs.writeFileSync(file,content);
    const row=store.record({...c,file,source});
    return {id:row.id,v:row.versions.at(-1).v,offset:0};
  }
  const start=async (id='r1',session=parent) => {
    const p=ctx(session,id);
    hooks.before_agent_run({},p);
    const {key}=await line.start(session,id,{title:'周报',prompt:'请制作周报和配套材料。',mode:'project',initiation:'user_asked'},'call-'+id);
    const child=ctx(key,sent.at(-1).idempotencyKey);
    hooks.before_agent_run({},child);
    return {p,child};
  };
  const report=async (c,body,options={})=>line.report(c.sessionKey,line.lineage()[c.sessionKey],body,c.runId,options);
  const count=(c,input,output,callId='call',outcome='completed')=>hooks.model_call_ended({callId,outcome,usage:{input,output}},c);
  return {rpc,start,write,report,hooks,count,ctx,line,sent,latest,stateDir,change:id=>{owner=id;},revoke:()=>{allowed=false;}};
}

test('delegated delivery: grant only the named immutable version to its origin; revoke on account or access change',async t=>{
  const f=fixture(t),{child}=await f.start();
  const a=f.write(child,'周报.pptx','first');
  const b=f.write(child,'草稿.md','private','delivery');
  assert.deepEqual((await f.rpc('desk')).files,[]);
  await f.report(child,'周报已完成。\n交付文件：周报.pptx');
  const board=await f.rpc('desk');
  assert.deepEqual(board.files.map(r=>r.title),['周报.pptx']);
  assert.equal(board.files[0].ready,true);
  assert.equal(JSON.stringify(board).includes('草稿'),false);
  const newer=f.write(child,'周报.pptx','second');
  const got=await f.rpc('chunk',a);
  assert.equal(Buffer.from(got.data,'base64').toString(),'first');
  for (const x of [b,newer,{...a,session:other},{...a,session:'agent:main:main'}]) assert.equal(await f.rpc('chunk',x),null);
  f.change('two');
  assert.deepEqual((await f.rpc('desk')).files,[]);
  assert.equal(await f.rpc('chunk',a),null);
  f.change('one');
  assert.equal((await f.rpc('desk')).files.length,1);
  f.revoke();
  assert.equal(await f.rpc('chunk',a),null);
});

test('one task: phone + project + retry + report wake count once, including late and duplicate events',async t=>{
  const f=fixture(t),{p,child}=await f.start();
  f.count(p,4000,200);
  f.hooks.agent_end({},p);
  f.count(child,21000,3000);
  f.count(child,21000,3000);
  f.hooks.agent_end({},child);
  const retry=f.ctx(child.sessionKey,'pinkie-watchdog-'+child.runId+'-1');
  f.hooks.model_call_started({callId:'r'},retry);
  f.hooks.agent_end({messages:[]},retry);
  f.hooks.llm_output({usage:{input:3000,output:200,total:3200}},retry);
  f.hooks.llm_output({usage:{input:3000,output:200,total:3200}},retry);
  const manual=f.ctx(child.sessionKey,'desktop-followup');
  f.count(manual,900,900);
  f.hooks.agent_end({},manual);
  await f.report(child,'完成');
  f.line.reserved.clear();
  await f.line.drainParent(parent);
  const wake=f.ctx(parent,f.sent.at(-1).idempotencyKey);
  assert.match(wake.runId,/^pinkie-session-wake-/);
  f.count(wake,1000,100);
  f.hooks.agent_end({},wake);
  const usage=(await f.rpc('desk')).usage;
  assert.equal(usage.latest.totalTokens,32500);
  assert.equal(usage.latest.inputTokens,29000);
  assert.equal(usage.latest.outputTokens,3500);
  assert.equal(usage.latest.calls,4);
  assert.equal(usage.latest.complete,true);
  assert.equal(f.latest().taskUsage.totalTokens,32500);
  assert.equal(JSON.stringify(usage).includes(child.sessionKey),false);
  f.change('two');
  assert.equal((await f.rpc('desk')).usage?.latest,undefined);
});
