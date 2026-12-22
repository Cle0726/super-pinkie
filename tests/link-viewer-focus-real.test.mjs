import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

const initScript = () => {
  let seed = window.__fakeSeedHistory;
  const endpoint = location.origin + '/__c19_link_fixture';
  const message = {
    role: 'assistant', stopReason: 'stop', timestamp: Date.now() - 1000,
    content: [{type: 'text', text: '[合成链接 A](' + endpoint + '?doc=a) [合成链接 B](' + endpoint + '?doc=b)'}],
  };
  Object.defineProperty(window, '__fakeSeedHistory', {
    configurable: true, get: () => [...(seed || []), message], set: value => { seed = value; },
  });
  window.__linkFocusPopupAttempts = 0;
  window.open = () => { window.__linkFocusPopupAttempts += 1; return null; };
};

test('820px real chat: fallback link preview owns its close focus and Escape returns to the originating link', {timeout: 120_000}, async t => {
  const ui = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, repoRoot: REPO_ROOT, runDir: ui.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day', {initScript, deviceScaleFactor: 1.25});
  t.after(() => context.close());
  const fixtureOrigin = new URL(server.origin).origin;
  const fixtureRequests = [], fixtureNavigations = [], openFrames = [];
  page.on('framenavigated', frame => {
    const url = new URL(frame.url());
    if (url.origin === fixtureOrigin && url.pathname === '/__c19_link_fixture') {
      fixtureNavigations.push({doc: url.searchParams.get('doc'), nested: Boolean(frame.parentFrame())});
    }
  });
  await context.route(/\/__c19_link_fixture\?doc=[ab]$/, route => {
    const url = new URL(route.request().url());
    if (url.origin !== fixtureOrigin || route.request().method() !== 'GET') return route.abort();
    fixtureRequests.push({doc: url.searchParams.get('doc'), type: route.request().resourceType(), navigation: route.request().isNavigationRequest(), destination: route.request().headers()['sec-fetch-dest']});
    return route.fulfill({contentType: 'text/html', body: '<!doctype html><button>内存预览按钮</button>'});
  });
  page.setDefaultTimeout(7000);
  await page.setViewportSize({width: 820, height: 480});
  const homeUrl = page.url();
  const linkA = page.getByRole('link', {name: '合成链接 A', exact: true});
  const linkB = page.getByRole('link', {name: '合成链接 B', exact: true});
  const dialog = page.getByRole('dialog', {name: '碧琪的链接预览'});
  const viewer = page.locator('#laolao-link-viewer');
  const close = dialog.getByRole('button', {name: '关闭预览'});
  const external = dialog.getByRole('button', {name: /在浏览器打开/});
  const draft = page.locator('.agent-chat__composer-combobox textarea').first();
  const focused = locator => locator.evaluate(node => document.activeElement === node);
  async function show(link) {
    await link.focus();
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    await dialog.frameLocator('iframe').getByRole('button', {name: '内存预览按钮'}).waitFor();
    openFrames.push(await viewer.locator('iframe').count());
  }

  await show(linkA);
  const enteredAtClose = await focused(close);
  await page.keyboard.press('Shift+Tab');
  const stillOnToolbar = await focused(external);
  await page.keyboard.press('Escape');
  await viewer.waitFor({state: 'detached'});
  const restoredLink = await focused(linkA);

  await show(linkB);
  await draft.focus();
  await page.keyboard.press('Escape');
  await viewer.waitFor({state: 'detached'});
  const preservedOutside = await focused(draft);

  const result = {enteredAtClose, stillOnToolbar, restoredLink, preservedOutside};
  t.diagnostic(JSON.stringify({...result, fixtureRequests, fixtureNavigations, openFrames}));
  assert.deepEqual(result, {enteredAtClose: true, stillOnToolbar: true, restoredLink: true, preservedOutside: true});
  assert.deepEqual([...new Set(fixtureRequests.map(request => request.doc))], ['a', 'b']);
  assert.deepEqual(fixtureNavigations, [{doc: 'a', nested: true}, {doc: 'b', nested: true}]);
  assert.deepEqual(openFrames, [1, 1]);
  assert.equal(page.url(), homeUrl);
  assert.equal(await page.evaluate(() => window.__linkFocusPopupAttempts), 0);
  assert.deepEqual(pageErrors, []);
});
