import './fixtures/enable-pc-duet.mjs';
// This is not a human input test. Both synthetic documents and the HUD are
// outside the desktop. Never operate the companion or any other application.
import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {lab} from './fixtures/duet-offices.mjs';
import {haloLab} from './fixtures/duet-halo.mjs';
import {createLiveScreen,startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
test('offscreen overlap: 20 background edits and control invocations while a sibling document maintains a live selection',
 {skip:process.platform!=='win32'||!root||process.env.DUET_OVERLAP_TEST!=='1',timeout:105000},async t=>{
  const {pin,state,check}=await lab(t,{overlap:true});
  const origin=state('wps').exercise;
  const {halo,lines,sample}=haloLab(t,{origin});
  const {pid,window_id,window_title}=pin.wps;
  const target={pid,window_id};
  const worker=startWorker({root,pointer:true,holdBetweenCalls:false,halo});
  const live=createLiveScreen({worker:{stop(){}},halo,interrupt:()=>worker.stop('paused')});
  t.after(()=>{live.turnEnded('overlap');worker.stop();});
  let authorized=0,edits=0,clicks=0;
  const guard=halo.backgroundTarget.bind(halo);
  halo.backgroundTarget=async(a,ms)=>{
    assert.equal(a.pid,pid);assert.equal(a.window_id,window_id);
    const result=await guard(a,ms);
    if(result)authorized++;
    return result;
  };
  const driver={get epoch(){return worker.epoch;},get interruption(){return worker.interruption;},
    activity:worker.activity,run(job,opts){
      assert.equal(job.op,'tool');
      assert.equal(job.args.pid,pid);assert.equal(job.args.window_id,window_id);
      if(job.tool==='get_window_state')assert.equal(job.args.include_screenshot,false);
      else{
        assert.equal(job.tool,'run_steps');
        assert.equal(job.args.foreground_fallback,false);
        assert.equal(job.args.delivery_mode,'background');
        assert.equal(job.args.steps.length,1);
        const step=job.args.steps[0];
        assert.equal(step.args.delivery_mode,'background');
        assert.ok(step.args.element_token);
        assert.equal(step.args.x,undefined);
        assert.equal(step.args.y,undefined);
        if(step.tool==='set_value')assert.equal(step.args.value,'Round-'+(++edits));
        else {assert.equal(step.tool,'click');clicks++;}
      }
      return worker.run(job,opts);
    }};
  const computer=createCuaComputerTool({sessionKey:'overlap'},undefined,{},driver);
  const read={action:'get_window_state',arguments:{...target,include_screenshot:false}};
  const before=await live.gate('computer',read,'overlap');
  assert.equal(before,undefined);
  let changes=0,updates=origin.updates,prior,points=0;
  for(let round=1;round<=20;round++){
    const snap=await driver.run({op:'tool',tool:read.action,args:read.arguments});
    assert.ok(!snap.isError&&!snap.images?.length&&snap.data?.snapshot_id&&!snap.data.truncated);
    const d=snap.data;
    assert.equal(d.pid,pid);assert.equal(d.window_id,window_id);
    assert.equal(d.window_title??d.title,window_title);
    const token=label=>{
      const rows=d.tree_markdown.split('\n').filter(s=>s.includes('] '+label));
      assert.equal(rows.length,1,'require unique fixture element '+label);
      return d.snapshot_id+':'+/\[(\d+)\]/.exec(rows[0])[1];
    };
    const params={action:'run_steps',arguments:{...target,steps:[
      {tool:'set_value',args:{element_token:token('Edit "通知 B2"'),value:'Round-'+round}},
      {tool:'click',args:{element_token:token('Button "SaveDraft"')}}
    ]}};
    const id='r'+round;
    assert.equal(await live.gate('computer',params,'overlap',id),undefined);
    const start=lines.length;
    const result=await computer.execute(id,params);
    live.finished('computer','overlap',params,!result.isError,result.details,id);
    assert.equal(result.isError,false,id+' checks='+authorized+': '+String(result.details?.error||'no receipt'));
    await delay(450);
    const current=state('wps');
    const a=current.exercise;
    assert.equal(a.clicks,round);assert.equal(current.edits,round);
    assert.equal(current.first,'Round-'+round);assert.equal(a.errors,0);
    assert.ok(a.updates>updates,'sibling did not progress');updates=a.updates;
    check();
    const loc=halo.position;
    const frame=await sample();
    assert.ok(frame.active&&frame.alpha>0);
    const receipt=lines.slice(start).filter(line=>line.startsWith('point '));
    assert.equal(receipt.length,1,'expected one point from the real UIA invoke receipt');
    assert.ok(loc);
    assert.ok(Math.abs(frame.x+62*1.25-loc.x)<=1&&Math.abs(frame.y+62*1.25-loc.y)<=1);
    if(prior&&prior.x!==loc.x)changes++;
    prior=loc;points++;
  }
  assert.equal(changes,19);
  assert.deepEqual([authorized,edits,clicks],[80,20,20]);
  // Wait for the last glide plus 430ms click effect to settle before
  // counting idle redraws. Continue checking for 2.4s after that point.
  await delay(500);
  const idle=await sample();await delay(2400);const still=await sample();
  assert.deepEqual([still.x,still.y,still.draws],[idle.x,idle.y,idle.draws]);
  assert.equal(still.alpha,255);
  check();
  t.diagnostic('offscreen: 20+20 confirmed, '+authorized+' checks, '+points+' control receipts, '+changes+' point changes, '+
    (updates-origin.updates)+' sibling updates, '+still.ticks+' native checks, no selection errors, activations or sends');
});
