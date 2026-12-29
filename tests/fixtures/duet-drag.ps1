param([string]$Title)
$ErrorActionPreference='Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Windows.Forms;
using System.Drawing;
using System.Diagnostics;

// A private form with no child controls, focus requests, capture, or global listeners.
// Count only this window's own messages; no points, text or raw input are logged.
public static class DuetDpi {
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();
}
public class DuetPad : Form {
    readonly Label result = new Label {Text="Ready",Location=new Point(10,285),Size=new Size(200,40)};
    int down, moves, up, bad;
    long first=-1;
    bool active;
    readonly Stopwatch timer=new Stopwatch();
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams {
        get {
            var c=base.CreateParams;
            c.ExStyle|=0x08000080;
            return c;
        }
    }
    public DuetPad(string title) {
        Text=title;
        Controls.Add(result);
        // An ordinary actionable sibling keeps the WinForms UIA provider
        // discoverable; the gesture never touches this button.
        Controls.Add(new Button {Text="Options",Location=new Point(290,285),Size=new Size(120,40)});
        ShowInTaskbar=false;
        FormBorderStyle=FormBorderStyle.None;
        StartPosition=FormStartPosition.Manual;
        Bounds=new Rectangle(250,-15850,640,360);
        if(Bounds.IntersectsWith(SystemInformation.VirtualScreen))throw new Exception("expected offscreen");
        Activated+=(s,e)=>{active=true; Report();};
        Shown+=(s,e)=>{if(Bounds.IntersectsWith(SystemInformation.VirtualScreen))Close();else Report();};
        var limit=new Timer{Interval=25000};
        limit.Tick+=(s,e)=>Close();
        limit.Start();
    }
    void Report() {
        Console.WriteLine("{0} {1} {2} {3} {4} {5} {6} {7}",Handle.ToInt64(),down,moves,up,bad,first,timer.ElapsedMilliseconds,active?1:0);
    }
    protected override void WndProc(ref Message m) {
        // WM_MOUSEACTIVATE -> MA_NOACTIVATE.
        if(m.Msg==0x21){m.Result=(IntPtr)3;return;}
        if(m.Msg==0x201){down++;timer.Restart();Report();return;}
        if(m.Msg==0x200){
            if(down>up){
                if((m.WParam.ToInt64()&1)==0)bad++;
                if(first<0)first=timer.ElapsedMilliseconds;
                moves++;
            }
            return;
        }
        if(m.Msg==0x202){
            up++;timer.Stop();
            int x=(short)(m.LParam.ToInt64()&65535);
            if(down==1 && up==1 && moves>=8 && bad==0 && timer.ElapsedMilliseconds>=900 && x>150)
                result.Text="Archived";
            Report();return;
        }
        base.WndProc(ref m);
    }
}
'@
[void][DuetDpi]::SetProcessDPIAware()
[System.Windows.Forms.Application]::Run([DuetPad]::new($Title))
