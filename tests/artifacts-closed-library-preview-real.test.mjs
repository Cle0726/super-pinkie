import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('关闭作品库使尚未返回的卡片预览失效', {timeout: 120_000}, async t => {
  const installed = installRealControlUi();
  let server, browser;
  try {
    server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
    assert.notEqual(server.port, 18789);
    browser = await launchRealBrowser();
    for (const [width, theme, deviceScaleFactor] of [[1280, 'day', 1], [820, 'night', 1.5]]) {
      await t.test(width + ' ' + theme, async () => {
        const isolated = {
          async newContext(options) {
            const context = await browser.newContext({...options, viewport: {width, height: 760}});
            await context.route('**/*', route => {
              const url = new URL(route.request().url());
              if (url.origin !== server.origin) return route.abort();
              if (width < 1000 && url.pathname === '/chat' && !url.searchParams.has('laolao-dock')) {
                url.searchParams.set('laolao-dock', '1');
                return route.fulfill({status: 302, headers: {location: url.href}});
              }
              return route.continue();
            });
            await context.routeWebSocket('**/*', socket => socket.close());
            return context;
          },
        };
        const {context, page, pageErrors} = await openRealScenePage(
          isolated, server.origin, width < 1000 ? 'sidebar-expanded' : 'home-project', theme, {deviceScaleFactor},
        );
        try {
          page.setDefaultTimeout(12_000);
          await assertRealPageLoaded(page);
          await page.evaluate(() => {
            const item = {
              id: 'synthetic', kind: 'doc', title: '合成作品', path: '/fixture/synthetic.txt', mode: 'project',
              sessionKey: '', exists: true, total: 1, size: 20, versions: [{v: 1, snapshot: true, size: 20}],
            };
            const pending = [], toasts = [], calls = [];
            const sidebar = window.__laolaoSidebar, original = sidebar.gwRequest.bind(sidebar);
            sidebar.gwRequest = (method, params, ...args) => {
              if (!method.startsWith('pinkie.artifacts.')) return original(method, params, ...args);
              calls.push(method);
              if (method === 'pinkie.artifacts.list') return Promise.resolve({ok: true, items: [item]});
              if (method === 'pinkie.artifacts.get') return new Promise((resolve, reject) => pending.push({resolve, reject}));
              if (method === 'pinkie.artifacts.read') return Promise.resolve({ok: true, mime: 'text/plain', encoding: 'utf8', data: '合成正文'});
              throw new Error('未授权的作品调用');
            };
            window.__laolaoToast = message => toasts.push(message);
            window.closedLibraryFixture = {
              count: () => pending.length,
              settle(index, error) {
                const request = pending[index];
                if (error) request.reject(new Error('迟到错误'));
                else request.resolve({ok: true, item});
              },
              observed: () => ({toasts: [...toasts], reads: calls.filter(method => method === 'pinkie.artifacts.read').length}),
            };
          });

          const entry = page.getByRole('button', {name: '打开作品库', exact: true});
          const toggle = page.locator('button.topbar-nav-toggle');
          const library = page.getByRole('dialog', {name: '作品库', exact: true});
          const viewer = page.getByRole('dialog', {name: '合成作品 预览', exact: true});
          const openCard = async index => {
            if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
            await entry.click();
            await library.locator('[data-artifact-id="synthetic"]').click();
            await page.waitForFunction(count => window.closedLibraryFixture.count() === count, index + 1);
          };
          const closeLibrary = async () => {
            await library.getByRole('button', {name: '关闭作品库', exact: true}).click();
            await library.waitFor({state: 'detached'});
          };
          const settle = async (index, error = false) => {
            await page.evaluate(([i, reject]) => window.closedLibraryFixture.settle(i, reject), [index, error]);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          };
          const observed = () => page.evaluate(() => window.closedLibraryFixture.observed());

          await openCard(0);
          await closeLibrary();
          await settle(0);
          const lateViewer = await viewer.count();
          const lateReads = (await observed()).reads;
          if (lateViewer) await viewer.getByRole('button', {name: '关闭预览'}).click();

          await openCard(1);
          await closeLibrary();
          await settle(1, true);
          const lateToasts = (await observed()).toasts;

          await openCard(2);
          await settle(2);
          await viewer.locator('pre').getByText('合成正文', {exact: true}).waitFor();
          await viewer.getByRole('button', {name: '关闭预览'}).click();
          await closeLibrary();
          assert.deepEqual(pageErrors, []);
          assert.deepEqual({lateViewer, lateReads, lateToasts}, {lateViewer: 0, lateReads: 0, lateToasts: []});
        } finally { await context.close(); }
      });
    }
  } finally {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  }
});
