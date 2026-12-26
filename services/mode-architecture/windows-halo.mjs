import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createInterface} from 'node:readline';

// A separate, passive renderer. No prompts, keys, UI trees, scripts or text are sent on its pipe.
const folder = path.dirname(fileURLToPath(import.meta.url));
const boot = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $env:PINKIE_HALO 'PinkieHalo.cs'))) -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core,System.Xml",
  "[PinkieHalo]::Run((Join-Path $env:PINKIE_HALO 'pinkie-pointer.png'))",
].join(';');
const cues = new Set(['active','move','drag','up','down','scroll','click','stop']);
const point = p => [p?.x,p?.y].every(v => Number.isFinite(v) && Math.abs(v)<1e6);

export function createHalo({platform=process.platform, launch=spawn, onReady=()=>{}}={}) {
  let proc, idle, retryAt=0, ready=false;
  function close() {
    const current=proc;
    clearTimeout(idle);
    proc=null;
    ready=false;
    current?.stdin.end();
  }
  function warm() {
    if (platform!=='win32' || process.env.PINKIE_HALO_OFF==='1' || retryAt>Date.now()) return false;
    clearTimeout(idle);
    idle=setTimeout(close,90000);
    idle.unref?.();
    if (proc) return true;
    const env={PINKIE_HALO:folder};
    for (const k of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramFiles','ProgramData','PATH','ComSpec'])
      if(process.env[k]) env[k]=process.env[k];
    try {
      const exe=path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
      const child=proc=launch(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',boot],
        {env,windowsHide:true,stdio:['pipe','pipe','pipe']});
      const lost=()=>{
        if(proc!==child) return;
        retryAt=Date.now()+60000;
        close();
      };
      child.once('error',lost);
      child.once('exit',lost);
      child.stdin.on('error',lost);
      child.stderr.resume();
      createInterface({input:child.stdout}).on('line',line=>{
        if(line.trim()==='ready' && child===proc) {ready=true;onReady(child.pid);}
      });
      return true;
    } catch {retryAt=Date.now()+60000;close();return false;}
  }
  function cue(kind,p) {
    if(!cues.has(kind) || kind!=='active' && kind!=='stop' && !point(p))return;
    if(kind==='stop' ? !proc : !warm())return;
    if(proc.stdin.writable && proc.stdin.writableLength<8192)
      proc.stdin.write(kind+(point(p)?' '+Math.round(p.x)+' '+Math.round(p.y):'')+'\n');
  }
  return {warm,close,cue,get ready(){return ready;}};
}

export const agentHalo=createHalo();

export function pointerEffect(name,args={}) {
  if(/^(?:click|double_click|right_click|mouse_down|mouse_up|browser_click)$/.test(name))return 'click';
  if(/^(?:scroll|browser_scroll)$/.test(name))return ['up','down'].includes(args.direction)?args.direction:'scroll';
  if(name==='drag')return 'drag';
  if(/^(?:move_cursor|mouse_move|hover)$/.test(name))return 'move';
  return null;
}

// Use the SDK's screen-coordinate receipts, not window-relative model guesses.
export function pointerReceipts(name,args,result) {
  const steps=name==='run_steps' ? result?.data?.steps : [{tool:name,message:result?.text,ok:!result?.isError}];
  if(!Array.isArray(steps))return [];
  return steps.flatMap((step,i)=>{
    if(!step?.ok)return [];
    const cmd=name==='run_steps'?args.steps?.[step.index??i]?.args:args;
    const kind=pointerEffect(step.tool,cmd);
    if(!kind)return [];
    const hit=String(step.message||'').match(/\bscreen\s+\((-?\d+),\s*(-?\d+)\)/i);
    return [{kind,position:hit?{x:Number(hit[1]),y:Number(hit[2])}:null}];
  });
}
