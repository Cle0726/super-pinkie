import './fixtures/enable-pc-duet.mjs';
// Production tool hooks -> SDK -> native HUD. The only allowed client is the
// synthetic WPF form. Its own dispatcher supplies the state, never user input.
import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {lab} from './fixtures/duet-offices.mjs';
import {haloLab} from './fixtures/duet-halo.mjs';
import {registerLiveScreen,startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
test('native ribbon follows real desktop hooks: timed wait, stop, refresh, background edit, readback and browser release',
 {skip:process.platform!=='win32'||!root,timeout:60000},async t=>{
  const {pin,state,check}=await lab(t);
  const {halo,tap,sample,lines,until}=haloLab(t);
  const stages=()=>lines.filter(s=>s.startsWith('painted ')).map(s=>s.slice(8));
  const expect=key=>until(()=>stages().at(-1)===key);
  const hooks={};
  const ctx={sessionKey:'test-activity'};
  const worker=startWorker({root,pointer:true,holdBetweenCalls:false,halo});
  t.after(()=>worker.stop());
  registerLiveScreen({registerGatewayMethod(){},on:(key,handler)=>{hooks[key]=handler;}},
    {halo,slot:{},worker:{stop(){}},interrupt:()=>worker.stop('paused')});
  const {pid,window_id,window_title}=pin.wps;
  let reads=0,writes=0,synchronize=false;
  const driver={
    get epoch(){return worker.epoch;},get interruption(){return worker.interruption;},
    activity:worker.activity,
    async run(job,options){
      const a=job.args;
      assert.equal(a.pid,pid);
      assert.equal(a.window_id,window_id);
      if(job.tool==='run_steps'){
        assert.equal(a.delivery_mode,'background');
        assert.equal(a.foreground_fallback,false);
        assert.equal(a.steps.length,1);
        assert.equal(a.steps[0].tool,'set_value');
        assert.equal(a.steps[0].args.delivery_mode,'background');
        assert.equal(a.steps[0].args.value,'示例');
        assert.equal(writes,0);
        await expect('typing');
        writes++;
      }else{
        assert.equal(job.tool,'get_window_state');
        assert.equal(a.include_screenshot,false);
        if(synchronize)await expect(writes?'verifying':'locating');
        reads++;
      }
      return worker.run(job,options);
    }
  };
  const tool=createCuaComputerTool(ctx,undefined,{},driver);
  const before=(event,context=ctx)=>hooks.before_tool_call(event,context);
  const after=(event,result)=>hooks.after_tool_call({...event,result},ctx);
  const run=async(id,params)=>{
    const event={toolName:'computer',toolCallId:id,params};
    assert.equal(await before(event),undefined);
    const answer=await tool.execute(id,params);
    after(event,answer);
    assert.equal(answer.isError,false,answer.details.error);
    return answer.details;
  };
  const read={action:'get_window_state',arguments:{pid,window_id,include_screenshot:false}};
  const form={action:'window_form',arguments:{...pin.wps,fields:[{name:'通知 B2',value:'示例'}]}};
  await hooks.before_agent_run({},ctx);
  await run('startup',read);
  await expect('thinking');
  await before({toolName:'read',toolCallId:'other',params:{}},{sessionKey:'not-our-job'});
  assert.equal(stages().at(-1),'thinking');
  const helper={toolName:'read',toolCallId:'helper',params:{}};
  await before(helper);await expect('calling');after(helper,{});
  await expect('thinking');
  const from=stages().length;
  const wait=await run('wait',{action:'window_wait',arguments:{pid,window_id,window_title,
    expect_labels:['模拟完成标志'],wait_ms:5400}});
  assert.equal(wait.state,'timeout');
  assert.ok(wait.reads>=2);
  await delay(200);
  const timeline=stages().slice(from);
  t.diagnostic('timed observation: '+timeline.join(' -> '));
  assert.deepEqual(timeline,['waiting','waiting:elapsed','blocked']);
  await tap();await expect('paused');
  assert.equal((await before({toolName:'computer',params:form,toolCallId:'deny'})).block,true);
  await tap();
  assert.equal((await before({toolName:'computer',params:form,toolCallId:'old'})).block,true);
  await run('fresh',read);
  await expect('thinking');
  assert.ok(stages().includes('refresh'));
  // Hold at the boundary before each SDK call so short phases can be
  // observed without slowing production or simulating action receipts.
  synchronize=true;
  const done=await run('write',form);
  assert.equal(done.filled,1);assert.equal(done.verified,1);
  assert.equal(state('wps').first,'示例');
  assert.equal(state('wps').edits,1);
  await expect('thinking');
  const inspection=await run('blanks',{action:'window_blanks',arguments:{windows:[{...pin.wps,names:['通知 B2']}]}});
  assert.deepEqual(inspection.results[0].states,['filled']);
  assert.equal(writes,1);
  await expect('thinking');
  await before({toolName:'app_browser',params:{action:'snapshot'},toolCallId:'web'});
  await delay(700);
  assert.equal((await sample()).active,0);
  assert.equal(halo.held,false);
  hooks.agent_end({},ctx);
  check();
  t.diagnostic('native phases: '+stages().join(' -> ')+'; reads='+reads+' edits='+writes+', 0 activations and sends');
});
