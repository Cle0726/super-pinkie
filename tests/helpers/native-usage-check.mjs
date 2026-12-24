import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

const sideCss = fileURLToPath(new URL('../../ui/injections/laolao-side-layout.css', import.meta.url));
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';

async function withNativeUsage(check) {
  const browser = await launchRealBrowser(engine);
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 800}, reducedMotion: 'no-preference'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let stats = {scope: 'lifetime', input: 100, output: 20, cacheRead: 9, cost: 2, requests: 3};
    await page.route('**/*', route => route.abort());
    await page.route('http://usage.test/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="project" data-laolao-classic-shell="1"><body><div class="chat-pane__header" style="display:flex;width:1000px"><span>chat</span></div><button class="chat-send-btn">send</button></body></html>'});
      if (pathname === '/laolao-stats.json') return route.fulfill({json: stats});
      return route.fulfill({status: 404, body: ''});
    });
    await page.goto('http://usage.test/');
    await page.evaluate(() => {
      window.fixtureLive = {input: 80, output: 30, cacheRead: 10, cost: 1, requests: 4};
      window.__laolaoSidebar = {gwRequest: async method => method === 'pinkie.usage.get' ? window.fixtureLive : null};
      window.fixturePulses = [];
      window.fixtureLayoutReads = [];
      const animate = HTMLElement.prototype.animate;
      HTMLElement.prototype.animate = function (...args) {
        if (this.matches('.laolao-usage__chip')) window.fixturePulses.push(this.dataset.usageKey);
        return animate.apply(this, args);
      };
      for (const name of ['offsetWidth', 'offsetHeight']) {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
        Object.defineProperty(HTMLElement.prototype, name, {...descriptor, get() {
          if (this.closest('.laolao-usage')) window.fixtureLayoutReads.push(name);
          return descriptor.get.call(this);
        }});
      }
      const bounds = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function (...args) {
        if (this.closest('.laolao-usage')) window.fixtureLayoutReads.push('getBoundingClientRect');
        return bounds.apply(this, args);
      };
    });
    await page.addStyleTag({path: sideCss});
    await bootControlUi(page, () => !!window.__laolaoUsage);
    await page.waitForFunction(() => window.__laolaoUsage?.view?.input === 100, null, {timeout: 10000});
    assert.equal(await page.locator('script[src*="laolao-usage-stats.js"]').count(), 0, 'compiled Core, not legacy usage script, owns the fixture');
    assert.equal(await page.locator('.laolao-usage').count(), 1);
    await check(page, async patch => {
      stats = {...stats, ...patch};
      await page.evaluate(() => window.__laolaoUsage.refresh());
    });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

export async function checkNativeUsageLiveUpdates() {
  await withNativeUsage(async (page, refresh) => {
    const view = () => page.evaluate(() => {
      const {input, output, cacheRead, cost, requests, persistent} = window.__laolaoUsage.view;
      return {input, output, cacheRead, cost, requests, persistent};
    });
    const original = {input: 100, output: 30, cacheRead: 10, cost: 2, requests: 4, persistent: true};
    assert.deepEqual(await view(), original, 'file/live lifetime counters use max, not sum');
    await refresh({});
    assert.deepEqual(await view(), original, 'repeated refresh does not double count runtime');
    assert.deepEqual(await page.evaluate(() => window.fixturePulses), []);
    await refresh({input: 120});
    assert.deepEqual(await view(), {...original, input: 120});
    assert.deepEqual(await page.evaluate(() => window.fixturePulses), ['input'], 'increasing input animates the matching chip once');
    await refresh({});
    assert.deepEqual(await page.evaluate(() => window.fixturePulses), ['input'], 'unchanged counters do not pulse again');
    await page.locator('.chat-send-btn').evaluate(el => el.classList.add('chat-send-btn--stop'));
    await refresh({input: 130});
    assert.deepEqual(await view(), {...original, input: 130});
    assert.deepEqual(await page.evaluate(() => window.fixturePulses), ['input'], 'live generation suppresses chip pulse');
    assert.deepEqual(await page.evaluate(() => window.fixtureLayoutReads), [], 'usage refresh never forces offset or bounding-box layout');
  });
}

export async function checkNativeUsageFit() {
  await withNativeUsage(async page => {
    const keys = ['input', 'output', 'cacheRead', 'runtime', 'cost'];
    assert.deepEqual(await page.locator('.laolao-usage__chip').evaluateAll(chips => chips.map(chip => chip.dataset.usageKey)), keys);
    const order = ['cacheRead', 'output', 'input', 'runtime'];
    // Synthetic width oracle isolates the JS fit algorithm from the retained
    // CSS container queries. Real ResizeObserver still drives each refit.
    await page.evaluate(() => {
      const wrap = document.querySelector('.laolao-usage');
      window.fixtureCapacity = 500;
      Object.defineProperty(wrap, 'clientWidth', {configurable: true, get: () => window.fixtureCapacity});
      Object.defineProperty(wrap, 'scrollWidth', {configurable: true, get: () => [...wrap.children].filter(chip => !chip.hasAttribute('data-fit-hidden')).length * 100});
    });
    for (const count of [0, 1, 2, 3, 4, 0]) {
      const expected = order.slice(0, count).sort();
      await page.evaluate(count => {
        window.fixtureCapacity = 500 - count * 100;
        document.querySelector('.chat-pane__header').style.width = `${1000 - count * 10}px`;
      }, count);
      await page.waitForFunction(expected => JSON.stringify([...document.querySelectorAll('.laolao-usage__chip[data-fit-hidden]')].map(chip => chip.dataset.usageKey).sort()) === JSON.stringify(expected), expected, {timeout: 5000});
      assert.equal(await page.locator('.laolao-usage__chip[data-usage-key="cost"][data-fit-hidden]').count(), 0, 'cost is never removed by fit');
    }
    // Restore real layout before checking a narrow and widened header.
    await page.evaluate(() => {
      const wrap = document.querySelector('.laolao-usage');
      delete wrap.clientWidth;
      delete wrap.scrollWidth;
      document.querySelector('.chat-pane__header').style.width = '80px';
    });
    await page.waitForFunction(() => document.querySelectorAll('.laolao-usage__chip[data-fit-hidden]').length === 4);
    assert.equal(await page.locator('.laolao-usage__chip[data-usage-key="cost"]').isVisible(), true);
    await page.locator('.chat-pane__header').evaluate(header => header.style.width = '1000px');
    await page.waitForFunction(() => !document.querySelector('.laolao-usage__chip[data-fit-hidden]'));
    assert.equal(await page.locator('.laolao-usage__chip[data-usage-key="cost"]').isVisible(), true);
  });
}
