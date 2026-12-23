import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('学习聊天倒计时优先显示今天或接下来最近的考试', async t => {
  const installed = installRealControlUi();
  let browser, server;
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + 'px ' + theme, async subtest => {
      const {context, page} = await openRealScenePage(browser, server.origin, 'home-learning', theme);
      try {
        await assertRealPageLoaded(page);
        // Production chat keeps countdown disabled. Explicitly enable the native
        // preview here, not the retired script or stylesheet, to verify its contract.
        await page.setViewportSize({width, height: 820});
        await page.locator('.laolao-startup-home__item').first().click();
        await page.evaluate(() => {
          const sidebar = window.__laolaoSidebar;
          const request = sidebar.gwRequest.bind(sidebar);
          sidebar.gwRequest = (method, ...args) => method === 'pinkie.learning.desk.today'
            ? Promise.resolve({exams: [
              {name:'上次月考', daysLeft:-17}, {name:'场次待定', daysLeft:null},
              {name:'下周数学', daysLeft:7}, {name:'今日英语', daysLeft:0},
            ]})
            : request(method, ...args);
          document.documentElement.setAttribute('data-pinkie-desk-preview', '');
          return window.Pinkie.learning.reminder.refresh();
        });
        const reminder = page.locator('#pinkie-learning-reminder');
        const nearest = reminder.locator('[data-nearest="true"]');
        await reminder.locator('.pinkie-learning-reminder__exam').last().waitFor({state:'attached', timeout:10000});
        assert.match(await nearest.textContent(), /今日英语今天/);
        const label = await reminder.getAttribute('aria-label');
        assert.match(label, /今日英语 今天.*下周数学 7 天/);
        assert.match(label, /上次月考 已过 17 天/);
        assert.match(label, /场次待定 待定/);
        const visible = await reminder.isVisible();
        subtest.diagnostic(`countdown visible=${visible}, density=${await reminder.getAttribute('data-density')}`);
        if (width === 820) assert.equal(visible, true, 'the real header has room for its countdown');
        if (visible) assert.equal(await nearest.isVisible(), true);
      } finally { await context.close(); }
    });
  }
});
