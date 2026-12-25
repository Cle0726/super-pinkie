import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {installRealControlUi, startRealUiServer, launchRealBrowser, openRealScenePage} from '../visual/lib/real-harness.mjs';

// Actual installed native owner. The old injected implementation must not be
// evaluated, even while an older checkout still contains its head entry.
export async function nativeCardPage(t,{scene='long-conversation',theme='day',cards=[],parent={},family={},withHistory=true,declinedOwner=false}={}) {
  const installed=installRealControlUi();
  let server=null,browser=null,context=null,pageErrors,failedRequests;
  t.after(async()=>{
    try{await context?.close()}finally{try{await browser?.close()}finally{try{await server?.close()}finally{installed.cleanup()}}}
    if(pageErrors)assert.deepEqual(pageErrors,[]);
    if(failedRequests)assert.deepEqual(failedRequests,[]);
  });
  let controlUiDir=installed.controlUiDir;
  // The install cache is read-only; only a private copy may be modified.
  if(fs.existsSync(path.join(controlUiDir,'laolao-session-cards.js'))){
    controlUiDir=path.join(installed.runDir,'native-session-cards');
    fs.cpSync(installed.controlUiDir,controlUiDir,{recursive:true});
  }
  const index=path.join(controlUiDir,'index.html');
  if(controlUiDir!==installed.controlUiDir)fs.writeFileSync(index,fs.readFileSync(index,'utf8').replace(/<script\b[^>]*src=["'][^"']*laolao-session-cards\.js[^"']*["'][^>]*>\s*<\/script>/gi,''));
  if(controlUiDir!==installed.controlUiDir)fs.rmSync(path.join(controlUiDir,'laolao-session-cards.js'),{force:true});
  server=await startRealUiServer({...installed,controlUiDir,ports:[0]});
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
  const opened=await openRealScenePage(browser,server.origin,scene,theme,{withHistory,...(declinedOwner?{initScript:()=>{window.cardOwnerSentinel=()=>false;window.__pinkieStartSessionCards=window.cardOwnerSentinel}}:{})});
  ({context,pageErrors,failedRequests}=opened);
  const {page}=opened;
  await page.waitForFunction(()=>typeof window.__pinkieStartSessionCards==='function'&&typeof window.PinkieSessionCards?.forkEntryId==='function');
  assert.equal(await page.locator('script[src*="laolao-session-cards.js"]').count(),0);
  const key=await page.evaluate(({cards,parent,family})=>{
    const key=new URL(location.href).searchParams.get('session');
    const bridge=window.__laolaoSidebar;
    const old=bridge.gwRequest.bind(bridge);
    const state=window.cardProbe={key,cards:cards.map(card=>({...card,expiresAt:Date.now()+600000})),parent,family,calls:[],pending:[],navigations:[],invalidations:0};
    const oldInvalidate=window.PinkieSessionList?.invalidate;
    // The existing bridge can be frozen. Observe its method instead of changing
    // the owner if the gateway uses an immutable published facade.
    if(window.PinkieSessionList&&!Object.isFrozen(window.PinkieSessionList)&&typeof oldInvalidate==='function'){
      window.PinkieSessionList.invalidate=()=>{state.invalidations++;return oldInvalidate()};
    }
    bridge.navigateSession=k=>state.navigations.push(['same',k]);
    window.addEventListener('pinkie:open-session-in-mode',event=>{
      state.navigations.push(['cross',event.detail.sessionKey]);
      event.stopImmediatePropagation();event.preventDefault();
    },true);
    bridge.gwRequest=(method,params,timeout)=>{
      if(method==='pinkie.session.cards'||method==='pinkie.session.manage.cards'){
        state.calls.push([method,params,timeout??null]);
        const own=params.key===key;
        return Promise.resolve({cards:own?state.cards.filter(card=>(method==='pinkie.session.manage.cards')===(card.kind==='manage')):[],...(own&&method==='pinkie.session.cards'?parent:{})});
      }
      if(method==='pinkie.session.card.act'||method==='pinkie.session.manage.confirm'){
        state.calls.push([method,params,timeout??null]);
        return new Promise((resolve,reject)=>state.pending.push({method,resolve,reject}));
      }
      if(family.lineage&&method==='pinkie.session.lineage')return Promise.resolve(family.lineage);
      if(family.sessions&&method==='sessions.list'&&params.limit===1000)return Promise.resolve({sessions:family.sessions});
      return old(method,params,timeout);
    };
    window.dispatchEvent(new Event('pinkie:sidebar-gateway-ready'));
    return key;
  },{cards,parent,family});
  // Establish that the native runtime actually read the fake gateway; no
  // globally mocked card helper, DIY renderer, or old-script VM is involved.
  if(!declinedOwner){
    await page.waitForFunction(()=>window.cardProbe.calls.some(x=>x[0]==='pinkie.session.cards'));
    for(const card of cards)await page.locator('[data-session-card="'+card.id+'"]').waitFor({state:'attached'});
  }
  return {page,key,card:id=>page.locator('[data-session-card="'+id+'"]')};
}
export async function nativeCardCall(page,method,...args){
  return page.evaluate(({method,args})=>window.PinkieSessionCards[method](...args),{method,args});
}
