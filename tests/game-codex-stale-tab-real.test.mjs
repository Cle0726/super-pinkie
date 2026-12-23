import assert from 'node:assert/strict';
import test from 'node:test';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';

test('图鉴只显示当前页签的最新结果，迟回的错题怪列表不会改写其他页签或同页的新版', async t => {
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch({headless: true});
  t.after(() => browser.close());
  for (const theme of ['day', 'night']) for (const width of [390, 820]) await t.test(`${width}px · ${theme}`, async () => {
    const context = await browser.newContext({viewport: {width, height: 900}});
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.route('**/*', route => route.abort());
      await page.route('http://game-fixture.test/', route => route.fulfill({contentType: 'text/html', body: '<!doctype html>'}));
      await page.goto('http://game-fixture.test/');
      // The bundled native game module registers and renders the view; the desk and backend are isolated.
      const night = theme === 'night';
      await page.setContent(`<!doctype html><html data-theme-mode="${night ? 'dark' : 'light'}"
        data-laolao-mode="learning"${night ? ' data-pinkie-night' : ''}><body>
        <main id="pinkie-study-desk" data-theme="${theme}"><section class="view"></section></main>
      </body></html>`);

      await page.evaluate(() => {
        // Keep the synthetic desk host via the native coexistence guard.
        // This inert marker is not a script request; the game views boot natively.
        const hostMarker = document.createElement('script');
        hostMarker.type = 'application/json';
        hostMarker.setAttribute('src', '/laolao-study-desk.js');
        document.head.append(hostMarker);
        const views = new Map();
        const fixture = window.__codexReads = {pending: [], unexpected: []};
        window.__pinkieStudyDesk = {registerView: (id, view) => views.set(id, view)};
        fixture.ready = () => views.has('gamecodex');
        fixture.mount = () => views.get('gamecodex').mount(document.querySelector('.view'), {});
        window.__pinkieGame = {
          cache: {itemNames: {}},
          art: () => '',
          manifest: async () => ({}),
          forms: async () => [{id: 'fixture-form', name: '合成形态', owned: true, rarity: 'N'}],
          iconArt: () => '',
          state: async () => ({}),
          refresh: async () => ({items: {owned: []}}),
          async call(method, params) {
            if (method === 'monsters.list') return new Promise(resolve => fixture.pending.push({resolve, filter: params.filter}));
            if (method === 'shop.catalog') return {shelves: {}};
            fixture.unexpected.push(method);
            throw new Error('图鉴夹具不允许这个操作：' + method);
          },
        };
      });
      await bootControlUi(page, () => window.__pinkieGameShop && window.__codexReads.ready());
      // Native mount awaits the same deliberately pending reads. Let the test
      // resolve them through the existing fixture rather than blocking evaluation.
      await page.evaluate(() => {
        const f = window.__codexReads;
        f.mountPromise = Promise.resolve(f.mount()).catch(error => { f.mountError = String(error); });
      });
      const codex = page.locator('.pks-codex');
      const items = codex.getByRole('button', {name: '收藏品', exact: true});
      const monsters = codex.getByRole('button', {name: '错题怪', exact: true});
      const forms = codex.getByRole('button', {name: '形态', exact: true});
      const itemsGrid = codex.locator('.pks-dex.is-items');
      const caught = codex.locator('.pks-dex__card[data-state="caught"] b');
      const choose = async (button) => {
        await button.focus();
        await page.keyboard.press('Enter');
        assert.equal(await button.getAttribute('aria-selected'), 'true');
      };
      const waitReads = count => page.waitForFunction(count => window.__codexReads.pending.length === count, count);
      const finish = (offset, species) => page.evaluate(async ({offset, species}) => {
        for (const {resolve, filter} of window.__codexReads.pending.slice(offset, offset + 2)) {
          resolve({monsters: filter === 'captured' ? [{species}] : []});
        }
        // Promise handlers and DOM paint must have had a chance to run before we assert.
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, {offset, species});

      await waitReads(2);
      await choose(items);
      await itemsGrid.waitFor();
      await finish(0, 'echo-bat');
      assert.equal(await itemsGrid.isVisible(), true, '收藏品不能被更早的错题怪请求换掉');
      assert.ok(await items.evaluate(el => el === document.activeElement));

      await choose(monsters);
      await waitReads(4);
      await choose(forms);
      await codex.locator('.pks-dex.is-forms').waitFor();
      await choose(monsters);
      await waitReads(6);
      await finish(4, 'paper-fox');
      await caught.filter({hasText: /^纸狐$/}).waitFor();
      await finish(2, 'echo-bat');
      assert.deepEqual(await caught.allTextContents(), ['纸狐'], '回到同一页签，旧请求仍不能盖掉新请求');
      assert.ok(await monsters.evaluate(el => el === document.activeElement));
      await page.evaluate(() => window.__codexReads.mountPromise);
      assert.equal(await page.evaluate(() => window.__codexReads.mountError), undefined);
      assert.deepEqual(await page.evaluate(() => window.__codexReads.unexpected), []);
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
});
