import './fixtures/enable-pc-duet.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {haloLab} from './fixtures/duet-halo.mjs';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
const available=process.platform==='win32'&&root;

async function board(t,mode){
  const title='Hold-'+randomUUID();
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',
    fileURLToPath(new URL('./fixtures/duet-hold.ps1',import.meta.url)),title,mode],
    {windowsHide:true,stdio:['ignore','pipe','inherit']});
  t.after(()=>child.kill());
  let last;
  createInterface({input:child.stdout}).on('line',line=>{
    if(!/^\d+( -?\d+){9}$/.test(line.trim()))return;
    const [hwnd,down,moves,up,bad,first,total,active,applied,cancelled]=line.trim().split(' ').map(Number);
    last={hwnd,down,moves,up,bad,first,total,active,applied,cancelled};
  });
  for(let i=0;!last&&i<160&&child.exitCode===null;i++)await delay(50);
  assert.ok(last?.hwnd&&!last.active,'no offscreen board');
  const {halo,lines,sample,tap,until}=haloLab(t);
  halo.acquire('board');
  assert.ok(await halo.whenVisible());
  const driver=startWorker({root,pointer:true,halo,holdBetweenCalls:false});
  t.after(()=>driver.stop('end'));
  const args={pid:child.pid,window_id:last.hwnd};
  const tool=createCuaComputerTool({sessionKey:'agent:duet:board'},undefined,{},driver);
  let prior,frame,tree,stable,actions=0;
  const run=driver.run;
  driver.run=async(job,opts)=>{
    assert.equal(job.args.pid,child.pid);
    assert.equal(job.args.window_id,last.hwnd);
    if(job.tool!=='get_window_state'){
      assert.equal(job.tool,'run_steps');
      assert.equal(job.args.steps.length,1);
      assert.equal(job.args.steps[0].tool,'click');
      assert.equal(job.args.delivery_mode,'background');
      assert.equal(job.args.foreground_fallback,false);
      actions++;
    }
    const res=await run(job,opts);
    if(res.data?.tree_markdown)tree=res.data.tree_markdown;
    return res;
  };
  for(let i=0;i<6&&!stable;i++){
    frame=await tool.execute('frame',{action:'get_window_state',arguments:{...args,include_screenshot:true}});
    const image=frame.content.find(v=>v.type==='image')?.data;
    stable=!!image && image===prior && !frame.isError && frame.content[0].text.includes('capture_id=');
    prior=image;
    if(!stable)await delay(160);
  }
  assert.ok(stable);
  assert.match(tree,/PinkieHold1:archive:[a-f0-9]{32}:ready/);
  return {last:()=>last,count:()=>actions,lines,sample,tap,until,
     execute:(signal)=>tool.execute('hold',{action:'window_hold_drag',arguments:{
       ...args,window_title:title,capture_id:frame.details.observed.capture,route:'archive',hold_ms:750,expect_label:'Archived'}},signal)};
}
test('cooperative WinForms board: local press stays still, travels and releases exactly once',
 {skip:!available,timeout:32000},async t=>{
  const b=await board(t,'success');
  const run=b.execute();
  let done=false;
  run.finally(()=>{done=true;});
  await b.until(()=>b.last().down===1 || done);
  const samples=[];
  for(let i=0;i<4&&!done;i++){
    samples.push(await b.sample());
    assert.equal(b.last().moves,0);
    await delay(90);
  }
  const r=await run;
  const {hwnd,...trace}=b.last();
  t.diagnostic('local hold '+JSON.stringify(trace));
  assert.equal(r.isError,false,JSON.stringify(r.details));
  assert.equal(r.details.verification,'label_seen');
  assert.equal(b.count(),3);
  assert.deepEqual([trace.down,trace.up,trace.bad,trace.active,trace.applied,trace.cancelled],[1,1,0,0,1,0]);
  assert.ok(trace.first>=750&&trace.moves>3&&trace.total>trace.first+500);
  assert.ok(samples.length===4&&samples.every(v=>v.active===1&&v.alpha>0));
  assert.ok(b.lines.includes('painted holding') && b.lines.includes('painted dragging'));
  assert.equal((await b.execute()).isError,true);
  assert.equal(b.count(),3);
});

for(const mode of ['invalidate','pause'])test('cooperative board: '+mode+' clears preview without a drop',
 {skip:!available,timeout:32000},async t=>{
  const b=await board(t,mode);
  const run=b.execute();
  await b.until(()=>b.last().down===1);
  if(mode==='pause')await b.tap();
  const result=await run;
  assert.equal(result.isError,true);
  assert.equal(b.count(),1);
  await b.until(()=>b.last().cancelled===1);
  const {hwnd,...trace}=b.last();
  t.diagnostic('local '+mode+' '+JSON.stringify(trace));
  assert.deepEqual([trace.down,trace.moves,trace.up,trace.bad,trace.active,trace.applied],[1,0,1,0,0,0]);
  assert.equal(b.count(),1);
});

test('cooperative board: pause after first movement prevents commit and releases the local preview once',
 {skip:!available,timeout:32000},async t=>{
  const b=await board(t,'mid-pause');
  const run=b.execute();
  await b.until(()=>b.last().moves>0);
  await b.tap();
  const frozen=await b.sample();
  const result=await run;
  assert.equal(result.isError,true);
  assert.equal(result.details.verification,'unconfirmed');
  await b.until(()=>b.last().cancelled===1);
  const end=await b.sample();
  assert.deepEqual([end.paused,end.x,end.y],[1,frozen.x,frozen.y]);
  const {hwnd,...trace}=b.last();
  assert.equal(b.count(),2);
  assert.ok(trace.first>=750 && trace.moves>0);
  assert.deepEqual([trace.down,trace.up,trace.bad,trace.active,trace.applied],[1,1,0,0,0]);
  t.diagnostic('paused while moving, no drop '+JSON.stringify(trace));
});
