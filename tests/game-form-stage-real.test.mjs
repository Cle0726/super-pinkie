import assert from 'node:assert/strict';
import test from 'node:test';
import {serveForms} from '../tools/study-game/forms-v2/serve.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

test('形态演示页用内核同时挂载舞台和头像，并能切换形态', async t => {
  const server = await serveForms();
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.url);
  await page.waitForFunction(() => /^(ready|ERR)/.test(document.title));
  assert.equal(await page.title(), 'ready');
  await page.getByRole('button', {name: 'daily', exact: true}).click();
  await page.evaluate(() => window.av.ready);
  assert.deepEqual(await page.evaluate(() => ['stage', 'av'].map(id =>
    Boolean(document.querySelector('#' + id + ' :is(canvas,img)')))), [true, true]);
  assert.deepEqual(errors, []);
});
