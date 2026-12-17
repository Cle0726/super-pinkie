import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {samplePreviewRecord} from '../services/mode-architecture/feedback.mjs';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('反馈预览：长文可用键盘阅读、Tab 不漏到底层、关闭回到入口、迟到响应不抢焦点', async (t) => {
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
    await page.evaluate(sample => {
      const sidebar = window.__laolaoSidebar;
      const original = sidebar.gwRequest.bind(sidebar);
      sidebar.gwRequest = async (method, ...args) => {
        if (method === 'pinkie.feedback.preview') {
          if (window.previewQueue) return new Promise(resolve => window.previewQueue.push(resolve));
          return {ok: true, items: [], count: 0, sample};
        }
        return original(method, ...args);
      };
    }, samplePreviewRecord());
    const entry = page.locator('#pinkie-feedback-card').getByRole('button', {name: '看看会上传什么'});
    const dialog = page.locator('.pinkie-feedback-modal--wide');
    const close = dialog.getByRole('button', {name: '关闭预览'});
    const pre = dialog.locator('pre');
    const ok = dialog.getByRole('button', {name: '知道了'});
    const focused = async (target) => assert.ok(await target.evaluate(el => el === document.activeElement), String(target));
    const closed = async () => {
      await dialog.waitFor({state: 'detached'});
      await focused(entry);
    };

    await entry.click();
    await focused(ok);
    for (const target of [close, pre, ok]) {
      await page.keyboard.press('Tab');
      await focused(target);
    }
    for (const target of [pre, close, ok]) {
      await page.keyboard.press('Shift+Tab');
      await focused(target);
    }
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.querySelector('.pinkie-feedback-modal--wide pre')?.scrollTop > 0);
    await focused(pre);
    await page.keyboard.press('Escape');
    await closed();
    for (const key of ['Enter', 'Escape']) {
      await page.keyboard.press('Enter');
      await focused(ok);
      await page.keyboard.press(key);
      await closed();
    }
    await entry.click();
    await dialog.locator('.pinkie-feedback-modal__note').click();
    await focused(dialog);
    await page.keyboard.press('Tab');
    await focused(close);
    await close.evaluate(button => {
      const key = {key: 'Escape', bubbles: true, cancelable: true};
      const consumed = new KeyboardEvent('keydown', key);
      consumed.preventDefault();
      button.dispatchEvent(consumed);
      button.dispatchEvent(new KeyboardEvent('keydown', {...key, isComposing: true}));
    });
    await focused(close);
    await page.keyboard.press('Escape');
    await closed();
    await entry.click();
    await close.click();
    await closed();
    await entry.click();
    await page.mouse.click(12, 100);
    await closed();

    // 第二次预览先完成。旧请求回来时，不能把另一层弹窗盖在当前预览上。
    await page.evaluate(() => { window.previewQueue = []; });
    await entry.dblclick();
    await page.evaluate(() => window.previewQueue[1]({items: [], sample: {source: 'latest'}}));
    await focused(ok);
    await page.evaluate(() => window.previewQueue[0]({items: [], sample: {source: 'old'}}));
    assert.equal(await dialog.count(), 1);
    assert.match(await pre.textContent(), /latest/);
    await focused(ok);
    await page.keyboard.press('Escape');
    await closed();
    // 加载期间主动移开焦点，返回的预览不得再盖住当前操作。
    await entry.click();
    const other = page.locator('#pinkie-feedback-card [role="switch"]');
    await other.focus();
    await page.evaluate(() => window.previewQueue[2]({items: [], sample: {source: 'late'}}));
    await focused(other);
    assert.equal(await dialog.count(), 0);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
  } finally { await context.close(); }
});
