// Opt-in Windows lab. A is operated by a human, B is the sole SDK target.
// Do not automate A: the smoke mode never opens it or simulates user input.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {duetResult} from './duet-result.mjs';
import {createHalo} from '../../services/mode-architecture/windows-halo.mjs';
import {startWorker,createLiveScreen} from '../../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';

const sustained=process.argv[2]==='--track-check-long';
const checkTrack=sustained||process.argv[2]==='--track-check';
const track=checkTrack||process.argv[2]==='--track';
const smoke=process.argv[2]==='--smoke'||checkTrack, mouseOnly=process.argv[2]==='--mouse';
const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
if(process.platform!=='win32' ||
   (!smoke && !track && !mouseOnly && process.argv[2]!=='--human') || !root || !fs.existsSync(root))
  throw Error('Windows + PINKIE_PARALLEL_TEST_ROOT (isolated driver package.json) + --smoke, --mouse, --human, --track-check, --track-check-long or --track required');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'duet-'));
let renderer,child,state,closed=false,paused=false;
// Isolated preflight borrows the test-only renderer, whose drawing guard
// aborts if any layer intersects the actual desktop.
const halo=checkTrack ? (await import('../../tests/fixtures/duet-halo.mjs')).haloLab({after(){}}).halo :
  createHalo({onReady:pid=>renderer=pid});
