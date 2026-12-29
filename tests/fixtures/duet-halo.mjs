// Test-only renderer host. Use actual Win32 layered windows but require
// every draw to be outside the virtual desktop. Never capture desktop pixels.
import {execFileSync,spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileHalo} from '../../tools/live-driver/cloud-halo.mjs';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {createHalo} from '../../services/mode-architecture/windows-halo.mjs';

const checks=String.raw`
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    sealed class LabDisplay {
        internal Rectangle Bounds=new Rectangle(0,-16000,1280,800);
        internal static readonly LabDisplay PrimaryScreen=new LabDisplay();
        internal static LabDisplay FromPoint(Point p){return PrimaryScreen;}
    }
    static float ScaleAt(Point p){return 1.25f;}
    int ticks,redraws;
    IntPtr first;
    bool inspect;
    string painted="", previousCaption="";
    void Sample(long at) {
        if((held || paused) && active) {
            if(tip==null || !tip.Shown || border.Count!=6 || border.Exists(l=>!l.Shown))
                throw new Exception("missing visible layer");
            if(first==IntPtr.Zero)first=tip.Handle;
            if(first!=tip.Handle)throw new Exception("tip replaced during hold");
            ticks++;
            // Report a fixed key only after the actual caption was painted.
            // No window details or application values cross this test pipe.
            if(caption==Label(at)){
                string key=paused?"paused":stage;
                if(caption.Contains(" · "))key+=":elapsed";
                if(key!=painted){Report("painted "+key);painted=key;}
                if(caption!=previousCaption){
                    previousCaption=caption;
                    Report("caption "+at+" "+(at-stageAt)+" "+key+" "+
                        Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(caption)));
                }
            }
        }
        if(!inspect)return;
        inspect=false;
        var pos=tip==null?Point.Empty:tip.position;
        Report("sample "+ticks+" "+redraws+" "+(active?1:0)+" "+(paused?1:0)+" "+
            (tip==null?0:tip.Opacity)+" "+pos.X+" "+pos.Y+" "+at);
    }
`;
const command=[
  "$ErrorActionPreference='Stop'",
  "$dir=$env:PINKIE_HALO",
  "$src=[IO.File]::ReadAllText((Join-Path $dir 'PinkieHalo.cs'))",
  "$src=$src.Replace('Screen.FromPoint','LabDisplay.FromPoint').Replace('Screen.PrimaryScreen','LabDisplay.PrimaryScreen').Replace('static float ScaleAt(','static float SystemScaleAt(')",
  "$src=$src.Replace('int alpha = -1;', 'int alpha = -1; public int Opacity { get { return alpha; } } public bool Shown {get {return alpha>0 && IsWindowVisible(Handle);}}')",
  "$src=$src.Replace('var blend=new Blend','if(new Rectangle(position,size).IntersectsWith(SystemInformation.VirtualScreen))throw new InvalidOperationException(); var blend=new Blend')",
  "$src=$src.Replace('var sprite=Sprite(now-effect);','redraws++; var sprite=Sprite(now-effect);')",
  "$src=$src.Replace('readonly Action tap;', 'readonly Action tap; public void Press(){var m=Message.Create(Handle,0x202,IntPtr.Zero,IntPtr.Zero);WndProc(ref m);}')",
  "$src=$src.Replace('var parts=text.Split', 'if(text==\"sample\"){inspect=true;return;} if(text==\"tap\"){button.Press();return;} if(text==\"removeButton\"){ShowWindow(button.Handle,0);return;} var parts=text.Split')",
  "$src=$src.Replace('if(!active){timer.Interval=55;return;}','if(!active){Sample(watch.ElapsedMilliseconds);timer.Interval=55;return;}')",
  "$src=$src.Replace('timer.Interval=writing','Sample(now); timer.Interval=writing').Replace('void CloseLayers() {','void CloseLayers() { first=IntPtr.Zero;')",
  "$src=$src.Replace('Report(\"visible\");','Sample(now); Report(\"visible\");')",
  "if(!$src.Contains('IntersectsWith(SystemInformation.VirtualScreen)') -or !$src.Contains('LabDisplay.PrimaryScreen') -or $src.Contains('Screen.FromPoint')){throw 'unsupported drawing path'}",
  "$extra=@'\n"+checks+"\n'@",
  "Add-Type -TypeDefinition ($src.Substring(0,$src.LastIndexOf('}'))+$extra+'}') -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core,System.Xml",
  "[PinkieHalo]::Run((Join-Path $dir 'pinkie-pointer.png'))"
].join('\n');

// Hosted Windows can spend the whole first-draw budget loading PowerShell + Add-Type.
// Lazily compile the offscreen probe once per worker before starting any timed test.
let hostedLaunch;
function ensureHostedLaunch(){
  if(hostedLaunch)return hostedLaunch;
  if(process.platform!=='win32' || process.env.RUNNER_ENVIRONMENT!=='github-hosted' || process.env.DUET_COMPILE_HUD==='0')
    return null;
  const dir=mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(),'duet-halo-'));
  const source=join(dir,'OffscreenHalo.cs');
  const script=command.slice(0,command.indexOf('Add-Type -TypeDefinition'))+
    "[IO.File]::WriteAllText($env:DUET_SOURCE,($src.Substring(0,$src.LastIndexOf('}'))+$extra+'}'))";
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
    windowsHide:true,timeout:45000,env:{...process.env,DUET_SOURCE:source,
      PINKIE_HALO:fileURLToPath(new URL('../../services/mode-architecture/',import.meta.url))}});
  hostedLaunch=compileHalo(dir,source);
  return hostedLaunch;
}
export function haloLab(t,{origin}={}){
  let renderCommand=command;
  if(origin){
    const x=Math.round(origin.x)-80,y=Math.round(origin.y)-80;
    if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||Math.abs(x)>30000||y< -30000||y> -4000)
      throw Error('not an offscreen fixture');
    renderCommand=command.replace('Rectangle(0,-16000,1280,800)','Rectangle('+x+','+y+',1600,1080)');
  }
  const precompiled=!origin?ensureHostedLaunch():null;
  const lines=[];
  let child,errors='';
  const halo=createHalo({launch:(exe,args,options)=>{
    child=precompiled?precompiled(exe,args,options):spawn(exe,[...args.slice(0,-1),renderCommand],options);
    child.stderr.on('data',chunk=>errors+=String(chunk).slice(0,360));
    createInterface({input:child.stdout}).on('line',s=>lines.push(s));
    return child;
  }});
  t.after(()=>{if(errors)t.diagnostic(errors.slice(0,1200));halo.close();});
  async function until(predicate){
    for(let i=0;i<520;i++){
      if(predicate())return;
      // A renderer intentionally shut down after a fault is replaced
      // asynchronously by the production recovery timer.
      await delay(20);
    }
    throw Error('renderer did not respond: '+errors.slice(0,360));
  }
  const sample=async()=>{
    const start=lines.length;
    child.stdin.write('sample\n');
    await until(()=>lines.slice(start).some(l=>l.startsWith('sample ')));
    const [ticks,draws,active,paused,alpha,x,y,time]=lines.slice(start).find(l=>l.startsWith('sample ')).split(' ').slice(1).map(Number);
    return {ticks,draws,active,paused,alpha,x,y,time};
  };
  const tap=async()=>{
    const was=halo.paused;
    child.stdin.write('tap\n');
    await until(()=>halo.paused!==was);
  };
  return {halo,lines,sample,tap,until,removeButton:()=>child.stdin.write('removeButton\n')};
}
