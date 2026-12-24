// Actual compiled native public-progress engine and mounted pane, with old script absent.
import fs from 'node:fs';
import path from 'node:path';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from '../visual/lib/real-harness.mjs';

export async function withNativeProgress(run, {scene='home-project',theme='day',engine}={}) {
  const installed=installRealControlUi();
  let server,browser,session;
  try{
    const controlUiDir=path.join(installed.runDir,'native-progress-control-ui');
    fs.cpSync(installed.controlUiDir,controlUiDir,{recursive:true});
    const index=path.join(controlUiDir,'index.html');
    fs.writeFileSync(index,fs.readFileSync(index,'utf8').replace(/<script\b[^>]*\bsrc=["'][^"']*laolao-progress\.js[^"']*["'][^>]*>\s*<\/script>/gi,''));
    server=await startRealUiServer({...installed,controlUiDir,ports:[0]});
    browser=await launchRealBrowser(engine);
    const initScript=()=>{
      // Old v3 disabled thinking; ensure a v4 migration occurs in the synthetic profile.
      localStorage.setItem('laolao:public-progress:v3','1');
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(!key?.startsWith('openclaw.control.settings.v1'))continue;
        try{const settings=JSON.parse(localStorage.getItem(key));settings.chatShowThinking=false;settings.chatShowToolCalls=false;settings.chatPersistCommentary=false;localStorage.setItem(key,JSON.stringify(settings));}catch{}
      }
    };
    session=await openRealScenePage(browser,server.origin,scene,theme,{withHistory:true,initScript});
    await session.page.waitForFunction(()=>window.Pinkie?.enginesSync?.publicProgress && document.querySelector('openclaw-chat-pane')?.classList.contains('pinkie-public-progress'));
    return await run(session);
  } finally {try{await session?.context.close()}finally{try{await browser?.close()}finally{try{await server?.close()}finally{installed.cleanup()}}}}
}
