import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

test('设置月度回顾按当前开关显示，不接纳旧预览回包', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + 'px ' + theme, async () => {
      const context = await browser.newContext({serviceWorkers: 'block', viewport: {width, height: 820}, colorScheme: theme === 'night' ? 'dark' : 'light'});
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(7000);
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        const url = 'https://recap-fixture.invalid/';
        await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
          ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
          : route.abort());
        await page.clock.setFixedTime(new Date('2026-12-20T12:00:00Z'));
        await page.goto(url);
        await page.setContent(`<!doctype html><html data-theme-mode="${theme === 'night' ? 'dark' : 'light'}"><body>
          <main id="laolao-user-settings"><div class="pinkie-user-settings__scroll"></div></main>
        </body></html>`);
        await page.addStyleTag({path: fileURLToPath(new URL('../ui/injections/laolao-settings-user.css', import.meta.url))});
        await page.evaluate(() => {
          const sidebar = window.__laolaoSidebar = {};
          const now = new Date(), updatedAt = new Date(now.getFullYear(), now.getMonth() - 1, 15).getTime();
          const sessions = ['main:a', 'main:b', 'project:c', 'unrestricted:d', 'unrestricted:e', 'unrestricted:f']
            .map(id => ({key: `agent:${id}`, updatedAt}));
          window.recapTest = {count: 0, release: null};
          sidebar.gwRequest = (method, params, timeout) => {
            if (method === 'pinkie.recap.month') return Promise.resolve({});
            // Do not let the usage capsule's independent session request consume the fixture.
            if (method === 'sessions.list' && timeout !== 15000) return Promise.resolve({sessions: []});
            if (method === 'sessions.list' && params.limit === 1000 && timeout === 15000) {
              if (++window.recapTest.count === 1) return new Promise(resolve => {
                window.recapTest.release = () => resolve({sessions});
              });
              return Promise.resolve({sessions});
            }
            if (method === 'sessions.list' || method.startsWith('pinkie.recap.')) {
              throw new Error('Unexpected recap fixture RPC: ' + method);
            }
            // The rest of the real Control UI boots against an empty, disconnected account.
            return Promise.resolve({});
          };
        });
        await bootControlUi(page, () => !!document.querySelector('.laolao-recap-settings'));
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
        await page.evaluate(async () => {
          window.recapTest.release();
          // Let the old request finish rendering (if not fenced) before checking.
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        });
        await preview.getByRole('region', {name:'11 月回顾', exact:true}).waitFor({state:'visible', timeout:10000});
        assert.match(await preview.innerText(), /一起聊了 3 个会话/);
        assert.doesNotMatch(await preview.innerText(), /无限制/);
        await on.click();
        await preview.getByText(/一起聊了 6 个会话/).waitFor({state:'visible', timeout:10000});
        assert.match(await preview.innerText(), /无限制 3 个/);
        assert.deepEqual(pageErrors, []);
      } finally { await context.close(); }
    });
  }
});
