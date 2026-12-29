import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as sleep} from 'node:timers/promises';
import {haloLab} from './fixtures/duet-halo.mjs';
import {createWorker} from '../services/mode-architecture/live-worker.mjs';

// Feed only deterministic fixture results into the real projection path.
// No requests to an SDK or other app; this is not a native drag test.
test('gesture rendering: keep one hotspot, ignore missing, stale and failed coordinates',
 {skip:process.platform!=='win32',timeout:45000},async t=>{
  const {halo,sample,lines}=haloLab(t);
  const started=performance.now();
  assert.ok(halo.acquire('lab'));
  // Cold start compiles the renderer; a loaded CI machine needs more than the 9 s product budget.
  assert.ok(await halo.whenVisible(30_000));
  t.diagnostic('halo cold start '+Math.round(performance.now()-started)+' ms');
  let response;
  const call=async()=>assert.fail('no desktop reads');
  call.raw=async(name,args)=>name==='set_agent_cursor_enabled'
    ? {data:{session:args.session,enabled:false}}:response;
  const run=createWorker({call,photon:{}});
  const cue=(kind,p)=>{if(p)halo.cue(kind,p);};
  let expected=null,n=0;
  for(const [tool,result,position] of [
    ['get_window_state',{text:'screen (500,-15500)'}],
    ['set_value',{text:'screen (40,-15020)'}],
    ['move_cursor',{text:'screen (322,-15800)'},{x:322,y:-15800}],
    ['click',{text:'screen (218,-15630)'},{x:218,y:-15630}],
    ['scroll',{text:'Sent, effect not verified: Scrolled down via SB_LINEDOWN.'}],
    ['drag',{isError:true,text:'background_unavailable screen (342,-15780)'}],
    ['scroll',{text:'screen (552,-15635)'},{x:552,y:-15635}],
    ['drag',{text:'screen (862,-15712)'},{x:862,y:-15712}],
    ['get_window_state',{data:{position:{x:200,y:200}}}]
  ]){
    response=result;
    await run({op:'tool',tool,args:{direction:'down',x:1,y:1},cue});
    if(position){expected=position;n++;}
    await sleep(300);
    const view=await sample();
    assert.equal(view.active,1);
    assert.ok(view.alpha>0);
    assert.deepEqual(halo.position,expected);
    assert.equal(lines.filter(l=>l.startsWith('point ')).length,n);
    if(expected){
      assert.ok(Math.abs(view.x+77.5-expected.x)<=1);
      assert.ok(Math.abs(view.y+77.5-expected.y)<=1);
    }
  }
  t.diagnostic('9 synthetic receipt cases, 4 position changes, 0 real inputs');
});
