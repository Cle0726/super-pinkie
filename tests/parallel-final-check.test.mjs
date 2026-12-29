import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {lab} from './fixtures/duet-offices.mjs';
import {haloLab} from './fixtures/duet-halo.mjs';
import {createLiveScreen,startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {createWorker} from '../services/mode-architecture/live-worker.mjs';

test('SDK readiness and cursor receipt precede final permission; denied and queued actions never run early',async()=>{
  const trace=[];
  const call=async()=>{};
  call.raw=async(name,args)=>{
    trace.push(name);
    if(name==='set_agent_cursor_enabled')return {data:{session:args.session,enabled:false}};
    return {data:{}};
  };
  const run=createWorker({call,photon:{}});
  const block=Promise.withResolvers();
  const task=authorizeWrite=>run({op:'tool',tool:'click',args:{delivery_mode:'background'},cue(){},authorizeWrite});
  const first=task(async()=>{trace.push('guard-1');return block.promise;});
  const next=task(async()=>{trace.push('guard-2');return true;});
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(trace,['set_agent_cursor_enabled','guard-1']);
  block.resolve(false);
  await assert.rejects(first,/未发送/);
  await next;
  assert.deepEqual(trace,['set_agent_cursor_enabled','guard-1','guard-2','click']);
});

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
test('real Windows worker: second check can veto, expire, or be cancelled before the only verified background edit',
 {skip:process.platform!=='win32'||!root,timeout:55000},async t=>{
  const {pin,check,state}=await lab(t);
  const {halo}=haloLab(t);
  const target=pin.wps;
  const real=halo.backgroundTarget.bind(halo);
  let mode,checks,controller,decisions,requested;
  const trail=[];
  halo.backgroundTarget=async(args,ms)=>{
    assert.equal(args.pid,target.pid);assert.equal(args.window_id,target.window_id);
    checks++;
    assert.ok(await real(args,ms));
    if(checks===2){
      if(mode==='busy')return false; // Simulate a late user switch; never activate the target.
      if(mode==='abort')controller.abort();
    }
    return true;
  };
  const worker=startWorker({root,pointer:true,holdBetweenCalls:false,halo,forkImpl:(...args)=>{
    const proc=fork(...args);
    proc.on('message',({id,error,result})=>{
      if(!error&&!result)return;
      const status=error?.code || (result?.isError?'sdk-error':result?.data?.steps?.[0]?.ok?'step-ok':
        String(result?.data?.tree_markdown).includes("did not answer")?'provider-busy':'read');
      trail.push(id+':'+status);
    });
    const send=proc.send.bind(proc);
    proc.send=(msg,cb)=>{
      if(msg.windowDecision!==undefined){
        assert.equal(msg.id,requested);
        decisions.push(msg.windowDecision);
        if(mode==='late'){void delay(400).then(()=>send(msg,cb));return true;}
        return send(msg,cb);
      }
      assert.equal(msg.args.pid,target.pid);assert.equal(msg.args.window_id,target.window_id);
      if(msg.tool==='get_window_state'){
        assert.equal(msg.args.include_screenshot,false);
        assert.equal(msg.guardWrite,undefined);
      }else{
        assert.equal(msg.tool,'run_steps');
        assert.equal(msg.guardWrite,true);
        assert.equal(msg.args.foreground_fallback,false);
        assert.equal(msg.args.delivery_mode,'background');
        assert.equal(msg.args.steps.length,1);
        assert.equal(msg.args.steps[0].tool,'set_value');
        assert.equal(msg.args.steps[0].args.value,'测试');
        requested=msg.id;
      }
      return send(msg,cb);
    };
    return proc;
  }});
  const live=createLiveScreen({worker:{stop(){}},halo,interrupt:()=>worker.stop('paused')});
  t.after(()=>{live.turnEnded('test');worker.stop();});
  const tool=createCuaComputerTool({sessionKey:'test'},undefined,{},worker);
  const form={action:'window_form',arguments:{...target,fields:[{name:'通知 B2',value:'测试'}]}};
  for(mode of ['busy','abort','late','ok']){
    checks=0;decisions=[];requested=null;controller=new AbortController();
    assert.equal(await live.gate('computer',form,'test',mode),undefined);
    const result=await tool.execute(mode,form,controller.signal);
    live.finished('computer','test',form,!result.isError,result.details,mode);
    assert.equal(checks,2,mode+': '+(result.details?.error||''));
    assert.deepEqual(decisions,[mode==='late'||mode==='ok']);
    assert.equal(result.isError,mode!=='ok',mode+' edits='+state('wps').edits+' '+trail.join(' ')+' '+(result.details.error||''));
    assert.equal(state('wps').edits,mode==='ok'?1:0);
    assert.equal(state('wps').first,mode==='ok'?'测试':'');
    check();
  }
  t.diagnostic('second gate: busy=0, cancelled=0, delayed IPC=0, explicit fresh check=1 edit; no activations or sends');
});
