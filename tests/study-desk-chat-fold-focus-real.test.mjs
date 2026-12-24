import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('学习台聊天卡：键盘收起后回到导轨入口', async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + 'px ' + theme, async () => {
      const {context, page} = await openRealScenePage(browser, server.origin, 'home-learning', theme);
      try {
        page.setDefaultTimeout(20000);
        await assertRealPageLoaded(page);
        await page.evaluate(() => document.documentElement.setAttribute('data-pinkie-desk-preview', ''));
        await page.locator('.pinkie-desk-entry').filter({visible: true}).first().click();
        await page.setViewportSize({width, height: 820});
        const desk = page.locator('#pinkie-study-desk');
        const rail = desk.getByRole('button', {name: '开合聊天卡片（⌘J）', exact: true});
        const chat = page.locator('#pinkie-desk-chat');
        const input = chat.getByRole('textbox', {name: '学习台聊天输入'});
        const focused = target => target.evaluate(el => el === document.activeElement);
        await rail.focus();
        await page.keyboard.press('Enter');
        await input.waitFor({state: 'visible'});
        assert.equal(await rail.getAttribute('aria-pressed'), 'true');
        assert.ok(await focused(input));
        await page.keyboard.press('Meta+j');
        await chat.waitFor({state: 'hidden'});
        assert.equal(await rail.getAttribute('aria-pressed'), 'false');
        assert.ok(await focused(rail), 'closing the chat card must focus its rail button');
        await page.keyboard.press('Enter');
        await input.waitFor({state: 'visible'});
        assert.ok(await focused(input));
      } finally { await context.close(); }
    });
  }
});
