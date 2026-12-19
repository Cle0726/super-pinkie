import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

function fixture() {
  const now = Date.now();
  window.__fakeSeedHistory = [
    {role: 'user', content: [{type: 'text', text: '刚才提到了哪两份材料？'}], timestamp: now - 120_000},
    {role: 'assistant', content: [{type: 'text', text: '课前材料路径是 `/Users/pinkie-fixture/class/before.txt`。\n\n课后材料路径是 `/Users/pinkie-fixture/class/after.txt`。'}],
      stopReason: 'stop', timestamp: now - 60_000},
  ];
  // Do not open a real document. Hold the synthetic native check replies until released by the test.
  const requests = window.__materialCheckFixture = [];
  window.webkit = {messageHandlers: {laolaoMaterialPreview: {postMessage: request => requests.push(request)}}};
}

test('material actions belong to the latest click, not the last path check to resolve', {timeout: 120_000}, async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) await t.test(width + ' ' + theme, async () => {
    const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme, {initScript: fixture});
    try {
      await page.setViewportSize({width, height: 840});
      const targets = ['before', 'after'].map(file => page.locator('code').getByText('/Users/pinkie-fixture/class/' + file + '.txt', {exact: true}));
      const menu = page.locator('.laolao-material-menu[role="menu"]');
      const error = page.locator('.laolao-material-menu--error');
      const waitForChecks = count => page.waitForFunction(n => window.__materialCheckFixture.length === n, count);
      const reply = (index, ok = true) => page.evaluate(async ({index, ok}) => {
        const {requestId} = window.__materialCheckFixture[index];
        window.__laolaoMaterialPreviewResult({requestId, ok, message: ok ? undefined : '过期检查错误'});
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      }, {index, ok});

      await targets[0].click();
      await targets[1].click();
      await waitForChecks(2);
      await reply(1);
      await menu.waitFor();
      const latestMenu = await menu.elementHandle();
      await reply(0);
      assert.equal(await latestMenu.evaluate(el => el.isConnected), true, 'the slow first check must not replace the later file’s menu');
      await latestMenu.dispose();

      await page.keyboard.press('Escape');
      await menu.waitFor({state: 'hidden'});
      await targets[0].click();
      await targets[1].click();
      await waitForChecks(4);
      await reply(3);
      await menu.waitFor();
      await reply(2, false);
      assert.equal(await error.count(), 0, 'a superseded check failure must not report an error');

      await page.keyboard.press('Escape');
      await targets[0].click();
      await waitForChecks(5);
      await page.keyboard.press('Escape');
      await reply(4);
      assert.equal(await menu.count(), 0, 'Escape also cancels a pending menu');
      await targets[1].click();
      await waitForChecks(6);
      await page.locator('.agent-chat__input').click();
      await reply(5);
      assert.equal(await menu.count(), 0, 'clicking away cancels a pending menu');
      assert.deepEqual(await page.evaluate(() => window.__materialCheckFixture.map(({action, path}) => [action, path])),
        ['before', 'after', 'before', 'after', 'before', 'after'].map(file => ['check', '/Users/pinkie-fixture/class/' + file + '.txt']));
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
});
