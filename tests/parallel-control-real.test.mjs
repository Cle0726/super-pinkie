// Run with a standalone tools/live-driver/install.mjs --with-photon fixture.
// Unlike a foreground GUI test this never clicks, types into or screenshots
// the user's desktop. Only the synthetic window's UIA tree is inspected.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {createLiveScreen,startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {runSteps} from '../services/mode-architecture/desk.mjs';
import {createHalo} from '../services/mode-architecture/windows-halo.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
const form=String.raw`param($Out,$Title)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Sample {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern bool GetCursorPos(out XY pos);
  [StructLayout(LayoutKind.Sequential)] struct XY {public int x,y;}
  public static long Position() {XY p;return GetCursorPos(out p)?((long)p.x<<32)+(uint)p.y:-1;}
}
'@
$f=New-Object Windows.Window
$f.Title=$Title; $f.ShowInTaskbar=$false; $f.ShowActivated=$false; $f.WindowStartupLocation='Manual'
$f.Left=-25000; $f.Top=-25000; $f.Width=400; $f.Height=240
$b=New-Object Windows.Controls.Button; $b.Content='SaveDraft'; $b.Height=50
$t=New-Object Windows.Controls.TextBox; $t.Height=30
[Windows.Automation.AutomationProperties]::SetName($t,'Subject')
$box=New-Object Windows.Controls.StackPanel
[void]$box.Children.Add($b); [void]$box.Children.Add($t); $f.Content=$box
$helper=New-Object Windows.Interop.WindowInteropHelper $f
# Independent, timer-driven editor. Never sends keys to the foreground.
$user=New-Object Windows.Window
$user.Title=$Title+'-user'; $user.ShowInTaskbar=$false; $user.ShowActivated=$false
$user.WindowStartupLocation='Manual'; $user.Left=-23500;$user.Top=-24000
$user.Width=360; $user.Height=150
$edit=New-Object Windows.Controls.TextBox
$edit.Text='prefix'; $edit.Select(1,3); $user.Content=$edit
$script:count=0; $script:stole=$false; $script:beats=0; $script:mismatch=$false
$script:frontChanges=0; $script:clipChanges=0; $script:cursorChanges=0
$script:front=[Sample]::GetForegroundWindow()
$script:clip=[Sample]::GetClipboardSequenceNumber()
$script:cursor=[Sample]::Position()
$timer=New-Object Windows.Threading.DispatcherTimer
$timer.Interval=[TimeSpan]::FromMilliseconds(25)
$timer.add_Tick({
  if ($edit.Text -cne ('prefix'+('x'*$script:beats)) -or $edit.SelectionStart -ne 1 -or $edit.SelectionLength -ne 3) { $script:mismatch=$true }
  $edit.AppendText('x'); $script:beats++
  $newFront=[Sample]::GetForegroundWindow()
  $newClip=[Sample]::GetClipboardSequenceNumber()
  $newPos=[Sample]::Position()
  if ($newFront -ne $script:front) { $script:frontChanges++; $script:front=$newFront }
  if ($newClip -ne $script:clip) { $script:clipChanges++; $script:clip=$newClip }
  if ($newPos -ne $script:cursor) { $script:cursorChanges++; $script:cursor=$newPos }
})
$user.Add_Activated({$script:stole=$true})
$user.Show(); $timer.Start()
function Save {
  [IO.File]::WriteAllText("$Out.metrics",(@{ticks=$script:beats;copied=$script:clipChanges;focus=$script:frontChanges;cursorChanges=$script:cursorChanges;corrupt=$script:mismatch}|ConvertTo-Json -Compress))
  [IO.File]::WriteAllText($Out,(@{count=$script:count;stole=$script:stole;value=$t.Text;hwnd=$helper.Handle.ToInt64()}|ConvertTo-Json -Compress))
}
$b.Add_Click({$script:count++;Save})
$t.Add_TextChanged({Save})
$f.Add_Activated({$script:stole=$true;Save})
$f.Add_Loaded({Save})
$app=New-Object Windows.Application
[void]$app.Run($f)`;

