import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import path from 'node:path';
import {registerArtifacts} from '../services/mode-architecture/artifacts.mjs';
import {SessionLineage} from '../services/mode-architecture/session-lineage.mjs';
import {registerPhoneWork} from '../services/mode-architecture/phone-work.mjs';
import {connectPhoneTasks, registerPhoneMeter} from '../services/mode-architecture/phone-meter.mjs';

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
  const store = registerArtifacts({on(name,cb) {
    const previous=hooks[name];
    hooks[name]=(e,c)=>{previous?.(e,c);return cb(e,c);};
  },registerGatewayMethod(n,cb){methods[n]=cb;}},
    {root:path.join(sharedDir,'artifacts'),stateDir,home:sharedDir,phoneAllowed:()=>allowed});
  const line = new SessionLineage(api,{root:path.join(sharedDir,'sessions'),titles:{access,record:noop},schedule:noop,askTimeoutMs:500});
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
  return {rpc,start,write,report,hooks,count,ctx,line,sent,latest,sharedDir,stateDir,change:id=>{owner=id;},revoke:()=>{allowed=false;}};
}

test('delegated delivery: grant only the named immutable version to its origin; revoke on account or access change',async t=>{
  const f=fixture(t),{child}=await f.start();
  const a=f.write(child,'周报.pptx','first');
  const b=f.write(child,'草稿.md','private','delivery');
  assert.deepEqual((await f.rpc('desk')).files,[]);
  assert.equal((await f.rpc('desk')).tasks[0].state,'running');
  f.hooks.agent_end({success:true},child);
  await f.report(child,'周报已完成。\n交付文件：周报.pptx');
  const board=await f.rpc('desk');
  assert.deepEqual(board.files.map(r=>r.title),['周报.pptx']);
  assert.equal(board.files[0].ready,true);
  const row=board.tasks.find(task=>task.id===board.files[0].run);
  assert.equal(row.state,'done');
  assert.equal('account' in row,false);
  assert.match(row.stage,/周报.pptx/);
  assert.deepEqual((await f.rpc('desk',{session:other})).tasks,[]);
  assert.equal(JSON.stringify(board).includes('草稿'),false);
  const newer=f.write(child,'周报.pptx','second');
  const got=await f.rpc('chunk',a);
  assert.equal(Buffer.from(got.data,'base64').toString(),'first');
  for (const x of [b,newer,{...a,session:other},{...a,session:'agent:main:main'}]) assert.equal(await f.rpc('chunk',x),null);
  f.change('two');
  assert.deepEqual((await f.rpc('desk')).tasks,[]);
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
  const {tasks,usage}=await f.rpc('desk');
  assert.equal(usage.latest.totalTokens,32500);
  assert.deepEqual(tasks.filter(t=>t.taskUsage).map(t=>t.taskUsage.totalTokens),[32500]);
  assert.equal(tasks.some(t=>t.id===manual.runId),false);
  assert.equal((await f.rpc('desk',{session:other})).tasks.length,0);
  assert.equal(usage.latest.inputTokens,29000);
  assert.equal(usage.latest.outputTokens,3500);
  assert.equal(usage.latest.calls,4);
  assert.equal(usage.latest.complete,true);
  assert.equal(f.latest().taskUsage.totalTokens,32500);
  assert.equal(JSON.stringify(usage).includes(child.sessionKey),false);
  f.change('two');
  assert.equal((await f.rpc('desk')).usage?.latest,undefined);
});

