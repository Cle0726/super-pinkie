param([string]$Title,[string]$Mode='success')
$ErrorActionPreference='Stop'
$surface=Join-Path $PSScriptRoot '..\..\tools\live-driver\PinkieHoldSurface.cs'
$src=[IO.File]::ReadAllText($surface)
$src+=@'

public static class HoldDpi {
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();
}
public sealed class LocalBoard:Form {
    readonly Stopwatch watch=new Stopwatch();
    readonly PinkieHoldSurface pad=new PinkieHoldSurface();
    readonly Label status=new Label {Text="Inbox",Location=new Point(20,175),Size=new Size(400,30)};
    readonly Label indicator=new Label {Text="Board",Location=new Point(20,208),Size=new Size(420,26)};
    int down,moves,up,bad,applied,cancelled,first=-1;
    bool active;
    string mode;

    protected override bool ShowWithoutActivation {get{return true;}}
    protected override CreateParams CreateParams {
        get {var c=base.CreateParams;c.ExStyle|=0x08000080;return c;}
    }
    public LocalBoard(string title,string test) {
        mode=test;
        Text=title; FormBorderStyle=FormBorderStyle.None; ShowInTaskbar=false;
        StartPosition=FormStartPosition.Manual;
        Bounds=new Rectangle(120,-15900,680,350);
        if(Bounds.IntersectsWith(SystemInformation.VirtualScreen))throw new Exception("must be offscreen");
        pad.Bounds=new Rectangle(20,15,630,140);
        pad.Paint+=(s,e)=>{
            e.Graphics.FillRectangle(Brushes.Lavender,420,10,160,100);
            e.Graphics.FillRectangle(Brushes.SteelBlue,pad.Position.X-25,pad.Position.Y-20,50,40);
        };
        pad.MouseDown+=(s,e)=>{
            down++;watch.Restart();
            if(e.X!=70||e.Y!=60||e.Button!=MouseButtons.Left)bad++;
            Report();
        };
        pad.MouseMove+=(s,e)=>{
            if(!pad.Holding)return;
            if(moves++==0){first=(int)watch.ElapsedMilliseconds;Report();}
            if(e.Button!=MouseButtons.Left||e.Y!=60||e.X<70||e.X>490)bad++;
        };
        pad.MouseUp+=(s,e)=>{
            up++;watch.Stop();
            if(pad.Releasing && (e.X!=490||e.Y!=60))bad++;
            Report();
        };
        pad.Cancelled+=(s,e)=>{cancelled++;Report();};
        pad.Dropped+=(s,e)=>{
            if(down==1 && first>=650 && moves>3 && up==1 && bad==0 && !active && pad.Position.X==490) {
                status.Text="Archived";applied++;
            }
            Report();
        };
        var press=new Button{Text="Press",Bounds=new Rectangle(20,255,130,48)};
        var move=new Button{Text="Move",Bounds=new Rectangle(235,255,130,48)};
        var drop=new Button{Text="Drop",Bounds=new Rectangle(460,255,130,48)};
        Controls.AddRange(new Control[]{pad,status,indicator,press,move,drop});
        Activated+=(s,e)=>{active=true;Report();};
        Shown+=(s,e)=>{
            if(Bounds.IntersectsWith(SystemInformation.VirtualScreen)){Close();return;}
            pad.Offer("archive",new Point(70,60),new Point(490,60),700,press,move,drop,indicator,
               ()=>mode!="invalidate"||!watch.IsRunning||watch.ElapsedMilliseconds<240);
            Report();
        };
        var limit=new Timer{Interval=30000};
        limit.Tick+=(s,e)=>Close();limit.Start();
    }
    void Report(){
        Console.WriteLine(String.Join(" ",new object[]{Handle.ToInt64(),down,moves,up,bad,first,watch.ElapsedMilliseconds,active?1:0,applied,cancelled}));
    }
}
'@
Add-Type -TypeDefinition $src -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Core
[void][HoldDpi]::SetProcessDPIAware()
[System.Windows.Forms.Application]::Run([LocalBoard]::new($Title,$Mode))
