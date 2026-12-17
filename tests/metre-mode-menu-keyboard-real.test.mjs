import assert from 'node:assert/strict';
import test from 'node:test';
import {
  installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

const switcher = '.laolao-mode-switcher';
const popup = '.laolao-mode-menu:not(.laolao-mode-menu--workspace-dock)';
const focused = page => page.evaluate(() =>
  document.activeElement?.matches('.laolao-mode-menu__option') ? document.activeElement.dataset.mode : null);

test('Metre 普通模式菜单：键开即定位，方向与首尾导航，Esc 只收一层', {timeout: 120_000}, async t => {
  const ui = installRealControlUi();
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, runDir: ui.runDir, ports: [0]});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());

  for (const [width, theme] of [[1280, 'day'], [820, 'night']]) {
    await t.test(`${width} ${theme}`, async () => {
      const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'metre-board', theme);
      try {
        await page.evaluate(() => window.__pinkieMetreBoard.close());
        await page.setViewportSize({width, height: 800});
        if (width === 820) {
          await page.waitForSelector('.topbar-nav-toggle');
          await page.locator('.topbar-nav-toggle').click();
          await page.waitForSelector('.shell--nav-drawer-open');
        }
        const button = page.locator(switcher);
        const menu = page.locator(popup);
        await button.focus();
        await page.keyboard.press('Enter');
        await menu.waitFor();
        assert.equal(await focused(page), 'metre');
        for (const [key, mode] of [
          ['ArrowDown', 'chat'], ['ArrowUp', 'metre'], ['Home', 'chat'],
          ['ArrowDown', 'project'], ['End', 'metre'],
        ]) {
          await page.keyboard.press(key);
          assert.equal(await focused(page), mode, key);
        }
        // Alt+↑ 由已有历史快捷键在 document 处理；菜单不能抢它，也不应吞掉输入法事件。
        const ignored = await page.evaluate(() => ['ime', 'modifier'].map(kind => {
          let reachedDocument = false;
          const record = () => { reachedDocument = true; };
          document.addEventListener('keydown', record, true);
          const ev = new KeyboardEvent('keydown', {
            key: 'ArrowUp', bubbles: true, cancelable: true, isComposing: kind === 'ime', altKey: kind === 'modifier',
          });
          document.activeElement.dispatchEvent(ev);
          document.removeEventListener('keydown', record, true);
          return reachedDocument;
        }));
        assert.deepEqual(ignored, [true, true]);
        assert.equal(await focused(page), 'metre');
        await page.keyboard.press('Escape');
        await menu.waitFor({state: 'detached'});
        assert.equal(await button.getAttribute('aria-expanded'), 'false');
        assert.ok(await button.evaluate(el => el === document.activeElement));
        if (width === 820) assert.equal(await page.locator('.shell--nav-drawer-open').count(), 1);

        await page.keyboard.press('Space');
        assert.equal(await focused(page), 'metre');
        await page.keyboard.press('Home');
        await page.keyboard.press('Tab');
        assert.equal(await focused(page), 'project', 'Tab 遵从原生顺序');
        await page.keyboard.press('Escape');
        await button.click();
        assert.equal(await focused(page), null, '鼠标打开不抢焦点');
        await menu.locator('[data-mode="metre"]').first().click();
        assert.equal(await menu.count(), 0, '鼠标仍能选择当前模式');
        assert.deepEqual(pageErrors, []);
      } finally {
        await context.close();
      }
    });
  }

  await t.test('非 Metre 的原有菜单不接管方向键', async () => {
    const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'home-project', 'day');
    try {
      await page.locator(switcher).focus();
      await page.keyboard.press('Enter');
      await page.locator(popup).waitFor();
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(page), null);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator(popup).count(), 0);
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  });
});
