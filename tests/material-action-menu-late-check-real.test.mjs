import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';

const injection = name => fileURLToPath(new URL(`../ui/injections/${name}`, import.meta.url));

function fixture() {
  // Do not open a real document. Hold the synthetic native check replies until released by the test.
  const requests = window.__materialCheckFixture = [];
  window.webkit = {messageHandlers: {laolaoMaterialPreview: {postMessage: request => requests.push(request)}}};
}

test('material actions belong to the latest click, not the last path check to resolve', {timeout: 120_000}, async t => {
  const css = await controlStyles('.laolao-material-menu');
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  for (const width of [390, 820]) for (const theme of ['day', 'night']) await t.test(width + ' ' + theme, async () => {
    const context = await browser.newContext({viewport: {width, height: 840}, colorScheme: theme === 'night' ? 'dark' : 'light'});
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      const url = 'https://material-preview-fixture.invalid/';
      await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
        ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
        : route.abort());
      await page.goto(url);
      await page.setContent(`<!doctype html><html data-theme-mode="${theme === 'night' ? 'dark' : 'light'}"><body>
        <article class="markdown">
          <p>课前材料路径是 <code>/Users/pinkie-fixture/class/before.txt</code>。</p>
          <p>课后材料路径是 <code>/Users/pinkie-fixture/class/after.txt</code>。</p>
        </article>
        <textarea class="agent-chat__input" aria-label="聊天输入"></textarea>
      </body></html>`);
      await page.evaluate(fixture);
      // Preserve the focused fixture: take the actual menu rules from shipped CSSOM.
      const menuCss = await page.evaluate(css => {
        const sheet = new CSSStyleSheet(); sheet.replaceSync(css);
        const take = rules => [...rules].flatMap(rule => {
          if (rule.selectorText?.includes('.laolao-material-menu')) return [rule.cssText];
          if (!rule.cssRules) return [];
          const nested = take(rule.cssRules);
          return nested.length ? [rule.cssText.slice(0, rule.cssText.indexOf('{')) + '{' + nested.join('\n') + '}'] : [];
        });
        return take(sheet.cssRules).join('\n');
      }, css);
      assert.ok(menuCss.includes('laolao-material-menu--error'));
      await page.addStyleTag({content: menuCss});
      await page.addScriptTag({path: injection('laolao-material-preview.js')});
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
