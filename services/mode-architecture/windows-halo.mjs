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
const cues = new Set(['hold','release','active','move','drag','up','down','scroll','click','stop']);
const noPoint = new Set(['hold','release','active','stop']);
const point = p => [p?.x,p?.y].every(v => Number.isFinite(v) && Math.abs(v)<1e6);

export function createHalo({platform=process.platform, launch=spawn, onReady=()=>{}}={}) {
  let proc, idle, retryAt=0, ready=false, held=false, keepStandby=false;
  const holders=new Set();
  function armIdle() {
    clearTimeout(idle);
    if (held || keepStandby) return;
    idle=setTimeout(close,90000);
    idle.unref?.();
  }
  function writeLine(line) {
    if (proc?.stdin.writable && proc.stdin.writableLength<8192) proc.stdin.write(line+'\n');
  }
  function close() {
    const current=proc;
    clearTimeout(idle);
    holders.clear();
    held=false;
    keepStandby=false;
    proc=null;
    ready=false;
    current?.stdin.end();
  }
  function warm({standby=false}={}) {
    if (platform!=='win32' || process.env.PINKIE_HALO_OFF==='1' || retryAt>Date.now()) return false;
    if (standby) keepStandby=true;
    armIdle();
    if (proc) return true;
    const env={PINKIE_HALO:folder};
    for (const k of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramFiles','ProgramData','PATH','ComSpec'])
      if(process.env[k]) env[k]=process.env[k];
    try {
      const exe=path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
      const child=proc=launch(exe,['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',boot],
        {env,windowsHide:true,stdio:['pipe','pipe','pipe']});
      child.unref?.();
      child.stdin?.unref?.();
      child.stdout?.unref?.();
      child.stderr?.unref?.();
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
  function acquire(owner='default') {
    const key=String(owner || 'default');
    const wasActive=held && Boolean(proc);
    holders.add(key);
    held=true;
    if (!warm()) {
      holders.delete(key);
      held=holders.size>0;
      return false;
    }
    if (!wasActive) writeLine('hold');
    return true;
  }
  function release(owner='default') {
    holders.delete(String(owner || 'default'));
    if (holders.size>0 || !held) return;
    held=false;
    if (!proc) return;
    armIdle();
    writeLine('release');
  }
  function cue(kind,p) {
    if(!cues.has(kind) || (!noPoint.has(kind) && !point(p)))return;
    if(kind==='hold') { acquire('cue'); return; }
    if(kind==='release') { release('cue'); return; }
    if(kind==='stop') {
      holders.clear();
      held=false;
      if(!proc)return;
      armIdle();
      writeLine('stop');
      return;
    }
    if(!warm())return;
    writeLine(kind+(point(p)?' '+Math.round(p.x)+' '+Math.round(p.y):''));
  }
  return {warm,close,cue,acquire,release,get ready(){return ready;},get held(){return held;}};
}

const HALO_SLOT = Symbol.for('pinkie.agentHalo');
export const agentHalo = globalThis[HALO_SLOT] ||= createHalo();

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
