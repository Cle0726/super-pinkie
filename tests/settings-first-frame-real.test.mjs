import assert from 'node:assert/strict';
import {after, before, describe, test} from 'node:test';
import {
  installRealControlUi, launchRealBrowser, openRealScenePage, REPO_ROOT, startRealUiServer,
} from './visual/lib/real-harness.mjs';

// 常用设置页盖在内核原版设置页上面。进出设置、切换常用 / 高级时，画出来的每一帧都只许有一张设置页。
describe('设置页进出当帧切换（隔离真实 UI）', () => {
  let installed, server, browser;
  async function cleanup() {
    try { await browser?.close(); }
    finally {
      try { await server?.close(); }
      finally { installed?.cleanup(); }
    }
    installed = server = browser = null;
  }
  after(cleanup);
  before(async () => {
    try {
      installed = installRealControlUi();
      server = await startRealUiServer({
        controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir, ports: [0],
      });
      browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    } catch (error) {
      await cleanup();
      throw error;
    }
  }, {timeout: 180000});

  test('不露出原版旧设置页，离开后常用设置页不盖在聊天上', {timeout: 90000}, async (t) => {
    const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'home-project', 'day');
    t.after(() => context.close());
    page.setDefaultTimeout(25000);
    await page.evaluate(() => {
      const seen = window.__settingsFrames = {samples: 0, old: 0, leftover: 0};
      const shown = (selector) => [...document.querySelectorAll(selector)].some((node) => node.getClientRects().length);
      const record = () => {
        seen.samples += 1;
        const [first] = document.querySelectorAll('.config-view-toggle [role="tab"]');
        if (first?.getAttribute('aria-selected') === 'true'
          && shown('openclaw-config-page .qs-container, openclaw-config-page .settings-section-nav')) seen.old += 1;
        if (location.pathname === '/chat' && shown('openclaw-chat-pane') && shown('#laolao-user-settings')) seen.leftover += 1;
      };
      // 这个观察器登记得比页面自己的晚，所以它排的帧回调在页面同步之后、绘制之前跑：记到的就是画出来的样子。
      new MutationObserver(() => requestAnimationFrame(record))
        .observe(document.documentElement, {subtree: true, childList: true, attributes: true});
    });
    const overlay = page.locator('#laolao-user-settings');
    const tabs = page.locator('.content-header .config-view-toggle [role="tab"]');

    await page.click('a.sidebar-footer-icon[aria-label="设置"]');
    await overlay.waitFor({state: 'visible'});
    await page.waitForTimeout(1200);
    await tabs.nth(1).click();
    await overlay.waitFor({state: 'hidden'});
    await page.waitForTimeout(300);
    await tabs.nth(0).click();
    await overlay.waitFor({state: 'visible'});
    await page.waitForTimeout(300);
    await page.getByRole('button', {name: '返回聊天', exact: true}).click();
    await page.locator('openclaw-chat-pane:visible').first().waitFor();
    await page.waitForTimeout(1200);

    const frames = await page.evaluate(() => window.__settingsFrames);
    assert.ok(frames.samples > 0, '采样器要跑起来');
    assert.deepEqual({old: frames.old, leftover: frames.leftover}, {old: 0, leftover: 0});
    assert.deepEqual(pageErrors, []);
  });
});
