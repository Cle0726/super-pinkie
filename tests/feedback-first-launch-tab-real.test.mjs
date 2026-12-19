import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

// Only supply the first-run status. Tab navigation must never choose a preference.
function firstLaunch() {
  let attached = false;
  function provideStatus() {
    const sidebar = window.__laolaoSidebar;
    if (attached || !sidebar?.gwRequest) return;
    attached = true;
    const request = sidebar.gwRequest.bind(sidebar);
    sidebar.gwRequest = async (method, ...args) => {
      if (method === 'pinkie.feedback.status') return {ok: true, isRelease: true, asked: false, consent: false};
      if (method === 'pinkie.feedback.setPrefs') {
        window.feedbackChoiceAttempts++;
        throw new Error('Keyboard traversal must not choose a preference');
      }
      return request(method, ...args);
    };
  }
  window.feedbackChoiceAttempts = 0;
  document.addEventListener('DOMContentLoaded', provideStatus, {capture: true, once: true});
  window.addEventListener('laolao:splash-cleared', provideStatus, {capture: true, once: true});
}

test('首次反馈询问：Tab 和 Shift+Tab 不离开对话框，也不选择是否开启', async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(`${width}px / ${theme}`, async () => {
      const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'home-chat', theme, {initScript: firstLaunch});
      try {
        await assertRealPageLoaded(page);
        await page.setViewportSize({width, height: 800});
        const dialog = page.getByRole('dialog', {name: '愿意帮碧琪变好吗？'});
        await dialog.waitFor();
        const decline = dialog.getByRole('button', {name: '暂不开启', exact: true});
        const accept = dialog.getByRole('button', {name: '愿意帮忙', exact: true});
        const close = dialog.getByRole('button', {name: '暂不开启并关闭'});
        const focused = locator => locator.evaluate(el => el === document.activeElement);
        // Start at each boundary, then exercise native tabbing with real key presses.
        await accept.press('Tab');
        const snapshot = target => target.evaluate(el => ({
          wrapped: el === document.activeElement, insideDialog: el.closest('[role="dialog"]').contains(document.activeElement),
        }));
        const forward = await snapshot(close);
        await close.press('Shift+Tab');
        const backward = await snapshot(accept);
        await decline.press('Tab');
        assert.equal(await focused(accept), true);
        assert.equal(await page.evaluate(() => window.feedbackChoiceAttempts), 0);
        assert.deepEqual(pageErrors, []);
        const expected = {wrapped: true, insideDialog: true};
        assert.deepEqual({forward, backward}, {forward: expected, backward: expected});
      } finally { await context.close(); }
    });
  }
});
