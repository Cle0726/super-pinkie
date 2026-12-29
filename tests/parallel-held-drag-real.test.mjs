import './fixtures/enable-pc-duet.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {backgroundDrag} from '../tools/live-driver/duet-pad.mjs';
import {haloLab} from './fixtures/duet-halo.mjs';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
test('WinForms pad: distinguish first movement latency from the time to release, never retry unsupported input',
 {skip:process.platform!=='win32'||!root,timeout:35000},async t=>{
  const title='Duet-'+randomUUID();
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',
    fileURLToPath(new URL('./fixtures/duet-drag.ps1',import.meta.url)),title],
    {windowsHide:true,stdio:['ignore','pipe','inherit']});
  t.after(()=>child.kill());
  let last;
  createInterface({input:child.stdout}).on('line',line=>{
    if(!/^\d+( -?\d+){7}$/.test(line.trim()))return;
    const [hwnd,down,moves,up,bad,first,total,active]=line.trim().split(' ').map(Number);
    last={hwnd,down,moves,up,bad,first,total,active};
  });
  for(let i=0;!last&&i<160&&child.exitCode===null;i++)await sleep(50);
  assert.ok(last?.hwnd&&!last.active,'no offscreen window');
  const {halo,lines,sample,until}=haloLab(t);
  halo.acquire('fixture');
  assert.ok(await halo.whenVisible());
  const driver=startWorker({root,pointer:true,halo,holdBetweenCalls:false});
  t.after(()=>driver.stop('end'));
  const args={pid:child.pid,window_id:last.hwnd};
  let drop;
  const call=driver.run;
  driver.run=async (job,opts)=>{
    const r=await call(job,opts);
    if(job.tool==='drag'){
      const point=/screen \(-?\d+, -?\d+\) → \((-?\d+), (-?\d+)\)/i.exec(r.text);
      if(point)drop={x:+point[1],y:+point[2]};
    }
    return r;
  };
  const tool=createCuaComputerTool({sessionKey:'agent:duet:pad'},undefined,{},driver);
  await sleep(250);
  // 复现云端 52234893460：observed.capture 不代表已登记会话凭据。
  const unbound=createCuaComputerTool({},undefined,{},driver);
  const snap=await unbound.execute('read',{action:'get_window_state',arguments:{...args,include_screenshot:true}});
  assert.ok(snap.details.observed.capture);
  const denied=await unbound.execute('drag',{action:'window_drag',arguments:{...args,window_title:title,
    capture_id:snap.details.observed.capture,from_x:90,from_y:120,to_x:320,to_y:120,duration_ms:1200,expect_label:'Archived'}});
  assert.ok(denied.isError);
  assert.match(denied.details.error,/同一会话/);
  assert.equal(last.down,0);
  // A newly created offscreen form may not have painted its child controls
  // in the first frame. Wait for two identical reads *before* planning.
  let frame,prior,stable=false;
  for(let i=0;i<6&&!stable;i++){
    frame=await tool.execute('read',{action:'get_window_state',arguments:{...args,include_screenshot:true}});
    const image=frame.content.find(c=>c.type==='image')?.data;
    stable=!!image && prior===image && !frame.isError && frame.content[0].text.includes('capture_id=');
    prior=image;
    if(!stable)await sleep(180);
  }
  assert.ok(stable,'fixture did not settle');
  const observed=frame.details?.observed;
  assert.equal(observed?.pid,child.pid);
  assert.equal(observed?.window_id,last.hwnd);
  assert.equal(observed.title,title);
  assert.ok(observed.capture && frame.content[0].text.includes('capture_id='),'no valid fixture frame');
  const action={...args,window_title:title,capture_id:observed.capture,from_x:90,from_y:120,
    to_x:320,to_y:120,duration_ms:1200,expect_label:'Archived'};
  const attempt=args=>tool.execute('held',{action:'window_drag',arguments:args});
  assert.equal((await attempt({...action,hold_ms:800})).isError,true);
  assert.equal(last.down,0);
  const ongoing=attempt(action);
  let finished=false;
  ongoing.then(()=>{finished=true;},()=>{finished=true;});
  await until(()=>last.down===1 || finished,12000);
  let samples=0;
  while(last.down===1 && last.up===0 && !finished && samples<8){
    const active=await sample();
    assert.ok(active.active===1 && active.alpha>0,'pointer missing during active gesture');
    assert.equal(last.active,0);
    samples++;
    await sleep(95);
  }
  const r=await ongoing;
  if(r.isError)t.diagnostic(JSON.stringify(r.details));
  await sleep(220);
  assert.equal(last.active,0);
  const {down,moves,up,bad,first,total}=last;
  t.diagnostic('WinForms held: '+JSON.stringify({down,moves,up,bad,first,total}));
  assert.equal(r.isError,false);
  assert.equal(r.details.verification,'label_seen');
  assert.equal(down,1);
  assert.equal(up,1);
  assert.equal(bad,0);
  assert.ok(moves>=8 && total>=1000);
  assert.ok(samples>=3);
  t.diagnostic('active mid-drag pointer samples: '+samples);
  assert.equal((await attempt(action)).isError,true);
  assert.equal(last.down,1);
  assert.ok(drop,'fixture receipt missing end');
  assert.ok(drop.y>=-16000&&drop.y< -15200,'fixture must run at physical DPI');
  await until(()=>halo.position?.x===drop.x&&halo.position.y===drop.y,2000);
  const view=await sample();
  assert.ok(view.active===1&&view.alpha>0);
  assert.ok(Math.abs(view.x+77.5-drop.x)<=1 && Math.abs(view.y+77.5-drop.y)<=1);
  assert.equal(lines.filter(s=>s.startsWith('point ')).length,1);
  assert.ok(lines.includes('painted dragging'));
  t.diagnostic('verified changed label and halo hotspot at SDK release; no replay');
  halo.release('fixture');
});

test('云端第十轮共用的离屏夹具绑定会话后仅执行一次后台拖动',
 {skip:process.platform!=='win32'||!root,timeout:35000},async t=>{
  const {halo,until}=haloLab(t);
  halo.acquire('fixture');
  assert.ok(await halo.whenVisible());
  const driver=startWorker({root,pointer:true,halo,holdBetweenCalls:false});
  t.after(()=>driver.stop('end'));
  const receipt=await backgroundDrag(driver,until);
  t.diagnostic(JSON.stringify(receipt));
  assert.ok(receipt.verified);
  assert.equal(receipt.down,1);
  assert.equal(receipt.up,1);
  halo.release('fixture');
});