test('actual session begin/end publishes named child files but not a failure, a path, another job or consultation',async t=>{
  const f=fixture(t),{p,child}=await f.start('user-turn');
  const prompt=f.sent.at(-1).message;
  assert.match(prompt,/交付文件/);
  f.line.begin({prompt,runId:child.runId},child);
  const first=f.write(child,'一.pdf','a');
  const second=f.write(child,'二.docx','b');
  const extra=f.write(child,'three.md','private');
  const text='交付文件：一.pdf\n交付文件：二.docx\n交付文件：../three.md';
  f.count(p,10,20);
  f.hooks.agent_end({},p);
  f.count(child,110,40);
  f.hooks.agent_end({},child);
  await f.line.ended({success:true,runId:child.runId,messages:[{role:'assistant',content:text,stopReason:'stop'}]},child);
  assert.deepEqual((await f.rpc('desk')).files.map(v=>v.id).sort(),[first.id,second.id].sort());
  assert.equal(await f.rpc('chunk',extra),null);
  const job=await f.start('second',other);
  const different=f.write(job.child,'失败.md','failed');
  await f.report(job.child,'交付文件：失败.md',{failed:true});
  assert.equal(await f.rpc('chunk',{...different,session:other}),null);
  assert.equal(await f.rpc('chunk',{...first,session:other}),null);
  assert.deepEqual((await f.rpc('desk',{session:other})).files,[]);
  assert.equal((await f.rpc('desk')).usage.latest.totalTokens,180);
  const ledger=path.join(f.stateDir,'phone-tasks');
  const data=fs.readFileSync(path.join(ledger,fs.readdirSync(ledger)[0]),'utf8');
  assert.doesNotMatch(data,/three\.md|\.docx|pdf|交付|agent:|user-turn|pinkie-child/);
});

test('unknown receipts remain partial; a repeated report never changes the version and partial use is not billed as zero',async t=>{
  const f=fixture(t), {p,child}=await f.start();
  f.count(p,7,13);
  f.hooks.agent_end({},p);
  f.count(child,4,6,'c1');
  f.hooks.model_call_ended({callId:'c2',outcome:'error'},child);
  f.hooks.agent_end({success:false},child);
  const task=f.latest().taskUsage;
  assert.equal(task.complete,false);
  assert.equal(task.totalTokens,undefined);
  assert.equal(task.knownTokens,30);
  assert.equal(task.errors,1);
  assert.equal(task.missing,1);
  assert.equal(f.latest().today.totalTokens,undefined);
  assert.equal(f.latest().last7Days.knownTokens,30);
  const a=f.write(child,'a.pdf','A');
  await f.report(child,'交付文件：a.pdf');
  const replacement=f.write(child,'a.pdf','B');
  await f.report(child,'交付文件：a.pdf');
  assert.equal((await f.rpc('desk')).files[0].v,a.v);
  assert.equal(await f.rpc('chunk',replacement),null);
});

test('receipt gaps in an attempt chain keep the task partial and duplicate attempt ids count only once',async t=>{
  const f=fixture(t), p=f.ctx(parent,'attempts');
  f.hooks.model_call_started({callId:'c1'},p);
  f.hooks.llm_output({attemptId:'1',usage:{input:100,output:10,total:110}},p);
  f.hooks.llm_output({attemptId:'1',usage:{input:100,output:10,total:110}},p);
  f.hooks.llm_output({attemptId:'2',usage:{input:4}},p);
  f.hooks.agent_end({},p);
  assert.equal(f.latest().taskUsage.knownTokens,110);
  assert.equal(f.latest().taskUsage.totalTokens,undefined);
  assert.equal(f.latest().taskUsage.complete,false);
});

test('a genuine watchdog completion or a new revision can return a file, unrelated desktop edits cannot',async t=>{
  const f=fixture(t),{child}=await f.start();
  const end=async(c,name)=>{
    f.hooks.before_agent_run({},c);
    f.line.begin({prompt:f.sent.at(-1).idempotencyKey===c.runId?f.sent.at(-1).message:'[pinkie-watchdog]'},c);
    const file=f.write(c,name,c.runId);
    f.count(c,70,30);
    f.hooks.agent_end({success:true},c);
    await f.line.ended({success:true,messages:[{role:'assistant',content:'交付文件：'+name,stopReason:'stop'}]},c);
    return file;
  };
  const retry=f.ctx(child.sessionKey,'pinkie-watchdog-'+child.runId+'-1');
  const first=await end(retry,'提案.pdf');
  assert.ok(await f.rpc('chunk',first));
  const unrelated=await end(f.ctx(child.sessionKey,'pinkie-watchdog-other-1'),'无关.pdf');
  assert.equal(await f.rpc('chunk',unrelated),null);
  const next=f.ctx(parent,'new-turn');
  f.hooks.before_agent_run({},next);
  f.line.begin({prompt:'改成红色'},next);
  f.count(next,5,5);
  f.hooks.agent_end({},next);
  await f.line.message(parent,child.sessionKey,'改成红色再交付','revision-2');
  const second=await end(f.ctx(child.sessionKey,f.sent.at(-1).idempotencyKey),'提案.pdf');
  assert.ok(await f.rpc('chunk',second));
  assert.ok(await f.rpc('chunk',first));
  assert.equal(f.latest().taskUsage.totalTokens,110);
  const {tasks}=await f.rpc('desk');
  const labels=tasks.filter(t=>t.taskUsage);
  assert.equal(labels.length,2);
  assert.equal(labels[0].taskUsage.totalTokens,110);
  assert.equal(labels[1].taskUsage.complete,false);
});

