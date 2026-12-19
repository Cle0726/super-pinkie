import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
async function tabTo(page, target) {
  for (let i = 0; i < 48 && !await focused(target); i++) await page.keyboard.press('Tab');
  assert.ok(await focused(target), 'entry is reachable by keyboard');
}

function dock(browser, origin, width) {
  return {
    async newContext(options) {
      const context = await browser.newContext({...options, viewport: {width, height: 760}});
      await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/chat' && !url.searchParams.has('laolao-dock')) {
          url.searchParams.set('laolao-dock', '1');
          return route.fulfill({status: 302, headers: {location: url.href}});
        }
        return route.continue();
      });
      await context.routeWebSocket('**/*', socket => socket.close());
      return context;
    }
  };
}

test('empty works library: closing nested dialogs returns keyboard focus to each opener', {timeout: 180_000}, async (t) => {
  const installed = installRealControlUi();
  let server, browser;
  const failures = [];
  try {
    server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
    assert.notEqual(server.port, 18789);
    browser = await launchRealBrowser();
    for (const [dpr, width, theme] of [[1.25, 390, 'day'], [1.5, 390, 'night'], [2, 390, 'day'], [2, 820, 'night']]) {
      const {context, page, pageErrors} = await openRealScenePage(
        dock(browser, server.origin, width), server.origin, 'sidebar-expanded', theme, {deviceScaleFactor: dpr},
      );
      try {
        await assertRealPageLoaded(page);
        await page.evaluate(() => {
          const api = window.__laolaoSidebar;
          const real = api.gwRequest;
          api.gwRequest = function(method, ...args) {
            return method === 'pinkie.artifacts.list' ? Promise.resolve({ok: true, items: []}) : real.call(this, method, ...args);
          };
        });
        const entry = page.getByRole('button', {name: '打开作品库', exact: true});
        const toggle = page.locator('button.topbar-nav-toggle');
        const narrowDrawer = await toggle.isVisible();
        if (narrowDrawer) {
          await tabTo(page, toggle);
          await page.keyboard.press('Enter');
        }
        await entry.click();
        const library = page.getByRole('dialog', {name: '作品库'});
        await library.getByText(/^还没有作品/).waitFor();
        const search = library.getByRole('searchbox');
        await page.waitForFunction(() => document.activeElement?.matches('.pinkie-art-search'));
        assert.equal(await page.evaluate(() => devicePixelRatio), dpr);
        await page.keyboard.press(await page.evaluate(() => /Mac|iPhone|iPad/i.test(navigator.platform)) ? 'Meta+/' : 'Control+/');
        const sheet = page.getByRole('dialog', {name: '快捷键'});
        await sheet.waitFor();
        await page.keyboard.press('Escape');
        await sheet.waitFor({state: 'detached'});
        assert.equal(await focused(search), true, 'first Escape preserves the library and its focused search');
        if (narrowDrawer) assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'underlying drawer stays open');
        await page.keyboard.press('Escape');
        await library.waitFor({state: 'detached'});
        const state = await entry.evaluate(el => {
          const style = getComputedStyle(el);
          return {
            active: el === document.activeElement, ring: el.matches(':focus-visible'),
            outline: [style.outlineStyle, style.outlineWidth, style.outlineColor].join(' '),
            hasOutline: !['none', 'hidden'].includes(style.outlineStyle) && parseFloat(style.outlineWidth) > 0,
            shadow: style.boxShadow,
          };
        });
        t.diagnostic(JSON.stringify({width, theme, dpr, ...state}));
        if (!state.active || !state.ring || (!state.hasOutline && state.shadow === 'none')) failures.push({width, theme, dpr, ...state});
        // Once neither overlay owns Escape, the same key should reach the drawer.
        if (narrowDrawer) {
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => document.querySelector('button.topbar-nav-toggle')?.getAttribute('aria-expanded') === 'false');
          assert.ok(await focused(toggle));
        }
        assert.deepEqual(pageErrors, []);
      } finally { await context.close(); }
    }
    assert.deepEqual(failures, [], 'second Escape returns keyboard focus to the visible works-library opener');
  } finally {
    try { await browser?.close(); } finally {
      try { await server?.close(); } finally { installed.cleanup(); }
    }
  }
});
