import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('进阶调节第一次反向 Tab 不落到背景，关闭仍回工作区入口', {timeout: 180_000}, async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const theme of ['day', 'night']) for (const width of [390, 820]) await t.test(`${width}px · ${theme}`, async () => {
    const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme);
    try {
      await assertRealPageLoaded(page);
      await page.setViewportSize({width, height: 820});
      const entry = page.locator('#pinkie-power-entry');
      const dialog = page.getByRole('dialog', {name: '电脑够快，就别省着啦', exact: true});
      const close = dialog.getByRole('button', {name: '关闭进阶调节', exact: true});
      const done = dialog.getByRole('button', {name: '好了', exact: true});
      const focused = loc => loc.evaluate(el => el === document.activeElement);
      const assertFocused = async (loc, why) => assert.equal(await focused(loc), true, why);
      const enter = async () => {
        await dialog.waitFor();
        await page.waitForFunction(() => document.activeElement?.classList.contains('pinkie-power__sheet'));
      };
      const exit = async () => {
        await dialog.waitFor({state: 'hidden'});
        await assertFocused(entry, '关闭后返回打开进阶调节的真实按钮');
      };
      await entry.click();
      await enter();
      await page.keyboard.press('Shift+Tab');
      const landed = await page.evaluate(() => ({inside: !!document.activeElement?.closest('#pinkie-power'), label: document.activeElement?.getAttribute('aria-label') || document.activeElement?.className || document.activeElement?.tagName}));
      assert.equal(landed.inside, true, '第一次 Shift+Tab 不应焦到遮罩背面：' + landed.label);
      await assertFocused(done, '从面板反向走到最后一个按钮');
      await page.keyboard.press('Tab');
      await assertFocused(close, '最后一个按钮正向绕回第一个');
      await page.keyboard.press('Shift+Tab');
      await assertFocused(done, '第一个按钮反向绕回最后一个');
      await page.keyboard.press('Escape');
      await exit();

      await page.keyboard.press('Enter');
      await enter();
      await page.keyboard.press('Tab');
      await assertFocused(close, '首次正向 Tab 仍进入第一个按钮');
      await page.keyboard.press('Enter');
      await exit();
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
});