// A second Node process cannot see the runner's symbol caches or live turns.
function coldDesk(f,session,owner='one'){
  const script=`
    import {registerArtifacts} from './services/mode-architecture/artifacts.mjs';
    import {connectPhoneTasks} from './services/mode-architecture/phone-meter.mjs';
    import path from 'node:path';
    const [root,session,owner]=process.argv.slice(1);
    const stateDir=path.join(root,'state'),methods={};
    connectPhoneTasks(root,stateDir,()=>owner);
    registerArtifacts({registerGatewayMethod(n,cb){methods[n]=cb;}},
      {root:path.join(root,'artifacts'),stateDir,home:root,phoneAllowed:()=>true});
    const client={connect:{device:{id:'paired'},client:{id:'openclaw-ios'}}};
    async function get(method,props={}){
      let result;
      await methods['pinkie.phone.'+method]({params:{session,...props},client,respond(ok,r){if(ok)result=r;}});
      return result;
    }
    const board=await get('desk',{deliveryVersions:true});
    const contents=[];
    for(const {id,v} of board.files){
      const part=await get('chunk',{id,v,offset:0});
      contents.push(part?Buffer.from(part.data,'base64').toString():null);
    }
    console.log(JSON.stringify({board,contents}));`;
  const env={...process.env};
  delete env.NODE_TEST_CONTEXT;
  return JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',script,f.sharedDir,session,owner],
    {cwd:fileURLToPath(new URL('../',import.meta.url)),env,encoding:'utf8',timeout:15000,windowsHide:true}));
}

test('out-of-order jobs: old clients get unique files, new clients keep both delivered versions across restart',async t=>{
  const f=fixture(t);
  const first=await f.start('a'),second=await f.start('b');
  const a=f.write(first.child,'提案.pdf','A');
  const b=f.write(second.child,'提案.pdf','B');
  for(const [job,units] of [[first,40],[second,60]]){
    for(const ctx of [job.p,job.child]){
      f.count(ctx,units,10);
      f.hooks.agent_end({success:true},ctx);
    }
  }
  await Promise.all([second,first].map(job=>f.report(job.child,'交付文件：提案.pdf')));
  f.write(second.child,'提案.pdf','not delivered');
  assert.equal((await f.rpc('desk')).files.length,1);
  const list=(await f.rpc('desk',{deliveryVersions:true})).files;
  assert.deepEqual(list.map(file=>file.v),[b.v,a.v]);
  const {board,contents}=coldDesk(f,parent);
  assert.deepEqual(contents,['B','A']);
  assert.deepEqual(board.tasks.map(r=>r.taskUsage.totalTokens),[140,100]);
  assert.ok(board.tasks.every(row=>row.restored && row.state==='done'));
  assert.equal(board.usage.today.totalTokens,240);
  assert.doesNotMatch(JSON.stringify(board),/agent:project:|not delivered|phone-tasks/);
  assert.deepEqual(coldDesk(f,other).board.files,[]);
  assert.deepEqual(coldDesk(f,parent,'two').board.files,[]);
  assert.deepEqual(coldDesk(f,parent,'two').board.tasks,[]);
});

