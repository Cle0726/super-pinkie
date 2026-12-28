import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../services/mode-architecture/PinkieHalo.cs',import.meta.url),'utf8');
test('a held cursor has no independent idle fade and visibility is acknowledged after drawing',()=>{
  assert.doesNotMatch(source,/idlePtr|ptrFade|pointerAt/);
  assert.ok(source.indexOf('tip.Draw(',source.indexOf('void Tick')) < source.indexOf('Report("visible")'));
});

// Compile the actual HUD with a test-only clock and assertions. Use the real
// Windows layered surfaces; no keyboard input, cursor moves, or screenshots.
test('Win32: dock, hold for five simulated minutes, pause, resume, release; no activation', {
  skip:process.platform!=='win32',timeout:30000
},()=>{
  const probe=String.raw`
    // Render only outside the current desktop, even when run interactively.
    sealed class LabDisplay {
        internal Rectangle Bounds=new Rectangle(0,-16000,1920,1080);
        internal static readonly LabDisplay PrimaryScreen=new LabDisplay();
        internal static LabDisplay FromPoint(Point p){return PrimaryScreen;}
    }
    static float ScaleAt(Point pt){return 1.25f;}
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h,int index);
    static void Check(bool ok,string detail){if(!ok)throw new Exception(detail);}
    void Step(long t) {
        testTime=t;Tick(null,EventArgs.Empty);
        if(held || paused) {
            Check(tip!=null && IsWindowVisible(tip.Handle),"missing pointer at "+t);
            Check(IsWindowVisible(button.Handle) && IsWindowVisible(banner.Handle),"missing controls");
            Check((GetWindowLong(tip.Handle,-20)&0x08000020)==0x08000020,"tip not passive");
            Check((GetWindowLong(button.Handle,-20)&0x08000020)==0x08000000,"button not isolated");
        }
    }
    static long testTime;
    public static void Verify(string dir) {
        try {SetThreadDpiAwarenessContext(new IntPtr(-4));}catch{}
        foreach(float dpi in new[]{1f,1.25f,1.5f,2f,3f})
            foreach(var rect in new[]{new Rectangle(-1920,-50,1920,1080),new Rectangle(0,0,768,1024)}) {
                Point pos=DockPoint(rect,dpi);
                Check(rect.Contains(pos),"dock off monitor");
                Check(pos.X<rect.Left+rect.Width/2+60*dpi,"dock overlaps pause");
            }
        Check(GlowDepth(new Rectangle(0,0,1920,1080),1)==64,"width at 1080p");
        Check(GlowDepth(new Rectangle(0,0,3840,2160),2)==128,"width at 4K");
        Check(GlowDepth(new Rectangle(0,0,1280,720),2)<=51,"small screen limit");
        for(int side=0;side<4;side++) using(var edge=Edge(200,64,side)) {
            Func<int,int> opacity=d=>{int v=side%2==1?63-d:d;return side<2?edge.GetPixel(100,v).A:edge.GetPixel(v,100).A;};
            Check(opacity(0)>210 && opacity(6)<120 && opacity(25)>20 && opacity(61)<5,"bad glow falloff");
        }
        signature=System.IO.File.ReadAllText(System.IO.Path.Combine(dir,"pinkie-signature.svg"));
        LoadScore();
        using(colour=new Bitmap(System.IO.Path.Combine(dir,"pinkie-plate.png")))
        using(var art=new Bitmap(System.IO.Path.Combine(dir,"pinkie-pointer.png"))) {
            // Measure visible ink, not the transparent bitmap containing
            // the click effect. Check the actual tip in all four orientations.
            foreach(float dpi in new[]{1f,1.25f,1.5f,2f,3f}) {
                var probe=new PinkieHalo {arrow=art,scale=dpi,screen=new Rectangle(0,0,1920,1080)};
                foreach(int sx in new[]{1,-1})foreach(int sy in new[]{1,-1}){
                    probe.SettleAt(new Point(sx>0?0:1919,sy>0?0:1079));
                    using(var glyph=probe.Sprite(1000)){
                        int top=glyph.Height,bottom=0,nearest=999;
                        int hotspot=(int)Math.Round(62*dpi);
                        for(int j=0;j<glyph.Height;j++)for(int i=0;i<glyph.Width;i++)
                            if(glyph.GetPixel(i,j).A>=128){
                                top=Math.Min(top,j);bottom=Math.Max(bottom,j);
                                nearest=Math.Min(nearest,Math.Max(Math.Abs(i-hotspot),Math.Abs(j-hotspot)));
                            }
                        Check(bottom-top+1>=16*dpi && bottom-top+1<=19*dpi,"cursor visible size");
                        Check(nearest<=2,"tip drift at edge");
                    }
                }
                probe.timer.Dispose();
            }
            foreach(bool anim in new[]{true,false}){
                testTime=0;
                var hud=new PinkieHalo {arrow=art,animate=anim};
                try {
                    hud.Handle("hold",0);hud.Step(0);hud.Step(250);
                    Check(hud.screen.Contains((int)hud.x,(int)hud.y),"bad initial dock");
                    hud.Handle("stage calling",260);hud.Step(265);
                    Check(hud.caption==phases["calling"],"tool stage");
                    hud.Handle("stage locating",270);
                    hud.Handle("stage typing",295);
                    hud.Handle("click 200 -15800",300);
                    hud.Step(320);hud.Step(990);
                    Check(hud.stage=="typing" && hud.dots.Count==3,"missing active stage");
                    Check(Beat(0,0,true)>Beat(550,0,true) && Beat(0,0,false)==Beat(550,0,false),"motion preference");
                    var pulse=hud.dots[0].Handle;
                    var spot=hud.tip.position;
                    long draw=hud.drawn;
                    foreach(int t in new[]{1600,2000,3500,10000,60000,300000}) {
                        hud.Step(t);
                        Check(hud.tip.position==spot && hud.drawn==draw,"redrew stationary pointer");
                    }
                    Check(hud.caption.EndsWith("4:59") && hud.dots[0].Handle==pulse,"elapsed time or layer reuse");
                    hud.Handle("stage thinking",300005);hud.Step(300010);
                    Check(hud.caption==phases["thinking"],"model turn");
                    hud.Handle("stage blocked",300020);hud.Step(300025);
                    Check(hud.caption==phases["blocked"] && !hud.writing,"error must stop spinner");
                    hud.button.TestClick();hud.Step(300100);
                    hud.Handle("stop",300110);hud.Handle("click 450 -15550",300200);hud.Step(360100);
                    Check(hud.paused && hud.tip.position==spot,"paused pointer moved");
                    Check(!IsWindowVisible(pulse) && hud.caption==hud.Label(400000),"paused activity still animating");
                    hud.button.TestClick();hud.Handle("hold",360120);hud.Step(360130);
                    Check(!hud.paused && hud.tip.position!=spot,"resume must clear stale location");
                    hud.Handle("release",360200);hud.Step(360610);
                    Check(!hud.active && hud.tip==null && hud.border.Count==0,"release leaked a layer");
                    hud.Handle("hold",361000);hud.Step(361010);hud.Handle("stop",361020);
                    Check(!hud.active && hud.tip==null,"takeover did not remove cursor");
                    hud.Handle("hold",362000);hud.Step(362300);
                    hud.Handle("release",362350);hud.Step(362850);
                    hud.Step(362850+15*60*1000);
                    Check(!hud.active && hud.border.Count==0 && hud.tip==null && hud.dots.Count==0,
                        "idle process retained or recreated a released layer");
                } finally {hud.CloseLayers();hud.timer.Dispose();}
            }
        }
    }`;
  const run=[
    "$ErrorActionPreference='Stop'",
    "$folder=(Resolve-Path 'services/mode-architecture').Path",
    "$src=[IO.File]::ReadAllText((Join-Path $folder 'PinkieHalo.cs')).Replace('watch.ElapsedMilliseconds','testTime').Replace('readonly bool animate','bool animate').Replace('readonly Stopwatch watch=Stopwatch.StartNew();','')",
    "$src=$src.Replace('Screen.FromPoint','LabDisplay.FromPoint').Replace('Screen.PrimaryScreen','LabDisplay.PrimaryScreen').Replace('static float ScaleAt(','static float SystemScaleAt(')",
    "$src=$src.Replace('var blend=new Blend','if(new Rectangle(position,size).IntersectsWith(SystemInformation.VirtualScreen))throw new InvalidOperationException(); var blend=new Blend')",
    "if(!$src.Contains('IntersectsWith(SystemInformation.VirtualScreen)') -or !$src.Contains('LabDisplay.PrimaryScreen') -or $src.Contains('Screen.FromPoint')){throw 'unsupported drawing path'}",
    "$src=$src.Replace('readonly Action tap;', 'readonly Action tap; public void TestClick(){var m=Message.Create(Handle,0x202,IntPtr.Zero,IntPtr.Zero);WndProc(ref m);}')",
    "$check=@'\n"+probe+"\n'@",
    "Add-Type -TypeDefinition ($src.Substring(0,$src.LastIndexOf('}'))+$check+'}') -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core,System.Xml",
    "[PinkieHalo]::Verify($folder)"
  ].join('\n');
  const out=execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',run],
    {cwd:new URL('../',import.meta.url),windowsHide:true,timeout:25000,encoding:'utf8'});
  assert.equal(out.split(/\s+/).filter(s=>s==='pause').length,2);
  assert.equal(out.split(/\s+/).filter(s=>s==='resume').length,2);
});
