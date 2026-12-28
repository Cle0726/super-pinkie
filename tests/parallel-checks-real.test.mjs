import './fixtures/enable-pc-duet.mjs';
// Alternate orders on the same three off-screen windows. Only read our own handles.
import test from 'node:test';
import {passiveWindow} from './fixtures/duet-passive.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
const fixture=String.raw`param($Dir,$Title)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase
${passiveWindow}
$app=New-Object Windows.Application
$ids=@()
foreach($i in 1..3){
  $f=New-Object Windows.Window
  $f.Title="$Title-$i"; $f.ShowInTaskbar=$false; $f.ShowActivated=$false
  $f.WindowStartupLocation='Manual'; $f.Left=-25000; $f.Top=-25000
  $f.Width=350; $f.Height=240
  $f.add_Activated({[IO.File]::WriteAllText("$Dir/activated","x")})
  $panel=New-Object Windows.Controls.StackPanel
  foreach($field in 'Project','Room','Quantity'){
    $box=New-Object Windows.Controls.TextBox
    [Windows.Automation.AutomationProperties]::SetName($box,$field)
    if($field -eq 'Quantity'){$box.Text=if($i -eq 1){'7'}else{'12'}}
    elseif($field -eq 'Project'){$box.Text='Spring'}
    elseif($i -eq 1){$box.Text='West'}
    elseif($i -eq 2){$box.Text='East'}
    $box.add_TextChanged({[IO.File]::WriteAllText("$Dir/edited","x")})
    [void]$panel.Children.Add($box)
  }
  $status=New-Object Windows.Controls.TextBlock
  $status.Text=if($i -eq 3){'Failed'}else{'Ready'}
  [void]$panel.Children.Add($status)
  $f.Content=$panel; Protect-DuetWindow $f; $f.Show()
  $ids+=(New-Object Windows.Interop.WindowInteropHelper $f).Handle.ToInt64()
}
[IO.File]::WriteAllText("$Dir/ids",($ids -join ','))
[void]$app.Run()`;

test('real WPF: three pinned forms, no screenshots, output values, input or activation',
 {skip:!root||process.platform!=='win32',timeout:150000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'duet-checks-')),title='Audit-'+randomUUID();
  const path=name=>join(dir,name);
  writeFileSync(path('form.ps1'),fixture);
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',path('form.ps1'),dir,title],
    {windowsHide:true,stdio:['ignore','ignore','inherit']});
  const closed=once(child,'exit'),worker=startWorker({root,pointer:false});
  t.after(async()=>{
    worker.stop();
    if(child.exitCode===null)child.kill();
    await closed;
    rmSync(dir,{recursive:true,force:true,maxRetries:4});
  });
  for(let n=0;n<150&&!existsSync(path('ids'))&&child.exitCode===null;n++)await sleep(70);
  await sleep(300);
  const ids=readFileSync(path('ids'),'utf8').split(',').map(Number);
  assert.equal(new Set(ids).size,3);
  let reads=0,calls=0;
  const driver={async run(job,opts){
    assert.equal(job.tool,'get_window_state');
    assert.equal(job.args.pid,child.pid);
    assert.ok(ids.includes(job.args.window_id));
    assert.equal(job.args.include_screenshot,false);
    reads++;
    const reply=await worker.run({...job,args:{...job.args,session:title}},opts);
    assert.ok(!reply.images?.length);
    return reply;
  }};
  const tool=createCuaComputerTool({},undefined,{},driver);
  async function execute(action,args){
    calls++;
    const result=await tool.execute('inspect',{action,arguments:args});
    assert.equal(result.isError,false,JSON.stringify(result.details));
    return result;
  }
  const rounds=process.env.DUET_CHECK_BENCH==='1'?20:2;
  for(const action of ['window_blanks','window_match','window_checklist','window_duplicates','window_total']){
    const checklist=action==='window_checklist';
    const numeric=action==='window_duplicates'||action==='window_total';
    const windows=ids.map((window_id,i)=>({window_id,pid:child.pid,window_title:title+'-'+(i+1),
      ...numeric?{names:['Quantity']}:checklist?{names:['Ready','Archived'],stop_labels:['Failed']}:{names:['Project','Room']}}));
    async function run(batch){
      calls=reads=0;
      const start=performance.now();
      if(batch){
        const receipt=await execute(action,{windows});
        assert.doesNotMatch(JSON.stringify(receipt),/West|East|Spring|Audit-|snapshot/);
        const results=receipt.details.results;
        if(numeric){
          if(action==='window_duplicates')assert.deepEqual(receipt.details.duplicates,[[2,3]]);
          else assert.equal(receipt.details.total,31);
        }else assert.deepEqual(results.map(v=>v.states),checklist?
          [['seen','not_seen'],['seen','not_seen'],['not_seen','not_seen']]:
          action==='window_match'?[['reference','reference'],['same','different'],['same','empty']]:
          [['filled','filled'],['filled','filled'],['filled','empty']]);
        if(checklist)assert.deepEqual(results.map(v=>v.stops[0]),['not_seen','not_seen','seen']);
      }else{
        const quantities=[];
        for(const [i,window_id] of ids.entries()){
          const result=await execute('get_window_state',{pid:child.pid,window_id,include_screenshot:false});
          const text=result.content[0].text;
          assert.equal(result.details.observed.title,windows[i].window_title);
          if(numeric){
            quantities.push(Number(/Edit "Quantity".*?value="(\d+)"/.exec(text)?.[1]));
          }else if(checklist){
            assert.match(text,i===2?/Text "Failed"/:/Text "Ready"/);
            assert.doesNotMatch(text,/Text "Archived"/);
          }else{
            assert.match(text,/Edit "Project".*Spring/);
            assert.match(text,i===0?/Edit "Room".*West/:i===1?/Edit "Room".*East/:/Edit "Room"/);
            if(i===2)assert.doesNotMatch(text,/Edit "Room".*value="[^"]+"/);
          }
        }
        if(numeric){
          if(action==='window_total')assert.equal(quantities.reduce((a,b)=>a+b),31);
          else assert.deepEqual(quantities.map((q,i)=>quantities.filter(v=>v===q).length>1?i+1:null).filter(Boolean),[2,3]);
        }
      }
      const elapsed=performance.now()-start;
      assert.equal(calls,batch?1:3);
      assert.equal(reads,3);
      assert.ok(!existsSync(path('activated')),action+' activated a fixture, batch='+batch);
      assert.ok(!existsSync(path('edited')),action+' changed a field, batch='+batch);
      return elapsed;
    }
    const old=[],current=[];
    // 每个首次样本都从新驱动开始，另计交替顺序的热态样本。
    worker.stop();
    const coldBefore=await run(false);
    worker.stop();
    const coldAfter=await run(true);
    for(let i=0;i<rounds;i++)for(const batch of [i%2===0,i%2!==0])
      (batch?current:old).push(await run(batch));
    const stats=a=>{
      const sorted=a.toSorted((x,y)=>x-y);
      return {median:(sorted[rounds/2-1]+sorted[rounds/2])/2,p95:sorted[Math.ceil(rounds*.95)-1]};
    };
    t.diagnostic(JSON.stringify({action,rounds,coldBefore,coldAfter,before:stats(old),after:stats(current),calls:[3,1],reads:[3,3]}));
  }
});
