import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {createProfile} from '../services/mode-architecture/phone-profile.mjs';
import {registerPhoneMeter} from '../services/mode-architecture/phone-meter.mjs';
import {plan} from '../tools/live-driver/phone-relay.mjs';

function folder(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'profile-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
test('Profiles belong to the logged-in desktop account, never change login, reject stale changes', t=>{
  const root=folder(t);
  let user={username:'alice',displayName:'杨'};
  const service=createProfile(root,()=>user);
  const first=service.get();
  assert.equal(first.displayName,'杨');
  for(const invalid of [{displayName:'  '},{avatar:'https://example.org/a.png'}, {avatar:'x'.repeat(98305)}, {style:'freeform'}, {displayName:'a\nb'}]) {
    assert.throws(()=>service.save({...first,...invalid}));
  }
  const saved=service.save({...first,displayName:' 小杨 ',style:'short',username:'bob'});
  assert.equal(saved.displayName,'小杨');
  assert.match(service.preference(),/简短/);
  assert.throws(()=>service.save(first));
  user={username:'bob'};
  assert.equal(service.get().displayName,'bob');
  assert.equal(service.preference(),'');
  assert.throws(()=>service.save(saved));
  user={username:'alice'};
  assert.deepEqual(createProfile(root,()=>user).get(),saved);
  user=null;
  assert.throws(()=>service.get());
  assert.equal(service.preference(),'');
});
test('Meter separates model calls, failures, batches and tools without ever storing content',t=>{
  const root=folder(t), hooks={};
  let owner='one',time=0;
  const last=registerPhoneMeter({on:(name,fn)=>{hooks[name]=fn;}},root,()=>owner,()=>time);
  const ctx={runId:'private-id',sessionKey:'agent:main:pinkie-phone'};
  const start={callId:'a',...ctx,prompt:'never stored'};
  hooks.model_call_started({...start,sessionKey:'agent:main:main'});
  hooks.agent_end({}, {...ctx,sessionKey:'agent:main:main'});
  assert.equal(last(),undefined);
  hooks.model_call_started(start);
  hooks.model_call_started(start);
  hooks.model_call_ended({...start,outcome:'error'});
  time=5000;
  hooks.model_call_started({...start,callId:'b'});
  const tool={toolName:'computer',toolCallId:'t',params:{action:'run_steps',arguments:{steps:['private','data']}}};
  hooks.after_tool_call(tool,ctx);
  hooks.after_tool_call(tool,ctx);
  time=60000;
  hooks.model_call_ended({...start,callId:'c',durationMs:0,outcome:'completed'});
  hooks.agent_end({},ctx);
  assert.deepEqual(last(),{reads:0,repeats:0,commands:0,batches:1,measured:0,requestBytes:0,recent:{turns:1,calls:3,errors:1,computerTurns:1,computerCalls:3},at:60000,elapsedMs:60000,calls:3,peak60s:2,errors:1,unfinished:1,tools:1,computer:1,batchSteps:2,toolErrors:0,unconfirmed:0});
  owner='two';
  assert.equal(last(),undefined);
  const dir=path.join(root,'phone-usage');
  assert.doesNotMatch(fs.readFileSync(path.join(dir,fs.readdirSync(dir)[0]),'utf8'),/private|never stored/);
});
test('Streaming lab counts text and a split tool call, never prints model content',async ()=>{
  const events=[];
  const chunks=[{content:'progress'},{tool_calls:[{index:0,function:{name:'operate',arguments:'{"field":'}}]},
    {tool_calls:[{index:0,function:{arguments:'1}'}}]}];
  const reply=chunks.map(delta=>'data: '+JSON.stringify({choices:[{delta}]})+'\r\n').join('')+'data: [DONE]\n';
  const result=await plan({tree:'fixture',mode:'edit',key:'not-real',event:(kind,data)=>events.push({kind,...data}),fetchImpl:async()=>new Response(reply)});
  assert.deepEqual(result,{field:1});
  assert.deepEqual(events.map(e=>e.kind),['request','headers','reply-start','response']);
  assert.doesNotMatch(JSON.stringify(events),/not-real|progress|fixture/);
});

test('Phone diagnostics count repeated reads, command calls and flows without storing command text',t=>{
  const root=folder(t), hooks={};
  const last=registerPhoneMeter({on:(k,cb)=>{hooks[k]=cb;}},root,()=> 'account');
  for(let n=0;n<21;n++){
    const ctx={runId:String(n),sessionKey:'agent:main:pinkie-phone'};
    hooks.model_call_ended({callId:'c',outcome:'completed',requestPayloadBytes:901},ctx);
    if(n===20){
      for(const name of ['computer','computer','exec','computer_flow']){
        hooks.after_tool_call({toolName:name,params:name==='computer_flow'?{steps:[{},{}]}:
          {action:'get_window_state',arguments:{window_title:'never write this'}}},ctx);
      }
    }
    hooks.agent_end({},ctx);
  }
  const row=last();
  assert.deepEqual(row.recent,{turns:20,calls:20,errors:0,computerTurns:1,computerCalls:1});
  assert.deepEqual([row.reads,row.repeats,row.commands,row.batches,row.batchSteps,row.requestBytes],[2,1,1,1,2,901]);
  assert.doesNotMatch(JSON.stringify(row),/never write this|lastRead/);
});

test('Truncated tool calls are not executed, even with syntactically complete arguments',async()=>{
  const payload={choices:[{finish_reason:'length',delta:{tool_calls:[{index:0,function:{name:'operate',arguments:'{}'}}]}}]};
  const stream='data: '+JSON.stringify(payload)+'\n\ndata: [DONE]\n';
  await assert.rejects(plan({tree:'fixture',mode:'edit',key:'test',event(){},fetchImpl:async()=>new Response(stream)}),/output limit/);
});

test('Meter preserves numeric token usage when model_call_ended reports usage without storing text', t => {
  const root = folder(t), hooks = {};
  const last = registerPhoneMeter({on: (k, cb) => { hooks[k] = cb; }}, root, () => 'acct');
  const ctx = {runId: 'tok-1', sessionKey: 'agent:main:pinkie-phone'};
  hooks.model_call_started({callId: 'm1'}, ctx);
  hooks.model_call_ended({callId: 'm1', outcome: 'completed', requestPayloadBytes: 1200, usage: {prompt_tokens: 450, completion_tokens: 180, cached_tokens: 100}}, ctx);
  hooks.model_call_started({callId: 'm2'}, ctx);
  hooks.model_call_ended({callId: 'm2', outcome: 'completed', requestPayloadBytes: 900, inputTokens: 300, outputTokens: 90, cachedTokens: 50}, ctx);
  hooks.agent_end({}, ctx);
  const row = last();
  assert.equal(row.inputTokens, 750);
  assert.equal(row.outputTokens, 270);
  assert.equal(row.cachedTokens, 150);
  assert.equal(row.totalTokens, 1020);
  assert.equal(row.requestBytes, 2100);
});

test('Partial token reports do not imply free output or full coverage', t => {
  const hooks = {}, ctx = {runId: 'partial', sessionKey: 'agent:main:pinkie-phone'};
  const last = registerPhoneMeter({on: (k, cb) => { hooks[k] = cb; }}, folder(t), () => 'acct');
  hooks.model_call_ended({callId:'p1', usage:{input_tokens:80, prompt_tokens_details:{cached_tokens:15}}},ctx);
  hooks.model_call_ended({callId:'p2', usage:{input:false, output:[], cached_tokens:'30'}},ctx);
  hooks.agent_end({},ctx);
  const row = last();
  assert.equal(row.calls,2);
  assert.equal(row.tokenMeasured,0);
  assert.equal(row.inputTokens,80);
  assert.equal(row.cachedTokens,15);
  assert.equal(row.outputTokens,undefined);
  assert.equal(row.totalTokens,undefined);
});

test('Released core attempt usage covers multiple requests and never duplicates per-call values', t => {
  const hooks = {}, ctx = {runId:'run',sessionKey:'agent:main:pinkie-phone'};
  const last = registerPhoneMeter({on:(k,cb)=>{hooks[k]=cb;}},folder(t),()=> 'owner');
  for (const callId of ['a','b']) hooks.model_call_ended({callId,outcome:'completed'},ctx);
  hooks.llm_output({usage:{input:300,output:10,cacheRead:20,cacheWrite:2,total:332},assistantTexts:['private']},ctx);
  hooks.llm_output({usage:{input:15,output:4,total:19,cacheRead:'40'}},ctx);
  hooks.llm_output({usage:{input:12345}},{...ctx,sessionKey:'agent:main:main'});
  hooks.agent_end({},ctx);
  const row = last();
  assert.equal(row.calls,2);
  assert.equal(row.tokenSource,'attempt');
  assert.equal(row.tokenMeasured,0);
  assert.equal(row.inputTokens,315);
  assert.equal(row.outputTokens,14);
  assert.equal(row.cachedTokens,20);
  assert.equal(row.cacheWriteTokens,2);
  assert.equal(row.totalTokens,351);
  assert.doesNotMatch(JSON.stringify(row),/private|12345/);
  hooks.model_call_ended({callId:'c',usage:{input:5,output:7}},ctx);
  hooks.llm_output({usage:{input:5,output:7,total:12}},ctx);
  hooks.agent_end({},ctx);
  assert.equal(last().inputTokens,5);
  assert.equal(last().outputTokens,7);
  assert.equal(last().tokenMeasured,1);
  assert.equal(last().tokenSource,undefined);
});

test('Embedded agent_end can precede llm_output; late usage stays with the right phone turn', t => {
  let owner = 'one', now = 0;
  const hooks = {};
  const last = registerPhoneMeter({on:(k,cb)=>{hooks[k]=cb;}},folder(t),()=>owner,()=>++now);
  const ctx = runId => ({runId,sessionKey:'agent:main:pinkie-phone'});
  for (const id of ['a','b','c']) {
    hooks.model_call_ended({callId:id,outcome:'completed'},ctx(id));
    hooks.agent_end({messages:[{text:'never stored'}]},ctx(id));
  }
  hooks.llm_output({usage:{input:512,output:35,total:547}},ctx('b'));
  hooks.llm_output({usage:{input:23,output:7,total:30}},ctx('a'));
  hooks.llm_output({usage:{input:1}},ctx('b'));
  assert.equal(last().totalTokens,547);
  assert.equal(last().recent.calls,2);
  owner='two';
  hooks.llm_output({usage:{input:9999}},ctx('c'));
  assert.equal(last(),undefined);
  owner='one';
  assert.equal(last().recent.turns,2);
});
