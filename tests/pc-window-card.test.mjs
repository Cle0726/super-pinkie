import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHalo,receiptCode} from '../services/mode-architecture/windows-halo.mjs';
import {createLiveScreen,startWorker} from '../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {withDesktopLease} from '../services/mode-architecture/parallel-control.mjs';
import {pathDrag} from '../services/mode-architecture/path-drag.mjs';

const target={pid:71,window_id:53};
function fixture(t) {
  const previous=process.env.PINKIE_PC_DUET;
  process.env.PINKIE_PC_DUET='1';
  const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
  const lines=[];
  const say=line=>proc.stdout.write(line+'\n');
  proc.stdin.on('data',line=>lines.push(String(line).trim()));
  const halo=createHalo({launch:()=>proc,platform:'win32'});
  let interruptions=0;
  const worker=startWorker({halo,pointer:true,holdBetweenCalls:false,forkImpl:assert.fail});
  const live=createLiveScreen({halo,worker,interrupt(){interruptions++;worker.stop();}});
  halo.acquire('lab');
  say('barrier 0123456789abcdef0123456789abcdef');
  say('ready');say('visible');
  t.after(()=>{
    halo.close();
    if(previous===undefined)delete process.env.PINKIE_PC_DUET;else process.env.PINKIE_PC_DUET=previous;
  });
  return {halo,live,worker,lines,say,count:()=>interruptions};
}

test('PINKIE_PC_DUET default off rejects window_capture before touching halo',async t=>{
  const previous=process.env.PINKIE_PC_DUET;
  delete process.env.PINKIE_PC_DUET;
  t.after(()=>{
    if(previous===undefined)delete process.env.PINKIE_PC_DUET;else process.env.PINKIE_PC_DUET=previous;
  });
  let captureCalls=0;
  const driver={capture(){captureCalls++;return 'wgc';},run(){assert.fail('must not run');}};
  const tool=createCuaComputerTool({sessionKey:'default-off'},undefined,{},driver);
  const reply=await tool.execute('id',{action:'window_capture',arguments:target});
  assert.equal(reply.isError,true);
  assert.match(reply.details.error,/未开启/);
  assert.equal(captureCalls,0);
});

test('local window_capture returns state only and correlates replies across retarget, pause and failure',async t=>{
  const {halo,worker,lines,say}=fixture(t);
  const tool=createCuaComputerTool({sessionKey:'fixture'},undefined,{},worker);
  async function capture(status) {
    const reply=tool.execute('id',{action:'window_capture',arguments:target});
    await new Promise(resolve=>setImmediate(resolve));
    const match=/^card (\d+) 71 53$/.exec(lines.at(-1));
    assert.ok(match);
    say('capture '+match[1]+' '+status);
    const got=await reply;
    assert.equal(got.details.status,status);
    assert.equal(got.isError,!['wgc','print'].includes(status));
    assert.deepEqual(got.content.map(x=>x.type),['text']);
    assert.deepEqual(Object.keys(got.details).sort(),['note','ok','status']);
  }
  for(const status of ['wgc','print','closed','minimized','protected','unavailable'])await capture(status);
  const first=halo.card(target,true);
  const old=lines.at(-1).split(' ')[1];
  const second=halo.card({...target,window_id:66},true);
  say('capture '+old+' wgc');
  say('pause');
  assert.deepEqual(await Promise.all([first,second]),['unavailable','unavailable']);
  assert.equal(halo.paused,true);
});

