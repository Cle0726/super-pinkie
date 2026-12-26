import assert from 'node:assert/strict';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from '../visual/lib/real-harness.mjs';

// Isolated packaged Control UI, using the existing in-page fake gateway.
// The actual native chat pane/controller handles the event and any answer.
export async function openNativeAsk({mode='chat', theme='day', engine=process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium', viewport={width:820,height:480}, initScript, repoRoot, requireRetired=true}={}) {
  const installed = installRealControlUi(repoRoot?{repoRoot}:{});
  let server, browser, scene;
  const close = async () => {
    try { await scene?.context.close(); } finally {
      try { await browser?.close(); } finally {
        try { await server?.close(); } finally { installed.cleanup(); }
      }
    }
  };
  try {
    server = await startRealUiServer({...installed, ...(repoRoot?{repoRoot}:{}), ports:[0]});
    browser = await launchRealBrowser(engine);
    scene = await openRealScenePage(browser, server.origin, mode==='metre'?'metre-board':'home-chat', theme, {withHistory:true,initScript});
    const {page} = scene;
    if(mode==='metre') await page.locator('.pk-metre-board__close:visible').click();
    await page.setViewportSize(viewport);
    await page.waitForFunction(()=>window.__fake && window.__laolaoAskUser && document.querySelector('openclaw-chat-pane')?.state?.sessionKey);
    if(requireRetired)assert.equal(await page.locator('script[src*="laolao-ask-user.js"]').count(),0);
    const sendEvent = async (record, {foreign=false,isError=false}={}) => page.evaluate(({record,foreign,isError})=>{
      const sessionKey = foreign ? 'agent:main:dashboard:foreign' : document.querySelector('openclaw-chat-pane').state.sessionKey;
      const data = {name:'ask_user',phase:'result',toolCallId:record.id,isError,result:[{type:'text',text:'[[PINKIE_ASK_V1]]'+JSON.stringify(record)}]};
      for(const socket of window.__fake.state.sockets) socket._event('session.tool',{sessionKey,stream:'tool',data});
    },{record,foreign,isError});
    return {...scene,close,sendEvent};
  }catch(error){await close();throw error;}
}
