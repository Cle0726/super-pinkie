import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';

// 只把窗口消息排到本次测试对象自己的队列。绝不调用系统输入或设置捕获。
const source=String.raw`
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Drawing;
public sealed class LocalPad:Form {
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int msg,IntPtr wp,IntPtr lp);
    [DllImport("user32.dll")] static extern IntPtr GetCapture();
    readonly Stopwatch watch=new Stopwatch();
    int down,move,up,withCapture,bad,active;
    long first;
    protected override bool ShowWithoutActivation {get{return true;}}
    protected override CreateParams CreateParams {get{
        var p=base.CreateParams;p.ExStyle|=0x08000080;return p;
    }}
    protected override void WndProc(ref Message m){
        if(m.Msg==0x21){m.Result=(IntPtr)3;return;}
        if(m.Msg==0x201){watch.Restart();down++;return;}
        if(m.Msg==0x200&&down>up){
            if(move++==0)first=watch.ElapsedMilliseconds;
            if((m.WParam.ToInt64()&1)==0)bad++;
            if(GetCapture()==Handle)withCapture++;
            return;
        }
        if(m.Msg==0x202){up++;return;}
        base.WndProc(ref m);
    }
    void Queue(int msg,int x){
        if(!IsHandleCreated||!PostMessage(Handle,msg,(IntPtr)(msg==0x202?0:1),(IntPtr)((50<<16)|x)))
            throw new Exception("private queue failed");
        Application.DoEvents();
    }
    public static string Probe(){
        using(var f=new LocalPad()){
            f.FormBorderStyle=FormBorderStyle.None;f.StartPosition=FormStartPosition.Manual;
            f.Bounds=new Rectangle(-21500,-21500,360,180);f.ShowInTaskbar=false;
            if(f.Bounds.IntersectsWith(SystemInformation.VirtualScreen))throw new Exception("screen");
            f.Activated+=(s,e)=>f.active++;
            f.Show();Application.DoEvents();
            if(f.Bounds.IntersectsWith(SystemInformation.VirtualScreen))throw new Exception("screen");
            f.Queue(0x201,30);
            if(f.down!=1)throw new Exception("missing down");
            while(f.watch.ElapsedMilliseconds<750){Application.DoEvents();System.Threading.Thread.Sleep(10);}
            for(int i=1;i<=20;i++){f.Queue(0x200,30+i*12);System.Threading.Thread.Sleep(16);}
            f.Queue(0x202,270);
            return String.Join(" ",f.down,f.move,f.up,f.first,f.withCapture,f.active,f.bad);
        }
    }
}`;
test('隔离 SDK 与自有 WinForms 消息队列：起点等待不等于获得鼠标捕获',
  {skip:process.platform!=='win32'||!process.env.PINKIE_PARALLEL_TEST_ROOT,timeout:25000},async t=>{
    const worker=startWorker({root:process.env.PINKIE_PARALLEL_TEST_ROOT,pointer:false});
    t.after(()=>worker.stop());
    const call=(tool,args)=>worker.run({op:'tool',tool,args});
    const tools=(await call('list_tools',{})).text.split('\n').map(x=>x.split(':')[0]);
    assert.ok(tools.includes('drag'));
    assert.deepEqual(tools.filter(x=>/mouse_(down|up)|button_(down|up)|pointer_(down|up)|hold_drag/i.test(x)),[]);
    const props=JSON.parse((await call('describe_tool',{name:'drag'})).text).inputSchema.properties;
    assert.ok(props.duration_ms);
    assert.deepEqual(Object.keys(props).filter(x=>/hold|dwell|delay/.test(x)),[]);
    const out=execFileSync('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',
      "$ErrorActionPreference='Stop'\nAdd-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'\n"+
      source+"\n'@\n[LocalPad]::Probe()"],{windowsHide:true,timeout:15000,encoding:'utf8'});
    const [down,move,up,first,capture,active,bad]=out.trim().split(' ').map(Number);
    t.diagnostic(JSON.stringify({down,move,up,first,capture,active,bad}));
    assert.deepEqual([down,move,up,capture,active,bad],[1,20,1,0,0,0]);
    assert.ok(first>=750);
  });
