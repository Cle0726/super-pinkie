import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

// 常用设置用原生标题栏的边界定位。窄屏若把标题栏藏起来，页面虽已挂载，实际宽度却是 0。
function settingsFit() {
  const panel = document.querySelector('#laolao-user-settings:not([hidden])');
  const header = document.querySelector('.content-header');
  const box = panel?.getBoundingClientRect();
  const anchor = header?.getBoundingClientRect();
  if (!box || !anchor || box.width < innerWidth / 2 || box.left < 0 || box.right > innerWidth + 1
      || Math.abs(box.width - anchor.width) > 1 || box.top < anchor.bottom) return false;
  const hit = (node) => {
    if (!node) return false;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom <= innerHeight
      && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  };
  return hit(header.querySelector('.config-view-toggle [role="tab"][aria-selected="true"]'))
    && hit(panel.querySelector('.pinkie-user-settings__choice[data-mode="chat"]'));
}

test('常用设置：桌面最小窗口、矮横窗和恢复宽屏后，标题切换与默认模式按钮都能点到', async (t) => {
  const installed = installRealControlUi();
  let server;
  let browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await server?.close(); } finally { installed.cleanup(); }
    }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  const {context, page, pageErrors, failedRequests} = await openRealScenePage(browser, server.origin, 'settings');
  try {
    await assertRealPageLoaded(page);
    for (const [width, height] of [[760, 500], [768, 580], [932, 500], [933, 500], [1280, 800]]) {
      await page.setViewportSize({width, height});
      await page.waitForFunction(settingsFit, null, {timeout: 10_000});
      assert.ok(await page.evaluate(settingsFit), `常用设置在 ${width}×${height} 未正常显示`);
    }
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
  } finally { await context.close(); }
});