const driver=startWorker({root,pointer:true,halo,holdBetweenCalls:false});
const live=createLiveScreen({halo,worker:{stop(){}},interrupt:()=>{paused=true;driver.stop('paused');}});
const computer=createCuaComputerTool({},undefined,{},driver);
const signal=name=>fs.writeFileSync(path.join(dir,name),'');
function check(){
  if (closed || paused || state?.state==='interrupted' || state?.activated || state?.badField || state?.rendererForeground)
    throw Error('Test stopped: closed, paused, target activation or invalid background result');
}
async function until(fn,timeout=6000) {
  const end=Date.now()+timeout;
  while(!fn()){
    check();if(Date.now()>=end)throw Error('Timed out waiting for '+String(fn).slice(0,110));
    await sleep(25);
  }
}
try {
  halo.warm({standby:true});await until(()=>checkTrack?halo.ready:renderer,12000);
  if(checkTrack)renderer=0;
  const script=fileURLToPath(new URL('./duet-fixture.ps1',import.meta.url));
  // PS 5 reads UTF-8 source reliably with a BOM. Launch only this fixture.
  const file=path.join(dir,'fixture.ps1');
  fs.writeFileSync(file,'\ufeff'+fs.readFileSync(script,'utf8').replace(/^\ufeff/,''));
  if(track)fs.writeFileSync(path.join(dir,'duet-track.ps1'),'\ufeff'+fs.readFileSync(new URL('./duet-track.ps1',import.meta.url),'utf8'));
  const title='Duet-'+randomUUID();
  child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass',
    '-File',file,dir,title,String(renderer),smoke?'1':'0',mouseOnly?'1':'0',track?'1':'0'],{windowsHide:true,stdio:['ignore','pipe','inherit']});
  child.once('exit',()=>{closed=true;});
  createInterface({input:child.stdout}).on('line',line=>{
    try{
      const s=JSON.parse(line);
      if(state && s.hwnd!==state.hwnd) {closed=true;return;}
      if(s.state!==state?.state)console.log('fixture:',s.state);
      state=s;
    }catch{closed=true;}
  });
  await until(()=>state?.hwnd>0,15000);
  const target={pid:child.pid,window_id:state.hwnd};
  await until(()=>state.state==='arming',600000);
  const read={action:'get_window_state',arguments:target};
  await live.gate('computer',read,'duet-test');
  const controls=async()=>{
    check();
    const res=await driver.run({op:'tool',tool:'get_window_state',args:{...target,include_screenshot:false}});
    const d=res.data;
    if(res.isError || d?.pid!==target.pid || d.window_id!==target.window_id ||
        (d.window_title??d.title)!==title || !d.snapshot_id || d.truncated)throw Error('Invalid fixture snapshot');
    return name=>{
      const role=name==='SaveDraft'?'Button':'Edit';
      const rows=d.tree_markdown.split('\n').filter(line=>line.includes('] '+role+' "'+name+'"'));
      if(rows.length!==1){
        throw Error('Ambiguous fixture control: '+name);
      }
      return d.snapshot_id+':'+/\[(\d+)\]/.exec(rows[0])[1];
    };
  };
  await controls();await sleep(250);signal('armed');
  await until(()=>state.state==='running');
  const rounds=sustained?20:checkTrack?4:smoke?3:20;
  let scrolls=0;
  const scroll=async i=>{
    const id='track-'+i;
    const p={action:'scroll',arguments:{...target,direction:i%2?'down':'up',by:'line',amount:1,delivery_mode:'background'}};
    const reason=await live.gate('computer',p,'duet-test',id);
    if(reason)throw Error('Gesture blocked');
    const out=await computer.execute(id,p);
    live.finished('computer','duet-test',p,!out.isError,out.details,id);
    if(out.isError)throw Error('Fixture scroll unsupported; no retry');
    scrolls++;
    await until(()=>state.track.scrolls>=scrolls,1500);
    if(state.track.scrolls!==scrolls||state.track.offset!==i%2)throw Error('Fixture scroll result mismatch');
  };
  let visualReceipts=0,priorPoint;
  for(let i=1;i<=rounds;i++){
    await sleep(smoke?250:mouseOnly?600:980);check();
    const token=await controls();
    check();
    if(state.round!==i-1)throw Error('Unexpected prior clicks');
    const args={...target,steps:[{tool:'set_value',args:{element_token:token('Subject'),value:'Round-'+i}},
      {tool:'click',args:{element_token:token('SaveDraft')}}]};
    const params={action:'run_steps',arguments:args};
    const blocked=await live.gate('computer',params,'duet-test',String(i));
    if(blocked)throw Error('Step blocked');
    const r=await computer.execute(String(i),params);
    live.finished('computer','duet-test',params,!r.isError,r.details,String(i));
    if(r.isError)throw Error('Background step unconfirmed; not retrying');
    await until(()=>state.round===i,3000);
    check();
    // The button alternates between two positions. A stale point cannot
    // prove that the latest receipt was actually accepted by the renderer.
    if(!smoke){
      for(let j=0;j<10&&(!halo.position||halo.position.x===priorPoint);j++)await sleep(25);
      if(halo.position && halo.position.x!==priorPoint){
        visualReceipts++;
        priorPoint=halo.position.x;
      }
    }
    if(track)await scroll(i);
    if(i%5===0)console.log('confirmed background rounds:',i);
  }
  // Include a real inter-call wait longer than the former idle fade threshold.
  await sleep(smoke?2000:3000);
  if(!smoke && !mouseOnly && !track)await until(()=>state.correct,30000);
  check();signal('done');await until(()=>state.state==='done');
  const {hwnd,...stats}=state;
  if(mouseOnly)delete stats.fieldBlur;
  const counts={mode:process.argv[2].slice(2),...stats,roundsWithPoint:visualReceipts};
  const report=duetResult(counts);
  console.log(JSON.stringify({...counts,...report}));
  if(!report.passed)process.exitCode=1;
  live.turnEnded('duet-test');await until(()=>closed,5000);
} catch(e) {
  console.error(e.message);
  if(state){const {hwnd,...stats}=state;console.log(JSON.stringify({mode:process.argv[2].slice(2),...stats,incomplete:true}));}
  process.exitCode=1;
  if(!smoke && !closed && state && state.state!=='ready'){
    live.turnEnded('duet-test');driver.stop();halo.close();signal('stopped');
    for(let i=0;i<150 && !closed;i++)await sleep(200);
  }
} finally {
  if(!closed && child){signal('cancel');await sleep(300);if(!closed)child.kill();}
  live.turnEnded('duet-test');driver.stop();halo.close();
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
}