test('only matching successful receipts reach the card and arbitrary key or text values never do',t=>{
  const {halo,lines}=fixture(t);
  const privateText='fixture-secret\nreceipt 71 53 click';
  const bad={isError:true,text:privateText};
  assert.equal(receiptCode('click',bad),undefined);
  assert.equal(receiptCode('click',{text:'Sent, effect not verified'}),undefined);
  assert.equal(receiptCode('window_path',{confirmed:false,sent:true,route:'WM_CHAR'}),undefined);
  assert.equal(receiptCode('run_steps',{data:{steps:[{tool:'click',ok:false}]}}),undefined);
  assert.equal(receiptCode('hotkey',{text:'Pressed Ctrl+W'}),'ctrlw');
  assert.equal(receiptCode('hotkey',{text:'Sent hotkey: Ctrl+S'}),'ctrls');
  assert.equal(receiptCode('press_key',{text:'Pressed Enter'}),'enter');
  assert.equal(receiptCode('press_key',{text:'Pressed '+privateText}),'key');
  halo.card({...target,title:privateText});
  halo.receipt({...target,window_id:8},'click',{ok:true});
  halo.receipt(target,'click',bad);
  halo.receipt(target,'run_steps',{data:{steps:[{tool:'set_value',message:privateText,ok:true}]}});
  halo.receipt(target,'window_path',{sent:true,confirmed:true,route:'WM_CHAR',text:privateText});
  halo.receipt(target,'hotkey',{text:'Pressed Ctrl+W'});
  assert.deepEqual(lines,['hold','card 0 71 53','receipt 71 53 typing','receipt 71 53 typing','receipt 71 53 ctrlw']);
  process.env.PINKIE_PC_DUET='0';
  halo.card(target);
  assert.equal(lines.at(-1),'uncard');
  assert.equal(lines.length,6);
});

test('takeover never accepts a resume, queued input or delayed path until a fresh read after hand-back',async t=>{
  const {live,halo,worker,say,count}=fixture(t);
  assert.equal(halo.barrier,'0123456789abcdef0123456789abcdef');
  const args={action:'click',arguments:target};
  await live.gate('computer',{action:'get_window_state',arguments:target},'test','1');
  const pending=withDesktopLease(worker,null,async driver=>{
    await new Promise(resolve=>setImmediate(resolve));
    return driver.run({op:'tool',tool:'click',args:target});
  });
  say('take');say('resume');
  assert.ok(halo.taken && halo.paused);
  assert.equal(count(),1);
  assert.throws(()=>live.control({action:'take'},{who:'phone'}),/本机/);
  assert.match(await live.gate('computer',args,'test'),/暂停/);
  assert.match(await live.gate('app_browser',{action:'fill'},'test'),/暂停/);
  await assert.rejects(pathDrag({},'window_path',{}, {driver:worker,sessionKey:'test'},Date.now()+10000,assert.fail),/暂停/);
  say('barrier fedcba9876543210fedcba9876543210');
  say('back');
  await assert.rejects(pending,/中断/);
  assert.equal(halo.paused,false);
  assert.equal(halo.taken,false);
  assert.equal(halo.barrier,'fedcba9876543210fedcba9876543210');
  assert.match(await live.gate('computer',args,'test'),/重新查看/);
});

test('both installers carry window capture, and native cold compile and work-area geometry need no desktop',t=>{
  for(const file of ['installer/macos/apply-theme.sh','services/mode-architecture/setup.py'])
    assert.equal(readFileSync(file,'utf8').split('WindowCapture.cs').length,2);
  if(process.platform!=='win32')return;
  const script=[
    "$ErrorActionPreference='Stop'",
    "$env:PINKIE_HALO=(Resolve-Path 'services/mode-architecture').Path",
    "$src=[IO.File]::ReadAllText((Join-Path $env:PINKIE_HALO 'PinkieHalo.cs'))",
    "Add-Type -TypeDefinition $src -ReferencedAssemblies System.Drawing,System.Windows.Forms,System.Core,System.Xml",
    "$method=[PinkieHalo].GetMethod('CardPlacement',40)",
    "foreach($dpi in 1,1.5,2){foreach($x in -2560,0,1920){",
    "$work=[Drawing.Rectangle]::new($x,40,1600,820)",
    "$r=$method.Invoke($null,@($work,[single]$dpi))",
    "if(!$work.Contains($r) -or $r.Right -ne $work.Right-16*$dpi -or $r.Bottom -ne $work.Bottom-16*$dpi -or $r.Width -ne 296*$dpi -or $r.Height -ne 244*$dpi){throw 'work area'}",
    "}}",
    "$small=[Drawing.Rectangle]::new(0,0,300,260)",
    "$sr=$method.Invoke($null,@($small,[single]2))",
    "if(!$small.Contains($sr) -or $sr.Width -le 0 -or $sr.Height -le 0){throw 'small work area'}",
    "if(![PinkieHalo].GetMethod('CompileCapture',40).Invoke($null,@())){throw 'WGC compile'}"
  ].join('\n');
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:60000});
});
