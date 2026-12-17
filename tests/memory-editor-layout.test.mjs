import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const asset = ext => fileURLToPath(new URL('../ui/injections/laolao-memory.' + ext, import.meta.url));

// Scrolling must reveal the actual control, not a list card painted over the same coordinates.
async function checkHit(control, label, scroll = false) {
  if (scroll) await control.scrollIntoViewIfNeeded();
  const hit = await control.evaluate(el => {
    const box = el.getBoundingClientRect();
    const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return el.contains(target) ? 'self' : target?.className || 'outside';
  });
  assert.equal(hit, 'self', label);
}

test('记忆匣：短窗口保存与取消可点，收起后长列表和页脚仍可达', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({offline: true, reducedMotion: 'reduce'});
  await page.setContent('<!doctype html><style>*{box-sizing:border-box}body{margin:0}</style>');
  await page.addStyleTag({path: asset('css')});
  await page.addScriptTag({path: asset('js')});
  await page.evaluate(() => {
    const records = Array.from({length: 24}, (_, i) => ({id: String(i), text: '测试记忆 ' + i}));
    window.__laolaoSidebar = {gwRequest: async method => {
      if (method !== 'pinkie.memory.list') throw new Error('仅允许读取测试夹具');
      return {records};
    }};
    window.__clekkMemoryUI.open();
  });

  const edit = page.locator('.laolao-memory-card__actions button:first-child');
  const save = page.locator('.laolao-memory-editor__actions .laolao-memory-button--primary');
  const cancel = page.locator('.laolao-memory-editor__actions button:first-child');
  const clear = page.locator('.laolao-memory-foot > button');
  for (const [width, height] of [[820, 500], [721, 500], [720, 500], [390, 500], [1366, 820], [390, 844]]) {
    await page.setViewportSize({width, height});
    const size = width + '×' + height;
    await edit.first().click();
    await checkHit(save, size + ' 保存', height === 500);
    await checkHit(cancel, size + ' 取消');
    await checkHit(clear, size + ' 编辑中页脚');
    await cancel.click();
    await checkHit(edit.last(), size + ' 收起后末项', true);
    await checkHit(clear, size + ' 收起后页脚');
  }
});
