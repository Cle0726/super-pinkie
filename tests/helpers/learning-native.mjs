import {playwright} from '../../tools/study-desk/harness.mjs';
import {bootControlUi} from './control-ui-native.mjs';

export async function learningPage(t, beforeBoot) {
  const browser = await playwright().chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://pinkie.test/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><html data-laolao-mode="learning"><body></body></html>',
  }));
  await page.goto('http://pinkie.test/');
  await page.evaluate(() => localStorage.setItem('laolao:active-mode', 'learning'));
  await beforeBoot?.(page);
  await bootControlUi(page, () => ['devices', 'explore', 'practice', 'inline', 'stage', 'notes'].every(name => window.Pinkie?.learning?.[name]));
  return page;
}
