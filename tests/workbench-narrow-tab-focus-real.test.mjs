// The real narrow workbench moves the same code/chat tablist between two headers.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

function waitForTabFocus(page, label) {
  return page.waitForFunction(text => {
    const focused = document.activeElement;
    return focused?.matches('.pk-workspace-header__views [role="tab"]') && focused.textContent === text;
  }, label, {timeout: 5000});
}

test('窄工作台用键盘切换代码和对话时焦点跟随标签', {timeout: 120_000}, async t => {
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());

  for (const theme of ['day', 'night']) {
    const {page, context} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme);
    try {
      await page.setViewportSize({width: 820, height: 820});
      const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
      await page.keyboard.press(mac ? 'Alt+Meta+b' : 'Alt+Control+b');
      await page.waitForFunction(() => document.documentElement.dataset.pkWbView === 'code');

      const switcher = page.getByRole('tablist', {name: '工作区页面', exact: true});
      const chat = switcher.getByRole('tab', {name: '对话', exact: true});
      const code = switcher.getByRole('tab', {name: '代码', exact: true});
      await chat.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.documentElement.dataset.pkWbView === 'chat');
      assert.equal(await chat.getAttribute('aria-selected'), 'true', theme + ' chat tab selected');
      await waitForTabFocus(page, '对话');

      await page.keyboard.press('Shift+Tab');
      assert.equal(await code.evaluate(tab => document.activeElement === tab), true, theme + ' can reach code tab with keyboard only');
      await page.keyboard.press('Space');
      await page.waitForFunction(() => document.documentElement.dataset.pkWbView === 'code');
      assert.equal(await code.getAttribute('aria-selected'), 'true', theme + ' code tab selected');
      await waitForTabFocus(page, '代码');

      // Simulate a different receiver of focus in the same click: the
      // deferred restoration must not pull focus back to the moved page tab.
      await chat.evaluate(tab => {
        const outside = document.createElement('button');
        outside.id = 'workbench-test-outside';
        outside.textContent = '测试焦点';
        document.body.append(outside);
        tab.addEventListener('click', () => outside.focus({preventScroll: true}), {once: true});
        tab.focus();
      });
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.documentElement.dataset.pkWbView === 'chat');
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.locator('#workbench-test-outside').evaluate(button => document.activeElement === button), true, theme + ' keeps newer external focus');
    } finally {
      await context.close();
    }
  }
});
