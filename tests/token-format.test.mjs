import test from 'node:test';
import assert from 'node:assert/strict';
import {playwright} from '../tools/study-desk/harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';

test('内核用量格式保留千位、百万位、舍入和缺失值规则', async t => {
  const browser = await playwright().chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://tokens.test/**', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><body></body>'}));
  await page.goto('http://tokens.test/');
  await bootControlUi(page, () => !!window.Pinkie?.tokenFormat);
  const actual = await page.evaluate(() => {
    const api = window.Pinkie.tokenFormat;
    return {
      frozen: Object.isFrozen(api),
      tokens: [0, 845, 999, 12300, 9100, 1000, 12050, 1234567, 2000000].map(api.tokens),
      invalid: [null, undefined, NaN, 'abc', -1, Infinity].map(api.tokens),
      percent: [0.74, 0, 1, null, 0.745, undefined, NaN].map(api.percent),
    };
  });
  assert.deepEqual(actual, {
    frozen: true,
    tokens: ['0', '845', '999', '12.3k', '9.1k', '1k', '12.1k', '1.2M', '2M'],
    invalid: Array(6).fill(null),
    percent: ['74%', '0%', '100%', null, '75%', null, null],
  });
});
