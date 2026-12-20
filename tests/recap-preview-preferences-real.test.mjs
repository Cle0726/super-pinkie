import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('设置月度回顾按当前开关显示，不接纳旧预览回包', async t => {
  const installed = installRealControlUi();
  let browser, server;
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + 'px ' + theme, async () => {
      const {context, page} = await openRealScenePage(browser, server.origin, 'settings', theme);
      try {
        await assertRealPageLoaded(page);
        await page.setViewportSize({width, height: 820});
        await page.evaluate(() => {
          const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest.bind(sidebar);
          const now = new Date(), updatedAt = new Date(now.getFullYear(), now.getMonth() - 1, 15).getTime();
          const sessions = ['main:a', 'main:b', 'project:c', 'unrestricted:d', 'unrestricted:e', 'unrestricted:f']
            .map(id => ({key: `agent:${id}`, updatedAt}));
          window.recapTest = {count: 0, release: null};
          sidebar.gwRequest = (method, params, ...args) => {
            if (method === 'pinkie.recap.month') return Promise.resolve({});
            if (method === 'sessions.list' && params.limit === 1000) {
              if (++window.recapTest.count === 1) return new Promise(resolve => {
                window.recapTest.release = () => resolve({sessions});
              });
              return Promise.resolve({sessions});
            }
            return request(method, params, ...args);
          };
        });
        const group = page.getByRole('group', {name:'算上无限制模式'});
        const on = group.getByRole('button', {name:'开', exact:true});
        const off = group.getByRole('button', {name:'关', exact:true});
        const open = page.getByRole('button', {name:'看上个月', exact:true});
        const preview = page.locator('.laolao-recap-preview');
        await on.click();
        await open.click();
        await page.waitForFunction(() => typeof window.recapTest.release === 'function');
        await off.click();
        assert.equal(await off.getAttribute('aria-pressed'), 'true');
        await page.evaluate(() => window.recapTest.release());
        await preview.getByRole('region', {name:'月度回顾'}).waitFor({state:'visible', timeout:10000});
        assert.match(await preview.innerText(), /一起聊了 3 个会话/);
        assert.doesNotMatch(await preview.innerText(), /无限制/);
        await on.click();
        await preview.getByText(/一起聊了 6 个会话/).waitFor({state:'visible', timeout:10000});
        assert.match(await preview.innerText(), /无限制 3 个/);
      } finally { await context.close(); }
    });
  }
});
