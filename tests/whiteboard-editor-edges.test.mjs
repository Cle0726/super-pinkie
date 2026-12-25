// Exercise the actual board entry and tool buttons. Only the transport is stubbed.
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {mountControlStyles} from './helpers/control-ui-native.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const whiteboard = fileURLToPath(new URL('../ui/injections/laolao-whiteboard.js', import.meta.url));

test('whiteboard editors stay on the canvas without moving the underlying item', async () => {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    await page.route('**/*', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><body></body>'}));
    await page.goto('http://127.0.0.1:30176/chat?session=agent:thinking:editor');
    await page.evaluate(() => {
      window.__laolaoSidebar = {gwRequest: async () => ({ok: true, items: [], applied: []})};
    });
    await mountControlStyles(page);
    await page.addScriptTag({path: whiteboard});
    await page.locator('.pk-whiteboard-entry').click();
    const canvas = page.locator('.pk-whiteboard__svg');
    const editor = page.locator('.pk-whiteboard__edit');
    const place = async (tool, x, y) => {
      await page.locator('.pk-whiteboard__tools [data-tool="' + tool + '"]').click();
      await canvas.click({position: {x, y}});
      await editor.waitFor({state: 'visible'});
      const rect = await editor.boundingBox(), stage = await canvas.boundingBox();
      assert.ok(await editor.evaluate(el => el === document.activeElement));
      assert.ok(rect.width >= 100 && rect.height >= 30);
      assert.ok(rect.x >= stage.x - 0.5 && rect.y >= stage.y - 0.5 &&
        rect.x + rect.width <= stage.x + stage.width + 0.5 && rect.y + rect.height <= stage.y + stage.height + 0.5,
      JSON.stringify({tool, rect, stage}));
      await editor.fill('复习');
      await page.keyboard.press('Control+Enter');
      await editor.waitFor({state: 'hidden'});
    };
    await place('note', 10, 10);
    const {x, y} = await canvas.boundingBox();
    const note = await page.locator('[data-kind="note"] rect').first().boundingBox();
    assert.ok(Math.abs(note.x - x + 70) < 1 && Math.abs(note.y - y + 50) < 1);
    await page.setViewportSize({width: 390, height: 700});
    for (let i = 0; i < 7; i++) await page.keyboard.press('=');
    assert.equal(await page.locator('.pk-whiteboard__zoom').textContent(), '400%');
    const {width, height} = await canvas.boundingBox();
    await place('note', width - 10, height - 10);
    await place('box', width - 10, height - 10);
  } finally { await browser.close(); }
});
