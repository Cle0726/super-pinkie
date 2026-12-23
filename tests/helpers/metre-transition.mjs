// Runtime transition proof against the actual compiled Control UI. The clock
// and frames are deterministic only inside this isolated browser fixture.
import assert from 'node:assert/strict';
import {metrePage} from './metre-page.mjs';

export async function transitionPage(t, {systemDark=false}={}) {
  const page=await metrePage(t,()=>typeof window.PinkieMetreTransition?.play==='function');
  await page.setViewportSize({width:390,height:540});
  await page.emulateMedia({colorScheme:systemDark?'dark':'light',reducedMotion:'no-preference'});
  return page;
}

export async function transitionTrace(page,{kind='play',to='chat',night=false}={}) {
  return page.evaluate(async({kind,to,night})=>{
    const api=window.PinkieMetreTransition,root=document.documentElement;
    root.toggleAttribute('data-pinkie-night',night);
    root.setAttribute('data-theme',night?'dark':'light');
    root.removeAttribute('data-pinkie-reduce-motion');
    const realRaf=window.requestAnimationFrame,realCancel=window.cancelAnimationFrame,realNow=performance.now;
    const realInterval=window.setInterval,realContext=HTMLCanvasElement.prototype.getContext;
    const contexts=[];let intervals=0,now=0,serial=0;
    const jobs=new Map();
    const marks={},samples=[];
    const selected=new Set(kind==='play'?[200,400,500,750,1000,1250,1470,1600]:[200,350,450,550,650,750,780]);
    window.requestAnimationFrame=fn=>{jobs.set(++serial,fn);return serial;};
    window.cancelAnimationFrame=id=>jobs.delete(id);
    performance.now=()=>now;
    window.setInterval=(...args)=>{intervals++;return realInterval(...args);};
    HTMLCanvasElement.prototype.getContext=function(type,...args){contexts.push(type);return realContext.call(this,type,...args);};
    const sweep=event=>{marks.sweep=now;marks.sweepMs=event.detail.ms;};
    window.addEventListener('pinkie:metre-sweep',sweep);
    let handle;
    // The covered 390px day checkpoint is the approved old score before
    // any notes land. Its opaque paper/fold/score geometry is integer-pixel
    // deterministic. Only Canvas fillText's platform monospace glyph raster
    // varies (e.g. Consolas vs the Linux fallback).
    const entryProof=(canvas,pixels)=>{
      const bg=[247,246,243,255];
      const reference=canvas.cloneNode(false);
      // Inherit the same CSS/font environment, not a detached/about:blank
      // default. The old wordmark contract is independent of the native code.
      canvas.parentNode.append(reference);
      try {
        const ctx=realContext.call(reference,'2d');
        ctx.fillStyle='#F7F6F3';
        ctx.fillRect(0,0,390,540);
        ctx.font='600 10px ui-monospace, "Cascadia Mono", Consolas, monospace';
        ctx.textAlign='center';
        ctx.textBaseline='top';
        ctx.fillStyle='#DDDAD3';
        ctx.fillText('METRE',104.5,312);
        const expected=ctx.getImageData(0,0,390,540).data;
        let geometryHash=2166136261,geometryInk=0,markInk=0,markMismatch=0;
        for(let i=0;i<pixels.length;i+=4){
          const x=(i/4)%390,y=Math.floor(i/4/390);
          const wordmarkRegion=x>=72&&x<137&&y>=305&&y<332;
          if(wordmarkRegion){
            if(expected[i]!==bg[0]||expected[i+1]!==bg[1]||expected[i+2]!==bg[2])markInk++;
            if(bg.some((_,k)=>pixels[i+k]!==expected[i+k]))markMismatch++;
          } else if(bg.some((v,k)=>pixels[i+k]!==v))geometryInk++;
          for(let k=0;k<4;k++)geometryHash=Math.imul(geometryHash^(wordmarkRegion?bg[k]:pixels[i+k]),16777619);
        }
        return {geometryHash:(geometryHash>>>0).toString(16),geometryInk,markInk,markMismatch};
      } finally {
        reference.remove();
      }
    };
    const snapshot=(proveEntry=false)=>{
      const canvas=handle?.overlay.querySelector('canvas');
      if(!canvas)return null;
      const pixels=realContext.call(canvas,'2d').getImageData(0,0,canvas.width,canvas.height).data;
      let hash=2166136261,trans=0,ink=0;
      const bg=night?[21,21,20]:[247,246,243];
      for(let i=0;i<pixels.length;i+=4){
        for(let k=0;k<4;k++)hash=Math.imul(hash^pixels[i+k],16777619);
        if(!pixels[i+3])trans++;
        else if(pixels[i]!==bg[0]||pixels[i+1]!==bg[1]||pixels[i+2]!==bg[2])ink++;
      }
      return {hash:(hash>>>0).toString(16),trans,ink,topLeft:[...pixels.slice(0,4)],size:[canvas.width,canvas.height],...(proveEntry?{proof:entryProof(canvas,pixels)}:{})};
    };
    try {
      handle=kind==='play'?api.play():api.leave(to);
      if(!handle) throw Error('transition did not start');
      const el=handle.overlay;
      const children=[...el.children].map(node=>node.tagName);
      const ready=kind==='play'?handle.ready.then(()=>{marks.ready=now;}):null;
      const covered=handle.covered.then(()=>{marks.covered=now;marks.coveredPixels=snapshot(kind==='play'&&!night);});
      if(kind==='play')handle.finish().then(()=>{marks.finished=now;});
      else handle.handoff.hold.then(()=>{marks.cue=now;});
      for(let n=0;n<200;n++){
        now+=10;
        const callbacks=[...jobs.values()];jobs.clear();
        for(const callback of callbacks)callback(now);
        for(let i=0;i<8;i++)await Promise.resolve();
        if(selected.has(now))samples.push({at:now,frame:snapshot()});
        if(kind==='play'&&marks.finished!==undefined)break;
        if(kind==='leave'&&marks.covered!==undefined)break;
      }
      if(marks.covered===undefined||(kind==='play'&&marks.finished===undefined)) throw Error('transition did not settle under deterministic frames');
      await ready;await covered;
      const coveredRetained=el.isConnected;
      if(kind==='leave')handle.release();
      const removed=!el.isConnected;
      // Drive another five frames: no transition callback can keep a resident loop.
      for(let i=0;i<5;i++){
        now+=10;const callbacks=[...jobs.values()];jobs.clear();
        for(const fn of callbacks)fn(now);
        for(let j=0;j<8;j++)await Promise.resolve();
      }
      return {marks,samples,children,coveredRetained,removed,jobs:jobs.size,contexts,intervals,intro:kind==='leave'?handle.handoff.intro:null};
    } finally {
      handle?.abort?.();handle?.release?.();
      window.removeEventListener('pinkie:metre-sweep',sweep);
      window.requestAnimationFrame=realRaf;window.cancelAnimationFrame=realCancel;performance.now=realNow;
      window.setInterval=realInterval;HTMLCanvasElement.prototype.getContext=realContext;
    }
  },{kind,to,night});
}

