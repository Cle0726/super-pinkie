import {bootControlUi} from './control-ui-native.mjs';
import {launchRealBrowser} from '../visual/lib/real-harness.mjs';

export async function materialBrowser(t) {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(() => browser.close());
  return browser;
}

export async function materialFixture(browser, markup, {
  platform = 'macos', transport = 'mac', browserBridge = false,
  replay = false, width = 1280, height = 900,
} = {}) {
  const context = await browser.newContext({viewport: {width, height}, serviceWorkers: 'block'});
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  await page.route('**/*', route => route.abort());
  const url = 'http://pinkie-native-fixture.test/';
  await page.route(url, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html data-pinkie-platform="' + platform +
      '"><head><meta charset="utf-8"></head><body>' + markup + '</body></html>',
  }));
  await page.goto(url);
  await page.evaluate(({transport, browserBridge}) => {
    // Synthetic bridge records only. No real file reads, opens or native calls.
    window.materialFixtureRequests = [];
    window.materialFixtureResolvers = new Map();
    window.webkit = {messageHandlers: {}};
    if (transport === 'mac') window.webkit.messageHandlers.laolaoMaterialPreview = {
      postMessage: request => window.materialFixtureRequests.push(request),
    };
    if (transport === 'windows') window.pywebview = {api: {preview_material: request =>
      new Promise(resolve => {
        const index = window.materialFixtureRequests.push(request) - 1;
        window.materialFixtureResolvers.set(index, resolve);
      })}};
    if (browserBridge) window.webkit.messageHandlers.laolaoBrowserWorkspace = {
      postMessage: request => window.materialFixtureRequests.push(request),
    };
  }, {transport, browserBridge});
  try {
    await bootControlUi(page, () => !!window.Pinkie?.materialPreview);
    if (replay) {
      // The historical replay fixture isolates material from the separate known
      // document-preview owner: validate check→menu→open with that owner absent.
      await page.evaluate(() => { delete window.Pinkie.outputPreview; });
    }
    const requests = () => page.evaluate(() => window.materialFixtureRequests);
    const wait = count => page.waitForFunction(count => window.materialFixtureRequests.length >= count, count);
    const reply = (index, data) => page.evaluate(({index, data}) => {
      const request = window.materialFixtureRequests[index];
      const resolve = window.materialFixtureResolvers.get(index);
      if (resolve) {
        window.materialFixtureResolvers.delete(index);
        resolve(data);
      } else window.__laolaoMaterialPreviewResult({...data, requestId: request.requestId});
    }, {index, data});
    const ack = (path, ok) => page.evaluate(({path, ok}) => window.dispatchEvent(
      new CustomEvent('laolao:browser-show-file', {detail: {path, ok, reason: ok ? '' : '测试预览失败'}})), {path, ok});
    return {page, context, requests, wait, reply, ack};
  } catch (error) {
    await context.close();
    throw error;
  }
}
