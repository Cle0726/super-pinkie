import './fixtures/enable-pc-duet.mjs';
// Off-screen processes only. No desktop enumeration, external app, global
// input, clipboard access, production gateway, or real agent HUD in this test.
import test from 'node:test';
import {passiveWindow} from './fixtures/duet-passive.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
const root=process.env.PINKIE_PARALLEL_TEST_ROOT;
const common=String.raw`param($Dir,$Title)
$ErrorActionPreference='Stop'
`;
const source=common+String.raw`
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System.Windows.Forms;
public class Catalog : Form {
  protected override bool ShowWithoutActivation {get{return true;}}
  protected override CreateParams CreateParams {
    get {var cp=base.CreateParams; cp.ExStyle|=0x08000000;return cp;}
  }
}
'@
$f=New-Object Catalog
$f.Text=$Title; $f.ShowInTaskbar=$false; $f.StartPosition='Manual'
$f.Location=New-Object Drawing.Point(-23000,-24000)
$f.add_Activated({[IO.File]::WriteAllText("$Dir\source-took-focus","yes")})
foreach($pair in @(@('Project','Spring meeting',20),@('Location','West Lake',70))){
  $box=New-Object Windows.Forms.TextBox
  $box.AccessibleName=$pair[0]; $box.Text=$pair[1]
  $box.Top=$pair[2];$box.Width=200
  $box.add_TextChanged({[IO.File]::WriteAllText("$Dir\source-changed","yes")})
  $f.Controls.Add($box)
}
$f.add_Shown({[IO.File]::WriteAllText("$Dir\source.id",$f.Handle.ToInt64().ToString())})
[Windows.Forms.Application]::Run($f)`;

const destination=common+String.raw`
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase
$f=New-Object Windows.Window
$f.Title=$Title
$f.ShowInTaskbar=$false; $f.ShowActivated=$false; $f.WindowStartupLocation='Manual'
$f.Left=-25000; $f.Top=-25000; $f.Width=320; $f.Height=200
$f.add_Activated({[IO.File]::WriteAllText("$Dir\dest-took-focus","yes")})
$panel=New-Object Windows.Controls.StackPanel
$a=New-Object Windows.Controls.TextBox
$b=New-Object Windows.Controls.TextBox
$c=New-Object Windows.Controls.TextBox
[Windows.Automation.AutomationProperties]::SetName($c,'Meeting room')
$c.add_TextChanged({[IO.File]::AppendAllText("$Dir\adapted.txt",$c.Text+'|')})
[Windows.Automation.AutomationProperties]::SetName($a,'Subject')
[Windows.Automation.AutomationProperties]::SetName($b,'Venue')
[void]$panel.Children.Add($a);[void]$panel.Children.Add($b);[void]$panel.Children.Add($c);$f.Content=$panel
$script:edits=0
function Save-TestState {
  $script:edits++
  [IO.File]::WriteAllText("$Dir\result.txt","$($a.Text)|$($b.Text)|$script:edits")
}
$a.add_TextChanged({Save-TestState})
$b.add_TextChanged({Save-TestState})
$f.add_ContentRendered({
  $h=(New-Object Windows.Interop.WindowInteropHelper $f).Handle
  [IO.File]::WriteAllText("$Dir\dest.id",$h.ToInt64().ToString())
})
${passiveWindow}
Protect-DuetWindow $f
[void](New-Object Windows.Application).Run($f)`;

