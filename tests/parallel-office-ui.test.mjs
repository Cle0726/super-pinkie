// Real Windows UI Automation against three synthetic local programs only.
// Run with PINKIE_PARALLEL_TEST_ROOT pointing at a disposable SDK package.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
const apps=['wx','wps','qq'];
const title={wx:'微信',wps:'活动表 - WPS',qq:'QQ'};
const labels={wx:'读书会',qq:'活动小组',wps:'活动通知表'};
const fields={wx:'消息草稿',wps:'通知 B2',qq:'消息草稿'};
const notice='周六九点在西湖集合',reply='两人参加，编号 007';
async function lab(t){
  const dir=mkdtempSync(join(tmpdir(),'duet-offices-'));
  const file=name=>join(dir,name);
  const script=file('client.ps1');
  writeFileSync(script,'\ufeff'+readFileSync(new URL('./fixtures/duet-offices.ps1',import.meta.url),'utf8'));
  const children=[],pin={},worker=startWorker({root,pointer:false});
  const session='lab-'+randomUUID();
  const state=k=>JSON.parse(readFileSync(file(k+'.json'),'utf8'));
  const check=()=>{
    for(const k of apps){
      assert.ok(!existsSync(file(k+'.activated')),k+' activated');
      assert.equal(state(k).sent,0,'Send button must remain untouched');
    }
    for(const [child] of children)assert.equal(child.exitCode,null);
  };
  t.after(async()=>{
    worker.stop();
    for(const [p,done] of children){
      if(p.exitCode===null&&p.signalCode===null)p.kill();
      await done;
    }
    rmSync(dir,{recursive:true,force:true,maxRetries:4});
  });
  for(const k of apps){
    const window_title=title[k]+' · 模拟 '+randomUUID();
    const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-STA','-File',script,dir,k,window_title],
      {windowsHide:true,stdio:['ignore','ignore','pipe']});
    children.push([child,once(child,'exit')]);
    let errors='';
    child.stderr.on('data',s=>errors+=s.toString());
    for(let i=0;i<200&&!existsSync(file(k+'.id'))&&child.exitCode===null;i++)await sleep(60);
    assert.ok(existsSync(file(k+'.id')),k+' not ready '+errors.slice(0,280));
    const window_id=Number(readFileSync(file(k+'.id'),'utf8'));
    assert.ok(window_id>0);
    pin[k]={pid:child.pid,window_id,window_title,context_label:labels[k]};
  }
  check();
  const event=async(k,action)=>{
    const ack=file(k+'.ack');
    rmSync(ack,{force:true});
    writeFileSync(file(k+'.new'),action);
    renameSync(file(k+'.new'),file(k+'.in'));
    for(let i=0;i<100&&!existsSync(ack);i++)await sleep(40);
    assert.equal(readFileSync(ack,'utf8'),action);
    check();
  };
  let afterRead,allowed,writes=0,reads=0;
  const violations=[];
  const driver={async run(job,options){
    try{
      const a=job.args;
      const k=apps.find(key=>a.pid===pin[key].pid&&a.window_id===pin[key].window_id);
      assert.ok(k,'not a lab PID and window');
      assert.equal(job.op,'tool');
      if(job.tool==='get_window_state'){
        reads++;
        assert.equal(a.include_screenshot,false);
      }else{
        assert.equal(job.tool,'run_steps');
        assert.equal(k,allowed);
        assert.equal(a.steps.length,1);
        assert.equal(a.steps[0].tool,'set_value');
        assert.equal(a.foreground_fallback,false);
        assert.equal(a.delivery_mode,'background');
        assert.equal(a.steps[0].args.delivery_mode,'background');
        assert.notEqual(a.steps[0].args.foreground_fallback,true);
        writes++;
      }
      const result=await worker.run({...job,args:{...a,session}},options);
      assert.ok(!result.images?.length);
      if(afterRead&&job.tool==='get_window_state')await afterRead(k);
      return result;
    }catch(e){violations.push(e.message);throw e;}
  }};
  const computer=createCuaComputerTool({},undefined,{},driver);
  const run=async(params,target,callback)=>{
    allowed=target;
    afterRead=callback;
    const result=await computer.execute(randomUUID(),params);
    afterRead=undefined;
    check();
    assert.deepEqual(violations,[]);
    assert.doesNotMatch(JSON.stringify(result),/周六九点|两人参加|自己写的|模拟历史/);
    return result;
  };
  const move=(source,dest,{from=fields[source],to=fields[dest],preview=false,after}={})=>
    run({action:'window_transfer',arguments:{...pin[dest],source:pin[source],mapping:[{from,to}],preview_only:preview}},preview?null:dest,after);
  return {move,run,pin,state,event,stats:()=>({reads,writes})};
}

