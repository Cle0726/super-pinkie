import './fixtures/enable-pc-duet.mjs';
// Opt in via windows_browser_desk_live_test.py Live.test_android_follow.
// The existing debug-only Android DeskTestActivity supplies the actual
// phone viewer. Only status and frame are exposed, never user desktop input.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {writeFileSync,readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createAppBrowserTool,AppBrowserServers} from '../services/mode-architecture/app-browser.mjs';
import {createBrowserShot} from '../services/mode-architecture/official-service.mjs';
import {registerLiveScreen} from '../services/mode-architecture/live-screen.mjs';
import {createWorker} from '../services/mode-architecture/live-worker.mjs';

const {PINKIE_DUET_ADB:adb,PINKIE_DUET_PORT:port,PINKIE_PARALLEL_TEST_ROOT:root,PINKIE_DUET_PROOF:proof}=process.env;
test('Android debug client follows real WebView2 tabs using default phone live requests',
  {skip:process.platform!=='win32'||!adb||!port||!root,timeout:95000},async t=>{
    const pkg='cv.cle0726.pinkie',sessionKey='agent:main:pinkie-phone';
    const run=async(...args)=>(await promisify(execFile)(adb,['-s','emulator-5594',...args],{
      windowsHide:true,encoding:'buffer',timeout:12000,maxBuffer:10*1024*1024})).stdout;
    assert.match(String(await run('emu','avd','name')),/^Duet\s/);
    assert.equal(String(await run('shell','getprop','ro.kernel.qemu')).trim(),'1');
    assert.equal(String(await run('shell','id','-u')).trim(),'0');
    assert.match(port,/^\d{2,5}$/);
    assert.equal(process.env.PINKIE_BROWSER_DESK,'1');
    const photon=createRequire(root)('@silvia-odwyer/photon-node');
    const calls=[],hooks=new Map(),methods=new Map(),clients=new Set();
    const worker=createWorker({photon,call:()=>assert.fail('desktop capture disabled')});
    // Simulate only the desktop pixels. Never request a real desktop
    // capture. The two browser surfaces are the actual WebView2 viewports.
    const green=new Uint8Array(640*400*4);
    for(let i=0;i<green.length;i+=4){
      green[i]=18;green[i+1]=147;green[i+2]=90;green[i+3]=255;
    }
    const dummy=new photon.PhotonImage(green,640,400);
    const standby=Buffer.from(dummy.get_bytes()).toString('base64');
    dummy.free();
    const shot=createBrowserShot(),frames=[];
    const live=registerLiveScreen({
      on:(k,fn)=>hooks.set(k,fn),registerGatewayMethod:(k,fn)=>methods.set(k,fn)
    },{slot:{},halo:null,worker:{stop(){},run(job){
      if(job.op==='frame')return worker({op:'encode',source:'desktop',pngBase64:standby,quality:60});
      assert.equal(job.op,'encode');
      return worker(job);
    }},browserShot:async target=>{
      const data=await shot(target);
      if(data)frames.push(target.tabId);
      return data;
    }});
    const servers=new AppBrowserServers({memoryFile:''});
    const tool=createAppBrowserTool({sessionKey},{servers});
    assert.ok(tool.parameters.properties.action.enum.includes('fast'));
    let sequence=0;
    const perform=async params=>{
      const event={toolName:'app_browser',params,toolCallId:'step-'+(++sequence)};
      assert.equal(await hooks.get('before_tool_call')(event,{sessionKey}),undefined);
      const result=await tool.execute(event.toolCallId,params);
      hooks.get('after_tool_call')({...event,result},{sessionKey});
      assert.ok(!result.isError,'WebView2 action failed: '+params.action);
      return result.details;
    };
    const token=randomBytes(16).toString('hex');
    const bridge=createServer(socket=>{
      clients.add(socket);socket.on('close',()=>clients.delete(socket));socket.on('error',()=>{});
      socket.setEncoding('utf8');
      let data='',consumed=false;
      socket.on('data',chunk=>{
        if(consumed)return;
        data+=chunk;
        if(data.length>4096)return socket.destroy();
        const lines=data.split('\n');
        if(lines.length<4)return;
        consumed=true;
        const [key,method,payload]=lines;
        if(key!==token||!['pinkie.live.status','pinkie.live.frame'].includes(method))return socket.destroy();
        let params;
        try{params=JSON.parse(payload);}catch{return socket.destroy();}
        if(method==='pinkie.live.frame')calls.push(params.source);
        methods.get(method)({params,client:{connId:'emulator'},respond:(ok,result)=>{
          if(!ok)return socket.destroy();
          socket.end(JSON.stringify(result)+'\n');
        }}).catch(()=>socket.destroy());
      });
    });
    let reversed=false,launched=false;
    t.after(async()=>{
      if(launched)await run('shell','am','force-stop',pkg).catch(()=>{});
      if(reversed)await run('reverse','--remove','tcp:35836').catch(()=>{});
      for(const socket of clients)socket.destroy();
      bridge.close();live.reset();
      await servers.dispose();
    });
    await new Promise(resolve=>bridge.listen(0,'127.0.0.1',resolve));
    await run('reverse','tcp:35836','tcp:'+bridge.address().port);
    reversed=true;
    const tabs={};
    for(const name of ['azure','berry']){
      const url='http://127.0.0.1:'+port+'/'+name;
      const {pages:[page]}=await perform({action:'fast',template:'links',url});
      assert.equal(page.engine,'webview2');
      tabs[name]=page.tabId;
      const values=name==='azure'?['共读一本书','西湖长堤']:['周末花市','植物园'];
      const draft=await perform({action:'fast',template:'draft',url,tabId:page.tabId,
        fields:[{name:'标题',value:values[0]},{name:'地点',value:values[1]}]});
      assert.equal(draft.pages[0].verified,2);
    }
    assert.notEqual(tabs.azure,tabs.berry);
    const capture=async(index,name)=>{
      let totals=[];
      for(let i=0;i<22;i++){
        await wait(400);
        const png=await run('exec-out','screencap','-p');
        const img=photon.PhotonImage.new_from_byteslice(png);
        try{
          let blue=0,red=0,green=0,curtain=0;
          const pixels=img.get_raw_pixels();
          for(let j=0;j<pixels.length;j+=4){
            const r=pixels[j],g=pixels[j+1],b=pixels[j+2];
            if(Math.abs(r-18)+Math.abs(g-147)+Math.abs(b-90)<40)green++;
            if(Math.abs(r-250)+Math.abs(g-242)+Math.abs(b-252)<20)curtain++;
            if(Math.abs(r-22)+Math.abs(g-99)+Math.abs(b-181)<40)blue++;
            if(Math.abs(r-179)+Math.abs(g-45)+Math.abs(b-89)<40)red++;
          }
          totals=[blue,red,green,curtain];
          const expected={azure:blue,berry:red,desktop:green,waiting:curtain}[name];
          const other=blue+red+green-(name==='waiting'?0:expected);
          if(expected>25000 && other<1000){
            if(proof)writeFileSync(join(proof,index+'-'+name+'.png'),png);
            t.diagnostic('Android '+index+': '+name+' '+img.get_width()+'x'+img.get_height()+
              ', target pixels '+expected+', previous color '+other+', requests '+calls.length);
            return;
          }
        }finally{img.free();}
      }
      assert.fail('viewer did not display '+name+'; pixels '+totals+', frame requests '+calls.length);
    };
    // Run success + refusal in the very same session. Do not synthesize a
    // new browser event: that would hide a mistaken switch to the desktop.
    const workspaceDir=mkdtempSync(join(tmpdir(),'duet-android-'));
    t.after(()=>rmSync(workspaceDir,{recursive:true,force:true}));
    const computer=createCuaComputerTool({workspaceDir},undefined,{},null);
    async function whileWatching(index,conflict){
      const start=frames.length;
      const input=join(workspaceDir,'schedule.csv'),output=join(workspaceDir,'notice.txt');
      writeFileSync(input,'姓名,活动,地点\n甲,周末花市,植物园');
      if(conflict)writeFileSync(output,'用户已改动');
      const params={action:'sheet_drafts',outputFile:'notice.txt',arguments:{
        input_file:'schedule.csv',recipient:'姓名',channel:'qq',template:'{{姓名}}：{{活动}}在{{地点}}'}};
      const event={toolName:'computer',toolCallId:'office-'+index,params};
      assert.equal(await hooks.get('before_tool_call')(event,{sessionKey}),undefined);
      const result=await computer.execute(event.toolCallId,params);
      hooks.get('after_tool_call')({...event,result},{sessionKey});
      assert.equal(result.isError,conflict);
      if(conflict)assert.equal(readFileSync(output,'utf8'),'用户已改动');
      else assert.match(readFileSync(output,'utf8'),/未发送[\s\S]+甲：周末花市在植物园/);
      const status=await live.status({},{who:'emulator'});
      assert.equal(status.working?.source,'browser');
      // Android long-polls the same image for up to 8 s. Verify a new
      // capture in that request, not a second request within 3 seconds.
      for(let i=0;i<100&&frames.length===start;i++)await wait(100);
      assert.ok(frames.length>start&&frames.slice(start).every(id=>id===tabs.berry),
        'viewer must still be sampling the same WebView2 tab');
      await capture(index,'berry');
    }
    const sequenceNames=['desktop','azure','berry','azure','waiting','desktop'];
    for(const [index,name] of sequenceNames.entries()){
      if(name==='desktop'){
        await live.gate('computer',{action:'get_desktop_state'},sessionKey,'test-only');
      }else if(name==='waiting'){
        await live.gate('app_browser',{action:'tab',op:'new'},sessionKey,'pending');
      }else{
        await perform({action:'snapshot',tabId:tabs[name]});
      }
      if(!index){
        const start=String(await run('shell','am','start','-W','-n',pkg+'/ai.openclaw.app.DeskTestActivity',
          '--es','run',token,'--ez','watch','true'));
        launched=true;
        assert.ok(/Status: ok/.test(start),'test activity did not start');
      }
      await capture(index+1,name);
      if(name==='berry'){
        await whileWatching('3a',false);
        await whileWatching('3b',true);
      }
    }
    assert.ok(calls.length>=6&&calls.every(v=>v==='desktop'));
  });
