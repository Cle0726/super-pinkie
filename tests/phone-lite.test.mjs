import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {hasLiteProfile, isLitePhone, PHONE_LITE_GUIDE, litePhoneContext} from '../services/mode-architecture/phone-memory.mjs';
import {registerPhoneMeter} from '../services/mode-architecture/phone-meter.mjs';
import {registerPhoneWork} from '../services/mode-architecture/phone-work.mjs';
import {MODE_AGENTS, registerSessionLineage} from '../services/mode-architecture/session-lineage.mjs';
import {registerRichRuntime} from '../services/mode-architecture/rich-runtime.mjs';
import {ProjectScope} from '../services/project-scope/index.mjs';

const sessionKey = 'agent:phone:pinkie-phone';
const old = 'agent:main:pinkie-phone';
const profile = {id:'phone',name:'手机碧琪',workspace:'workspace-phone',contextInjection:'never',contextTokens:65536,
  heartbeat:{every:'0m'},memorySearch:{enabled:false},skills:[],tools:{allow:['clekk_memory','web_search','web_fetch','cron','school_timetable','daily_briefing',
    'phone_card','ask_user','pinkie_session_start','pinkie_mode_ask','pinkie_session_message','pinkie_session_list']}};

function setup(t, agent = profile, status = () => ({enabled:true})) {
  const sharedDir=fs.mkdtempSync(path.join(os.tmpdir(),'pb3-'));
  t.after(()=>fs.rmSync(sharedDir,{recursive:true,force:true}));
  const stateDir=path.join(sharedDir,'state');
  const methods={}, hooks={}, tools={}, sent=[];
  const config={agents:{list:[{id:'main'},structuredClone(agent)]}};
  const api={config,on(n,fn){(hooks[n]??=[]).push(fn);},registerTool(fn,{name}){tools[name]=fn;},
    registerGatewayMethod(n,fn){methods[n]=fn;}};
  const entries=new Map([sessionKey,old,'agent:phone:main'].map(key=>[key,{key,sessionId:key}]));
  const access={
    entry: async key=>entries.get(key),
    async rpc(method,p){
      if(method==='sessions.list')return {sessions:[...entries.values()]};
      if(method==='chat.history')return {messages:[]};
      if(method==='sessions.patch')return {ok:true};
      if(method==='sessions.create'){
        const row={key:p.key,label:p.label,sessionId:p.key};
        entries.set(p.key,row);
        return row;
      }
      if(method==='chat.send'){sent.push(p);return {runId:p.idempotencyKey};}
      throw Error(method);
    },
  };
  const work=registerPhoneWork(api,{sharedDir,stateDir,access,phone:{status},memoryOwner:()=>'one',slot:{}});
  const meter={};
  const latest=registerPhoneMeter({on(n,cb){meter[n]=cb;}},stateDir,()=>'one');
  const line=registerSessionLineage(api,{root:path.join(sharedDir,'sessions'),titles:{access,record(){}},schedule(){},config:()=>config});
  async function summary(summaryOnly=true){
    let result;
    await methods['pinkie.phone.memory.list']({params:{summaryOnly},respond(ok,out){assert.equal(ok,true);result=out;}});
    return result;
  }
  return {stateDir,summary,config,hooks,tools,work,line,sent,meter,latest};
}

test('do not switch chats unless both a private, complete profile and preference adapter are available',async t=>{
  const before={scope:'phone',routing:'pinkie-phone',count:0};
  for(const a of [{},{...profile,default:true},{...profile,skills:['heavy']},
    {...profile,tools:{...profile.tools,alsoAllow:['exec']}},{...profile,contextTokens:128000}]){
    const f=setup(t,a);
    f.work.phoneMemory.sharedPreferences=()=>'';
    assert.equal(hasLiteProfile(f.config),false);
    assert.deepEqual(await f.summary(),before);
  }
  const f=setup(t);
  assert.deepEqual(await f.summary(),before);
  f.work.phoneMemory.sharedPreferences=()=>'';
  assert.deepEqual(await f.summary(),{...before,liteSession:sessionKey});
  assert.equal((await f.summary(false)).liteSession,undefined);
  assert.equal(hasLiteProfile({agents:{entries:{main:{},phone:profile}}}),true);
});

test('a lost phone link or partial rollback withdraws only the new-chat offer, without disrupting existing chats',async t=>{
  let enabled=true;
  const f=setup(t,profile,()=>{
    if (enabled===null) throw new Error('connection service restarting');
    return {enabled};
  });
  const memory=f.work.phoneMemory;
  memory.sharedPreferences=()=>'';
  memory.remember({text:'我喜欢喝热牛奶',source:'phone-ui'});
  const fallback={scope:'phone',routing:'pinkie-phone',count:1};
  const ready={...fallback,liteSession:sessionKey};
  const names=['phone_card','daily_briefing','school_timetable'];
  assert.deepEqual(await f.summary(),ready);
  for (enabled of [false,null]) {
    assert.deepEqual(await f.summary(),fallback);
    for (const name of names) assert.equal(f.tools[name]({sessionKey}),null);
  }
  enabled=true;
  assert.deepEqual(await f.summary(),ready);
  for (const name of names) assert.equal(f.tools[name]({sessionKey}).name,name);
  const agents=f.config.agents.list;
  const phone=agents.pop();
  assert.deepEqual(await f.summary(),fallback);
  agents.push(phone);
  assert.deepEqual(await f.summary(),ready);
  delete memory.sharedPreferences;
  assert.deepEqual(await f.summary(),fallback);
  assert.equal((await f.summary(false)).records[0].text,'我喜欢喝热牛奶');
  assert.deepEqual(f.sent,[]);
});

