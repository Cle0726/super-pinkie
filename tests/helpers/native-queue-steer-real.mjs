// Real native queue owner, loaded from the selected official Control UI pack.
import '../visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {installRealControlUi,startRealUiServer,openRealScenePage,launchRealBrowser} from '../visual/lib/real-harness.mjs';

let fixture;
export async function closeQueueSteerUi() {
  if (!fixture) return;
  const pending=fixture;fixture=undefined;
  await (await pending).close();
}
async function start() {
  const installed=installRealControlUi();
  const index=path.join(installed.controlUiDir,'index.html');
  const html=fs.readFileSync(index,'utf8');
  const native=html.replace(/<script\b[^>]*\bsrc=["'][^"']*\/laolao-queue-steer\.js(?:\?[^"']*)?["'][^>]*><\/script>/g,'');
  // The install cache may be shared; only edit a private per-run copy.
  let controlUiDir=installed.controlUiDir;
  if(native!==html){
    controlUiDir=path.join(installed.runDir,'queue-native-ui');
    fs.cpSync(installed.controlUiDir,controlUiDir,{recursive:true});
    fs.writeFileSync(path.join(controlUiDir,'index.html'),native);
  }
  let server,browser,context;
  try {
    server=await startRealUiServer({...installed,controlUiDir,ports:[0]});
    browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
    const orig=browser.newContext.bind(browser);
    browser.newContext=async (...args)=>{
      const c=await orig(...args);
      await c.route('**/*',r=>{const u=new URL(r.request().url());return u.origin===server.origin||['data:','blob:','about:'].includes(u.protocol)?r.continue():r.abort('blockedbyclient')});
      await c.routeWebSocket('**/*',w=>w.close());
      return c;
    };
    const opened=await openRealScenePage(browser,server.origin,'long-conversation','day',{timezoneId:'UTC'});
    context=opened.context;
    await opened.page.waitForFunction(()=>{
      const pane=document.querySelector('openclaw-chat-pane');
      return !window.__laolaoQueueSteer && !!pane?.queueSteer?.controller;
    },null,{timeout:5000});
    return {...opened,close:async()=>{try{await context.close()}finally{try{await browser.close()}finally{try{await server.close()}finally{installed.cleanup();}}}}};
  }catch(error){try{await context?.close();await browser?.close();await server?.close();}finally{installed.cleanup();}throw error;}
}
export async function nativeQueueSteerUi(){fixture??=start();return fixture;}
export async function withNativeQueueSteer(fn){
  const ui=await nativeQueueSteerUi();
  const result=await fn(ui.page);
  assert.deepEqual(ui.pageErrors,[]);
  assert.deepEqual(ui.failedRequests,[]);
  return result;
}
