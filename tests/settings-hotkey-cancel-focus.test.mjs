import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';

const read = (name) => fs.readFileSync(new URL('../ui/injections/' + name, import.meta.url), 'utf8');
const source = read('laolao-settings-user.js');
const css = read('laolao-settings-user.css');
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const origin = 'https://settings-test.invalid/settings/general';

test('cancelling quick-question shortcut recording returns keyboard focus without saving', {timeout: 60_000}, async () => {
  const browser = await playwright()[engine].launch({
    headless: true,
    ...(engine === 'chromium' ? (executablePath ? {executablePath} : {channel: 'chrome'}) : {}),
  });
  try {
    for (const [width, dpr] of [[320, 2], [390, 1.25], [760, 1.5], [1366, 1]]) {
      for (const theme of ['light', 'dark']) {
        const page = await browser.newPage({viewport: {width, height: 750}, deviceScaleFactor: dpr, serviceWorkers: 'block'});
        const unexpected = [];
        try {
          page.setDefaultTimeout(2500);
          page.on('pageerror', (error) => unexpected.push(error.message));
          page.on('websocket', () => unexpected.push('WebSocket'));
          await page.route('**/*', (route) => {
            if (route.request().isNavigationRequest() && route.request().url() === origin) {
              return route.fulfill({contentType: 'text/html; charset=utf-8', body:
                '<!doctype html><html data-theme-mode="' + theme + '"><meta charset="utf-8">' +
                '<div class="config-view-toggle"><button role="tab" aria-selected="true">常用</button>' +
                '<button role="tab" aria-selected="false">高级</button></div>' +
                '<button id="fixture-other">测试焦点</button>'});
            }
            unexpected.push('unexpected network');
            return route.abort();
          });
          await page.goto(origin);
          await page.addStyleTag({content: css});
          await page.evaluate(() => {
            window.fixtureWrites = [];
            const record = (value) => { window.fixtureWrites.push(value); };
            window.__pinkieNativeBridge = {
              loadPrefs: async () => ({hotkey: 'Ctrl+Shift+K'}),
              savePrefs: async () => record('save'),
              pinkieNative: async () => record('native'),
            };
          });
          await page.addScriptTag({content: source});
          const settings = page.locator('#laolao-user-settings');
          const edit = settings.getByRole('button', {name: '修改', exact: true});
          const group = edit.locator('..');
          const kbd = group.locator('kbd');
          const next = group.getByRole('button', {name: '关闭', exact: true});
          const isFocused = (locator) => locator.evaluate((el) => el === document.activeElement);
          const old = await kbd.textContent();
          for (const activate of ['Enter', 'Space']) {
            await edit.focus();
            await page.keyboard.press(activate);
            assert.equal(await edit.isDisabled(), true);
            assert.match(await kbd.textContent(), /按下新的组合键/u);
            await page.keyboard.press('Escape');
            assert.equal(await edit.isEnabled(), true);
            assert.equal(await kbd.textContent(), old);
            assert.equal(await isFocused(edit), true, `${width}/${theme}/${activate}: Esc should return focus`);
            await page.keyboard.press('Tab');
            assert.equal(await isFocused(next), true, 'the next Tab stays in the shortcut row');
          }
          await edit.focus();
          await page.keyboard.press('Enter');
          const other = page.locator('#fixture-other');
          await other.focus();
          await page.keyboard.press('Escape');
          assert.equal(await isFocused(other), true, 'do not steal a deliberately moved focus');
          assert.equal(await edit.isEnabled(), true);
          assert.equal(await kbd.textContent(), old);
          assert.deepEqual(await page.evaluate(() => window.fixtureWrites), []);
          assert.deepEqual(unexpected, []);
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
