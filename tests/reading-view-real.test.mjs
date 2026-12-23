import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('分屏只有副窗进入阅读模式，主窗保留输入框和草稿', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const {context, page} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day');
  try {
    await page.setViewportSize({width: 1620, height: 940});
    const panes = page.locator('openclaw-chat-pane');
    const draft = page.locator('.agent-chat__input textarea:visible');
    await draft.fill('未完成的草稿');
    assert.equal(await panes.first().evaluate(pane => pane.state.chatMessage), '未完成的草稿');
    await panes.first().evaluate(pane => {
      pane.onOpenSplitView();
    });
    await page.waitForFunction(() => document.querySelectorAll('openclaw-chat-pane').length === 2 &&
      document.querySelector('openclaw-chat-pane[data-pinkie-reading-view] .agent-chat__composer-shell'),
      null, {timeout: 5000});
    const result = await panes.evaluateAll(items => items.map(pane => ({
      reading: window.__pinkieReadingViews.isReading(pane),
      visible: getComputedStyle(pane.querySelector('.agent-chat__composer-shell')).display !== 'none',
    })));
    assert.deepEqual(result, [{reading: false, visible: true}, {reading: true, visible: false}]);
    assert.equal(await panes.first().evaluate(pane => pane.state.chatMessage), '未完成的草稿');
    assert.equal(await draft.inputValue(), '未完成的草稿');
    await draft.fill('分屏后修改的草稿');
    await panes.first().evaluate(pane => pane.onClosePane(pane.paneId));
    await page.waitForFunction(() => document.querySelectorAll('openclaw-chat-pane').length === 1);
    assert.equal(await draft.inputValue(), '分屏后修改的草稿');
  } finally {
    await context.close();
  }
});
