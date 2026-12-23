import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

const initScript = () => {
  let seed = window.__fakeSeedHistory;
  const message = {
    role: 'assistant', stopReason: 'stop', timestamp: Date.now() - 1000,
    content: [{type: 'text', text: '合成选区：重复选择此文本，不执行任何操作。'}],
  };
  Object.defineProperty(window, '__fakeSeedHistory', {
    configurable: true, get: () => [...(seed || []), message], set: value => { seed = value; },
  });
};

test('820px real chat: Escape hides the current selection actions; a fresh same-range selection shows them', {timeout: 120_000}, async t => {
  const ui = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, repoRoot: REPO_ROOT, runDir: ui.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day', {initScript, deviceScaleFactor: 1.25});
  t.after(() => context.close());
  page.setDefaultTimeout(7000);
  await page.setViewportSize({width: 820, height: 480});

  const content = page.locator('.chat-thread .chat-text').filter({hasText: '合成选区：重复选择此文本'}).first();
  const toolbar = page.getByRole('toolbar', {name: '选中文字的操作'});
  await content.scrollIntoViewIfNeeded();
  const settle = () => page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }));
  async function select(end) {
    await content.evaluate((container, offset) => {
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.textContent.startsWith('合成选区：')) continue;
        // Change only the native selection; do not click any action or contact a model.
        window.getSelection().setBaseAndExtent(node, 0, node, offset);
        return;
      }
      throw new Error('synthetic selection node missing');
    }, end);
    await settle();
  }
  const selectedText = () => page.evaluate(() => window.getSelection().toString());

  await select(4);
  await toolbar.waitFor();
  assert.equal(await toolbar.getByRole('button', {name: '问碧琪'}).count(), 1);
  t.diagnostic(JSON.stringify(await page.evaluate(() => ({ legacy: !!window.__pinkieSelectionActions, nativeActions: window.Pinkie?.selectionActions?.getActions().map(action => action.order), toolbar: [...document.querySelectorAll('.pinkie-selection-actions button')].map(b => b.textContent) }))));
  await page.keyboard.press('Escape');
  await toolbar.waitFor({state: 'hidden'});
  const afterEscape = await selectedText();
  await page.setViewportSize({width: 820, height: 490});
  await settle();
  const shownOnResize = await toolbar.isVisible();

  await select(0);
  const collapsed = await selectedText();
  const shownWhenEmpty = await toolbar.isVisible();
  await select(4);
  const shownAfterReselect = await toolbar.isVisible();
  const sameText = await selectedText();

  await select(5);
  await toolbar.waitFor();
  const result = {afterEscape, shownOnResize, collapsed, shownWhenEmpty, shownAfterReselect, sameText};
  t.diagnostic(JSON.stringify(result));
  assert.deepEqual(result, {
    afterEscape: '合成选区', shownOnResize: false, collapsed: '',
    shownWhenEmpty: false, shownAfterReselect: true, sameText: '合成选区',
  });
  await page.evaluate(() => {
    const sidebar = window.__laolaoSidebar;
    const request = sidebar.gwRequest;
    const calls = [];
    window.selectionAskSyntheticCalls = calls;
    const intercept = (method, params, ...args) => {
      if (method === 'pinkie.companion.ask' && params.kind === 'explain') {
        calls.push({method, kind: params.kind, text: params.text});
        return Promise.resolve({text: '合成解释，仅测试'});
      }
      return request.call(sidebar, method, params, ...args);
    };
    sidebar.gwRequest = intercept;
    if (sidebar.gwRequest !== intercept) throw new Error('fake gateway hook not installed');
  });
  await toolbar.getByRole('button', {name: '问碧琪'}).click();
  await page.waitForFunction(() => window.selectionAskSyntheticCalls.length === 1);
  assert.deepEqual(await page.evaluate(() => window.selectionAskSyntheticCalls), [
    {method: 'pinkie.companion.ask', kind: 'explain', text: '合成选区：'},
  ]);
  await page.getByText('合成解释，仅测试', {exact: true}).waitFor();
  assert.deepEqual(pageErrors, []);
});
