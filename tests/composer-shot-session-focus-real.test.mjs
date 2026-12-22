import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

function installSyntheticCapture() {
  const fixture = window.__memoryCapture = {releases:[], stopped:0, attached:[]};
  Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {configurable:true, value:() => new Promise(resolve => {
    fixture.releases.push(() => {
      const canvas = document.createElement('canvas');
      canvas.width=32;canvas.height=18;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#456a9a';ctx.fillRect(0,0,32,18);
      const stream=canvas.captureStream(10), track=stream.getVideoTracks()[0];
      const stop = track.stop.bind(track);
      track.stop=()=>{fixture.stopped++;stop();};
      const tick=()=>{if(stream.active){ctx.fillRect(0,0,1,1);requestAnimationFrame(tick);}};
      tick();
      resolve(stream);
    });
  })});
  document.addEventListener('change', event => {
    if (!event.target.matches?.('.agent-chat__photo-input')) return;
    fixture.attached.push({
      key:event.target.closest('openclaw-chat-pane')?.state?.sessionKey,
      files:[...event.target.files].map(file=>file.type),
    });
  }, true);
}

test('a late synthetic screenshot stays out of a different session draft', {timeout:120_000}, async t => {
  const ui=installRealControlUi();
  let browser,server;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { ui.cleanup(); } }
  });
  server=await startRealUiServer({controlUiDir:ui.controlUiDir,runDir:ui.runDir});
  browser=await launchRealBrowser();
  const {page,pageErrors}=await openRealScenePage(browser,server.origin,'sidebar-expanded','day',{initScript:installSyntheticCapture});
  await page.setViewportSize({width:820,height:900});
  function state() { return page.evaluate(()=>({attached:window.__memoryCapture.attached,stopped:window.__memoryCapture.stopped})); }
  const keyB='agent:project:dashboard:prev01';
  const trigger=page.locator('.pinkie-tray-btn:visible').first();
  const shot=page.locator('.pinkie-tray__row[data-key="attach-shot"] button');
  async function begin(n) {
    await trigger.click();
    await shot.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(n=>window.__memoryCapture.releases.length===n,n,{timeout:5000});
  }
  async function release(index) {
    await page.evaluate(i=>window.__memoryCapture.releases[i](),index);
    await page.waitForFunction(n=>window.__memoryCapture.stopped===n,index+1,{timeout:5000});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
  await begin(1);
  await page.evaluate(k=>window.__laolaoSidebar.navigateSession(k),keyB);
  await page.waitForFunction(k=>document.querySelector('openclaw-chat-pane')?.state?.sessionKey===k,keyB,{timeout:5000});
  await release(0);
  assert.deepEqual((await state()).attached, [], 'a screenshot started for A must not enter B');
  await begin(2);
  await release(1);
  assert.deepEqual(await state(), {attached:[{key:keyB,files:['image/png']}],stopped:2});
  assert.deepEqual([...pageErrors],[]);
});
