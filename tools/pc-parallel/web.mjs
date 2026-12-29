import {createServer} from 'node:http';
import {once} from 'node:events';
import {copyFileSync,readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {AppBrowserServers,createAppBrowserTool} from '../../services/mode-architecture/app-browser.mjs';
if(process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_REF!=='refs/heads/feat/pc-parallel-io')throw Error('Hosted only');
const server=createServer((req,res)=>res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Connection':'close'})
  .end(readFileSync(new URL('web.html',import.meta.url))));
server.listen(0,'127.0.0.1');
await once(server,'listening');
const tool=createAppBrowserTool({sessionKey:'agent:main:io-test'},{servers:new AppBrowserServers({memoryFile:''})});
let tabId;
async function act(p){
  const r=(await tool.execute('io',{tabId,...p})).details;
  if(!r.ok)throw Error(r.reason||JSON.stringify(r).slice(0,300));
  return r;
}
const engine=process.argv[2];
async function run(i){
  const url='http://127.0.0.1:'+server.address().port+'/'+i;
  const open=await act({action:'open',engine,url,waitUntil:'load'});
  if(!open.tabId||open.engine!==engine||!open.background)throw Error('expected background '+engine);
  tabId=open.tabId;
  const rows=[];
  const shot=async name=>copyFileSync((await act({action:'screenshot',fullPage:true})).path,'proof/'+(process.env.IO_SUITE?engine+'/':'')+i+'-'+name+'.png');
  await shot('before');
  for(const [name,wanted,p] of [
    ['sort','BA',{action:'drag',selector:'#a',toSelector:'#b',dragText:'A',durationMs:200}],
    ['slider','70',{action:'set_slider',selector:'#slider',sliderValue:70}],
    ['divider','270',{action:'drag',selector:'#divider',toX:270,toY:125,holdMs:180,durationMs:250}],
    ['canvas','255',{action:'drag',x:40,y:200,via:[{x:120,y:230,ms:120,pause:75},{x:220,y:190,ms:140}],toX:300,toY:215,modifiers:['Shift'],durationMs:180}],
    ['timeline','305',{action:'drag',x:50,y:285,toX:305,toY:285,holdMs:140,modifiers:['Ctrl'],durationMs:160}],
    ['text','Pinkie碧琪'+i,{action:'type',selector:'#field',text:'Pinkie碧琪'+i,input:'native'}],
    ['shortcut','1',{action:'press',selector:'#field',key:'a',modifiers:['Ctrl']}],
    ['right','1',{action:'click',selector:'#area',button:'right',modifiers:['Alt']}],
    ['wheel','120',{action:'scroll',selector:'#area',dy:120,input:'native'}]
  ]){
    const start=performance.now();
    let receipt={},actual,dom,error=1;
    const tolerance=name==='wheel'?0.00001:0;
    try{
      const {observation,page,...rest}=await act(p);receipt=rest;
      for(let j=0;j<6;j++){
        await delay(75);
        dom=(await act({action:'snapshot'})).text;
        actual=dom.match(new RegExp(name+'=([^;]+);'))?.[1];
        error=name==='wheel'&&Number.isFinite(Number(actual))?Math.abs(Number(actual)-Number(wanted)):Number(actual!==wanted);
        if(error<=tolerance)break;
      }
    }catch(e){receipt={error:e.message};}
    rows.push({name,ok:error<=tolerance,requested:wanted,actual,dom,ms:Math.round(performance.now()-start),
      error,tolerance,receipt});
  }
  await shot('after');
  return rows;
}
for await(const line of createInterface({input:process.stdin})){
  try{console.log(JSON.stringify(await run(Number(line))));}
  catch(e){console.log(JSON.stringify([{ok:false,name:'browser',error:e.message}]));}
}
const closed=once(server,'close');
server.close();
server.closeAllConnections();
await closed;
