import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

// Exercise the installed drawer. Only list replies are held, so the order is deterministic
// without sleeping, contacting a model, saving a memory, or replacing any DOM handlers.
async function holdLists(page) {
  await page.waitForFunction(() => document.querySelector('openclaw-app-sidebar')?.gatewayClient?.request && document.querySelector('.laolao-memory-entry'));
  await page.evaluate(() => {
    const client = document.querySelector('openclaw-app-sidebar').gatewayClient, original = client.request;
    window.testMemoryLists = [];
    client.request = (method, ...args) => method === 'pinkie.memory.list'
      ? new Promise((resolve, reject) => window.testMemoryLists.push({query: args[0].query, resolve, reject}))
      : original.call(client, method, ...args);
  });
}

async function settleList(page, query, text, fail = false) {
  await page.waitForFunction(q => window.testMemoryLists.some(i => i.query === q && !i.done), query);
  await page.evaluate(async ({query, text, fail}) => {
    const item = window.testMemoryLists.find(i => i.query === query && !i.done);
    item.done = true;
    if (fail) item.reject(new Error(text));
    else item.resolve({records: [{id: text, kind: 'fact', text}]});
    await Promise.resolve();
  }, {query, text, fail});
}

async function openDrawer(page) {
  const sidebar = page.locator('aside.sidebar');
  if ((await sidebar.boundingBox())?.x < -1) {
    // The native hamburger can stay English while the zh-CN bundle is loading.
    await page.locator('button.topbar-nav-toggle').click();
    await page.waitForFunction(() => document.querySelector('aside.sidebar')?.getBoundingClientRect().left >= 0);
  }
  await page.getByRole('button', {name: '更多工具', exact: true}).click();
  await page.getByRole('menuitem', {name: '长期记忆', exact: true}).click();
}

test('长期记忆：旧查询结果、错误与上次打开的请求不覆盖当前列表', async t => {
  const installed = installRealControlUi(); let server, browser;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + ' ' + theme, async () => {
      const {page, context} = await openRealScenePage(browser, server.origin, 'home-project', theme);
      try {
        await assertRealPageLoaded(page);
        await holdLists(page);
        await page.setViewportSize({width, height: 850});
        await openDrawer(page);
        await settleList(page, '', '初始列表');
        const search = page.getByRole('searchbox', {name: '搜索当前模式记忆'});
        const card = page.locator('.laolao-memory-card__text');
        const status = page.locator('.laolao-memory-status');
        const query = async value => {
          await search.fill(value);
          await page.waitForFunction(v => window.testMemoryLists.some(i => i.query === v && !i.done), value);
        };
        await query('慢查询'); await query('会失败'); await query('最新');
        await settleList(page, '最新', '最新记录');
        await settleList(page, '慢查询', '过时记录');
        assert.deepEqual(await card.allTextContents(), ['最新记录'], '晚成功不覆盖最新列表');
        await settleList(page, '会失败', '旧错误', true);
        assert.deepEqual(await card.allTextContents(), ['最新记录'], '晚失败不清空列表');
        assert.equal(await status.getAttribute('data-error'), '0');
        await query('上一次');
        await page.locator('.laolao-memory-close').click();
        await openDrawer(page);
        await settleList(page, '', '新抽屉');
        await settleList(page, '上一次', '已关闭抽屉');
        assert.deepEqual(await card.allTextContents(), ['新抽屉']);
        await query('当前失败');
        await settleList(page, '当前失败', '当前错误', true);
        assert.equal(await status.textContent(), '当前错误');
        assert.equal(await status.getAttribute('data-error'), '1');
      } finally { await context.close(); }
    });
  }
});
