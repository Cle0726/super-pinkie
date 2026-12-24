// Real installed Control UI + retained Product cat controller. The approved
// preview is only the independent expected-pixel oracle; never loaded online.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {assertRealPageLoaded,installRealControlUi,launchRealBrowser,openRealScenePage,startRealUiServer} from './visual/lib/real-harness.mjs';
const require = createRequire(import.meta.url);
const approved = require('../briefs/metre-mode-1113/ref/metre-cat.js');
function expectedPixels(dark,state) {
  const pixels = new Uint8ClampedArray(32*32*4);
  const ctx = {fillStyle:'',fillRect(x,y,w,h) {
    const rgb = this.fillStyle.match(/#[0-9A-Fa-f]{6}/)[0].slice(1).match(/../g).map(v => parseInt(v,16));
    for (let py=y;py<y+h;py++) for (let px=x;px<x+w;px++) pixels.set([...rgb,255],(py*32+px)*4);
  }};
  approved.draw(ctx,approved.STATES[state].frames[0],2,{dark});
  return [...pixels];
}

test('real Metre legacy cat consumes the native frame bridge and renders exact approved first-frame pixels in day/night',{timeout:120_000}, async t => {
  let installed,server,browser;
  t.after(async()=>{await browser?.close();await server?.close();installed?.cleanup();});
  installed=installRealControlUi();
  server=await startRealUiServer({controlUiDir:installed.controlUiDir,runDir:installed.runDir});
  browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  for (const theme of ['day','night']) {
    const {page,context}=await openRealScenePage(browser,server.origin,'metre-board',theme);
    try {
      await assertRealPageLoaded(page);
      assert.equal(await page.locator('script[src*="laolao-metre-cat-frames.js"]').count(),0);
      await page.waitForFunction(()=>typeof window.LaolaoMetreCat?.draw==='function' && typeof window.__pinkieMetreCat?.paint==='function');
      await page.evaluate(()=>{
        window.__pinkieMetreBoard?.close?.();
        document.documentElement.setAttribute('data-pinkie-reduce-motion','');
        window.dispatchEvent(new CustomEvent('pinkie:run-view',{detail:{kind:'ask',live:{active:true,state:'asking'}}}));
      });
      // The real run-status stream may replace the synthetic ask with another
      // valid state before capture. Read the current state and actual pixels
      // atomically, preserving exact equality against that state's oracle.
      const handle=await page.waitForFunction(()=>{
        const canvas=document.querySelector('.pk-metre-perch canvas[data-state]');
        const state=window.__pinkieMetreCat.state;
        if (!canvas || canvas.dataset.state!==state || !window.LaolaoMetreCat.STATES[state]) return false;
        document.documentElement.setAttribute('data-pinkie-reduce-motion','');
        window.__pinkieMetreCat.paint();
        return {state,pixels:[...canvas.getContext('2d').getImageData(0,0,32,32).data]};
      });
      const actual=await handle.jsonValue();
      await handle.dispose();
      assert.ok(approved.STATES[actual.state],`known actual animation state: ${actual.state}`);
      assert.deepEqual(actual.pixels,expectedPixels(theme==='night',actual.state),`${theme}/${actual.state} exact legacy consumer pixel output`);
    } finally {await context.close();}
  }
});
