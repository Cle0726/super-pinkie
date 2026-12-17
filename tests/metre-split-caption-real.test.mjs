// Windows 已在顶栏给窗口键留了位置。Metre 分屏标题栏在顶栏下方，
// 若重复预留，主栏缩到 320px 时只剩三个操作键，会话选择框宽度变为 0。
import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

function measurePanes() {
  const caption = document.querySelector('#pinkie-native-window-controls').getBoundingClientRect();
  const topbar = document.querySelector('.topbar');
  const hit = (el) => {
    const {x, y, width, height} = el.getBoundingClientRect();
    return width > 0 && height > 0 && el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  };
  return {
    reserved: caption.width > 0 && parseFloat(getComputedStyle(topbar).paddingRight) >= innerWidth - caption.left,
    panes: [...document.querySelectorAll('.chat-split-view__pane > .chat-pane__header')].map((header) => {
      const select = header.querySelector('.chat-pane__session-select');
      const buttons = [...header.querySelectorAll('button')].filter((el) => el.offsetWidth);
      return {
        width: header.offsetWidth,
        belowCaption: header.getBoundingClientRect().top >= caption.bottom,
        picker: select.offsetWidth,
        clickable: hit(select) && buttons.length > 0 && buttons.every(hit),
      };
    }),
  };
}

test('Metre split: session pickers stay usable at both stops without displacing Windows controls', {timeout: 180_000}, async (t) => {
  let installed, server, browser, context;
  t.after(async () => {
    try { await context?.close(); } finally {
      try { await browser?.close(); } finally {
        try { await server?.close(); } finally { installed?.cleanup(); }
      }
    }
  });
  installed = installRealControlUi();
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  const scene = await openRealScenePage(browser, server.origin, 'metre-board', 'day');
  context = scene.context;
  const {page} = scene;
  await page.setViewportSize({width: 1440, height: 900});
  await page.locator('.pk-metre-board__close:visible').click();
  await page.locator('.pk-metre-board:visible').waitFor({state: 'detached'});
  await page.locator('.pinkie-tray-btn:visible').first().click();
  await page.locator('.pinkie-tray__row[data-key="split"] .pinkie-tray__item:visible').first().click();
  const divider = page.locator('.chat-split-view > resizable-divider').first();
  await divider.waitFor();
  for (const [step, index] of [['initial', -1], ['Home', 0], ['End', 1]]) {
    if (index >= 0) {
      await divider.press(step);
      await page.waitForFunction((i) => document.querySelectorAll('.chat-split-view__column')[i]?.offsetWidth === 320, index);
    }
    const {reserved, panes} = await page.evaluate(measurePanes);
    assert.equal(panes.length, 2);
    assert.ok(reserved, 'the top bar must keep the Windows caption gutter');
    for (const pane of panes) {
      assert.ok(pane.belowCaption && pane.picker >= 96 && pane.clickable, step + ': ' + JSON.stringify(pane));
    }
  }
});
