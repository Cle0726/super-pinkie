import assert from 'node:assert/strict';
import test, {after, before} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';
import {openFixturePage, until} from './helpers/side-by-side-fixture.mjs';

const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
let browser;
before(async () => { browser = await playwright()[engine].launch({headless: true}); });
after(async () => { await browser?.close(); });

for (const [scenario, message, focus] of [
  ['modern', '已复制', 'copy'],
  ['refused', '没复制成功', 'copy'],
  ['accepted', '已复制', 'copy'],
  ['threw', '没复制成功', 'copy'],
  ['delayed', '没复制成功', 'outside'],
  ['detached', '没复制成功', 'body'],
]) {
  test(`消息复制：${scenario} 只报实际结果并保留合适焦点（${engine}）`, {timeout: 30_000}, async () => {
    const {page, close} = await openFixturePage(browser);
    try {
      await page.evaluate(scenario => {
        const calls = [];
        window.copyFixture = {calls, finish: null};
        Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: async text => {
          calls.push(['clipboard', text]);
          if (scenario === 'modern') return;
          if (scenario === 'delayed') await new Promise(resolve => { window.copyFixture.finish = resolve; });
          throw new DOMException('受控写入拒绝', 'NotAllowedError');
        }}});
        document.execCommand = method => {
          calls.push([method, document.querySelector('body > textarea')?.value]);
          if (scenario === 'detached') window.copyFixture.anchor.remove();
          if (scenario === 'threw') throw new Error('受控回退拒绝');
          return scenario === 'accepted';
        };
      }, scenario);
      const messageNode = page.locator('#answer');
      await messageNode.hover();
      const action = messageNode.getByRole('button', {name: '复制', exact: true});
      const outside = page.locator('textarea[aria-label="输入"]');
      await action.evaluate(node => { window.copyFixture.anchor = node; });
      await action.press('Enter');
      if (scenario === 'delayed') {
        await until(page, () => typeof window.copyFixture.finish === 'function');
        await outside.fill('不能丢的外部草稿');
        await page.evaluate(() => window.copyFixture.finish());
        assert.equal(await outside.inputValue(), '不能丢的外部草稿');
      }
      await until(page, () => window.__test.toasts.length === 1);
      const receipt = await page.evaluate(() => {
        const active = document.activeElement;
        const result = active === window.copyFixture.anchor ? 'copy' :
          active === document.querySelector('textarea[aria-label="输入"]') ? 'outside' : active?.tagName.toLowerCase();
        return {toasts: window.__test.toasts, focus: result, calls: window.copyFixture.calls,
          temporary: document.querySelectorAll('body > textarea').length};
      });
      const text = '旧回复：光合作用把光变成糖。';
      assert.deepEqual(receipt, {toasts: [message], focus, calls: scenario === 'modern'
        ? [['clipboard', text]] : [['clipboard', text], ['copy', text]], temporary: 0});
      if (scenario === 'delayed') assert.equal(await outside.inputValue(), '不能丢的外部草稿');
    } finally { await close(); }
  });
}
