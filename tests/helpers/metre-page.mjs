import {playwright} from '../../tools/study-desk/harness.mjs';
import {bootControlUi} from './control-ui-native.mjs';

export async function metrePage(t, ready, setup, data, beforeBoot) {
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://metre.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="metre"><body></body></html>',
  }));
  await page.goto('http://metre.test/');
  await page.evaluate(() => localStorage.setItem('laolao:active-mode', 'metre'));
  if (setup) await page.evaluate(setup, data);
  if (beforeBoot) await beforeBoot(page);
  await bootControlUi(page, ready);
  return page;
}
