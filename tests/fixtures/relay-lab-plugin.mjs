// TEST ONLY. Copied to a disposable gateway alongside the installed modules.
// No real account, desktop frame source, foreground input, or outgoing messages.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {createCuaComputerTool} from './computer-tool.mjs';
import {AppBrowserServers,createAppBrowserTool} from './app-browser.mjs';
import {createBrowserShot} from './official-service.mjs';
import {registerLiveScreen,startWorker} from './live-screen.mjs';
import {createWorker} from './live-worker.mjs';

export default {id:'duet-relay-lab',name:'Duet fixture only',register(api){
  const {DUET_LAB_DIR:dir,DUET_LAB_SDK:root,DUET_LAB_PAGE:page}=process.env;
  if(!dir||!root||!page||process.env.PINKIE_HALO_OFF!=='1')throw Error('not in lab');
  const path=name=>join(dir,name);
  const pin=JSON.parse(readFileSync(path('lab.json'),'utf8'));
  const key=a=>Object.keys(pin).find(k=>pin[k].pid===a?.pid&&pin[k].window_id===a?.window_id);
  const slot=Symbol.for('duet.relay.lab.'+dir);
  if(!globalThis[slot]){
    const photon=createRequire(root)('@silvia-odwyer/photon-node');
    const encode=createWorker({photon,call:()=>{throw Error('desktop disabled');}});
    const sdk=startWorker({root,pointer:false,idleMs:10000});
    const checked=new Set();
    const batch=process.env.DUET_LAB_BATCH==='1';
    const edits={wps:0,qq:0};
    async function barrier(k){
      if(checked.has(k))return;
      checked.add(k);
      writeFileSync(path('await-'+k),'1');
      for(let i=0;i<450;i++){
        if(existsSync(path('seen-'+k)))return;
        await sleep(60);
      }
      throw Error('display timeout');
    }
    const driver={async run(job,options){
      const a=job.args,k=key(a);
      if(job.op!=='tool'||!k)throw Error('not a lab target');
      if(job.tool==='get_window_state'){
        if(a.include_screenshot!==false)throw Error('no screenshots');
        if(k==='qq')await barrier('wx');
      }else if(job.tool!=='run_steps'||k==='wx'||a.steps.length!==1||a.steps[0].tool!=='set_value'||
        a.foreground_fallback!==false||a.delivery_mode!=='background'||a.steps[0].args.delivery_mode!=='background')
        throw Error('only fixture background edit permitted');
      const result=await sdk.run({...job,args:{...a,session:'relay-lab'}},options);
      if(job.tool==='run_steps'){
        if(!batch||++edits[k]===2){
          await barrier(k);
          // Drop the receipt only after the last actual intermediate edit.
          if(batch&&k==='wps'&&!result.isError)return {isError:true,text:'fixture acknowledgement lost'};
        }
      }
      if(!batch&&k==='qq'&&!checked.has('recover')){
        checked.add('recover');
        writeFileSync(path('qq.in'),'rebuild');
        for(let i=0;i<80;i++){
          if(existsSync(path('qq.ack'))&&readFileSync(path('qq.ack'),'utf8')==='rebuild')break;
          await sleep(30);
        }
      }
      return result;
    }};
    const worker={stop(){sdk.stop();},async run(job){
      if(job.op==='input'&&process.env.DUET_LAB_OWNERS==='1'&&job.kind==='text'&&job.text==='fixture'){
        // Count an accepted test message; never forward it to a native worker.
        writeFileSync(path('manual-record'),'recorded');
        return {ok:true};
      }
      if(job.op==='encode')return encode(job);
      if(job.op!=='frame'||!job.strict||!key(job.window))throw Error('no desktop source');
      const k=key(job.window);
      const png=readFileSync(path(k+'.png'));
      // A synthetic point on our WPF bitmap only. Never query or move a
      // physical cursor, and never add a point to unknown/other surfaces.
      const pointer=k==='wps' && process.env.DUET_LAB_EDGE==='1'
        ? {x:png.readUInt32BE(16)-1,y:png.readUInt32BE(20)-1}:null;
      return encode({op:'encode',source:'window',maxEdge:job.maxEdge,quality:job.quality,seen:job.seen,
        pngBase64:png.toString('base64'),pointer});
    }};
    globalThis[slot]={driver,worker,servers:new AppBrowserServers({memoryFile:''})};
  }
  const {driver,worker,servers}=globalThis[slot];
  registerLiveScreen(api,{worker,halo:null,allowed:()=>true,browserShot:createBrowserShot(),
    silentMs:process.env.DUET_LAB_OWNERS==='1'?1800:undefined});
  api.registerTool(ctx=>{
    const tool=createCuaComputerTool(ctx,undefined,{},driver);
    return {...tool,execute:(id,p,...rest)=>{
      const a=p.arguments;
      if(p.action!=='window_relay'||key(a)!=='qq'||key(a.via)!=='wps'||key(a.source)!=='wx')throw Error('fixture route only');
      return tool.execute(id,p,...rest);
    }};
  },{name:'computer'});
  api.registerTool(ctx=>{
    const tool=createAppBrowserTool(ctx,{servers});
    return {...tool,execute:(id,p,...rest)=>{
      if(!(p.action==='fast'&&p.template==='links'&&p.url===page||p.action==='snapshot'&&p.tabId))throw Error('fixture page only');
      return tool.execute(id,p,...rest);
    }};
  },{name:'app_browser'});
}};
