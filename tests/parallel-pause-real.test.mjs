import './fixtures/enable-pc-duet.mjs';
// No real desktop input. The native button receives a message only on its own
// test renderer, and the SDK may address only the synthetic WPS window.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {lab} from './fixtures/duet-offices.mjs';
import {haloLab} from './fixtures/duet-halo.mjs';
import {createLiveScreen,startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
test('native pause during startup, batch, retry interval and readback; SDK effects checked after resume',
 {skip:process.platform!=='win32'||!root,timeout:65000},async t=>{
  const {pin,state,event,check}=await lab(t);
  await event('wps','activity');
  const {halo,tap,sample}=haloLab(t);
  const dest=pin.wps;
  let stop;
  const live=createLiveScreen({halo,worker:{stop(){}},interrupt:()=>stop()});
  for(const phase of ['startup','retry','batch','readback']){
    const sent=[];
    const base=performance.now();
    const stamp=()=>Math.round(performance.now()-base);
    let pressed,received,paused,edits=0;
    const fire=()=>{
      if(!paused){pressed=stamp();paused=tap();}
      return paused;
    };
    const worker=startWorker({root,pointer:true,holdBetweenCalls:false,halo,forkImpl:(...args)=>{
      const proc=fork(...args);
      const send=proc.send.bind(proc);
      proc.send=(msg,cb)=>{
        if(msg.windowDecision!==undefined){
          if(msg.windowDecision)assert.equal(received,undefined,'write authorized after pause');
          return send(msg,cb);
        }
        assert.ok(received===undefined,'dispatch after pause');
        assert.equal(msg.args.pid,dest.pid);
        assert.equal(msg.args.window_id,dest.window_id);
        if(msg.tool==='run_steps'){
          assert.equal(msg.args.foreground_fallback,false);
          assert.equal(msg.args.delivery_mode,'background');
          assert.equal(msg.args.steps.length,1);
          assert.equal(msg.args.steps[0].tool,'set_value');
        }else{
          assert.equal(msg.tool,'get_window_state');
          assert.equal(msg.args.include_screenshot,false);
        }
        sent.push(stamp());
        return send(msg,cb);
      };
      return proc;
    }});
    stop=()=>{
      if(received===undefined)received=stamp();
      worker.stop('paused');
    };
    const driver={
      get epoch(){return worker.epoch;},get interruption(){return worker.interruption;},
      activity(stage){worker.activity(stage);if(phase==='retry'&&stage==='waiting')fire();},
      async run(job,opts){
        if(phase==='startup'){
          assert.ok(await halo.whenVisible());
          await fire();
        }
        const result=await worker.run(job,opts);
        if(job.tool==='run_steps'){
          edits++;
          if(phase==='batch')await fire();
        }else if(phase==='readback'&&edits)await fire();
        return result;
      }
    };
    const before=state('wps').edits;
    const tool=createCuaComputerTool({sessionKey:phase},undefined,{},driver);
    const form={action:'window_form',arguments:{...dest,fields:[
      {name:phase==='readback'?'地点 E3':'活动 D3',value:'演示'},
      {name:phase==='readback'?'通知 B2':'地点 E3',value:'后续'}]}};
    const request=phase==='retry'?{action:'window_transfer',arguments:{...dest,source:pin.wx,
      mapping:[{from:'不存在',to:'通知 B2'}]}}:form;
    // Retry fixture has an absent source field; whitelist the lab destination
    // for the real SDK and simulate only the empty source response.
    const actual=driver.run.bind(driver);
    driver.run=async(job,opts)=>{
      if(phase==='retry'&&job.tool==='get_window_state'&&job.args.pid===pin.wx.pid)
        return {data:{...pin.wx,snapshot_id:'lab',tree_markdown:'- Text "读书会" [id=ConversationHeader]'}};
      return actual(job,opts);
    };
    try{
      assert.equal(await live.gate('computer',request,phase,'one'),undefined);
      const r=await tool.execute('one',request);
      assert.equal(r.isError,true,phase);
      assert.ok(paused,phase+': '+String(r.details.error));
      await paused;
      assert.ok(received>=pressed);
      assert.ok(sent.every(at=>at<=received));
      assert.equal((await sample()).paused,1);
      const expected=['batch','readback'].includes(phase)?1:0;
      assert.equal(edits,expected);
      if(expected)assert.equal(r.details.mayHaveExecuted,true);
      assert.match(await live.gate('computer',form,phase,'denied'),/暂停/);
      await tap();
      assert.match(await live.gate('computer',form,phase,'stale'),/重新查看/);
      await delay(300);
      assert.equal(state('wps').edits-before,expected);
      assert.equal(state('wps').first,'');
      check();
      t.diagnostic(phase+' ms: press='+pressed+' controller='+received+' last='+(sent.at(-1)??'none')+
        ' final='+stamp()+' edits='+edits+' new-after-pause=0');
    }finally{worker.stop();live.turnEnded(phase);}
  }
});
