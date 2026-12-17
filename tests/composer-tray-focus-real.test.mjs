// 工具箱挂在 body 末尾；从首尾 Tab 离开时按输入栏中「工具」的顺序走，不跳到后台面板。
import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('输入工具箱：Tab 双向离开后收起并释放方向键，内项、Esc 与外部点击仍可用', {timeout: 120_000}, async t => {
  const browser = await launchRealBrowser();
  let installed, server;
  t.after(async () => { await browser.close(); await server?.close(); installed?.cleanup(); });
  installed = installRealControlUi();
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  const {page, context} = await openRealScenePage(browser, server.origin, 'home-project', 'day');
  try {
    await page.setViewportSize({width: 820, height: 800});
    const trigger = page.locator('.pinkie-tray-btn:visible');
    const draft = page.locator('.agent-chat__input textarea:visible');
    const buttons = page.locator('.pinkie-tray button:enabled');
    const closed = async () => {
      assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.locator('.pinkie-tray').count(), 0);
    };
    await draft.fill('保留这行\n和下一行');
    for (const key of ['Shift+Tab', 'Tab']) {
      // 先量菜单关闭时的相邻焦点，不写死不同模式、浏览器中的按钮排列。
      await trigger.press(key);
      const neighbor = await page.evaluateHandle(() => document.activeElement);
      await trigger.press('Enter');
      assert.ok(await buttons.first().evaluate(el => el === document.activeElement));
      if (key === 'Tab') {
        await buttons.nth(-2).focus();
        await page.keyboard.press('Tab');
        assert.ok(await buttons.last().evaluate(el => el === document.activeElement));
      }
      await page.keyboard.press(key);
      await closed();
      assert.ok(await neighbor.evaluate(el => el === document.activeElement), key);
      await page.keyboard.press('ArrowDown');
      assert.equal(await page.locator('.pinkie-tray :focus').count(), 0);
    }
    await trigger.press('Enter');
    await page.keyboard.press('ArrowDown');
    assert.ok(await buttons.nth(1).evaluate(el => el === document.activeElement));
    await page.keyboard.press('Escape');
    await closed();
    assert.ok(await trigger.evaluate(el => el === document.activeElement));
    await trigger.click();
    await draft.click();
    await closed();
    assert.equal(await draft.inputValue(), '保留这行\n和下一行');
  } finally { await context.close(); }
});
