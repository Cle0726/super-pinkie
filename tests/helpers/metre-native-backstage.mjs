// Installed Control UI, actual active ChatPane registration, controlled read-only
// backend status input. No copied production band/controller or synthetic DOM owner.
import '../visual/lib/empty-upstream-env.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {installRealControlUi, startRealUiServer, openRealScenePage, launchRealBrowser} from '../visual/lib/real-harness.mjs';

export async function openBackstageHarness({browser:provided}={}) {
  const installed=installRealControlUi();
  let server,browser;
  try {
    const controlUiDir=path.join(installed.runDir,'backstage-native-ui');
    fs.mkdirSync(controlUiDir);
    for (const file of fs.readdirSync(installed.controlUiDir)) {
      if(file==='index.html')continue;
      // Copy on Windows rather than requiring symlink privileges.
      fs.cpSync(path.join(installed.controlUiDir,file),path.join(controlUiDir,file),{recursive:true});
    }
    const html=fs.readFileSync(path.join(installed.controlUiDir,'index.html'),'utf8');
    const native=html.replace(/<script\b[^>]*\bsrc=["'][^"']*\/laolao-metre-backstage\.js[^"']*["'][^>]*>\s*<\/script>/gi,'');
    // Init scripts can be evaluated in either order across browser engines.
    // Install the advancing test clock in the document, after all screenshot
    // harness init scripts, and before the actual native boot module captures
    // Date.now. Only this private test entry is altered.
    const clock='<script>const bsStart=Date.now(),bsPerf=performance.now.bind(performance),bsBase=bsPerf();Date.now=()=>bsStart+Math.floor(bsPerf()-bsBase);</script>';
    fs.writeFileSync(path.join(controlUiDir,'index.html'),native.replace(/<head[^>]*>/i,match=>match+clock));
    server=await startRealUiServer({...installed,controlUiDir,ports:[0]});
    browser=provided||await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    return {browser,server,async close(){try{if(!provided)await browser.close();}finally{try{await server.close();}finally{installed.cleanup();}}}};
  }catch(error){try{if(!provided)await browser?.close();await server?.close();}finally{installed.cleanup();}throw error;}
}

export async function openBackstagePage(harness,{width=1024,height=720,fixture=true,closeBoard=true,theme='day'}={}) {
  const opened=await openRealScenePage(harness.browser,harness.server.origin,'metre-board',theme,{timezoneId:'UTC'});
  const {page,context}=opened;
  try{
    if(closeBoard){await page.evaluate(()=>window.__pinkieMetreBoard.close());await page.waitForFunction(()=>!window.__pinkieMetreBoard.isOpen);}
    await page.setViewportSize({width,height});
    await page.waitForFunction(()=>{
      const pane=document.querySelector('openclaw-chat-pane');
      return pane?.active && pane?.state?.client && typeof pane.runStatusRuntime?.backstage==='function' &&
        typeof window.PinkieMetreBackstage?.describe==='function' && !!document.querySelector('.pk-metre-backstage');
    });
    assert.equal(await page.locator('script[src*="laolao-metre-backstage.js"]').count(),0);
    if(fixture)await page.evaluate(()=>{
      const pane=document.querySelector('openclaw-chat-pane'),runtime=pane.runStatusRuntime,client=pane.state.client;
      const state=window.backstageFixture={active:false,conn:{online:true,attempt:0},finishOnRefresh:false,calls:[],engines:{enabled:false}};
      // The old fixture supplied a fake backend status to the band; now supply
      // the same data at the actual registered pane's upstream read boundary.
      runtime.backstage=()=>({key:pane.state.sessionKey,conn:{...state.conn},status:{active:state.active}});
      const refresh=runtime.refresh.bind(runtime);
      runtime.refresh=async()=>{state.calls.push('refresh');if(state.finishOnRefresh)state.active=false;return refresh();};
      const request=client.request.bind(client);
      client.request=async(method,params,...rest)=>{
        state.calls.push(method);
        if(method==='pinkie.run.status')return {active:state.active};
        if(method==='pinkie.engines.status')return state.engines;
        if(method==='pinkie.plan.get')return {plan:null};
        return request(method,params,...rest);
      };
      window.PinkieMetreBackstage.render();
    });
    return opened;
  }catch(e){await context.close();throw e;}
}

// Compiled boot with isolated composer and no active pane heartbeat. Intercept
// querySelector only as an observational probe: match the native render call
// site, distinguishing other native composer observers from backstage.
export async function assertNativeBackstageContract(t) {
  const {metrePage}=await import('./metre-page.mjs');
  const page=await metrePage(t,()=>typeof window.PinkieMetreBackstage?.describe==='function' && !!document.querySelector('.pk-metre-backstage'),()=>{
    document.body.innerHTML='<div class="chat-main"><div class="agent-chat__composer-controls"></div></div>';
    const query=Document.prototype.querySelector;
    window.backstageReads=[];
    Document.prototype.querySelector=function(sel){
      if(sel==='.chat-main .agent-chat__composer-controls'){
        // Chromium includes an "Error" header and WebKit does not. Use the
        // first compiled asset location, independent of stack display format.
        const callsite=new Error().stack?.match(/https?:[^\s()]+\/assets\/[^\s():]+\.js:\d+:\d+/)?.[0];
        if(callsite)backstageReads.push(callsite);
      }
      return query.call(this,sel);
    };
  });
  const api=await page.evaluate(()=>{
    const band=window.PinkieMetreBackstage;
    const input={conn:{online:true},status:{active:true},page:{busy:false,writing:false},queue:0,engines:{enabled:true},voices:[{tone:'fail'},{tone:'wait'}],since:1000,now:3999};
    return {keys:Object.keys(band),frozen:Object.isFrozen(band),before:band.describe(input).unsynced,after:band.describe({...input,now:4000}).unsynced,short:band.describe(input).cells.find(c=>c.id==='eng').short};
  });
  assert.deepEqual(api,{keys:['describe','summary','voiceState','render'],frozen:true,before:false,after:true,short:'引擎 2 · 1 失败 · 1 等你'});
  const owner=await page.evaluate(()=>{backstageReads=[];PinkieMetreBackstage.render();return backstageReads[0];});
  assert.ok(owner,'实际原生 render 查询输入框');
  await page.evaluate(()=>backstageReads=[]);
  await page.waitForTimeout(3200);
  assert.equal(await page.evaluate(owner=>backstageReads.filter(x=>x===owner).length,owner),0,'无额外 1s 循环重绘');
  const event=await page.evaluate(owner=>{
    backstageReads=[];
    const globals=Object.keys(window).filter(k=>k.startsWith('__'));
    window.dispatchEvent(new Event('pinkie:run-view'));
    const fresh=Object.keys(window).filter(k=>k.startsWith('__')&&!globals.includes(k));
    const band=document.querySelector('.pk-metre-backstage');
    return {reads:backstageReads.filter(x=>x===owner).length,parent:band?.parentElement?.className,fresh};
  },owner);
  assert.equal(event.reads,1,'刷新挂在已有 run-view 节拍上');assert.equal(event.parent,'agent-chat__composer-controls');assert.deepEqual(event.fresh,[],'不新增全局名');
  await page.locator('.pk-metre-backstage').click();
  assert.equal(await page.locator('.pk-bs__pop [data-seg]').count(),4);
  await page.evaluate(()=>{document.documentElement.dataset.laolaoMode='chat';window.dispatchEvent(new Event('laolao:modechange'));});
  assert.equal(await page.locator('.pk-metre-backstage:visible').count(),0,'只在 Metre 出现');
  assert.equal(await page.locator('.pk-bs__pop').count(),0,'离开 Metre 收起弹层');
}
