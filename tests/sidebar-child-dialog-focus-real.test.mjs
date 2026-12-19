// Real sidebar, with the stock modal and isolated synthetic sessions. Never submit the form.
import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('cancelling a child-session dialog keeps the sidebar open and returns focus to its row menu', async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir});
  browser = await launchRealBrowser();
  for (const [width, theme] of [[390, 'day'], [820, 'night']]) {
    await t.test(`${width}px ${theme}`, async () => {
      const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme);
      try {
        page.setDefaultTimeout(8_000);
        await page.setViewportSize({width, height: 900});
        const drawer = page.locator('.shell.shell--nav-drawer-open');
        if (!(await drawer.count())) await page.locator('button.topbar-nav-toggle').click();
        await drawer.waitFor();
        const row = page.locator('aside.sidebar #laolao-session-manager .session-row-host')
          .filter({has: page.locator('button[aria-label^="管理会话："]')}).first();
        const opener = row.getByRole('button', {name: /^管理会话：/});
        for (const dismiss of ['Escape', 'button']) {
          await row.getByRole('link').first().focus();
          await opener.focus();
          await page.keyboard.press('Enter');
          const action = page.getByRole('button', {name: '开子会话…', exact: true});
          await action.focus();
          await page.keyboard.press('Enter');
          const dialog = page.getByRole('dialog', {name: '开子会话', exact: true});
          assert.equal(await dialog.getByRole('textbox', {name: '要子会话做什么'}).evaluate(el => el === document.activeElement), true);
          if (dismiss === 'Escape') await page.keyboard.press('Escape');
          else await dialog.getByRole('button', {name: '取消开子会话'}).click();
          await dialog.waitFor({state: 'detached'});
          assert.equal(await drawer.count(), 1, dismiss + ' must not dismiss the underlying navigation drawer');
          assert.equal(await opener.evaluate(el => el === document.activeElement), true, dismiss + ' must restore the row opener');
        }
        assert.deepEqual([...pageErrors], []);
      } finally { await context.close(); }
    });
  }
});
