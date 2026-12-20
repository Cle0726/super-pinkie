import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const injection = name => fileURLToPath(new URL(`../ui/injections/laolao-${name}`, import.meta.url));
const url = 'http://motion.test/settings/general';

test('常用设置重复选中当前动效选项不重复通知', async t => {
  const browser = await playwright().chromium.launch({headless: true});
  t.after(() => browser.close());
  for (const width of [390, 820]) {
    await t.test(`${width}px 常用设置`, async () => {
      const context = await browser.newContext({
        viewport: {width, height: 760}, reducedMotion: 'no-preference', serviceWorkers: 'block',
      });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(String(error)));
        await page.route('**/*', route => route.request().url() === url
          ? route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!doctype html>
            <header class="content-header"></header>
            <div class="config-view-toggle"><button role="tab" aria-selected="true">Simple</button><button role="tab" aria-selected="false">Advanced</button></div>
            <div class="pinkie-crew"><div class="pinkie-crew__one pinkie-crew__one--running"><i class="pinkie-crew__arc"></i></div></div>`})
          : route.abort());
        await page.goto(url);
        await page.addStyleTag({path: injection('settings-user.css')});
        await page.addStyleTag({path: injection('crew.css')});
        await page.addScriptTag({path: injection('dom-watch.js')});
        await page.evaluate(() => {
          window.motionProbe = {notifications: [], media: []};
          window.addEventListener('pinkie:motion-change', event => window.motionProbe.notifications.push(event.detail.reduce));
        });
        await page.addScriptTag({path: injection('motion-preference.js')});
        await page.evaluate(() => {
          const media = matchMedia('(prefers-reduced-motion: reduce)');
          media.addEventListener('change', event => window.motionProbe.media.push(event.matches));
        });
        await page.addScriptTag({path: injection('settings-user.js')});
        const settings = page.locator('#laolao-user-settings');
        const full = settings.getByRole('button', {name: '完整特效', exact: true});
        const reduce = settings.getByRole('button', {name: '减少动效', exact: true});
        const animation = () => page.locator('.pinkie-crew__arc').evaluate(node => getComputedStyle(node).animationName);
        const originalAnimation = await animation();
        assert.notEqual(originalAnimation, 'none');
        assert.equal(await full.getAttribute('aria-pressed'), 'true');
        await full.click();
        await reduce.click();
        assert.equal(await reduce.getAttribute('aria-pressed'), 'true');
        assert.equal(await animation(), 'none');
        await reduce.click();
        await full.click();
        assert.equal(await full.getAttribute('aria-pressed'), 'true');
        assert.equal(await animation(), originalAnimation);
        await full.click();
        assert.deepEqual(await page.evaluate(() => window.motionProbe), {
          notifications: [true, false],
          media: [true, false],
        });
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
});
