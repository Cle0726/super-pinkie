const assert = require('node:assert/strict');
const {test} = require('node:test');
test('Windows retains the validated local-material viewer when the browser bridge exists', async t => {
  const {materialBrowser, materialFixture} = await import('./helpers/material-preview-native.mjs');
  const browser = await materialBrowser(t);
  const h = await materialFixture(browser, '<article class="markdown"><a href="file:///C:/Users/test/report.txt">Report</a></article>', {platform: 'windows', transport: 'windows', browserBridge: true});
  t.after(() => h.context.close());
  await h.page.locator('a').click(); await h.wait(1);
  assert.deepEqual((await h.requests()).map(({action, path}) => [action, path]), [['open', 'C:/Users/test/report.txt']], 'local file paths are not sent to the external web browser');
  await h.reply(0, {ok: true, url: 'data:text/plain,fixture'});
  await h.page.locator('.laolao-material-preview').waitFor();
});
test('the Mac native-browser acknowledgement path is unchanged', async t => {
  const {materialBrowser, materialFixture} = await import('./helpers/material-preview-native.mjs');
  const browser = await materialBrowser(t);
  const h = await materialFixture(browser, '<article class="markdown"><a href="/Users/test/report.txt">Report</a></article>', {browserBridge: true});
  t.after(() => h.context.close());
  await h.page.locator('a').click(); await h.wait(1);
  assert.deepEqual((await h.requests()).map(({action, path}) => [action, path]), [['show-file', '/Users/test/report.txt']]);
  await h.ack('/Users/test/report.txt', true);
  assert.equal(await h.page.locator('.laolao-material-preview').count(), 0);
});
