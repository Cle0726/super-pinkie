import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createHalo, pointerReceipts} from '../services/mode-architecture/windows-halo.mjs';
import {createWorker} from '../services/mode-architecture/live-worker.mjs';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';

test('Only numeric cues reach the renderer, the halo outlasts a single action, and takeover shuts effects off',async ()=>{
  let output='';
  const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
  proc.stdin.on('data',bytes=>{output+=bytes;});
  const halo=createHalo({platform:'win32',launch:()=>proc});
  const child=new EventEmitter();
  child.kill=()=>{};
  child.send=({id})=>{
    child.emit('message',{id,cue:{kind:'hold'}});
    child.emit('message',{id,cue:{kind:'click',position:{x:-53,y:91.1,text:'private'}}});
    child.emit('message',{id,cue:{kind:'click\nother',position:{x:0,y:0}}});
    child.emit('message',{id,cue:{kind:'click',position:{x:NaN,y:0}}});
    child.emit('message',{id,result:true});
  };
  const service=startWorker({root:'fake',pointer:true,halo,forkImpl:()=>child});
  await service.run({op:'tool',tool:'click'});
  // Still held right after an action, so quick steps do not flicker; live-screen.test.mjs covers letting go.
  assert.equal(halo.held,true);
  assert.equal(output,'hold\nclick -53 91\n');
  service.stop();
  assert.equal(halo.held,false);
  child.emit('message',{id:1,cue:{kind:'active'}});
  halo.close();
  assert.equal(output,'hold\nclick -53 91\nstop\n');
});

test('A driver that exits lets go of the halo at once',async ()=>{
  let output='';
  const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
  proc.stdin.on('data',bytes=>{output+=bytes;});
  const halo=createHalo({platform:'win32',launch:()=>proc});
  // Pre-warm on standby spawns renderer silently without emitting hold.
  assert.equal(halo.warm({standby:true}),true);
  assert.equal(halo.held,false);
  assert.equal(output,'');
  const child=new EventEmitter();
  child.kill=()=>{};
  child.send=({id})=>{ child.emit('message',{id,result:{ok:true}}); };
  const service=startWorker({root:'fake',pointer:true,halo,forkImpl:()=>child});
  await service.run({op:'tool',tool:'get_window_state'});
  assert.equal(halo.held,true);
  assert.equal(output,'hold\n');
  // Driver process exits: halo releases cleanly.
  child.emit('exit',0);
  assert.equal(halo.held,false);
  assert.equal(output,'hold\nrelease\n');
  halo.close();
});

test('Halo stays continuously held across overlapping owners and releases only when the last owner closes',()=>{
  let output='';
  const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
  proc.stdin.on('data',bytes=>{output+=bytes;});
  const halo=createHalo({platform:'win32',launch:()=>proc});
  assert.equal(halo.acquire('live-session:s1'),true);
  assert.equal(halo.held,true);
  // Overlapping tool hold does not emit duplicate hold or drop session hold on release.
  assert.equal(halo.acquire('worker-tool:1'),true);
  halo.release('worker-tool:1');
  assert.equal(halo.held,true);
  assert.equal(output,'hold\n');
  // Releasing the final owner cleanly releases the renderer.
  halo.release('live-session:s1');
  assert.equal(halo.held,false);
  assert.equal(output,'hold\nrelease\n');
  // Takeover stop cancels immediately even with multiple active owners.
  halo.acquire('live-session:s2');
  halo.acquire('worker-tool:2');
  halo.cue('stop');
  assert.equal(halo.held,false);
  assert.equal(output,'hold\nrelease\nhold\nstop\n');
  halo.close();
});

