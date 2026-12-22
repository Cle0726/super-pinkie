import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('the real composer toolbox enters its first or last enabled row from the trigger', {timeout:120_000}, async t => {
  const ui = installRealControlUi();
  let browser, server;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { ui.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir:ui.controlUiDir,runDir:ui.runDir});
  browser = await launchRealBrowser();
  for (const [width,theme] of [[390,'day'],[820,'night']]) {
    await t.test(`${width}px ${theme}`,async () => {
      const {context,page,pageErrors} = await openRealScenePage(browser,server.origin,'sidebar-expanded',theme,{deviceScaleFactor:1.25});
      try {
        await page.setViewportSize({width,height:900});
        const trigger = page.locator('.pinkie-tray-btn:visible').first();
        const menu = page.getByRole('menu',{name:'工具箱'});
        for (const [key,index] of [['ArrowUp',-1],['ArrowDown',0]]) {
          await trigger.click();
          await menu.waitFor();
          // Mouse opening leaves the trigger focused; arrows start at the chosen edge.
          assert.equal(await trigger.evaluate(el => document.activeElement === el),true);
          const rowSelector='.pinkie-tray__item:not(:disabled)';
          assert.ok(await menu.locator(rowSelector).count() > 2);
          await page.keyboard.press(key);
          assert.equal(await menu.locator(rowSelector).nth(index).evaluate(el=>document.activeElement===el),true,
            `${key} from the trigger must focus the ${index===0?'first':'last'} enabled row`);
          const ime = await menu.evaluate(el => {
            const keyEvent = new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,isComposing:true});
            document.activeElement.dispatchEvent(keyEvent);
            return {handled:keyEvent.defaultPrevented, open:el.isConnected};
          });
          assert.deepEqual(ime,{handled:false,open:true}, 'IME Escape must not dismiss the toolbox');
          await page.keyboard.press('Escape');
          await menu.waitFor({state:'detached'});
          assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
        }
        assert.deepEqual([...pageErrors],[]);
      } finally { await context.close(); }
    });
  }
});
