// Exercise the installed Pinkie board with synthetic running sessions, no real Gateway.
import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('Pinkie board: the overflow button reveals cached running sessions and folds them again', {timeout: 240_000}, async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const installed = installRealControlUi();
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  t.after(async () => { await server.close(); installed.cleanup(); });
  for (const theme of ['day', 'night']) for (const width of [390, 820]) await t.test(theme + ' ' + width, async st => {
    // Mount at the actual test viewport so the responsive shell boots in drawer mode.
    const narrow = {newContext: options => browser.newContext({...options, viewport: {width, height: 900}})};
    const {context, page} = await openRealScenePage(narrow, server.origin, 'sidebar-expanded', theme, {
      initScript: () => {
        const sessions = Array.from({length: 16}, (_, i) => ({
          key: 'agent:main:overflow-' + i, sessionId: 'overflow-' + i, label: 'Overflow ' + i,
          agentId: 'main', status: 'running', hasActiveRun: true, activeRunIds: ['fake-' + i], updatedAt: Date.now() - i * 10000,
        }));
        // Independent init scripts need not run in registration order. Only the fake
        // Gateway sees these rows, regardless of when the scene seeds its own extras.
        Object.defineProperty(window, '__fakeExtraSessions', {get: () => sessions, set() {}, configurable: true});
      },
    });
    try {
      assert.equal(await page.locator('.pk-sb-pill[data-native]').count(),1,'native core owns this board');
      const menuSelector = 'button.topbar-nav-toggle';
      const entrySelector = 'aside.sidebar .pk-sb-pill';
      const menu = page.locator(menuSelector);
      // Establish the open state through the actual menu, rather than blindly toggling it.
      await menu.waitFor({state: 'visible'});
      await page.evaluate(() => document.querySelector('openclaw-app-shell')?.updateComplete);
      if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.press('Enter');
      await page.waitForFunction(({menuSelector, entrySelector}) => {
        const toggle = document.querySelector(menuSelector);
        const entry = document.querySelector(entrySelector);
        const rect = entry?.getBoundingClientRect();
        return toggle?.getAttribute('aria-expanded') === 'true'
          && Boolean(document.querySelector('.shell--nav-drawer-open'))
          && rect && rect.width > 0 && rect.height > 0
          && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
      }, {menuSelector, entrySelector});
      const entry = page.locator(entrySelector);
      await entry.click({timeout: 5000});
      const panel = page.locator('.pk-sb-panel');
      const rows = panel.locator('.pk-sb-list:not(.is-recent) > .pk-sb-row');
      const fold = panel.locator('[data-sb-fold]');
      await fold.waitFor();
      assert.equal(await rows.count(), 12);
      assert.equal((await fold.textContent()).trim(), '还有 4 个在跑');
      await fold.press('Enter');
      assert.equal(await rows.count(), 16, 'all four previously folded rows must actually render');
      assert.deepEqual(new Set(await rows.evaluateAll(items => items.map(el => el.dataset.sbKey))),
        new Set(Array.from({length: 16}, (_, i) => 'agent:main:overflow-' + i)));
      assert.equal(await fold.getAttribute('aria-expanded'), 'true');
      assert.equal(await fold.evaluate(el => el === document.activeElement), true);
      await page.keyboard.press('Space');
      assert.equal(await rows.count(), 12);
      assert.equal(await fold.getAttribute('aria-expanded'), 'false');
      await page.keyboard.press('Escape');
      assert.equal(await panel.isVisible(), false);
      // Wait for Core to commit the drawer state, then for its queued focus return.
      await page.evaluate(() => document.querySelector('openclaw-app-shell')?.updateComplete);
      const returnSelector = (await menu.getAttribute('aria-expanded')) === 'false' ? menuSelector : entrySelector;
      await page.waitForFunction(selector => {
        const target = document.querySelector(selector);
        return target && target === document.activeElement && target.getClientRects().length > 0 && !target.closest('[inert]');
      }, returnSelector, {timeout: 5000});
    } finally { await context.close(); }
  });
});