test('Use actual driver screen positions and scroll direction, and hold halo immediately even for read-only inspection tools',async ()=>{
  const calls=[], cues=[];
  const call=async()=>{};
  call.raw=async(name,args)=>{
    calls.push({name,args});
    if(name==='set_agent_cursor_enabled')return {data:{session:args.session,enabled:false}};
    if(name==='get_agent_cursor_state')return {data:{enabled:false,position:{x:88,y:90}}};
    if(name==='run_steps')return {data:{steps:[
      {index:0,ok:true,tool:'click',message:'Performed UIA Invoke on [0] (screen (-50,424)).'},
      {index:1,ok:false,tool:'click',message:'screen (9,9)'},
      {index:2,ok:true,tool:'scroll',message:'Scrolled down (screen (88,90))'}]}};
    return {};
  };
  const worker=createWorker({call,photon:{}});
  const cue=(kind,p)=>cues.push([kind,p]);
  await worker({op:'tool',tool:'run_steps',args:{steps:[{args:{x:10,y:12}},{},{args:{direction:'down'}}]},cue});
  assert.equal(calls[0].args.enabled,false);
  assert.deepEqual(cues,[['hold',undefined],['click',{x:-50,y:424}],['down',{x:88,y:90}]]);
  assert.deepEqual(await worker({op:'pointer'}),{x:88,y:90});
  assert.deepEqual(pointerReceipts('click',{}, {isError:true}),[]);
  cues.length=0;
  await worker({op:'tool',tool:'click',args:{},cue});
  assert.deepEqual(cues,[['hold',undefined]],'do not reuse a previous SDK position');
  const before=calls.length;
  await worker({op:'tool',tool:'get_guide',args:{}});
  assert.deepEqual(calls.slice(before).map(x=>x.name),['get_guide'],'guide must not reactivate SDK cursor');
  cues.length=0;
  await worker({op:'tool',tool:'get_window_state',args:{},cue});
  assert.deepEqual(cues,[['hold',undefined]]);
  cues.length=0;
  await worker({op:'tool',tool:'list_windows',args:{},cue});
  assert.deepEqual(cues,[['hold',undefined]]);
});

test('The streamed cursor reuses the same thumbnail and anchors on the glass tip', async()=>{
  let count=0;
  const draws=[];
  const photon={
    PhotonImage:class {static new_from_byteslice(){return {get_width:()=>990,get_height:()=>600,get_bytes_jpeg:()=>Buffer.from('x'),free(){}};}},
    resize:(_image,size)=>{count++;return {size,free(){}};},
    watermark:(_,image,x,y)=>draws.push([image.size,Number(x),Number(y)]),
  };
  const worker=createWorker({call:async()=>{},photon});
  for(const x of [0,100])await worker({op:'encode',pngBase64:'AA==',pointer:{x,y:35}});
  assert.equal(count,1);
  assert.deepEqual(draws,[[20,0,34],[20,99,34]]);
});

test('The desktop ribbon ships a standalone path engraving, not a clipped avatar',()=>{
  const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
  const folder='../services/mode-architecture/';
  const name='pinkie-signature.svg';
  const svg=read(folder+name);
  assert.doesNotMatch(svg,/<(?:image|circle|ellipse|clipPath|foreignObject)\b|data:/i);
  const paths=[...svg.matchAll(/<path\s+([^>]+)\/>/g)];
  assert.ok(svg.includes('viewBox="0 0 1122 1402"'));
  assert.equal(paths.length,185,'Use the complete PinkieInk engraving, including the ornament');
  for(const [,attrs] of paths){
    assert.match(attrs,/\bdata-t="\d+" data-d="[1-9]\d*"/);
    assert.match(attrs,/\bd="M[MLCQZ0-9 .-]+"/);
    assert.match(attrs,/\bstroke="#[\da-f]{6}"/i);
    assert.match(attrs,/\bstroke-width="[\d.]+"/);
    assert.match(attrs,/\bfill="(?:none|#[\da-f]{6})"/i);
  }
  for(const file of [folder+'setup.py','../installer/macos/apply-theme.sh',folder+'PinkieHalo.cs']){
    const source=read(file);
    assert.ok(source.includes(name) && source.includes('pinkie-plate.png'),file);
    if (file.endsWith('setup.py')) {
      for (const asset of [name,'pinkie-plate.png','pinkie-pointer.png','PinkieHalo.cs']) {
        assert.ok(source.includes(JSON.stringify(asset)), 'installer must copy separately: '+asset);
      }
    }
    assert.doesNotMatch(source,/pinkie-portrait\.png/);
  }
});

