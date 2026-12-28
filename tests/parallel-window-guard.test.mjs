import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';

// Create only hidden test handles. Supply the candidate front handle to the
// actual policy, never switching the system foreground or polling user input.
test('native target guard: independent documents vs nested dialogs, disabled and stale targets',
 {skip:process.platform!=='win32',timeout:20000},t=>{
  const probe=String.raw`
    public static void VerifyOwnerGuard(){
        int checks=0;
        uint pid=(uint)Process.GetCurrentProcess().Id;
        Action<IntPtr,uint,IntPtr,string> expect=(target,process,front,want)=>{
            string got=TargetStatus(target,process,front);
            if(got!=want)throw new Exception("owner check "+checks+": expected "+want+" got "+got);
            checks++;
        };
        using(var a=new Form())using(var b=new Form())using(var dialog=new Form())
        using(var nested=new Form())using(var child=new TextBox()){
            b.Controls.Add(child);
            var x=a.Handle;var y=b.Handle;var d=dialog.Handle;var n=nested.Handle;
            dialog.Owner=b;nested.Owner=dialog;
            if(GetWindow(d,4)!=y || GetWindow(n,4)!=d)throw new Exception("test handles not linked");
            expect(y,pid,x,"ok");
            expect(x,pid,n,"ok");
            expect(y,pid,y,"stop");
            expect(y,pid,d,"stop");
            expect(y,pid,n,"stop");
            expect(n,pid,y,"stop");
            expect(d,pid,n,"stop");
            expect(child.Handle,pid,x,"stop");
            expect(y,pid+1,x,"stop");
            expect(y,pid,IntPtr.Zero,"switching");
            b.Text="Windows Security";expect(y,pid,x,"stop");
            b.Text="付款确认";expect(y,pid,x,"stop");
            b.Text="Document";expect(y,pid,x,"ok");
            b.Enabled=false;expect(y,pid,x,"stop");
            b.Enabled=true;expect(y,pid,x,"ok");
            nested.Dispose();expect(n,pid,x,"stop");expect(y,pid,n,"switching");
            if(a.Visible||b.Visible||dialog.Visible)throw new Exception("unexpected visible form");
        }
        Console.WriteLine("guard: "+checks+" checks, hidden handles only");
    }`;
  const script=[
    "$ErrorActionPreference='Stop'",
    "$src=[IO.File]::ReadAllText((Resolve-Path 'services/mode-architecture/PinkieHalo.cs'))",
    "$probe=@'\n"+probe+"\n'@",
    "Add-Type -TypeDefinition ($src.Substring(0,$src.LastIndexOf('}'))+$probe+'}') -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core,System.Xml",
    "[PinkieHalo]::VerifyOwnerGuard()"
  ].join('\n');
  const log=execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',script],
    {cwd:new URL('../',import.meta.url),windowsHide:true,timeout:15000,encoding:'utf8'});
  assert.match(log,/guard: 17 checks/);
  t.diagnostic(log.trim());
});
