import assert from 'node:assert/strict';
import path from 'node:path';
import {installRealControlUi,startRealUiServer,launchRealBrowser} from '../visual/lib/real-harness.mjs';
export const SK='agent:project:dashboard:aaa', OTHER='agent:project:dashboard:bbb';
export async function createRunNotifyHarness(){
 const installed=installRealControlUi();let server,browser;
 try{server=await startRealUiServer({controlUiDir:installed.controlUiDir,runDir:installed.runDir,ports:[0]});browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');}
 catch(e){await browser?.close();await server?.close();installed.cleanup();throw e;}
 return {async close(){try{await browser.close()}finally{try{await server.close()}finally{installed.cleanup()}}},async load(t,{hidden=false,current=SK,prefs=null,permission='granted',nativeNotify=false,route='/chat'}={}){
 const context=await browser.newContext({viewport:{width:1280,height:800},locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'});let closed=false;const errors=[],failed=[];const close=async()=>{if(closed)return;closed=true;try{assert.deepEqual(errors,[]);assert.deepEqual(failed,[])}finally{await context.close()}};t.after(close);
 // Serve the actual installed favicon immediately, avoiding a synthetic server
 // queue race when the browser selects an icon during cold startup.
 await context.route(server.origin+'/apple-touch-icon.png',route=>route.fulfill({path:path.join(installed.controlUiDir,'apple-touch-icon.png'),contentType:'image/png'}));
 // Cold /settings/general resolves the compiled relative manifest under
 // /settings/. The isolated static harness has no nested asset alias; serve
 // the same installed manifest bytes as the root entry, not fixture content.
 await context.route(server.origin+'/settings/manifest.webmanifest',route=>route.fulfill({path:path.join(installed.controlUiDir,'manifest.webmanifest'),contentType:'application/manifest+json'}));
 await context.route('**/__fake-gateway-ext.js',async r=>{const response=await r.fetch();await r.fulfill({response,body:(await response.text())+`\n;(()=>{const p=WebSocket.prototype, orig=p.send; p.send=function(...a){window.__notifySocket=this;return orig.apply(this,a)};const raw=p._raw;p._raw=function(obj){if(Array.isArray(obj?.payload?.sessions)){obj={...obj,payload:{...obj.payload,sessions:obj.payload.sessions.map(row=>{const name=row.key==='agent:project:dashboard:aaa'?'整理销售数据':row.key==='agent:project:dashboard:bbb'?'做个记账网页':null;return name?{...row,label:name,displayName:name,title:name}:row})}}}return raw.call(this,obj)};})();`})});
 await context.route('**/__windows-bridge.js',async r=>{const response=await r.fetch();await r.fulfill({response,body:(await response.text())+'\n;window.webkit=window.__notifyMockWebkit();'})});
 await context.addInitScript(({current,hidden,prefs,permission,nativeNotify,SK,OTHER})=>{
   const gatewayUrl=location.origin.replace(/^http/,'ws');const settings=JSON.stringify({gatewayUrl,sessionKey:current,lastActiveSessionKey:current,themeMode:'light',navCollapsed:false,navWidth:238});
   localStorage.setItem('openclaw.control.settings.v1',settings);localStorage.setItem(`openclaw.control.settings.v1:${gatewayUrl}`,settings);localStorage.setItem(`openclaw.control.currentGateway.v1:${gatewayUrl}`,gatewayUrl);localStorage.setItem('openclaw.i18n.locale','zh-CN');localStorage.setItem('laolao:active-mode','project');localStorage.setItem('laolao.workspaceMode.v1','project');sessionStorage.setItem('laolao:skip-entry-splash','1');
   if(prefs)localStorage.setItem('pinkie.runNotify.v1',JSON.stringify(prefs));
   window.__fakeExtraSessions=[{key:SK,sessionId:'notify-aaa',label:'整理销售数据',displayName:'整理销售数据',agentId:'project',updatedAt:Date.now()},{key:OTHER,sessionId:'notify-bbb',label:'做个记账网页',displayName:'做个记账网页',agentId:'project',updatedAt:Date.now()-1}];window.__fakeSeedHistory=[];
   Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
   window.__notifyFixture={notes:[],posted:[],asks:[],navigation:[],baseTitle:'',nativeNotify};
   const result=window.__notifyFixture;
   window.Notification=class extends EventTarget {static permission=permission;static requestPermission(){result.asks.push('requested');return Promise.resolve('granted')}constructor(title,options){super();result.notes.push({title,options});result.note=this;}close(){}};
   const mock=()=>({messageHandlers:{laolaoWindowControl:{postMessage:m=>result.posted.push(m)},...(nativeNotify?{pinkieNotify:{postMessage:m=>result.posted.push({native:m})}}:{})}});
   // The browser has no native shell: all notification callbacks are fakes.
   window.webkit=mock();window.__notifyMockWebkit=mock;
   window.pywebview=undefined;
   window.focus=()=>{};
 },{current,hidden,prefs,permission,nativeNotify,SK,OTHER});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));page.on('requestfailed',r=>{if(r.url().startsWith(server.origin+'/'))failed.push(r.method()+' '+new URL(r.url()).pathname+': '+r.failure()?.errorText)});page.on('response',r=>{if(r.url().startsWith(server.origin+'/')&&r.status()>=400)failed.push(r.status()+' '+new URL(r.url()).pathname)});
 await page.goto(server.origin+route+'?harnessSession=active&session='+encodeURIComponent(current),{timeout:60000});
 await page.waitForFunction(()=>!!window.__notifySocket && !!window.__pinkieRunNotify && !!document.querySelector('openclaw-app-shell')?.context?.gateway && (location.pathname.startsWith('/settings') || [...document.querySelectorAll('[data-session-key]')].some(x=>x.dataset.sessionKey==='agent:project:dashboard:aaa')),null,{timeout:60000});
 await page.waitForLoadState('networkidle',{timeout:10000});
 await page.evaluate(()=>{const result=window.__notifyFixture;result.baseTitle=document.title;window.webkit=window.__notifyMockWebkit();const bridge=window.__pinkieNativeBridge;if(bridge)bridge.openSession=key=>result.navigation.push(key);const RealDate=Date;let clock=1800000000000;window.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[clock]))}static now(){return clock}};window.__notifyTestTick=ms=>clock+=ms;window.__notifyFire=(event,payload)=>window.__notifySocket._raw({type:'event',event,payload});});
 const flush=()=>page.waitForTimeout(20);const fire=async(event,payload)=>{await page.evaluate(({event,payload})=>window.__notifyFire(event,payload),{event,payload});await flush()};
 const snapshot=()=>page.evaluate(()=>{const r=window.__notifyFixture;return {baseTitle:r.baseTitle,title:document.title,notes:r.notes,posted:r.posted,asks:r.asks,navigation:r.navigation,marks:Object.fromEntries([...document.querySelectorAll('[data-session-key]')].map(x=>[x.dataset.sessionKey,x.getAttribute('data-pinkie-run')]))}});
 return {page,close,snapshot,fire,start:(sessionKey=SK,runId='run-1')=>fire('agent',{sessionKey,runId,stream:'lifecycle',data:{phase:'start'}}),final:(sessionKey=SK,runId='run-1',text='做好了，页面在桌面上。顺手修了两处对齐。')=>fire('chat',{sessionKey,runId,state:'final',message:{role:'assistant',content:[{type:'text',text}]}}),tick:ms=>page.evaluate(ms=>window.__notifyTestTick(ms),ms),recovered:async detail=>{await page.evaluate(detail=>dispatchEvent(new CustomEvent('pinkie:run-recovered',{detail})),detail);await flush()},prefs:async notify=>{await page.evaluate(notify=>dispatchEvent(new CustomEvent('pinkie:prefs-change',{detail:{notify}})),notify);await flush()},call:async (name,args=[])=>{const result=await page.evaluate(({name,args})=>window.__pinkieRunNotify[name](...args),{name,args});await flush();return result},permission:state=>page.evaluate(state=>window.__pinkieNotifyPermission(state),state),visible:async()=>{await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'))});await flush()},clickNote:async()=>{await page.evaluate(()=>window.__notifyFixture.note?.dispatchEvent(new Event('click')));await flush()}};
 }};
}