export async function assertNativeReducedTransition(t, existingPage) {
  const page=existingPage||await transitionPage(t);
  assert.deepEqual(await page.evaluate(()=>{
    document.documentElement.setAttribute('data-pinkie-reduce-motion','');
    const api=window.PinkieMetreTransition;
    return {frozen:Object.isFrozen(api),keys:Object.keys(api).sort(),play:api.play(),leave:api.leave('chat'),overlays:document.querySelectorAll('.pk-metre-transition').length};
  }),{frozen:true,keys:['leave','play'],play:null,leave:null,overlays:0});
}

export async function assertNativeEntryTransition(t, existingPage) {
  const page=existingPage||await transitionPage(t);
  const r=await transitionTrace(page,{kind:'play'});
  assert.deepEqual(r.children,['CANVAS']);
  assert.deepEqual(r.contexts,['2d']);
  assert.equal(r.intervals,0);
  assert.equal(r.jobs,0,'no resident animation loop after removal');
  assert.ok(r.removed);
  assert.equal(r.marks.sweepMs,420);
  assert.ok(r.marks.covered-r.marks.ready>=380 && r.marks.covered-r.marks.ready<=390);
  assert.ok(r.marks.sweep-r.marks.ready>=1250&&r.marks.sweep-r.marks.ready<=1260);
  assert.ok(r.marks.finished-r.marks.sweep>=420&&r.marks.finished-r.marks.sweep<=430);
  const covered=r.marks.coveredPixels;
  assert.deepEqual(covered.size,[390,540]);
  assert.equal(covered.trans,0,'paper is entirely opaque at the covered checkpoint');
  assert.deepEqual(covered.topLeft,[247,246,243,255]);
  assert.equal(covered.proof.geometryInk,2035,'exact approved 390px day score, staff and fold pixels without text');
  assert.equal(covered.proof.geometryHash,'1f2af7d6','entire non-text raster matches the approved old geometry and colors');
  assert.equal(covered.proof.markMismatch,0,'every wordmark pixel matches the old font/position/color on the same host');
  assert.ok(covered.proof.markInk>0,'wordmark is present');
  assert.equal(covered.ink,covered.proof.geometryInk+covered.proof.markInk,'only the same-host wordmark changes the total raster count');
  const knownCounts=process.platform==='win32'?[2219,2196]:[2219];
  assert.ok(knownCounts.includes(covered.ink),`known covered pixel counts for ${process.platform} after exact geometry and wordmark parity; got ${covered.ink}`);
  assert.ok(r.samples.some(s=>s.frame?.trans>0),'paper opens/closes across transparent area');
  return r;
}

export async function assertNativeExitTransition(t) {
  const page=await transitionPage(t);
  const r=await transitionTrace(page,{kind:'leave'});
  assert.equal(r.intro,100);
  assert.ok(r.marks.cue>=620&&r.marks.cue<=640);
  assert.ok(r.marks.covered>=760&&r.marks.covered<=780);
  assert.ok(r.marks.cue+r.intro<=r.marks.covered&&r.marks.cue+r.intro>=r.marks.covered-80);
  assert.ok(r.marks.covered-r.marks.cue<=150);
  assert.equal(r.marks.coveredPixels.ink,0,'staff, score and fold collapse to plain paper');
  assert.ok(r.coveredRetained&&r.removed);
  assert.equal(r.jobs,0);
  const rainbow=await transitionTrace(page,{kind:'leave',to:'unrestricted'});
  assert.equal(rainbow.intro,0);
  return r;
}

export async function assertNativeLiveTransitionTheme(t) {
  const page=await transitionPage(t,{systemDark:true});
  const light=await transitionTrace(page,{kind:'leave',night:false});
  const dark=await transitionTrace(page,{kind:'leave',night:true});
  // All opaque pixels on the cleared paper share this color, not only a
  // style string or single theme marker. The system remains dark throughout.
  assert.deepEqual(light.marks.coveredPixels.topLeft,[247,246,243,255]);
  assert.equal(light.marks.coveredPixels.ink,0);
  assert.equal(light.marks.coveredPixels.trans,0);
  assert.deepEqual(dark.marks.coveredPixels.topLeft,[21,21,20,255]);
  assert.equal(dark.marks.coveredPixels.ink,0);
  assert.equal(dark.marks.coveredPixels.trans,0);
}
