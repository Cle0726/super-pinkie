const test = require('node:test');
const assert = require('node:assert/strict');
const target = '/Users/qa/answer.md';
async function harness(t) {
  const {materialBrowser, materialFixture} = await import('./helpers/material-preview-native.mjs');
  const browser = await materialBrowser(t);
  const h = await materialFixture(browser, '<article class="markdown"><a href="' + target + '">Answer</a></article>', {browserBridge: true});
  t.after(() => h.context.close());
  return {...h, run: () => h.page.locator('a').click(), panel: h.page.locator('.laolao-material-preview'), error: h.page.locator('.laolao-material-menu--error')};
}
test('a late browser acknowledgement cannot create a second preview panel', async t => {
  const h = await harness(t);
  await h.run(); await h.run(); await h.wait(1);
  assert.equal((await h.requests()).length, 1, 'Double click shares one native request');
  await h.page.waitForTimeout(2000);
  assert.equal(await h.panel.count(), 0);
  assert.equal((await h.requests()).length, 1);
  await h.ack('/Users/qa/other.md', true);
  assert.equal(await h.panel.count(), 0);
  await h.ack(target, true);
  assert.equal(await h.panel.count(), 0);
  assert.deepEqual((await h.requests()).map(p => p.action), ['show-file']);
});
test('browser errors and timeouts show a short error instead of opening another viewer', async t => {
  for (const timeout of [false, true]) await t.test(timeout ? 'timeout' : 'error', async t => {
    const h = await harness(t);
    await h.run(); await h.wait(1);
    if (!timeout) await h.ack(target, false);
    await h.error.waitFor({timeout: 10000});
    assert.equal(await h.error.count(), 1);
    assert.equal(await h.panel.count(), 0);
    assert.deepEqual((await h.requests()).map(p => p.action), ['show-file']);
    await h.ack(target, true);
    assert.equal(await h.panel.count(), 0);
    assert.equal(await h.error.count(), 1);
  });
});
