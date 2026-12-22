import assert from 'node:assert/strict';
import {test} from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, REPO_ROOT, startRealUiServer} from './visual/lib/real-harness.mjs';

test('学习聊天保留三个开发中入口，点击、键盘和分屏均不跳转；不挂载备考倒计时', {timeout: 180000}, async () => {
  const installed = installRealControlUi();
  let browser, server;
  try {
    server = await startRealUiServer({...installed, repoRoot: REPO_ROOT, ports: [0]});
    browser = await launchRealBrowser();
    const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'home-learning', 'day', {withHistory: true});
    const initialUrl = page.url();
    const composer = page.locator('textarea:visible, [contenteditable="true"]:visible').first();
    const draft = '这段学习草稿应保留';
    await composer.fill(draft, {timeout: 8000});
    const notice = page.locator('.laolao-toast--show');
    const check = async action => {
      await page.evaluate(() => document.querySelector('.laolao-toast')?.classList.remove('laolao-toast--show'));
      await action();
      await notice.waitFor({state: 'visible', timeout: 2500});
      assert.equal(await notice.textContent(), '这个模式还在开发中，碧琪先陪你在这里聊吧。');
      assert.equal(page.url(), initialUrl);
      assert.equal(context.pages().length, 1);
      assert.equal(await page.locator('html').getAttribute('data-laolao-mode'), 'learning');
      assert.equal(await page.locator('html').getAttribute('data-pinkie-study-desk'), 'chat');
      assert.equal(await composer.evaluate(el => el.value ?? el.innerText), draft);
    };
    for (const [selector, name] of [['.pinkie-desk-entry', '学习台'], ['#pinkie-party-entry', '派对空间'], ['#pinkie-roundtable-entry', '灵感圆桌']]) {
      const entry = page.locator(selector);
      await entry.waitFor({state: 'visible', timeout: 6000});
      assert.equal(await entry.textContent(), name);
      assert.equal(await entry.getAttribute('href'), null);
      await check(() => entry.click({timeout: 4000}));
      await check(() => entry.press('Enter'));
    }
    await check(() => page.keyboard.press('Meta+j'));
    await check(() => page.evaluate(() => window.__pinkieStudyDesk.go('today')));
    await check(() => page.evaluate(() => window.__pinkieStudyDesk.setLayout('single-chat')));
    await check(() => page.evaluate(() => window.__pinkieStudyDesk.readerContext()));
    assert.equal(await page.locator('#pinkie-learning-reminder, script[src*="laolao-learning-reminder"]').count(), 0);
    assert.equal(await page.evaluate(() => Boolean(window.__pinkieLearningReminder)), false);
    assert.deepEqual(pageErrors, []);
    await context.close();
  } finally {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  }
});
