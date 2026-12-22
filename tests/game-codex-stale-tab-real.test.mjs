import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('图鉴只显示当前页签的最新结果，迟回的错题怪列表不会改写其他页签或同页的新版', {timeout: 180_000}, async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const theme of ['day', 'night']) for (const width of [390, 820]) await t.test(`${width}px · ${theme}`, async () => {
    const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme);
    try {
      await assertRealPageLoaded(page);
      await page.setViewportSize({width, height: 900});
      await page.waitForFunction(() => window.__pinkieGameShop && window.__pinkieStudyDesk);
      await page.evaluate(() => {
        const game = window.__pinkieGame;
        const call = game.call.bind(game);
        const fixture = window.__codexReads = {pending: [], unexpected: []};
        game.call = async (method, ...args) => {
          if (method === 'monsters.list') return new Promise(resolve => fixture.pending.push({resolve, filter: args[0].filter}));
          if (method === 'shop.catalog') return {shelves: {}};
          if (method === 'state' || method === 'forms.list') return call(method, ...args);
          fixture.unexpected.push(method);
          throw new Error('图鉴夹具不允许这个操作：' + method);
        };
        const url = new URL(location.href);
        url.searchParams.set('session', 'agent:learning:dashboard:codex-fixture');
        history.replaceState(history.state, '', url);
        document.documentElement.dataset.laolaoMode = 'learning';
        window.dispatchEvent(new Event('laolao:modechange'));
      });
      await page.waitForSelector('#pinkie-study-desk', {state: 'attached'});
      await page.evaluate(() => {
        document.documentElement.setAttribute('data-pinkie-desk-preview', '');
        window.__pinkieStudyDesk.go('gamecodex');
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
      assert.deepEqual(await page.evaluate(() => window.__codexReads.unexpected), []);
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
});
