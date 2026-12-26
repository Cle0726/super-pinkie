import assert from 'node:assert/strict';
import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

// Use the shipped Control UI, with a synthetic shell to test remounts without
// relying on chat RPCs or real screen capture.
export async function withNativeLaser(run, {theme = 'light', width = 1280, height = 820, deviceScaleFactor = 3, init} = {}) {
  const browser = await launchRealBrowser();
  let context;
  try {
    context = await browser.newContext({viewport:{width,height},deviceScaleFactor,reducedMotion:'reduce',serviceWorkers:'block'});
    const page = await context.newPage();
    const errors=[];
    page.on('pageerror', e => errors.push(e.message));
    const origin='http://laser-native.test/';
    await page.route('**/*', r => r.abort());
    await page.route(origin, r => r.fulfill({contentType:'text/html',body:`<!doctype html><html data-theme-mode="${theme}" data-laolao-mode="chat"><body><footer class="sidebar-shell__footer"><div class="sidebar-footer-actions"><button class="sidebar-footer-icon laolao-footer-more">更多工具</button></div></footer><div id="outside">outside</div></body></html>`}));
    await page.goto(origin);
    await page.evaluate(() => localStorage.setItem('pinkie.motion.reduce.v1','1'));
    if(init) await page.evaluate(init);
    await bootControlUi(page, () => !!window.__pinkieLaserNative && !!window.__laolaoLaser);
    await page.waitForSelector('#pinkie-laser-entry',{state:'attached'});
    assert.equal(await page.locator('script[src*="laolao-laser-pointer.js"]').count(),0);
    await run(page);
    assert.deepEqual(errors,[]);
  } finally { await context?.close(); await browser.close(); }
}
