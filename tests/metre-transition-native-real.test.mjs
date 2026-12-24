import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded,installRealControlUi,launchRealBrowser,openRealScenePage,startRealUiServer} from './visual/lib/real-harness.mjs';

// Installed joint package, fake gateway, visual transition API only. Never
// changes sessions or requests real mode authorization, engines or commands.
test('installed Metre native transition covers and releases its day/night score with no retired injection',{timeout:120_000},async t=>{
  const installed=installRealControlUi();let server,browser;
  t.after(async()=>{await browser?.close();await server?.close();installed.cleanup();});
  server=await startRealUiServer({controlUiDir:installed.controlUiDir,runDir:installed.runDir});
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
  for(const theme of ['day','night']) {
    const {page,context}=await openRealScenePage(browser,server.origin,'metre-board',theme);
    try {
      await assertRealPageLoaded(page);
      assert.equal(await page.locator('script[src*="laolao-metre-transition.js"]').count(),0);
      await page.emulateMedia({reducedMotion:'no-preference'});
      const result=await page.evaluate(async()=>{
        // The fixture seeds reduced motion; use its existing synthetic UI
        // preference API, since matchMedia is intentionally app-controlled.
        window.__pinkieMotion?.set(false);
        document.documentElement.removeAttribute('data-pinkie-reduce-motion');
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) throw Error('fixture still has reduced motion');
        const api=window.PinkieMetreTransition;
        const handle=api.leave('chat');
        if(!handle)throw Error('native transition declined unexpectedly');
        try {
          await handle.handoff.hold;
          await handle.covered;
          const cv=handle.overlay.querySelector('canvas');
          const pixels=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
          const bg=[...pixels.slice(0,4)];let uniform=true;
          for(let i=0;i<pixels.length;i+=4) if(bg.some((v,k)=>pixels[i+k]!==v)){uniform=false;break;}
          const covered=handle.overlay.isConnected;
          handle.release();
          return {frozen:Object.isFrozen(api),intro:handle.handoff.intro,bg,uniform,covered,released:!handle.overlay.isConnected,overlays:document.querySelectorAll('.pk-metre-transition').length};
        } finally { handle.release(); }
      });
      assert.deepEqual(result,{frozen:true,intro:100,bg:theme==='night'?[21,21,20,255]:[247,246,243,255],uniform:true,covered:true,released:true,overlays:0});
    } finally {await context.close();}
  }
});
