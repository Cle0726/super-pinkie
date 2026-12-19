import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('书架：Esc 只取消当前书的删除确认，保留与 Esc 都回到该书的入口', async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + 'px ' + theme, async () => {
      const {context, page} = await openRealScenePage(browser, server.origin, 'study-desk', theme);
      try {
        await assertRealPageLoaded(page);
        await page.setViewportSize({width, height: 820});
        await page.evaluate(() => {
          const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest.bind(sidebar);
          window.libraryRemoveCalls = 0;
          sidebar.gwRequest = (method, ...args) => {
            if (method === 'pinkie.learning.library.list') return Promise.resolve({books: ['甲书', '乙书'].map((title, i) => ({id: String(i), title, type:'article', locations:1}))});
            if (method === 'pinkie.learning.library.remove') { window.libraryRemoveCalls++; throw Error('取消不应删除'); }
            return request(method, ...args);
          };
        });
        await page.getByRole('button', {name: '书架', exact: true}).click();
        const shelf = page.locator('.pinkie-library');
        const remove = shelf.getByRole('button', {name: '删除 乙书', exact:true});
        const keep = shelf.getByRole('button', {name:'保留', exact:true});
        await remove.click();
        const atKeep = () => keep.evaluate(el => el === document.activeElement);
        for (let i = 0; i < 3 && !await atKeep(); i++) await page.keyboard.press('Tab');
        assert.ok(await atKeep(), 'the non-destructive action is reachable by keyboard');
        await page.keyboard.down('Escape');
        await page.keyboard.down('Escape'); // repeated keydown must not leave the bookshelf
        await page.keyboard.up('Escape');
        assert.equal(await shelf.isVisible(), true, 'Esc must stay in the bookshelf');
        assert.equal(await keep.count(), 0, 'only the inline confirmation should disappear');
        assert.ok(await remove.evaluate(el => el === document.activeElement), 'focus returns to the matching book');
        await page.keyboard.press('Enter');
        assert.ok(await keep.evaluate(el => el === document.activeElement), 'default focus is the non-destructive choice');
        await page.keyboard.press('Enter');
        assert.equal(await keep.count(), 0);
        assert.ok(await remove.evaluate(el => el === document.activeElement));
        assert.equal(await shelf.locator('.pinkie-library__card').count(), 2);
        assert.equal(await page.evaluate(() => window.libraryRemoveCalls), 0);
        await page.keyboard.press('Escape'); // a fresh Escape still leaves the shelf
        await shelf.waitFor({state: 'hidden'});
      } finally { await context.close(); }
    });
  }
});
