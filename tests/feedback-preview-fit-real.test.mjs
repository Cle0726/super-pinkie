import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {samplePreviewRecord} from '../services/mode-architecture/feedback.mjs';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

function previewFits() {
  const modal = document.querySelector('.pinkie-feedback-modal--wide');
  const box = modal.getBoundingClientRect();
  const pre = modal.querySelector('pre');
  const visible = (node) => {
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.left >= box.left && r.right <= box.right
      && r.top >= box.top && r.bottom <= box.bottom
      && node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  };
  return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth
    && visible(modal.querySelector('.pinkie-feedback-modal__close'))
    && visible(modal.querySelector('.pinkie-feedback-modal__btn'))
    && visible(pre) && pre.clientHeight > 40 && pre.scrollHeight > pre.clientHeight;
}

test('反馈预览：缩短窗口后示例仍可滚动到底，两处关闭键都在弹窗内', async (t) => {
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
    await page.evaluate((sample) => {
      const sidebar = window.__laolaoSidebar;
      const original = sidebar.gwRequest.bind(sidebar);
      sidebar.gwRequest = async (method, ...args) => {
        if (method === 'pinkie.feedback.preview') return {ok: true, items: [], count: 0, sample};
        return original(method, ...args);
      };
    }, samplePreviewRecord());
    await page.locator('#pinkie-feedback-card').getByRole('button', {name: '看看会上传什么'}).click();
    const dialog = page.locator('.pinkie-feedback-modal--wide');
    await dialog.waitFor();
    for (const [width, height] of [[1280, 800], [1024, 576], [760, 500]]) {
      await page.setViewportSize({width, height});
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await page.evaluate(previewFits), `预览或按钮超出弹窗：${width}×${height}`);
    }
    assert.ok(await dialog.locator('pre').evaluate(pre => {
      pre.scrollTop = pre.scrollHeight;
      return pre.scrollTop > 0 && pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 1;
    }));
    assert.ok(await page.evaluate(previewFits));
    await dialog.getByRole('button', {name: '知道了'}).click();
    await dialog.waitFor({state: 'detached'});
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
  } finally { await context.close(); }
});
