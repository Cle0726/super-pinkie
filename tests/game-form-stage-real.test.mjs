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
  // CI 上两个舞台靠软件渲染，画面帧很慢，click() 等「位置稳定」会超时；这里直接派发点击事件，只验切换。
  await page.getByRole('button', {name: 'daily', exact: true}).dispatchEvent('click');
  await page.evaluate(() => window.av.ready);
  assert.deepEqual(await page.evaluate(() => ['stage', 'av'].map(id =>
    Boolean(document.querySelector('#' + id + ' :is(canvas,img)')))), [true, true]);
  assert.deepEqual(errors, []);
});
