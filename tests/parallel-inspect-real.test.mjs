import './fixtures/enable-pc-duet.mjs';
// Optional local integration: standalone Windows driver + one disposable,
// off-screen WPF window. A dedicated test session has no production HUD.
// Refuse to read the tree of ANY other window, and never issue input.
import test from 'node:test';
import {passiveWindow} from './fixtures/duet-passive.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {mkdtempSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';

const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
const fixture=String.raw`param($Dir,$Title)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase
$f=New-Object Windows.Window
$f.ShowInTaskbar=$false; $f.ShowActivated=$false; $f.WindowStartupLocation='Manual'
$f.Left=-25000; $f.Top=-25000; $f.Width=320; $f.Height=200; $f.Title=$Title
$f.add_Activated({[IO.File]::WriteAllText("$Dir\activated","yes")})
$panel=New-Object Windows.Controls.StackPanel
$status=New-Object Windows.Controls.TextBlock
$status.Text='Rendering'
$button=New-Object Windows.Controls.Button
$button.Content='Preview'
$button.add_Click({[IO.File]::WriteAllText("$Dir\clicked","yes")})
$edit=New-Object Windows.Controls.TextBox
[Windows.Automation.AutomationProperties]::SetName($edit,'Comment')
$edit.Text='NOT-FOR-OUTPUT'
foreach($c in @($status,$button,$edit)){[void]$panel.Children.Add($c)}
$f.Content=$panel
$timer=New-Object Windows.Threading.DispatcherTimer
$timer.Interval=[TimeSpan]::FromMilliseconds(75)
$timer.add_Tick({
  if([IO.File]::Exists("$Dir\advance")){$status.Text='Render complete'}
  if([IO.File]::Exists("$Dir\done")){$f.Close()}
})
$f.add_ContentRendered({[IO.File]::WriteAllText("$Dir\ready","yes")})
$timer.Start()
${passiveWindow}
Protect-DuetWindow $f
[void](New-Object Windows.Application).Run($f)`;

test('isolated WPF: filter window, probe button and edit, wait for a changed label without activation or input',
  {skip:process.platform!=='win32'||!root,timeout:30000},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'duet-inspect-'));
    const title='Inspect-'+randomUUID();
    const path=name=>join(dir,name);
    writeFileSync(path('fixture.ps1'),fixture);
    const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass',
      '-File',path('fixture.ps1'),dir,title],{windowsHide:true,stdio:['ignore','ignore','pipe']});
    let error='';
    child.stderr.on('data',d=>error+=String(d));
    const closed=once(child,'exit');
    const worker=startWorker({root,pointer:false});
    t.after(async()=>{
      worker.stop();
      if(child.exitCode===null)child.kill();
      await closed;
      rmSync(dir,{recursive:true,force:true,maxRetries:4});
    });
    for(let i=0;i<120&&!existsSync(path('ready'))&&child.exitCode===null;i++)await sleep(75);
    assert.ok(existsSync(path('ready')),error.slice(0,240));
    let selected,reads=0;
    const driver={async run(job,opts){
      assert.equal(job.op,'tool');
      assert.ok(['list_windows','get_window_state'].includes(job.tool));
      if(job.tool==='get_window_state'){
        assert.equal(job.args.pid,child.pid);
        assert.equal(job.args.window_id,selected.window_id);
        assert.equal(job.args.include_screenshot,false);
        reads++;
      }
      const reply=await worker.run({...job,args:{...job.args,session:title}},opts);
      assert.ok(!reply.images?.length);
      if(job.tool==='get_window_state' && reads===2)writeFileSync(path('advance'),'1');
      return reply;
    }};
    const computer=createCuaComputerTool({},undefined,{},driver);
    const run=async(action,args)=>{
      const result=await computer.execute('fixture',{action,arguments:args});
      assert.equal(result.isError,false,result.details.error);
      assert.doesNotMatch(JSON.stringify(result),/NOT-FOR-OUTPUT/);
      return result.details;
    };
    const found=await run('window_find',{title_contains:title.slice(8)});
    assert.equal(found.state,'candidate');
    assert.equal(found.candidates.length,1);
    const {pid,window_id,window_title}=found.candidates[0];
    assert.equal(pid,child.pid);
    assert.equal(window_title,title);
    selected={pid,window_id,window_title};
    const checked=await run('window_probe',{...selected,names:['Preview','Comment','Missing']});
    assert.deepEqual(checked.results.map(r=>r.state),['listed','listed','not_seen']);
    const waited=await run('window_wait',{...selected,expect_labels:['Render complete'],stop_labels:['Failed'],wait_ms:5000});
    assert.equal(waited.state,'appeared');
    assert.ok(waited.reads>=2&&reads===waited.reads+1);
    writeFileSync(path('done'),'1');
    await closed;
    assert.equal(child.exitCode,0);
    assert.ok(!existsSync(path('activated'))&&!existsSync(path('clicked')));
  });
