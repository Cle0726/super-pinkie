import assert from 'node:assert/strict';
import test from 'node:test';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

// 不用 locator.click() 检查可达性，它会先横滚，把原本被裁掉的按钮移进视口。
function measureSearch() {
  const side = document.querySelector('.pk-wb-side__body');
  const bounds = side.getBoundingClientRect();
  const buttons = [...side.querySelectorAll('.pk-wb-search__fields button')];
  const blocked = buttons.filter((button) => {
    const box = button.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return box.left < bounds.left || box.right > bounds.right || !button.contains(hit);
  });
  return {count: buttons.length, blocked: blocked.map((button) => button.title)};
}

test('工作台搜索：展开替换后无需横滚即可点到全部选项', {timeout: 120_000}, async (t) => {
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {page, context} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', 'day');
  t.after(() => context.close());
  await page.waitForFunction(() => window.__pinkieWorkbench?.openView);
  await page.evaluate(async () => {
    const workbench = window.__pinkieWorkbench;
    await workbench.show();
    workbench.openView('search');
  });
  await page.locator('.pk-wb-search__expand').click();
  await page.locator('.pk-wb-search__replace').waitFor();
  for (const width of [1440, 820]) {
    await page.setViewportSize({width, height: 900});
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const result = await page.evaluate(measureSearch);
    assert.equal(result.count, 4);
    assert.deepEqual(result.blocked, [], width + 'px 搜索栏按钮被遮挡');
  }
});
