// Numeric point receipts go solely to the test renderer, never to an input
// driver. A single screen is a skip for physical coverage, not a success.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';

const layout=String.raw`
    sealed class TestDisplay {
        internal Rectangle Bounds;
        internal float Dpi;
        internal TestDisplay(Rectangle rect,float dpi){Bounds=rect;Dpi=dpi;}
        internal static readonly TestDisplay PrimaryScreen=new TestDisplay(new Rectangle(0,-10000,1920,1080),1f);
        internal static TestDisplay other;
        internal static TestDisplay FromPoint(Point pt) {
            return other!=null && other.Bounds.Contains(pt)?other:PrimaryScreen;
        }
    }
    static float ScaleAt(Point pt){return TestDisplay.FromPoint(pt).Dpi;}
`;
const probe=String.raw`
    static long simulatedTime;
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out NativeBounds b);
    [StructLayout(LayoutKind.Sequential)] struct NativeBounds { public int l,t,r,b; }
    static void Require(bool ok,string why){if(!ok)throw new Exception(why);}
    static int checks,maxError;
    void Advance(int delta) {
        simulatedTime+=delta;
        Tick(null,EventArgs.Empty);
    }
    void CheckPoint(Rectangle expected,Point goal) {
        Require(screen==expected,"wrong display");
        Require(tip!=null && IsWindowVisible(tip.Handle),"pointer disappeared");
        Require(border.Count==6 && dots.Count==3,"wrong layer count");
        foreach(var layer in border)Require(IsWindowVisible(layer.Handle),"lost a layer");
        NativeBounds rect;
        Require(GetWindowRect(tip.Handle,out rect),"pointer bounds");
        int inset=(int)Math.Round(62*scale);
        int error=Math.Max(Math.Abs(rect.l+inset-goal.X),Math.Abs(rect.t+inset-goal.Y));
        maxError=Math.Max(error,maxError);
        Require(error<=2,"hotspot error: "+error);
        Require(GetWindowRect(button.Handle,out rect) && rect.l>=screen.Left && rect.r<=screen.Right &&
                rect.t>=screen.Top && rect.b<=screen.Bottom,"pause control off-screen");
        checks++;
    }
    void Visit(Rectangle bounds, Point target) {
        var previous=tip;
        bool changed=bounds!=screen;
        Handle("click "+target.X+" "+target.Y,simulatedTime);
        Advance(17);
        if(changed)Require(previous.Handle==IntPtr.Zero,"old cursor window was not destroyed");
        Advance(680);CheckPoint(bounds,target);
        var still=tip;
        Advance(60000);
        Require(still==tip,"idle recreated cursor");
        CheckPoint(bounds,target);
    }
    void Corners(Rectangle b){
        Visit(b,new Point(b.Left,b.Top));
        Visit(b,new Point(b.Right-1,b.Bottom-1));
        Visit(b,new Point(b.Left+b.Width/2,b.Top+b.Height/2));
    }
    public static void CheckDisplays(string dir) {
        try {SetThreadDpiAwarenessContext(new IntPtr(-4));}catch{}
        Console.WriteLine("active-displays="+Screen.AllScreens.Length);
        foreach(var d in Screen.AllScreens)Console.WriteLine("physical "+d.Bounds+" scale="+ScaleAt(d.Bounds.Location));
        REAL_MODE
        signature=System.IO.File.ReadAllText(System.IO.Path.Combine(dir,"pinkie-signature.svg"));
        LoadScore();
        using(colour=new Bitmap(System.IO.Path.Combine(dir,"pinkie-plate.png")))
        using(var art=new Bitmap(System.IO.Path.Combine(dir,"pinkie-pointer.png"))) {
            var hud=new PinkieHalo {arrow=art};
            try {
                hud.Handle("hold",0);hud.Advance(900);
                SCENARIOS
                hud.Handle("release",simulatedTime);hud.Advance(500);
                Require(!hud.active && hud.tip==null && hud.border.Count==0 && hud.dots.Count==0,"leaked layers");
            } finally {hud.CloseLayers();hud.timer.Dispose();}
        }
        Console.WriteLine("checks="+checks+" maxError="+maxError);
    }
`;
const scenarios=String.raw`
    var home=TestDisplay.PrimaryScreen.Bounds;
    hud.Corners(home);
    // Put the synthetic topology far above the real desktop.
    foreach(var local in new[]{new Rectangle(-2560,-330,2560,1440),new Rectangle(1920,280,1080,1920),
        new Rectangle(100,-2160,3840,2160),new Rectangle(-400,1080,1536,864)}) {
        var b=local;b.Offset(0,home.Top);
        foreach(var dpi in new[]{1f,1.25f,1.5f,2f}) {
            TestDisplay.other=new TestDisplay(b,dpi);
            hud.Corners(b);
            Require(hud.scale==dpi,"incorrect scaling");
            var oldTip=hud.tip;
            TestDisplay.other.Dpi=dpi+0.25f;
            hud.Advance(1300);
            Require(oldTip.Handle==IntPtr.Zero,"DPI change retained stale surface");
            hud.CheckPoint(b,DockPoint(b,hud.scale));
            hud.Visit(b,new Point(b.Left+200,b.Top+255));
            hud.SetPaused(true);hud.Advance(55);
            TestDisplay.other=null;
            hud.Advance(1400);
            Require(hud.paused,"unplugging cannot resume");
            hud.CheckPoint(home,DockPoint(home,hud.scale));
            hud.SetPaused(false);hud.Advance(1000);
            hud.Handle("move -5000 -5000",simulatedTime);
            hud.Advance(1200);hud.CheckPoint(home,DockPoint(home,hud.scale));
        }
    }
`;
function run(physical) {
  const extras=(physical?'':layout)+probe.replace('REAL_MODE',physical?'if(Screen.AllScreens.Length<2)return;':'').replace('SCENARIOS',
    physical?'foreach(var s in Screen.AllScreens)hud.Corners(s.Bounds);':scenarios);
  const script=[
    "$ErrorActionPreference='Stop'",
    "$folder=(Resolve-Path 'services/mode-architecture').Path",
    "$src=[IO.File]::ReadAllText((Join-Path $folder 'PinkieHalo.cs')).Replace('watch.ElapsedMilliseconds','simulatedTime').Replace('readonly Stopwatch watch=Stopwatch.StartNew();','')",
    ...(physical?[]:["$src=$src.Replace('Screen.FromPoint','TestDisplay.FromPoint').Replace('Screen.PrimaryScreen','TestDisplay.PrimaryScreen').Replace('static float ScaleAt(','static float NativeScaleAt(')"]),
    "$test=@'\n"+extras+"\n'@",
    "Add-Type -TypeDefinition ($src.Substring(0,$src.LastIndexOf('}'))+$test+'}') -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core,System.Xml",
    "[PinkieHalo]::CheckDisplays($folder)"
  ].join('\n');
  return execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',script],
    {cwd:new URL('../',import.meta.url),windowsHide:true,timeout:45000,encoding:'utf8'});
}
const windows=process.platform==='win32';
test('Win32 native layers: simulated second display, mixed DPI, negatives, unplug while paused',
  {skip:!windows,timeout:50000},t=>{
    const out=run(false);
    t.diagnostic(out.match(/checks=.+/)[0]);
    assert.match(out,/checks=182 maxError=[012]\b/);
  });
test('Win32 physical multi-display check (requires at least two extended displays)',
  {skip:!windows,timeout:50000},t=>{
    const out=run(true);
    for(const line of out.split(/\r?\n/))if(/^(active-displays|physical |checks=)/.test(line))t.diagnostic(line);
    const n=Number(/active-displays=(\d+)/.exec(out)?.[1]);
    assert.ok(n>0);
    if(n<2)return t.skip('Only one active display; physical cross-display test not run');
    assert.match(out,new RegExp('checks='+n*6+' maxError=[012]\\b'));
  });
