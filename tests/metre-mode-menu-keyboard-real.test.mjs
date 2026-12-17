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

  for (const [mode, width, theme] of [
    ['chat', 1440, 'day'], ['chat', 820, 'night'],
    ['project', 1280, 'day'], ['thinking', 1280, 'day'],
    ['learning', 1280, 'day'], ['unrestricted', 1280, 'day'],
  ]) {
    await t.test(`经典 ${mode} 键盘焦点 ${width} ${theme}`, async () => {
      const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'home-' + mode, theme);
      try {
        await page.setViewportSize({width, height: 800});
        const drawer = page.locator('.shell--nav-drawer-open');
        if (width === 820) {
          await page.locator('.topbar-nav-toggle').click();
          await drawer.waitFor();
        }
        const button = page.locator(switcher);
        const menu = page.locator(popup);
        const open = async (key = 'Enter') => {
          await button.focus();
          await page.keyboard.press(key);
          await menu.waitFor();
          assert.equal(await focused(page), mode);
          assert.equal(await button.getAttribute('aria-expanded'), 'true');
        };
        const active = () => page.evaluateHandle(() => document.activeElement);
        const sameFocus = el => el.evaluate(node => node === document.activeElement);
        const menuRx = menu.locator('[role="menuitemradio"][aria-checked="true"]');
        const before = page.url();
        await open();
        assert.equal(await menuRx.getAttribute('data-mode'), mode);
        await page.keyboard.press('Home');
        assert.equal(await focused(page), 'chat');
        await page.keyboard.press('ArrowUp');
        assert.equal(await focused(page), 'metre');
        await page.keyboard.press('ArrowDown');
        assert.equal(await focused(page), 'chat');
        await page.keyboard.press('End');
        assert.equal(await focused(page), 'metre');
        await page.keyboard.press('Escape');
        assert.equal(await menu.count(), 0);
        assert.equal(await button.getAttribute('aria-expanded'), 'false');
        assert.ok(await sameFocus(button));
        if (width === 820) assert.equal(await drawer.count(), 1);

        for (const key of ['Tab', 'Shift+Tab']) {
          await button.focus();
          await page.keyboard.press(key);
          const adjacent = await active();
          assert.ok(!(await sameFocus(button)), '顺序对照必须移动焦点');
          await open('Space');
          await page.keyboard.press(key);
          assert.equal(await menu.count(), 0);
          assert.ok(await sameFocus(adjacent), key + ' 保留原生顺序');
          await adjacent.dispose();
        }

        await button.focus();
        await page.keyboard.press('Tab');
        const outside = await active();
        await open();
        await outside.evaluate(node => node.focus());
        assert.ok(await sameFocus(outside), '外部焦点不应被抢回');
        assert.equal(await menu.count(), 0);
        await outside.dispose();
        if (width === 820) assert.equal(await drawer.count(), 1);

        await button.click();
        assert.equal(await focused(page), null, '鼠标打开不抢焦点');
        await menuRx.click();
        assert.equal(await menu.count(), 0, '鼠标仍能选择当前模式');
        assert.equal(page.url(), before);
        assert.deepEqual(pageErrors, []);
      } finally {
        await context.close();
      }
    });
  }
});