test('light prompt is bounded and never captures synthetic turns, desktop chats or child briefs as preferences',t=>{
  const f=setup(t), seen=[];
  const ctx={sessionKey,agentId:'phone',runId:'id'};
  const memory=f.work.phoneMemory;
  memory.sharedPreferences=({prompt})=>{seen.push(prompt);return '通用称呼'.repeat(200);};
  assert.ok(PHONE_LITE_GUIDE.length<2000);
  for(const key of [old,'agent:phone:main',sessionKey+'-bad','agent:project:pinkie-child:abc']){
    assert.equal(isLitePhone(key),false);
    assert.equal(litePhoneContext(memory,{prompt:'请记住桌面内容'},{...ctx,sessionKey:key}),undefined);
  }
  assert.ok(isLitePhone(sessionKey+'-12345678-1234-1234-1234-123456789abc'));
  assert.equal(litePhoneContext(memory,{prompt:'请记住习惯'},{...ctx,agentId:'main'}),undefined);
  const hook=f.hooks.before_prompt_build[0];
  const prompt='以后都叫我小陈';
  const result=hook({prompt},ctx);
  assert.equal(result.appendSystemContext,PHONE_LITE_GUIDE);
  assert.ok(result.appendContext.length<550);
  hook({prompt:'请记住只在手机上回答简短一点'},ctx);
  hook({prompt,runId:'pinkie-session-wake-1'},ctx);
  hook({prompt:'请记住不属于用户的提醒'},{...ctx,trigger:'cron'});
  assert.deepEqual(seen,[prompt,'','','']);
  assert.deepEqual(memory.list().records.map(r=>r.text),['请记住只在手机上回答简短一点']);
});

test('rich desktop rules never request plan_update or an unavailable research skill on a lite chat',async t=>{
  const f=setup(t);
  let prompt,arm;
  registerRichRuntime({
    config:f.config,
    runtime:{config:{current:()=>f.config}},
    on(n,fn){if(n==='before_prompt_build')prompt=fn;},
    registerGatewayMethod(n,fn){if(n==='pinkie.research.arm')arm=fn;},
    registerHttpRoute(){},
  },{stateDir:f.stateDir});
  const ask=key=>prompt({prompt:'做一个网页'},{sessionKey:key});
  assert.match(ask(old).appendSystemContext,/plan_update/);
  assert.match(ask('agent:project:main').appendSystemContext,/pinkie-deep-research/);
  assert.equal(ask(sessionKey),undefined);
  assert.equal(ask(sessionKey+'-12345678-1234-1234-1234-123456789abc'),undefined);
  await arm({params:{sessionKey,on:true},respond(ok){assert.ok(ok);}});
  const requested=ask(sessionKey);
  assert.doesNotMatch(JSON.stringify(requested),/plan_update|pinkie-deep-research/);
  assert.match(requested.appendContext,/project/);
});

test('single phone task uses fresh restricted tools, never a reverse dispatch target or desktop project folder',async t=>{
  const f=setup(t);
  const ctx={sessionKey,runId:'user-turn'};
  const start=f.tools.pinkie_session_start(ctx);
  const ask=f.tools.pinkie_mode_ask(ctx);
  assert.deepEqual(start.parameters.required,['mode','title','prompt']);
  for(const tool of [start,ask])assert.deepEqual(tool.parameters.properties.mode.enum,['project','ideas','learning']);
  assert.deepEqual(Object.keys(MODE_AGENTS),['chat','project','ideas','learning']);
  assert.ok(f.tools.pinkie_session_start({sessionKey:old}).parameters.properties.initiation);
  const scope=new ProjectScope({stateRoot:f.stateDir});
  assert.throws(()=>scope.bind(sessionKey,f.stateDir));
  const job={mode:'project',title:'周报',prompt:'做一份两页的周报 PPT。',initiation:'user_asked',context:'fork',folder:'private'};
  assert.equal((await start.execute('no-user',job)).isError,true);
  f.meter.before_agent_run({},ctx);
  f.line.begin({prompt:'不要带给子会话的用户原话'},ctx);
  f.line.autoSplit=()=>false;
  assert.equal((await start.execute('opt-out',job)).isError,true);
  f.line.autoSplit=()=>true;
  for(const mode of ['chat','unrestricted','phone','']){
    assert.equal((await start.execute('no-'+mode,{...job,mode})).isError,true);
    assert.equal((await ask.execute('no-'+mode,{mode,question:'哪个？'})).isError,true);
  }
  assert.equal(f.sent.length,0);
  const result=await start.execute('ok',job);
  assert.equal(result.isError,undefined,JSON.stringify(result));
  assert.match(result.details.key,/^agent:project:pinkie-child:/);
  assert.match(f.sent[0].message,/交付文件/);
  const jobCtx={sessionKey:result.details.key,runId:f.sent[0].idempotencyKey};
  for(const c of [ctx,jobCtx]){
    f.meter.model_call_ended({callId:'x',outcome:'completed',usage:{total:123}},c);
    f.meter.agent_end({},c);
  }
  assert.equal(f.latest().taskUsage.totalTokens,246);
  assert.doesNotMatch(f.sent[0].message,/用户原话|private/);
  assert.equal(f.line.lineage()[result.details.key].fromMode,'phone');
  f.config.agents.list.pop();
  assert.equal((await start.execute('no-agent',job)).isError,true);
  assert.equal(f.sent.length,1);
});