test('WinForms catalog to separate WPF draft: actual SDK transfer, field readback, no focus or duplicate edits',
  {skip:process.platform!=='win32'||!root,timeout:40000},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'duet-xfer-'));
    const file=name=>join(dir,name);
    const children=[];
    const worker=startWorker({root,pointer:false});
    t.after(async()=>{
      worker.stop();
      for(const {child,closed} of children){
        if(child.exitCode===null)child.kill();
        await closed;
      }
      rmSync(dir,{recursive:true,force:true,maxRetries:4});
    });
    const launch=async(name,script)=>{
      const title=name+'-'+randomUUID();
      writeFileSync(file(name+'.ps1'),'\ufeff'+script);
      const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass',
        '-File',file(name+'.ps1'),dir,title],{windowsHide:true,stdio:['ignore','ignore','pipe']});
      children.push({child,closed:once(child,'exit')});
      let error='';
      child.stderr.on('data',buf=>error+=buf.toString());
      for(let i=0;i<180&&!existsSync(file(name+'.id'))&&child.exitCode===null;i++)await sleep(75);
      assert.ok(existsSync(file(name+'.id')),error.slice(0,200));
      const window_id=Number(readFileSync(file(name+'.id'),'utf8'));
      assert.ok(window_id>0);
      return {pid:child.pid,window_id,window_title:title,child};
    };
    const [src,dst]=await Promise.all([launch('source',source),launch('dest',destination)]);
    const pin=({pid,window_id,window_title})=>({pid,window_id,window_title});
    const check=()=>{
      for(const name of ['source-took-focus','dest-took-focus','source-changed'])assert.ok(!existsSync(file(name)),name);
      assert.equal(src.child.exitCode,null);assert.equal(dst.child.exitCode,null);
    };
    check();
    const session='test-'+randomUUID();
    let writes=0;
    const driver={async run(job,opts){
      check();
      const args=job.args;
      assert.equal(job.op,'tool');
      assert.ok([src,dst].some(w=>w.pid===args.pid&&w.window_id===args.window_id));
      if(job.tool==='get_window_state')assert.equal(args.include_screenshot,false);
      else {
        assert.equal(job.tool,'run_steps');
        assert.equal(args.window_id,dst.window_id);
        assert.equal(args.delivery_mode,'background');
        assert.equal(args.foreground_fallback,false);
        assert.equal(args.steps.length,1);
        assert.equal(args.steps[0].tool,'set_value');
        assert.equal(args.steps[0].args.delivery_mode,'background');
        assert.ok(++writes<=3);
      }
      const reply=await worker.run({...job,args:{...args,session}},opts);
      assert.ok(!reply.images?.length);
      check();
      return reply;
    }};
    const computer=createCuaComputerTool({},undefined,{},driver);
    const adapt=(aliases,preview_only)=>computer.execute('adapt',{action:'window_form',
      arguments:{...pin(dst),preview_only,fields:[{name:'Room',aliases,value:'Lime 2'}]}});
    const missing=await adapt([],false);
    assert.equal(missing.details.reason,'missing',missing.details.error);
    assert.equal((await adapt(['Meeting room','Subject'],false)).details.reason,'ambiguous');
    assert.equal(writes,0);
    const planned=await adapt(['Meeting room'],true);
    assert.equal(planned.isError,false,planned.details?.error);
    assert.deepEqual(planned.details.plan,[{fieldIndex:1,state:'empty',choiceIndex:2}]);
    assert.equal(writes,0);
    const applied=await adapt(['Meeting room'],false);
    assert.equal(applied.details.filled,1);
    assert.equal((await adapt(['Meeting room'],false)).details.filled,0);
    assert.equal(readFileSync(file('adapted.txt'),'utf8'),'Lime 2|');
    assert.doesNotMatch(JSON.stringify([planned,applied]),/Lime|Meeting room/);
    t.diagnostic('unlisted WPF window: missing and ambiguous 0 edits; alternate label preview -> 1 confirmed; repeat 0');
    const params={action:'window_transfer',arguments:{...pin(dst),source:pin(src),
      mapping:[{from:'Project',to:'Subject'},{from:'Location',to:'Venue'}]}};
    const first=await computer.execute('fixture',params);
    assert.equal(first.isError,false,first.details.error);
    assert.equal(first.details.filled,2);
    assert.doesNotMatch(JSON.stringify(first),/Spring meeting|West Lake/);
    assert.equal(readFileSync(file('result.txt'),'utf8'),'Spring meeting|West Lake|2');
    const again=await computer.execute('fixture',params);
    assert.equal(again.isError,false,again.details.error);
    assert.equal(again.details.filled,0);
    assert.equal(writes,3);
    assert.equal(readFileSync(file('result.txt'),'utf8'),'Spring meeting|West Lake|2');
    check();
  });