// Render offscreen with the same Windows PowerShell compiler used in production.
test('The Windows ribbon draws within strokes, settles once and stays still', {skip:process.platform!=='win32'}, ()=>{
  const script = [
    "$ErrorActionPreference='Stop'",
    "$folder='services/mode-architecture'",
    "$source=[IO.File]::ReadAllText((Resolve-Path ($folder+'/PinkieHalo.cs')))",
    "$check='public static void Verify(string svg) {",
    "signature=svg; LoadScore();",
    "if(score.Count!=185 || inkEnd!=1107)throw new Exception(\"clock\");",
    'using(colour=new Bitmap("services/mode-architecture/pinkie-plate.png")) {',
    "using(var empty=Ribbon(2,0)){ int previous=0;",
    "foreach(var ms in new[]{80,290,680,1050})using(var frame=Ribbon(2,ms)){",
    "int pixels=0;for(int x=48;x<103;x++)for(int y=22;y<90;y++)",
    "if(frame.GetPixel(x,y)!=empty.GetPixel(x,y))pixels++;",
    "if(pixels<=previous)throw new Exception(\"ink progress\");",
    "previous=pixels; }}",
    "using(var mid=Ribbon(2,1441))using(var final=Ribbon(2,2200))using(var held=Ribbon(2,4000)){",
    "int different=0,pink=0;for(int x=48;x<103;x++)for(int y=22;y<90;y++){",
    "var c=final.GetPixel(x,y);if(c.R>215 && c.R-c.G>66)pink++;",
    'if(c!=held.GetPixel(x,y))throw new Exception("plate should hold");',
    'if(c!=mid.GetPixel(x,y)){if(y<50)throw new Exception("top not revealed");different++;}}',
    'if(different<200 || pink<300)throw new Exception("missing colours");}}',
    "long f; double en,lv; bool ex;",
    "if(ComputeAlpha(true,true,false,0,0,0,600000,out f,out en,out lv,out ex)!=1 || ex)throw new Exception(\"held must stay full alpha indefinitely\");",
    "double midFade=ComputeAlpha(true,false,true,0,0,60000,60190,out f,out en,out lv,out ex);",
    "if(!(midFade>0 && midFade<1) || ex)throw new Exception(\"release should fade smoothly\");",
    "ComputeAlpha(true,false,true,0,0,60000,60380,out f,out en,out lv,out ex);",
    "if(!ex)throw new Exception(\"release should close after fade\");",
    "ComputeAlpha(false,false,true,0,0,60000,60000,out f,out en,out lv,out ex);",
    "if(!ex)throw new Exception(\"non-animated release should close immediately\");",
    "if(ComputeAlpha(true,false,false,0,0,0,2350,out f,out en,out lv,out ex)!=1 || ex)throw new Exception(\"standalone cue should finish reveal\");",
    "foreach(var line in score)line.Dispose(); }}'",
    "Add-Type -TypeDefinition ($source.Substring(0,$source.LastIndexOf('}'))+$check) -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core,System.Xml",
    "[PinkieHalo]::Verify([IO.File]::ReadAllText((Resolve-Path ($folder+'/pinkie-signature.svg'))))"
  ].join('\n');
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Sta','-Command',script],
    {cwd:new URL('../',import.meta.url),windowsHide:true,timeout:20000});
});

test('a failed cursor-disable receipt cannot leave two pointers or dispatch the pending desktop action',async()=>{
  for(const mode of ['throw','refused','still-enabled','missing','other','no-session']){
    const calls=[];
    const call=async()=>{};
    call.raw=async(name,args)=>{
      calls.push(name);
      if(calls.length===1){
        if(mode==='throw')throw Error('lost');
        if(mode==='refused')return {isError:true,data:{session:args.session,enabled:false}};
        if(mode==='missing')return {};
        if(mode==='other')return {data:{session:'another',enabled:false}};
        if(mode==='no-session')return {data:{enabled:false}};
        return {data:{session:args.session,enabled:true}};
      }
      return {data:{session:args.session,enabled:false}};
    };
    const worker=createWorker({call,photon:{}});
    const read=()=>worker({op:'tool',tool:'get_window_state',args:{},cue:()=>{}});
    await assert.rejects(read(),/驱动指针/);
    assert.deepEqual(calls,['set_agent_cursor_enabled']);
    await read();
    assert.deepEqual(calls,['set_agent_cursor_enabled','set_agent_cursor_enabled','get_window_state']);
  }
});

test('official-service does not prewarm standby halo on startup and non-standby halo auto-closes when idle', async () => {
  const official = readFileSync(new URL('../services/mode-architecture/official-service.mjs', import.meta.url), 'utf8');
  assert.match(official, /prewarmHalo:\s*false\b/, 'gateway startup must not keep PinkieHalo PowerShell resident on standby');
  let ended = false;
  const proc = Object.assign(new EventEmitter(), {stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough()});
  proc.stdin.on('finish', () => { ended = true; });
  const halo = createHalo({platform: 'win32', launch: () => proc, idleMs: 25});
  assert.equal(halo.warm(), true);
  assert.equal(ended, false);
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.equal(ended, true, 'non-standby halo should close its PowerShell process after idleMs');
});
