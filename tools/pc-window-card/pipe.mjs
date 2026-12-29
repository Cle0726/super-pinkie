// Hosted-only bridge wiring the real PinkieHalo, windows-halo, live-screen,
// computer-tool and path-drag stack for cloud Windows window-card acceptance.
import {createInterface} from 'node:readline';
import {execFileSync,spawn} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHalo} from '../../services/mode-architecture/windows-halo.mjs';
import {createLiveScreen,startWorker} from '../../services/mode-architecture/live-screen.mjs';
import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';
import {compileHalo} from '../live-driver/cloud-halo.mjs';

if(process.platform!=='win32'||process.env.GITHUB_REF!=='refs/heads/feat/pc-window-card'||
  process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_ACTIONS!=='true')
  throw Error('Hosted Windows branch only');

const mode=process.argv[2]||'prod';
const assets=fileURLToPath(new URL('../../services/mode-architecture/',import.meta.url));
const buildDir=mkdtempSync(join(tmpdir(),'wc-halo-'));
const haloLines=[];
const stdinLines=[];
let rendererPid=0;
let interruptions=0;
let browserInterruptions=0;

function makeLaunch(){
  if(mode==='cold'){
    return (exe,args,options)=>{
      const child=spawn(exe,args,options);
      child.stdin.on('pipe',()=>{});
      const origWrite=child.stdin.write.bind(child.stdin);
      child.stdin.write=(chunk,...rest)=>{stdinLines.push(String(chunk).trim());return origWrite(chunk,...rest);};
      createInterface({input:child.stdout}).on('line',line=>haloLines.push({at:Date.now(),line}));
      return child;
    };
  }
  let source=join(assets,'PinkieHalo.cs');
  if(mode==='visual'){
    // Visual pass only: allow desktop screenshot/video capture of the card
    // and report capture frame digests for true FPS + pixel-change proof.
    let src=readFileSync(source,'utf8');
    const a=src.replace(
      'if(!SetWindowDisplayAffinity(card.Handle,0x11)) {',
      'bool skipAffinity=true; if(!skipAffinity && !SetWindowDisplayAffinity(card.Handle,0x11)) {'
    );
    if(a===src)throw Error('visual affinity patch mismatch');
    const b=a.replace(
      'shownCard=fresh;cardStatus=fresh.status;',
      'shownCard=fresh;cardStatus=fresh.status;if(fresh.image!=null){int h=0;for(int y=0;y<fresh.image.Height;y+=8)for(int x=0;x<fresh.image.Width;x+=8)h=unchecked(h*31+fresh.image.GetPixel(x,y).ToArgb());Report("cardframe "+now+" "+fresh.status+" "+fresh.image.Width+" "+fresh.image.Height+" "+h);}'
    );
    if(b===a)throw Error('visual frame patch mismatch');
    source=join(buildDir,'VisualHalo.cs');
    writeFileSync(source,b,'utf8');
  }
  const compiled=compileHalo(buildDir,source);
  return (exe,args,options)=>{
    const child=compiled(exe,args,options);
    const origWrite=child.stdin.write.bind(child.stdin);
    child.stdin.write=(chunk,...rest)=>{stdinLines.push(String(chunk).trim());return origWrite(chunk,...rest);};
    createInterface({input:child.stdout}).on('line',line=>haloLines.push({at:Date.now(),line}));
    return child;
  };
}

const halo=createHalo({platform:'win32',launch:makeLaunch(),onReady:pid=>{rendererPid=pid;}});
const worker=startWorker({halo,pointer:true,holdBetweenCalls:false,forkImpl(){throw Error('Unexpected SDK fork');}});
const live=createLiveScreen({
  halo,worker,
  interrupt(){interruptions++;worker.stop('paused');},
  interruptBrowser(){browserInterruptions++;},
});
const tool=createCuaComputerTool({sessionKey:'cloud-wc'},undefined,{},worker);

function state(){
  return {
    pid:rendererPid,
    ready:halo.ready,
    held:halo.held,
    paused:halo.paused,
    taken:halo.taken,
    barrier:halo.barrier,
    interruptions,
    browserInterruptions,
    stdinCount:stdinLines.length,
    frameEvents:haloLines.filter(x=>x.line.startsWith('cardframe ')),
  };
}

const send=obj=>{process.stdout.write(JSON.stringify(obj)+'\n');};

try {
  for await(const raw of createInterface({input:process.stdin})){
    if(!raw.trim())continue;
    const req=JSON.parse(raw);
    try {
      if(req.cmd==='acquire'){
        const t0=Date.now();
        const ok=halo.acquire(req.owner||'cloud-wc');
        const visible=ok && await halo.whenVisible(req.timeoutMs||30000);
        send({ok:Boolean(ok&&visible),ms:Date.now()-t0,state:state()});
      } else if(req.cmd==='gate'){
        const reason=await live.gate(req.tool||'computer',req.params||{},req.session||'cloud-wc',req.callId||'');
        send({ok:!reason,reason:reason||null,state:state()});
      } else if(req.cmd==='finished'){
        live.finished(req.tool||'computer',req.session||'cloud-wc',req.params||{},req.success!==false,req.details,req.callId||'');
        send({ok:true,state:state()});
      } else if(req.cmd==='turnEnded'){
        live.turnEnded(req.session||'cloud-wc');
        send({ok:true,state:state()});
      } else if(req.cmd==='tool'){
        const params=req.params||{};
        const response=await tool.execute(req.callId||'cloud',params,AbortSignal.timeout(req.timeoutMs||24000));
        const data=response.content.find(c=>c.type==='image')?.data;
        send({ok:!response.isError,isError:Boolean(response.isError),contentTypes:response.content.map(c=>c.type),details:response.details,data,state:state()});
      } else if(req.cmd==='receipt'){
        halo.receipt(req.target,req.tool,req.result);
        send({ok:true,state:state()});
      } else if(req.cmd==='card'){
        const status=await halo.card(req.target,Boolean(req.wait));
        send({ok:true,status:status??null,state:state()});
      } else if(req.cmd==='phoneControl'){
        try {
          const r=live.control(req.params||{action:'take'},{who:'phone',name:'Phone'});
          send({ok:true,result:r,state:state()});
        } catch(e) {
          send({ok:false,error:e.message,state:state()});
        }
      } else if(req.cmd==='stdinLog'){
        send({ok:true,lines:stdinLines.slice(),haloLines:haloLines.slice(),state:state()});
      } else if(req.cmd==='state'){
        send({ok:true,state:state()});
      } else if(req.cmd==='quit'){
        send({ok:true,state:state()});
        break;
      } else {
        send({ok:false,error:'Unknown cmd: '+req.cmd});
      }
    } catch(error) {
      send({ok:false,error:error?.message||String(error),state:state()});
    }
  }
} finally {
  halo.close();
  worker.stop();
  rmSync(buildDir,{recursive:true,force:true});
}
