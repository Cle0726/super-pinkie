import './fixtures/enable-pc-duet.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {lab} from './fixtures/duet-offices.mjs';
import {haloLab} from './fixtures/duet-halo.mjs';
import {createLiveScreen,startWorker} from '../services/mode-architecture/live-screen.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
const skip=process.platform!=='win32'||!root;
test('offscreen HUD: native first draw precedes SDK, overlapping sessions and web handback', {skip,timeout:45000},async t=>{
  const {pin,check}=await lab(t);
  const {halo,sample,lines}=haloLab(t);
  const live=createLiveScreen({halo,worker:{stop(){}}});
  let dispatched=0;
  const worker=startWorker({root,pointer:true,holdBetweenCalls:false,halo,forkImpl:(...args)=>{
    const proc=fork(...args);
    const send=proc.send.bind(proc);
    proc.send=(msg,cb)=>{
      assert.equal(msg.tool,'get_window_state');
      assert.equal(msg.args.include_screenshot,false);
      assert.equal(msg.args.pid,pin.wps.pid);
      assert.equal(msg.args.window_id,pin.wps.window_id);
      assert.ok(lines.includes('dock')&&lines.includes('visible'));
      dispatched++;
      return send(msg,cb);
    };
    return proc;
  }});
  t.after(()=>worker.stop());
  const read={action:'get_window_state',arguments:{pid:pin.wps.pid,window_id:pin.wps.window_id,include_screenshot:false}};
  await live.gate('computer',{action:'list_tools'},'a');
  await live.gate('computer_flow',{do:'flows'},'a');
  await live.gate('app_browser',{action:'snapshot'},'a');
  assert.equal(halo.held,false);
  await live.gate('computer',read,'a','first');
  const result=await worker.run({op:'tool',tool:read.action,args:read.arguments});
  assert.ok(result.data?.tree_markdown&&!result.images?.length);
  assert.equal(dispatched,1);
  const a=await sample();
  assert.ok(a.active&&a.alpha>0);
  await live.gate('computer',read,'b','other');
  await live.gate('app_browser',{action:'snapshot'},'a');
  assert.equal((await sample()).active,1);
  live.turnEnded('b');
  await delay(650);
  assert.equal((await sample()).active,0);
  assert.equal(halo.held,false);
  await live.gate('computer',read,'a','next');
  assert.ok(await halo.whenVisible());
  assert.equal((await sample()).active,1);
  live.turnEnded('a');
  await delay(650);
  assert.equal((await sample()).active,0);
  check();
  t.diagnostic('cold start: native dock + all surfaces before SDK, metadata off, last owner release, browser -> desktop -> clear');
});

test('offscreen HUD: real clock every rendered tick, 5 min at rest, pause 60 s and resume',
 {skip:skip||process.env.DUET_LONG_HUD!=='1',timeout:410000},async t=>{
  const {halo,sample,tap}=haloLab(t);
  assert.ok(halo.acquire('residency'));
  assert.ok(await halo.whenVisible());
  halo.cue('move',{x:280,y:-15650});
  await delay(1100);
  const begin=await sample();
  assert.equal(begin.alpha,255);
  assert.equal(begin.x,202); // C# rounds half to even.
  for(const [ms,stage] of [[1600,'thinking'],[2000,'waiting'],[10000,'calling'],[60000,'thinking'],[300000,'waiting']]){
    halo.activity(stage);
    const last=await sample();
    await delay(Math.max(0,ms-(last.time-begin.time)));
    const now=await sample();
    assert.ok(now.time-begin.time>=ms-20);
    assert.deepEqual([now.active,now.alpha,now.draws,now.x,now.y],[1,255,begin.draws,begin.x,begin.y]);
    t.diagnostic('hold ms='+ (now.time-begin.time)+' ticks='+now.ticks+' redraw delta='+(now.draws-begin.draws));
  }
  await tap();
  const frozen=await sample();
  await delay(60010);
  const still=await sample();
  assert.deepEqual([still.active,still.paused,still.x,still.y],[1,1,frozen.x,frozen.y]);
  assert.ok(still.alpha>0&&still.time-frozen.time>=60000);
  await tap();
  assert.ok(!halo.paused);
  await delay(700);
  assert.equal((await sample()).active,0);
  t.diagnostic('real pause '+(still.time-frozen.time)+' ms; position frozen, then released');
});

test('offscreen HUD: removing the stop button suspends work and restores only a paused chip',
 {skip,timeout:22000},async t=>{
  const {halo,until,removeButton,sample,tap,lines}=haloLab(t);
  const changes=[];
  halo.onControl(paused=>changes.push(paused));
  assert.ok(halo.acquire('fault')&&await halo.whenVisible());
  await delay(500);
  removeButton();
  await until(()=>halo.paused);
  assert.equal(halo.acquire('old'),false);
  await until(()=>lines.filter(l=>l==='ready').length===2);
  await until(()=>halo.ready);
  const paused=await sample();
  assert.deepEqual([paused.active,paused.paused],[1,1]);
  assert.equal(halo.held,false);
  assert.deepEqual(changes,[true]);
  await tap();
  assert.deepEqual(changes,[true,false]);
  assert.equal(halo.held,false);
});
