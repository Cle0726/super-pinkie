// Actual common-settings overlay, with only the native theme buttons mocked.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {playwright} from '../tools/study-desk/harness.mjs';

const source = readFileSync(new URL('../ui/injections/laolao-settings-user.js', import.meta.url), 'utf8');
const route = 'http://127.0.0.1:19033/settings/general';
const saved = '主题已保存到这台设备。';
const keys = ['claw', 'knot', 'dash', 'custom'];
const html = `<!DOCTYPE html><meta charset="utf-8">
  <div class="config-view-toggle"><button role="tab" aria-selected="true">Simple</button><button role="tab" aria-selected="false">Advanced</button></div>
  <div class="qs-card--appearance"><div class="qs-row--stacked"><div class="qs-segmented">
    ${keys.map((key, i) => `<button class="qs-segmented__btn ${i === 0 ? 'qs-segmented__btn--active' : ''}">${key}</button>`).join('')}
  </div></div></div>`;
const afterPaint = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test('custom theme delegates to native import or selection without claiming it saved a theme', {timeout: 30_000}, async t => {
  const browser = await playwright().chromium.launch({headless: true});
  try {
    for (const installed of [false, true]) {
      await t.test(installed ? 'installed custom theme selects without opening importer' : 'opening importer clears preceding built-in save feedback', async () => {
        const tab = await browser.newPage({serviceWorkers: 'block'});
        try {
          const unexpected = [], errors = [];
          tab.on('pageerror', error => errors.push(String(error)));
          await tab.route('**/*', r => {
            if (r.request().url() === route && r.request().isNavigationRequest()) {
              return r.fulfill({contentType: 'text/html; charset=utf-8', body: html});
            }
            unexpected.push(r.request().url());
            return r.abort();
          });
          await tab.goto(route);
          await tab.evaluate(installed => {
            window.fixture = {calls: [], applied: []};
            window.Pinkie = {domWatch: {poll: fn => fn()}};
            const native = [...document.querySelectorAll('.qs-segmented__btn')];
            for (const button of native) button.addEventListener('click', () => {
              const key = button.textContent;
              window.fixture.calls.push(key);
              if (key === 'custom' && !installed) {
                const field = document.createElement('input');
                field.className = 'settings-theme-import__input';
                field.setAttribute('aria-label', 'Import theme');
                document.body.append(field);
                field.focus();
                return;
              }
              for (const option of native) option.classList.toggle('qs-segmented__btn--active', option === button);
              window.fixture.applied.push(key);
            });
          }, installed);
          await tab.addScriptTag({content: source});
          const shell = tab.locator('#laolao-user-settings');
          const status = shell.locator('.pinkie-user-settings__card').filter({
            has: tab.getByRole('heading', {name: '外观与声音', exact: true}),
          }).locator('[aria-live="polite"]');
          await shell.getByRole('button', {name: '丝带柔粉', exact: true}).click();
          assert.equal((await status.textContent()).trim(), saved);
          assert.equal(await status.getAttribute('data-state'), 'success');

          const custom = shell.getByRole('button', {name: '自定义主题', exact: true});
          await custom.click();
          await afterPaint(tab);
          const importer = tab.getByRole('textbox', {name: 'Import theme'});
          assert.equal(await importer.count(), installed ? 0 : 1);
          if (!installed) assert.equal(await importer.evaluate(field => field === document.activeElement), true);
          assert.equal(await custom.getAttribute('aria-pressed'), String(installed));
          assert.deepEqual(await tab.evaluate(() => window.fixture), {
            calls: ['knot', 'custom'],
            applied: installed ? ['knot', 'custom'] : ['knot'],
          });
          assert.equal((await status.textContent()).trim(), '');
          assert.equal(await status.getAttribute('data-state'), '');
          assert.deepEqual(unexpected, []);
          assert.deepEqual(errors, []);
        } finally {
          await tab.close();
        }
      });
    }
  } finally {
    await browser.close();
  }
});
