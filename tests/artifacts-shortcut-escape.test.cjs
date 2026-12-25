// Exercise the bundled native artifact library without loading its legacy injection.
// The fixture distinguishes window capture (open layers) from the document shortcut opener.
const test = require('node:test');
const assert = require('node:assert/strict');

for (const [platform, modifier] of [['Win32', 'ctrlKey'], ['MacIntel', 'metaKey']]) {
  test(`${platform}：第一次 Esc 只关快捷键一览，保留作品搜索，第二次才关作品库`, {timeout: 60_000}, async t => {
    const {bootControlUi} = await import('./helpers/control-ui-native.mjs');
    const {launchRealBrowser} = await import('./visual/lib/real-harness.mjs');
    const browser = await launchRealBrowser();
    t.after(() => browser.close());
    const page = await browser.newPage({serviceWorkers: 'block'});
    const url = 'http://artifact-shortcut.test/';
    await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
      ? route.fulfill({contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="chat" data-theme-mode="light"><body></body></html>'})
      : route.abort());
    await page.goto(url);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.evaluate(platform => {
      Object.defineProperty(navigator, 'platform', {value: platform});
      localStorage.setItem('laolao:active-mode', 'chat');
      window.__laolaoSidebar = {mode: 'chat', gwRequest: async () => ({ok: true, items: []})};
    }, platform);
    await bootControlUi(page, () => typeof window.PinkieArtifacts?.open === 'function');
    await page.evaluate(() => window.PinkieArtifacts.open());
    const search = page.locator('.pinkie-art-search');
    await search.waitFor();
    await search.fill('draft abc');
    // Native query updates are debounced; the legacy VM used an immediate timer.
    await page.waitForFunction(() => window.PinkieArtifacts.library.state.query === 'draft abc');
    await search.evaluate((target, modifier) => target.dispatchEvent(new KeyboardEvent('keydown', {
      key: '/', code: 'Slash', [modifier]: true, bubbles: true, cancelable: true,
    })), modifier);
    const sheet = page.locator('.pinkie-shortcuts');
    await sheet.waitFor();
    async function escape(target, extra = {}) {
      return page.evaluate(({target, extra}) => {
        const node = target === 'active' ? document.activeElement
          : target === 'search' ? document.querySelector('.pinkie-art-search') : document.body;
        const event = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true, ...extra});
        node.dispatchEvent(event);
        return event.defaultPrevented;
      }, {target, extra});
    }
    assert.equal(await escape('active', {isComposing: true}), false);
    assert.equal(await escape('body'), false);
    assert.equal(await sheet.count(), 1);
    assert.equal(await escape('active'), true);
    await sheet.waitFor({state: 'detached'});
    assert.equal(await search.inputValue(), 'draft abc');
    assert.equal(await page.evaluate(() => window.PinkieArtifacts.library.state.query), 'draft abc');
    assert.equal(await search.evaluate(node => document.activeElement === node), true, 'Escape restores search focus');

    await escape('search');
    await page.locator('.pinkie-art-page').waitFor({state: 'detached'});
    assert.equal(await page.evaluate(() => window.PinkieArtifacts.library), null);
    assert.deepEqual(errors, []);
  });
}
