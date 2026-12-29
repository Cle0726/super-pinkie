import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';
import {transfers} from '../services/mode-architecture/file-transfer.mjs';

function setup(t){
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'upload-submit-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const files=['封面.png','作业.pdf'].map(n=>path.join(dir,n));
  files.forEach(f=>fs.writeFileSync(f,'abc'));
  const record={transferText:'上传 '+files.join(' ')+' 给 test@example.org，目录 '+dir,paths:new Set(),userOrigin:true};
  transfers.bind({record:()=>({record})},null,{full:true});
  const state={stage:'uploading',documentToken:'page1',origin:'https://study.test',progress:[30],groups:[],extra:false,recipientOK:true};
  let clicks=0,uploads=0;
  const servers={environment:{},request:async(op,p)=>{
    if(op==='status')return {ok:true,result:{url:state.origin}};
    if(op==='upload'){
      uploads++;
      if(state.interrupted)throw Error('connection closed');
      const selected=p.items.map(({name,size})=>({name,size}));
      state.groups.push({field:p.selector,files:selected});
      return {ok:true,result:{selected,documentToken:state.documentToken}};
    }
    if(op==='snapshot')return {ok:true,result:structuredClone(state)};
    if(op==='click'){
      clicks++;
      if(p.name==='取消上传')state.stage='failed';
      else assert.deepEqual(JSON.parse(p.fileSubmit),state);
      return {ok:true,result:{}};
    }
    throw Error('unexpected command');
  }};
  const tool=createAppBrowserTool({sessionKey:'test'},{servers});
  return {dir,files,act:async p=>(await tool.execute('test',p)).details,state,counts:()=>[uploads,clicks]};
}
test('多框附件逐组核验，进度、收件人、额外附件、冲突和刷新都挡住提交',async t=>{
  const {act,files,state,counts}=setup(t);
  for(const [i,f] of files.entries())assert.ok((await act({action:'upload',selector:'#f'+i,files:[f]})).ok);
  const submit={action:'submit_files',name:'发送',recipient:'test@example.org'};
  const status=await act({action:'upload_status'});
  assert.equal(status.fields.length,2);
  assert.equal(status.uploadComplete,null);
  assert.ok(!(await act(submit)).ok);
  state.stage='complete';state.progress=[100];
  for(const change of [{stage:'handoff'},{stage:'conflict'},{stage:'failed'},{stage:'unknown'},{extra:true},{recipientOK:false},{documentToken:'new'}]){
    const previous={...state};Object.assign(state,change);
    assert.ok(!(await act(submit)).ok);Object.assign(state,previous);
  }
  const [a,b]=state.groups;[a.files,b.files]=[b.files,a.files];
  assert.ok(!(await act(submit)).ok);
  [a.files,b.files]=[b.files,a.files];
  assert.equal((await act(submit)).submission,'unknown');
  assert.ok(!(await act(submit)).ok);
  assert.deepEqual(counts(),[2,1]);
});
test('上传取消只用网站入口，未确认残留不重复选择',async t=>{
  const {act,files,counts}=setup(t);
  const p={action:'upload',selector:'#field',files};
  assert.ok((await act(p)).ok);
  assert.ok(!(await act({...p,action:'cancel_upload',name:'删除'})).ok);
  assert.match((await act({action:'cancel_upload'})).notice,/未核实/);
  assert.ok(!(await act(p)).ok);
  assert.deepEqual(counts(),[1,1]);
});
test('目录只接受用户点名的路径，敏感子项和超过限制提前拒绝',async t=>{
  const {act,files,dir,counts}=setup(t);
  const p={action:'upload',files:[dir],selector:'#dir',directory:true};
  assert.match((await act({...p,maxBytes:2})).reason,/3 字节.*2 字节/);
  assert.equal((await act(p)).count,files.length);
  fs.writeFileSync(path.join(dir,'.env'),'secret');
  assert.ok(!(await act(p)).ok);
  assert.deepEqual(counts(),[1,0]);
});

test('浏览器可能已发出附件但回执丢失，下一次禁止重选',async t=>{
  const {act,files,state,counts}=setup(t);
  const step={action:'upload',files,selector:'#gallery'};
  state.interrupted=true;
  const first=await act(step);
  assert.equal(first.ok,false);
  assert.equal(first.mayHaveExecuted,true);
  state.interrupted=false;
  assert.match((await act(step)).reason,/不要重发/);
  assert.deepEqual(counts(),[1,0]);
});

test('另起一轮说取消上传，仍能查原站进度并停止，不能提交或重传',async t=>{
  const {FileDeliveryTracker}=await import('../services/mode-architecture/file-delivery.mjs');
  const {dir,files,act,state,counts}=setup(t);
  const ctx={sessionKey:'test',agentId:'main',sessionId:'task',runId:'first'};
  const turns=new Map();
  const tracker=new FileDeliveryTracker({homeDirectory:dir,supervisor:{turns,boundContext:()=>({ctx,sessionKey:'test'})}});
  transfers.bind(tracker,null,{full:true});
  const say=(runId,content)=>{
    ctx.runId=runId;
    turns.set('test',{startedAt:Date.now(),runId});
    tracker.noteTurn({content},ctx);
  };
  say('first','上传 '+files.join(' '));
  const step={action:'upload',selector:'#field',files};
  assert.ok((await act(step)).ok);
  say('second','取消上传');
  assert.deepEqual((await act({action:'upload_status'})).progress,[30]);
  assert.equal((await act({action:'cancel_upload'})).stage,'failed');
  state.stage='complete';
  assert.match((await act({action:'submit_files',name:'发布'})).reason,/取消/);
  assert.ok(!(await act(step)).ok);
  say('third','继续');
  assert.ok(!(await act(step)).ok);
  assert.deepEqual(counts(),[1,1]);
});
