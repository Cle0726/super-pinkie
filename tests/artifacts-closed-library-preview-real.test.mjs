import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

test('关闭作品库使尚未返回的卡片预览失效', {timeout: 120_000}, async t => {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(() => browser.close());
  for (const [width, theme, deviceScaleFactor, keyboard, direct] of [[1280, 'day', 1, false], [820, 'night', 1.5, false], [1280, 'day', 1, true], [820, 'night', 1.5, true], [1280, 'day', 1, false, true], [820, 'night', 1.5, false, true]]) {
    await t.test(width + ' ' + theme + (direct ? ' native library, direct API activation' : keyboard ? ' native library, keyboard activation' : ' native library, pointer activation'), async () => {
      const context = await browser.newContext({viewport: {width, height: 760}, deviceScaleFactor,
        colorScheme: theme === 'night' ? 'dark' : 'light', serviceWorkers: 'block'});
      try {
        const url = 'http://127.0.0.1:30201/?session=agent%3Aproject%3Aartifacts';
        const page = await context.newPage();
        await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
          ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
          : route.abort());
        await page.route(new URL(url).origin + '/laolao-vendor-codicons/**', route => {
          const name = new URL(route.request().url()).pathname.split('/').pop();
          if (!['codicon.css', 'codicon.ttf'].includes(name)) return route.abort();
          return route.fulfill({path: 'ui/injections/laolao-vendor-codicons/' + name});
        });
        await page.goto(url);
        await page.setContent(`<!doctype html><html data-laolao-mode="project" data-theme-mode="${theme === 'night' ? 'dark' : 'light'}"><body>
          <button type="button" class="topbar-nav-toggle" aria-expanded="false" ${width >= 1000 ? 'hidden' : ''}>导航</button>
          <nav ${width < 1000 ? 'hidden' : ''}><button type="button" aria-label="打开作品库">作品库</button></nav>
        </body></html>`);
        assert.notEqual(new URL(page.url()).port, '18789');
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        page.setDefaultTimeout(12_000);
        await page.evaluate(() => {
          const item = {
            id: 'synthetic', kind: 'doc', title: '合成作品', path: '/fixture/synthetic.txt', mode: 'project',
            sessionKey: '', exists: true, total: 1, size: 20, versions: [{v: 1, snapshot: true, size: 20}],
          };
          const pending = [], toasts = [], calls = [];
          const sidebar = window.__laolaoSidebar = {};
          sidebar.gwRequest = async method => {
            calls.push(method);
            if (method === 'pinkie.artifacts.list') return Promise.resolve({ok: true, items: [item]});
            if (method === 'pinkie.artifacts.get') return new Promise((resolve, reject) => pending.push({resolve, reject}));
            if (method === 'pinkie.artifacts.read') return Promise.resolve({ok: true, mime: 'text/plain', encoding: 'utf8', data: '合成正文'});
            throw new Error('未授权的作品调用：' + method);
          };
          window.__laolaoToast = message => toasts.push(message);
          window.closedLibraryFixture = {
            count: () => pending.length,
            settle(index, error) {
              const request = pending[index];
              if (error) request.reject(new Error('迟到错误'));
              else request.resolve({ok: true, item: index === 3 ? {...item, path: '/fixture/synthetic.unsupported'} : item});
            },
            observed: () => ({toasts: [...toasts], reads: calls.filter(method => method === 'pinkie.artifacts.read').length}),
          };
        });

        // The native owner now handles pointer, keyboard and direct API entry;
        // the retired mixed-owner cases become independent direct API cases.
        await bootControlUi(page, () => typeof window.Pinkie?.outputPreview?.canOpen === 'function' && typeof window.PinkieArtifacts?.open === 'function', {inlineStyles: true});
        await page.evaluate(() => {
          const toggle = document.querySelector('.topbar-nav-toggle');
          const nav = document.querySelector('nav');
          toggle.onclick = () => { nav.hidden = false; toggle.setAttribute('aria-expanded', 'true'); };
          nav.querySelector('button').onclick = () => window.PinkieArtifacts.open();
        });
        const entry = page.getByRole('button', {name: '打开作品库', exact: true});
        const toggle = page.locator('button.topbar-nav-toggle');
        const library = page.getByRole('dialog', {name: '作品库', exact: true});
        const viewer = page.getByRole('dialog', {name: '合成作品 预览', exact: true});
        const openCard = async index => {
          if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
          if (direct) {
            await page.evaluate(() => window.PinkieArtifacts.open());
            await library.locator('[data-artifact-id="synthetic"]').click();
          } else if (keyboard) {
            await entry.focus(); await page.keyboard.press('Enter');
            // Opening moves focus to the search box on a 0 ms timer. Wait for it to
            // land, or it can take focus back from the card before Enter arrives.
            await page.waitForFunction(() => document.activeElement?.classList.contains('pinkie-art-search'));
            await library.locator('[data-artifact-id="synthetic"]').press('Enter');
          } else {
            await entry.click();
            await library.locator('[data-artifact-id="synthetic"]').click();
          }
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
        assert.equal(await viewer.getByRole('button', {name: '打开', exact: true}).count(), 1, 'canOpen allows the supported text preview');
        await viewer.getByRole('button', {name: '关闭预览'}).click();
        await closeLibrary();
        await openCard(3);
        await settle(3);
        await viewer.waitFor();
        assert.equal(await viewer.getByRole('button', {name: '打开', exact: true}).count(), 0, 'canOpen hides the unsupported action');
        await viewer.getByRole('button', {name: '关闭预览'}).click();
        await closeLibrary();
        assert.deepEqual(pageErrors, []);
        assert.deepEqual({lateViewer, lateReads, lateToasts}, {lateViewer: 0, lateReads: 0, lateToasts: []});
      } finally { await context.close(); }
    });
  }
});
