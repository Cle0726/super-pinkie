import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createInterface} from 'node:readline';

// A separate renderer with only pause/resume feedback. No prompts, keys, UI trees, scripts or text are sent on its pipe.
const folder = path.dirname(fileURLToPath(import.meta.url));
const boot = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -TypeDefinition ([IO.File]::ReadAllText((Join-Path $env:PINKIE_HALO 'PinkieHalo.cs'))) -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core,System.Xml",
  "[PinkieHalo]::Run((Join-Path $env:PINKIE_HALO 'pinkie-pointer.png'))",
].join(';');
const stages=new Set(['locating','reading','typing','holding','dragging','executing','verifying','waiting','thinking','calling','blocked','refresh']);
const cues = new Set(['hold','release','active','move','drag','up','down','scroll','click','dock','stop']);
const noPoint = new Set(['hold','release','active','dock','stop']);
const point = p => [p?.x,p?.y].every(v => Number.isFinite(v) && Math.abs(v)<1e6);

export function createHalo({platform=process.platform, launch=spawn, onReady=()=>{}}={}) {
  let proc, idle, retryAt=0, ready=false, held=false, keepStandby=false;
  const holders=new Set(), listeners=new Set(), awaiting=new Set();
  let paused=false, visible=false, human=false, sequence=0;
  let position=null, recover, attemptedRecovery=false, phase='';
  function activity(key) {
    if (!held || !proc || human || paused || !stages.has(key) || phase===key) return;
    phase=key;
    writeLine('stage '+key);
  }
  const checks=new Map();
  function backgroundTarget({pid,window_id},timeoutMs=1500) {
    if (!visible || !held || !proc || paused || human || ![pid,window_id].every(n=>Number.isSafeInteger(n)&&n>0))
      return Promise.resolve(false);
    return new Promise(resolve=>{
      // A desktop switch can briefly return NULL. Recheck only the
      // *permission* with a fresh sequence, never a delivered SDK action.
      let id, retry, attempts=0;
      const owner=proc;
      const done=ok=>{
        clearTimeout(timer);clearTimeout(retry);checks.delete(id);resolve(ok);
      };
      const timer=setTimeout(()=>done(false),Math.min(1500,timeoutMs));
      const check=()=>{
        if(proc!==owner || !visible || !held || human || paused)return done(false);
        checks.delete(id);
        id=++sequence;
        checks.set(id,status=>{
          if(status==='switching' && ++attempts<=6) {
            checks.set(id,status=>{ if (status===false) done(false); });
            retry=setTimeout(check,45);
            return;
          }
          done(status==='ok' && proc===owner && visible && held && !paused && !human);
        });
        writeLine('check '+id+' '+pid+' '+window_id);
      };
      check();
    });
  }
  function manual(value) {
    human=value;
    if (value) { settle(false); if (paused) writeLine('hide'); }
    else if (paused) { warm(); writeLine('paused'); }
  }
  function onControl(fn) { listeners.add(fn); return ()=>listeners.delete(fn); }
  function settle(value) {
    visible=value;
    if (!value) { phase=''; position=null; for (const done of checks.values()) done(false); }
    for(const done of awaiting) done(value);
  }
  function whenVisible(timeout=9000) {
    if (paused || !held || !proc) return Promise.resolve(false);
    if (visible) return Promise.resolve(true);
    return new Promise(resolve=>{
      const done=ok=>{clearTimeout(timer);awaiting.delete(done);resolve(ok);};
      const timer=setTimeout(()=>done(false),timeout);
      awaiting.add(done);
    });
  }
  function control(value) {
    if (value===paused || (value && !held)) return;
    paused=value;
    if (paused) cue('stop');
    else attemptedRecovery=false;
    for (const fn of listeners) fn(paused);
    armIdle();
  }
  function armIdle() {
    clearTimeout(idle);
    if (held || paused || keepStandby) return;
    idle=setTimeout(close,90000);
    idle.unref?.();
  }
  function writeLine(line) {
    if (proc?.stdin.writable && proc.stdin.writableLength<8192) proc.stdin.write(line+'\n');
  }
  function close() {
    const current=proc;
    clearTimeout(recover);
    settle(false);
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
        // Loss of the stop control cancels an active desktop job as well.
        if (held) control(true);
        retryAt=Date.now()+3000;
        close();
        if (paused && !human && !attemptedRecovery) {
          attemptedRecovery=true;
          // Only restore the paused chip, never the old commands.
          recover=setTimeout(()=>{ if (paused && !human) warm(); },3100);
          recover.unref?.();
        }
      };
      child.once('error',lost);
      child.once('exit',lost);
      child.stdin.on('error',lost);
      child.stderr.resume();
      createInterface({input:child.stdout}).on('line',line=>{
        if (child!==proc) return;
        const value=line.trim();
        if(value==='ready') { ready=true; if(paused && !human)writeLine('paused'); onReady(child.pid); }
        else if(ready && value==='visible' && held && !paused) settle(true);
        else if(ready && value==='dock') position=null;
        else if(ready && held && !paused && !human && value.startsWith('point ')) {
          const m=/^point (-?\d+) (-?\d+)$/.exec(value);
          const spot=m && {x:Number(m[1]),y:Number(m[2])};
          position=point(spot)?spot:null;
        }
        else if (ready && value.startsWith('check ')) {
          const match=/^check (\d+) (ok|stop|switching)$/.exec(value);
          if(match) checks.get(Number(match[1]))?.(match[2]);
        }
        else if(ready && value==='pause') control(true);
        else if(ready && !human && value==='resume') control(false);
      });
      return true;
    } catch {retryAt=Date.now()+60000;close();return false;}
  }
  function acquire(owner='default') {
    if (human) return false;
    if (paused) { warm();return false; }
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
    settle(false);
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
      settle(false);
      if(!proc)return;
      armIdle();
      writeLine('stop');
      return;
    }
    if(human || paused || !warm())return;
    if(kind==='dock')position=null;
    writeLine(kind+(point(p)?' '+Math.round(p.x)+' '+Math.round(p.y):''));
  }
  return {warm,close,cue,acquire,release,activity,onControl,whenVisible,manual,backgroundTarget,get paused(){return paused || human;},get position(){return visible && held && !human && !paused ? position:null;},get ready(){return ready;},get held(){return held;}};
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
    const message=String(step.message||'');
    let hit=message.match(/\bscreen\s+\((-?\d+),\s*(-?\d+)\)/i);
    if(kind==='drag' && hit){
      // A real Windows receipt includes start → end. A truncated path is
      // not a drop point. Never use window pixels or an earlier request.
      const tail=message.slice(hit.index+hit[0].length);
      if(/^\s*(?:→|->)/.test(tail))hit=tail.match(/^\s*(?:→|->)\s*(?:screen\s+)?\((-?\d+),\s*(-?\d+)\)/i);
    }
    return [{kind,position:hit?{x:Number(hit[1]),y:Number(hit[2])}:null}];
  });
}
