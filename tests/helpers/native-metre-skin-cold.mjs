import assert from 'node:assert/strict';
import {installRealControlUi,startRealUiServer,launchRealBrowser} from '../visual/lib/real-harness.mjs';
export async function assertMetreSkinColdParser(){
  let installed,server,browser;
  try{
    installed=installRealControlUi();
    server=await startRealUiServer({controlUiDir:installed.controlUiDir,runDir:installed.runDir,ports:[0]});
    browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE||'chromium');
    const page=await browser.newPage();
    const errors=[],failed=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('requestfailed',r=>failed.push(new URL(r.url()).pathname));
    await page.route(/\/assets\/index-[\w-]+\.js(?:\?|$)/,r=>r.abort());
    await page.goto(server.origin+'/chat?session=agent%3Ametre%3Amain',{waitUntil:'domcontentloaded'});
    const result=await page.evaluate(()=>{
      const l=[...document.querySelectorAll('link[rel~="stylesheet"]')];
      const decor=l.filter(x=>/\/laolao-companion\.css(?:\?|$)/.test(x.href));
      return {marker:document.documentElement.hasAttribute('data-laolao-splash-metre'),mode:document.documentElement.dataset.laolaoMode,decor:decor.map(x=>[x.disabled,x.dataset.metreOff]),owner:window.__pinkieMetreSkin??null};
    });
    assert.equal(result.marker,true);assert.equal(result.mode,'metre');assert.deepEqual(result.decor,[[true,'1']]);assert.equal(result.owner,null,'parser does not depend on deferred owner or legacy JS');
    assert.deepEqual(errors,[]);assert.equal(failed.length,1);assert.match(failed[0],/\/assets\/index-[\w-]+\.js$/);
  }finally{await browser?.close();await server?.close();installed?.cleanup();}
}
