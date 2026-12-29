// 云端 Windows 实测基础鼠标动作。走产品自己的 computer 工具，不设实验开关，按默认配置跑。
// 判定只看软件自己记下的滚动位置和按键，不看工具说成没成。
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {startWorker} from '../../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';
import {pcDuetEnabled} from '../../services/mode-architecture/pc-duet.mjs';
import {agentHalo} from '../../services/mode-architecture/windows-halo.mjs';

assert.equal(process.env.GITHUB_ACTIONS,'true'); assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.PINKIE_PC_DUET,undefined,'must run with shipped defaults'); assert.equal(pcDuetEnabled(),true);
fs.mkdirSync('proof',{recursive:true});
const here=name=>fileURLToPath(new URL(name,import.meta.url)), dir=fs.mkdtempSync(path.join(os.tmpdir(),'mouse-'));
const driver=startWorker({root:process.env.MOUSE_DRIVER_ROOT,pointer:true,holdBetweenCalls:false,timeoutMs:60_000});
const tool=createCuaComputerTool({sessionKey:'agent:main:mouse'},undefined,{},driver);
const call=async(action,args={})=>tool.execute('m',{action,arguments:args,timeout_ms:60_000});
const text=r=>r.content.filter(c=>c.type==='text').map(c=>c.text).join('\n');
const results=[]; let shots=0;
const probe=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Add-Type 'using System;using System.Runtime.InteropServices;public class D{public struct P{public int x,y;}[DllImport("user32")]static extern bool GetCursorPos(out P p);[DllImport("user32")]static extern IntPtr GetForegroundWindow();public static string Now(){P p;GetCursorPos(out p);return p.x+","+p.y+" "+GetForegroundWindow();}}'
while($true){[D]::Now();Start-Sleep -Milliseconds 40}`],{stdio:['ignore','pipe','inherit']});
let seen=''; probe.stdout.setEncoding('utf8').on('data',s=>{const l=s.trim().split(/\r?\n/); seen=l.at(-1)||seen;});
const desk=()=>seen;

async function windowOf(title) {
  for (let i=0;i<60;i++) {
    const r=await driver.run({op:'tool',tool:'list_windows',args:{}},{timeoutMs:20_000});
    const hit=(r.data?.windows||[]).find(w=>w.title?.includes(title)&&!w.minimized);
    if (hit) return {pid:hit.pid,window_id:hit.window_id};
    await sleep(500);
  }
  throw Error('no window '+title);
}
// 只算后台做成的。用户的光标和前台窗口在动作前后都不能变。
async function act(app,name,action,args,check) {
  const row={app,name}, began=Date.now(), user=desk();
  const r=await call(action,args); row.background=await check()?'ok':r.isError?'refused':r.details.changed===false?'no-effect':'wrong';
  if (row.background!=='ok') row.receipt=text(r).slice(0,300);
  await sleep(120); row.untouched=desk()===user; if(!row.untouched)row.desk=[user,desk()];
  row.ms=Date.now()-began; row.ok=row.background==='ok'&&row.untouched;
  const image=r.content.find(c=>c.type==='image'); if (image) fs.writeFileSync(`proof/${String(++shots).padStart(2,'0')}-${app}-${name}.jpg`,Buffer.from(image.data,'base64'));
  results.push(row); console.log(JSON.stringify(row));
}
const settle=async(read,test)=>{ for(let i=0;i<14;i++){ const s=read(); if(s&&test(s))return true; await sleep(120); } return false; };

async function suite(app,target,read,spot,pad) {
  let last=read()||{x:0,y:0,log:[]};
  const moved=(axis,sign)=>async()=>{ const ok=await settle(read,s=>Math.sign(s[axis]-last[axis])===sign); last=read(); return ok; };
  for (const [direction,axis,sign] of [['down','y',1],['up','y',-1],['right','x',1],['left','x',-1]])
    await act(app,'scroll-'+direction,'scroll',{...target,...spot,direction,amount:4},moved(axis,sign));
  const since=()=>{ const n=read().log.length; return ()=>read().log.slice(n); };
  for (const [direction,dx,dy] of [['left',-1,0],['right',1,0],['up',0,-1],['down',0,1]]) {
    const fresh=since();
    await act(app,'drag-'+direction,'drag',{...target,...pad,direction,distance:90,duration_ms:400},()=>settle(()=>fresh(),log=>{
      const d=log.findLast(l=>l.startsWith('down Left')), u=log.findLast(l=>l.startsWith('up Left')); if(!d||!u)return false;
      const [a,b]=[d,u].map(l=>l.split(' ').slice(2).map(Number)); return Math.abs(b[0]-a[0]-dx*90)<=6&&Math.abs(b[1]-a[1]-dy*90)<=6; }));
  }
  let fresh=since(); await act(app,'left-click','click',{...target,...pad},()=>settle(()=>fresh(),log=>log.some(l=>l.startsWith('down Left'))&&log.some(l=>l.startsWith('up Left'))));
  fresh=since(); await act(app,'right-click','right_click',{...target,...pad},()=>settle(()=>fresh(),log=>log.some(l=>l.startsWith('down Right'))));
}

const which=process.argv[2]; let server, child, front;
// 用户正在用的另一个窗口：动作期间它必须一直在最前面。
const cover=async()=>{ front=spawn('notepad.exe',[],{stdio:'ignore'}); for(let i=0;i<40&&!seen;i++)await sleep(250); await sleep(3000); };
try {
  // 网关启动时会预热提示边框；云端第一次编译要半分钟。
  const began=Date.now(); agentHalo.warm({standby:true});
  while(!agentHalo.ready&&Date.now()-began<120_000)await sleep(250);
  console.log('halo ready',agentHalo.ready,Date.now()-began,'ms'); if(!agentHalo.ready)throw Error('halo never became ready');
  if (which==='native') {
    const out=path.join(dir,'state.json'), read=()=>{ try{return JSON.parse(fs.readFileSync(out,'utf8'))}catch{return null} };
    child=spawn('powershell.exe',['-NoProfile','-STA','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',here('./fixture.ps1'),out],{windowsHide:false,stdio:'inherit'});
    const target=await windowOf('Mouse pad'); await settle(read,Boolean); await cover();
    await suite('winforms',target,read,{x:160,y:200},{x:520,y:230});
  } else {
    let state=null;
    server=http.createServer((q,s)=>{ if(q.method==='POST'){ let b=''; q.on('data',d=>b+=d).on('end',()=>{state=JSON.parse(b);s.end();}); } else s.setHeader('content-type','text/html').end(fs.readFileSync(here('./page.html'))); }).listen(0,'127.0.0.1');
    await new Promise(r=>server.once('listening',r));
    const edge=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
    child=spawn(edge,['--user-data-dir='+dir,'--no-first-run','--window-position=20,20','--window-size=980,700','--app=http://127.0.0.1:'+server.address().port],{stdio:'ignore'});
    const target=await windowOf('Mouse page'); if(!await settle(()=>state,Boolean))await sleep(3000); await cover();
    await suite('edge',target,()=>state,{x:200,y:400},{x:600,y:240});
  }
} catch (error) { results.push({app:which,name:'crash',ok:false,error:String(error?.stack||error).slice(0,800)}); console.log(error); }
finally { fs.writeFileSync(`proof/${which}.json`,JSON.stringify(results,null,1)); child?.kill(); front?.kill(); probe.kill(); server?.close(); driver.stop('done'); }
const failed=results.filter(r=>!r.ok); console.log(`${results.length-failed.length}/${results.length} ok`);
process.exit(failed.length||results.length<10?1:0);
