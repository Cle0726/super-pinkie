// Unit cases for positions, range boundaries and CSS live in core's metre-find.test.ts.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {playwright} from '../tools/study-desk/harness.mjs';
import {bootControlUi} from './helpers/control-ui-native.mjs';

async function fixture(t, fallback = false) {
  const browser = await playwright().chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('http://pinkie.test/**', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html data-laolao-mode="metre"><body>
      <aside>react</aside><div class="chat-thread">
      <div class="chat-text">React 和 Vue 选哪个？</div>
      <div class="chat-text" id="answer"><strong>Re</strong>act 吧，react 生态大。<style>/* react */</style></div>
      </div><textarea id="composer"></textarea><input data-workbench-editor></body></html>`,
  }));
  await page.goto('http://pinkie.test/');
  await page.evaluate(fallback => {
    localStorage.setItem('laolao:active-mode', 'metre');
    if (fallback) Object.defineProperty(window, 'Highlight', {value: undefined});
  }, fallback);
  await bootControlUi(page, () => window.Pinkie?.metreFind);
  await page.focus('#composer');
  return page;
}

const field = '.pk-metre-find__input';
const count = page => page.textContent('.pk-metre-find__count');
const marks = page => page.evaluate(() => ['pk-metre-find', 'pk-metre-find-current'].map(k => CSS.highlights.get(k)?.size ?? 0));

test('Metre 查找跨标签高亮、循环、重绘、清空和恢复焦点', async t => {
  const page = await fixture(t);
  await page.keyboard.press('Control+f');
  assert.ok(await page.locator('.pk-metre-find[role=search]').isVisible());
  assert.ok(await page.locator(field + ':focus').count());
  await page.fill(field, 'react');
  assert.equal(await count(page), '1/3');
  assert.deepEqual(await marks(page), [2, 1]);
  await page.keyboard.press('Enter');
  assert.equal(await count(page), '2/3');
  assert.deepEqual(await page.evaluate(() => {
    const [range] = CSS.highlights.get('pk-metre-find-current');
    return [range.startContainer.data, range.startOffset, range.endContainer.data, range.endOffset];
  }), ['Re', 0, 'act 吧，react 生态大。', 3]);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');
  assert.equal(await count(page), '3/3');
  await page.keyboard.press('Enter');
  assert.equal(await count(page), '1/3');
  await page.evaluate(() => {
    document.querySelector('#answer').textContent = 'Vue';
    window.dispatchEvent(new CustomEvent('pinkie:run-view'));
  });
  await page.waitForFunction(() => document.querySelector('.pk-metre-find__count').textContent === '1/1', null, {timeout: 3000});
  await page.fill(field, 'missing');
  assert.equal(await count(page), '无匹配');
  assert.equal(await page.locator('.pk-metre-find__btn:disabled').count(), 2);
  assert.deepEqual(await marks(page), [0, 0]);
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#composer:focus').count());
  await page.keyboard.press('Meta+f');
  await page.click('[data-find=close]');
  assert.ok(await page.locator('#composer:focus').count());
});

test('查找在无 Highlight 时仍可导航，编辑器和其他模式保留快捷键', async t => {
  const page = await fixture(t, true);
  const pass = () => page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'f', ctrlKey: true, bubbles: true, cancelable: true,
  })));
  await page.focus('[data-workbench-editor]');
  assert.ok(await pass());
  await page.focus('#composer');
  await page.keyboard.press('Control+f');
  await page.fill(field, 'react');
  assert.equal(await count(page), '1/3');
  await page.keyboard.press('Enter');
  assert.equal(await count(page), '2/3');
  await page.keyboard.press('Escape');
  for (const mode of ['main', 'project', 'thinking', 'learning', 'unrestricted', '']) {
    await page.evaluate(mode => document.documentElement.dataset.laolaoMode = mode, mode);
    assert.ok(await pass(), mode);
  }
});