// Click only the non-activating control surface belonging to this test's
// own renderer. No global injection and no pointer relocation.
const toggle=pid=>promisify(execFile)('powershell.exe',['-NoProfile','-NoLogo','-NonInteractive','-Command',String.raw`
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Tap {
  delegate bool Visit(IntPtr h,IntPtr arg);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit f,IntPtr arg);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int id);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
  public static void Test(int owner) {
    IntPtr found=IntPtr.Zero; int count=0;
    EnumWindows(delegate(IntPtr h,IntPtr p){
      int who;GetWindowThreadProcessId(h,out who);
      if(who==owner && IsWindowVisible(h) && (GetWindowLong(h,-20)&0x080800A8)==0x08080088) {found=h;count++;}
      return true;
    },IntPtr.Zero);
    int current;
    if(count!=1 || GetWindowThreadProcessId(found,out current)==0 || current!=owner ||
        !PostMessage(found,0x202,IntPtr.Zero,IntPtr.Zero)) throw new Exception("Test control unavailable");
  }
}
'@
[Tap]::Test(${pid})`],{windowsHide:true,timeout:8000});

test('Windows: real window-scoped batch and UIA flow keep a background form inactive',
  {skip:process.platform!=='win32'||!root,timeout:60000},async t=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pinkie-parallel-'));
    const script=path.join(dir,'form.ps1'),out=path.join(dir,'result.json'),title='PinkieTest-'+randomUUID();
    const read=()=>{try{return JSON.parse(fs.readFileSync(out,'utf8'));}catch{return null;}};
    fs.writeFileSync(script,'\ufeff'+form);
    const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',script,out,title],{windowsHide:true,stdio:['ignore','ignore','pipe']});
    let error=''; child.stderr.on('data',bytes=>error+=bytes);
    let renderer;
    const halo=createHalo({onReady:pid=>renderer=pid});
    const driver=startWorker({root,pointer:true,halo,holdBetweenCalls:false});
    const live=createLiveScreen({halo,worker:{stop(){}},interrupt:()=>driver.stop('paused')});
    const old=process.env.PINKIE_STATE_ROOT;
    process.env.PINKIE_STATE_ROOT=dir;
    t.after(()=>{
      driver.stop();halo.close();child.kill();
      if(old===undefined)delete process.env.PINKIE_STATE_ROOT;else process.env.PINKIE_STATE_ROOT=old;
      fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
    });
    for(let i=0;i<120 && !read() && child.exitCode==null;i++)await wait(100);
    assert.equal(read()?.stole,false,error);
    const target={pid:child.pid,window_id:read().hwnd};
    const computer=createCuaComputerTool({},undefined,{},driver);
    const act=async(action,args)=>{
      const r=await computer.execute('t',{action,arguments:args});
      assert.ok(!r.isError,r.content[0].text.slice(0,400));return r;
    };
    const metrics=()=>JSON.parse(fs.readFileSync(out+'.metrics','utf8'));
    const seen=await driver.run({op:'tool',tool:'get_window_state',args:{...target,include_screenshot:false}});
    assert.ok(seen.data?.tree_markdown,seen.text?.slice(0,300));
    assert.match(seen.data.tree_markdown,/Subject/);
    const filled=await act('window_form',{...target,window_title:title,fields:[{name:'Subject',value:'Draft'}]});
    assert.equal(filled.details.verified,1);
    assert.deepEqual(read(),{count:0,value:'Draft',stole:false,hwnd:target.window_id});
    const current=await driver.run({op:'tool',tool:'get_window_state',args:{...target,include_screenshot:false}});
    const token=name=>{
      const row=current.data.tree_markdown.split('\n').find(line=>line.includes(name));
      return current.data.snapshot_id+':'+/\[(\d+)\]/.exec(row)[1];
    };
    await act('run_steps',{...target,steps:[
      {tool:'set_value',args:{element_token:token('Subject'),value:'parallel'}},
      {tool:'click',args:{element_token:token('SaveDraft')}}
    ],observe:{include_screenshot:false}});
    for(let i=0;i<30 && read()?.count!==1;i++)await wait(100);
    assert.deepEqual(read(),{count:1,value:'parallel',stole:false,hwnd:target.window_id});
    assert.equal(halo.held,false,'idle SDK does not keep the border on');
    const result=await runSteps([{op:'ui',window:title},{op:'ui_set',window:title,name:'Subject',previous:'parallel',value:'win-uia'},
      {op:'ui_click',window:title,name:'SaveDraft',type:'Button'}],{driver});
    assert.ok(result.results.length===3 && result.results.every(step=>step.ok),JSON.stringify(result.results));
    for(let i=0;i<30 && read()?.count!==2;i++)await wait(100);
    assert.deepEqual(read(),{count:2,value:'win-uia',stole:false,hwnd:target.window_id});
    const before=metrics();
    await live.gate('computer',{action:'get_window_state',arguments:target},'test');
    const times=[];
    for(let i=0;i<20;i++){
      const start=performance.now();
      const fields=await driver.run({op:'tool',tool:'get_window_state',args:{...target,include_screenshot:false}});
      const byName=name=>fields.data.snapshot_id+':'+/\[(\d+)\]/.exec(fields.data.tree_markdown.split('\n').find(s=>s.includes(name)))[1];
      await act('run_steps',{...target,steps:[
        {tool:'set_value',args:{element_token:byName('Subject'),value:'r'+i}},
        {tool:'click',args:{element_token:byName('SaveDraft')}}
      ]});
      for(let k=0;k<30 && read()?.count!==3+i;k++)await wait(50);
      assert.deepEqual(read(),{count:3+i,value:'r'+i,stole:false,hwnd:target.window_id});
      assert.ok(halo.held);
      times.push(Math.round(performance.now()-start));
    }
    times.sort((a,b)=>a-b);
    const after=metrics();
    t.diagnostic(JSON.stringify({rounds:20,medianMs:(times[9]+times[10])/2,p95Ms:times[18],
      editorTicks:after.ticks-before.ticks,focusChanges:after.focus-before.focus,clipboardChanges:after.copied-before.copied,
      cursorChanges:after.cursorChanges-before.cursorChanges,corrupt:after.corrupt}));
    assert.ok(after.ticks-before.ticks>=20);
    assert.equal(after.corrupt,false);
    // Hold the second step long enough to exercise a genuine button event
    // through the native renderer, pipe, gateway and worker reset.
    const started=performance.now();
    const batch=computer.execute('stop',{action:'run_steps',arguments:{...target,delay_ms:4000,
      steps:[{click:{role:'Button',name:'SaveDraft'}},{click:{role:'Button',name:'SaveDraft'}}]}});
    for(let i=0;i<60 && read()?.count!==23;i++)await wait(40);
    assert.equal(read()?.count,23);
    await toggle(renderer);
    for(let i=0;i<30 && !halo.paused;i++)await wait(40);
    assert.equal(halo.paused,true);
    const pausedAt=performance.now();
    const interrupted=await Promise.race([batch,wait(1000).then(()=>null)]);
    assert.equal(interrupted?.isError,true,'pause should free the desktop lease immediately');
    const releasedAt=performance.now();
    assert.match(await live.gate('computer',{action:'click',arguments:target},'test'),/暂停/);
    await toggle(renderer);
    for(let i=0;i<30 && halo.paused;i++)await wait(40);
    assert.equal(halo.paused,false);
    assert.match(await live.gate('computer',{action:'click',arguments:target},'test'),/重新查看/);
    const refresh=await live.gate('computer',{action:'get_window_state',arguments:target},'test','after-pause');
    assert.equal(refresh,undefined);
    const fresh=await act('get_window_state',{...target,include_screenshot:false});
    assert.equal(fresh.details.observed.window_id,target.window_id);
    await wait(Math.max(0,4400-(performance.now()-started)));
    assert.equal(read()?.count,23,'second click must never reach the test form');
    t.diagnostic('confirmed first write, paused at '+Math.round(pausedAt-started)+'ms, old batch released within '+Math.ceil(releasedAt-pausedAt)+'ms, no second write after resume');
    live.turnEnded('test');
  });
