// Real Windows UI Automation against three synthetic local programs only.
// Run with PINKIE_PARALLEL_TEST_ROOT pointing at a disposable SDK package.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';
import {startWorker} from '../../services/mode-architecture/live-screen.mjs';
import {passiveWindow} from './duet-passive.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
const apps=['wx','wps','qq'];
const title={wx:'微信',wps:'活动表 - WPS',qq:'QQ'};
const labels={wx:'读书会',qq:'活动小组',wps:'活动通知表'};
const fields={wx:'消息草稿',wps:'通知 B2',qq:'消息草稿'};
const notice='周六九点在西湖集合',reply='两人参加，编号 007';
export async function lab(t,{loseReceiptAt=0,overlap=false}={}){
  const dir=mkdtempSync(join(tmpdir(),'duet-offices-'));
  const file=name=>join(dir,name);
  const script=file('client.ps1');
  writeFileSync(file('passive.ps1'),passiveWindow);
  writeFileSync(script,'\ufeff'+readFileSync(new URL('./duet-offices.ps1',import.meta.url),'utf8'));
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
    const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-STA','-File',script,dir,k,window_title,...(overlap&&k==='wps'?['-Overlap']:[])],
      {cwd:dir,env:{...process.env,PSModuleAnalysisCachePath:file(k+'.cache')},windowsHide:true,stdio:['ignore','ignore','pipe']});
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
    // Only wait for the test client's acknowledgement; never resend an event.
    // A busy WPF dispatcher may still be rendering the fixture's own PNG.
    const deadline=Date.now()+8000;
    let receipt='';
    for(;;){
      try{receipt=readFileSync(ack,'utf8');}
      catch(err){if(!['ENOENT','EBUSY','EACCES'].includes(err.code))throw err;}
      if(receipt)break;
      for(const [child] of children)assert.equal(child.exitCode,null,'lab client exited: '+k+'/'+action);
      assert.ok(Date.now()<deadline,'lab client timeout: '+k+'/'+action+
        (existsSync(file(k+'.in'))?' not picked up':' missing response'));
      await sleep(40);
    }
    assert.equal(receipt,action);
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
        assert.ok(Array.isArray(allowed)?allowed.includes(k):allowed===k);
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
      if(job.tool==='get_window_state' && (result.isError || result.data?.degraded ||
          result.data?.truncated || !result.data?.snapshot_id || /UIA provider.*did not answer/i.test(result.data?.tree_markdown||''))){
        t.diagnostic('fixture read status '+JSON.stringify({k,reads,writes,
          error:!!result.isError,unresponsive:/UIA provider.*did not answer/i.test(result.data?.tree_markdown||''),
          degraded:!!result.data?.degraded,truncated:!!result.data?.truncated,missing:!result.data?.snapshot_id}));
      }
      if(afterRead&&job.tool==='get_window_state')await afterRead(k);
      // Drop just the acknowledgement, never simulate the edit itself.
      if(job.tool==='run_steps'&&writes===loseReceiptAt)return {isError:true,text:'test receipt unavailable'};
      return result;
    }catch(e){violations.push(e.message);throw e;}
  }};
  const computer=createCuaComputerTool({sessionKey:'agent:main:relay-ui'},undefined,{},driver);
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
  return {move,run,pin,state,event,dir,check,stats:()=>({reads,writes})};
}