test('three synthetic clients, real UIA: two routes, no foreground, no sends and fail-closed controls',
  {skip:process.platform!=='win32'||!root,timeout:90000},async t=>{
    const {move,run,pin,state,event,stats}=await lab(t);
    const pass=async(task,filled=1)=>{
      const r=await task;
      assert.equal(r.isError,false,r.details.error);
      assert.equal(r.details.filled,filled);
      assert.equal(r.details.submitted,false);
    };
    const refuse=async task=>{
      const r=await task;
      assert.equal(r.isError,true);
      assert.equal(r.details.mayHaveExecuted,false);
    };
    await event('wx','notice');
    const probe=await run({action:'window_probe',arguments:{...pin.wps,names:['通知 B2','回复 C2','备注 D2']}});
    assert.equal(probe.details.contextVerified,true);
    assert.equal(probe.details.results[0].state,'listed');
    assert.notEqual(probe.details.results[2].state,'listed');
    await pass(move('wx','wps',{preview:true}),0);
    assert.equal(state('wps').first,'');
    await pass(move('wx','wps'));
    assert.equal(state('wps').first,notice);
    await pass(move('wx','wps'),0);
    await pass(move('wps','qq'));
    await pass(move('wps','qq'),0);
    assert.equal(state('qq').first,notice);
    assert.equal(state('qq').edits,1);
    await event('qq','reply');
    await pass(move('qq','wps',{to:'回复 C2'}));
    assert.equal(state('wps').second,reply);
    assert.equal(state('wps').edits,2);
    await event('wx','occupied');
    await refuse(move('wps','wx',{from:'回复 C2'}));
    assert.equal(state('wx').first,'自己写的草稿');
    await event('wx','clear');
    await event('wx','duplicate');
    await refuse(move('wps','wx',{from:'回复 C2'}));
    await event('wx','remove');
    await event('wx','disable');
    await refuse(move('wps','wx',{from:'回复 C2'}));
    await event('wx','enable');
    await refuse(move('qq','wps',{to:'备注 D2'}));
    assert.equal(stats().writes,3);
    await event('wx','hide');
    let rebuilt=false;
    const recovered=await move('wps','wx',{from:'回复 C2',after:async k=>{
      if(k==='wx'&&!rebuilt){rebuilt=true;await event('wx','rebuild');}
    }});
    assert.equal(recovered.details.recovered,1);
    assert.equal(recovered.details.filled,1,recovered.details.error);
    assert.equal(state('wx').first,reply);
    assert.equal(state('wx').edits,1);
    assert.equal(stats().writes,4);
    // Same PID, HWND and title. Preserve the old name in the sidebar,
    // so a naive "is this text anywhere in the tree?" check will fail.
    await event('qq','clear');
    await event('qq','switch');
    assert.equal(state('qq').header,'另一个对象');
    const other=await move('wps','qq');
    assert.equal(other.isError,true);
    assert.equal(other.details.mayHaveExecuted,false);
    assert.match(other.details.error,/会话或工作表/);
    assert.doesNotMatch(JSON.stringify(other),/另一个对象|活动小组/);
    await event('qq','restore');
    await event('wps','switch');
    await refuse(move('wps','qq'));
    const wrong=await run({action:'window_probe',arguments:{...pin.wps,names:['通知 B2']}});
    assert.equal(wrong.isError,true);
    await event('wps','sheet');
    // Simulate a switch while the source is being inspected.
    await refuse(move('wps','qq',{after:async k=>{if(k==='wps')await event('qq','switch');}}));
    const form={action:'window_form',arguments:{...pin.qq,fields:[{name:fields.qq,value:'仅草稿'}]}};
    assert.equal((await run(form)).isError,true);
    assert.equal(state('qq').first,'');
    assert.equal(stats().writes,4);
    await event('qq','restore');
    // A heading change during readback must stop with an uncertain
    // receipt. The first write may have landed, never retry it.
    let round=0;
    const uncertain=await move('wps','qq',{after:async k=>{
      if(k==='wps'&&++round===2)await event('qq','switch');
    }});
    assert.equal(uncertain.isError,true);
    assert.equal(uncertain.details.mayHaveExecuted,true);
    assert.match(uncertain.details.error,/可能已有部分写入/);
    assert.equal(stats().writes,5);
    assert.equal(state('qq').edits,2);
    t.diagnostic('scope checks: destination, source, during read, form and post-write; no retry');
    t.diagnostic('wx -> wps -> qq, qq -> wps -> wx; '+stats().reads+' pinned reads, 4 confirmed writes + 1 interrupted readback, 0 activations, 0 sends');
  });