test('oversized, empty, removed and changed originals never substitute bytes for the granted version',async t=>{
  const f=fixture(t), {child}=await f.start();
  const large=f.write(child,'超限.pptx',Buffer.alloc(20*1024*1024+1));
  const empty=f.write(child,'空文件.pdf','');
  const removed=f.write(child,'缺副本.pdf','old');
  await f.report(child,'交付文件：超限.pptx\n交付文件：空文件.pdf\n交付文件：缺副本.pdf');
  fs.unlinkSync(path.join(f.sharedDir,'artifacts',removed.id,removed.v+'.pdf'));
  fs.writeFileSync(path.join(f.sharedDir,'缺副本.pdf'),'new');
  const board=await f.rpc('desk',{deliveryVersions:true});
  assert.equal(board.files.length,3);
  assert.ok(board.files.every(item=>!item.ready));
  for(const file of [large,empty,removed])assert.equal(await f.rpc('chunk',file),null);
});

test('a late single-call receipt updates its own job once, not an unrelated session, account or turn',async t=>{
  const f=fixture(t),{p,child}=await f.start();
  f.count(p,100,10);
  f.hooks.agent_end({},p);
  f.hooks.model_call_ended({callId:'request',outcome:'completed'},child);
  f.hooks.agent_end({},child);
  const late={attemptId:'late',usage:{input:20,output:2,cacheRead:15,cacheWrite:3,total:40}};
  f.hooks.llm_output(late,{...child,sessionKey:other});
  f.change('two');
  f.hooks.llm_output(late,child);
  f.change('one');
  assert.equal(f.latest().taskUsage.complete,false);
  f.hooks.llm_output(late,child);
  f.hooks.llm_output(late,child);
  const usage=f.latest();
  assert.equal(usage.taskUsage.totalTokens,150);
  assert.equal(usage.taskUsage.cachedTokens,15);
  assert.equal(usage.taskUsage.cacheWriteTokens,3);
  assert.equal(usage.taskUsage.calls,2);
  assert.equal(usage.recent.turns,1);
  assert.equal(coldDesk(f,parent).board.usage.latest.totalTokens,150);
});

test('calendar totals use the actual day of each run, while the original job spans midnight',t=>{
  const f=fixture(t);
  let at=new Date(2026,11,27,23,59,50).getTime();
  const book=connectPhoneTasks(f.sharedDir,f.stateDir,()=>'one',()=>at);
  const p=book.start(parent,'p');
  book.finish(p,{totalTokens:100});
  const child='agent:project:pinkie-child:job';
  assert.equal(book.delegate(parent,'p',child,'c',false),true);
  at+=20000; // Job waited in the queue across midnight.
  book.finish(book.start(child,'c'),{totalTokens:400});
  const stats=book.profile();
  assert.equal(stats.today.totalTokens,400);
  assert.equal(stats.last7Days.totalTokens,500);
  assert.equal(stats.taskUsage.totalTokens,500);
  at=new Date(2027,0,3,12).getTime();
  assert.equal(book.profile().last7Days.totalTokens,400);
});

test('a consultation counts toward its own task without publishing a file',async t=>{
  const f=fixture(t),p=f.ctx(parent,'asking');
  f.hooks.before_agent_run({},p);
  const answer=f.line.ask(parent,p.runId,{mode:'ideas',question:'选哪种颜色'},'ask-1');
  await new Promise(resolve=>setImmediate(resolve));
  const sent=f.sent.at(-1);
  const child=f.ctx(sent.sessionKey,sent.idempotencyKey);
  f.line.begin({prompt:sent.message},child);
  const a=f.write(child,'参考.md','no');
  f.count(child,120,10);
  f.hooks.agent_end({},child);
  await f.line.ended({success:true,runId:child.runId,messages:[{role:'assistant',content:'交付文件：参考.md',stopReason:'stop'}]},child);
  await answer;
  f.count(p,25,5);
  f.hooks.agent_end({},p);
  const usage=f.latest().taskUsage;
  assert.equal(usage.kind,'consult');
  assert.equal(usage.totalTokens,160);
  assert.equal(await f.rpc('chunk',a),null);
});
