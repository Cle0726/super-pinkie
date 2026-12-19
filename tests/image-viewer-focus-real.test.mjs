import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('820px Metre real page: attachment lightbox contains keyboard focus and restores its opener', {timeout: 120_000}, async t => {
  const ui = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, repoRoot: REPO_ROOT, runDir: ui.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'metre-board', 'night', {deviceScaleFactor: 1.25});
  t.after(() => context.close());
  page.setDefaultTimeout(7000);
  await page.setViewportSize({width: 820, height: 480});
  await page.evaluate(() => window.__pinkieMetreBoard?.close?.());

  const draft = page.locator('.agent-chat__composer-combobox textarea').first();
  await draft.evaluate(target => {
    target.focus();
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([bytes], 'synthetic-modal-example.png', {type: 'image/png'}));
    target.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData}));
  });
  const thumb = page.locator('.chat-attachments-preview .chat-attachment-thumb img').first();
  await thumb.waitFor();
  const modal = page.getByRole('dialog', {name: '碧琪的图片放大预览'});
  const dismiss = modal.getByRole('button', {name: '收起图片'});
  const focused = locator => locator.evaluate(node => document.activeElement === node);
  const openerByTab = async () => {
    await draft.focus();
    for (let step = 0; step < 22 && !(await focused(thumb)); step++) await page.keyboard.press('Shift+Tab');
    assert.equal(await focused(thumb), true, 'keyboard can reach the actual attachment thumbnail');
  };
  async function open(key) {
    await openerByTab();
    await page.keyboard.press(key);
    await modal.waitFor();
    await modal.locator('img').evaluate(image => image.decode());
  }

  await open('Enter');
  const closeBox = await dismiss.boundingBox();
  assert.ok(closeBox && closeBox.x >= 0 && closeBox.y >= 0
    && closeBox.x + closeBox.width <= 820 && closeBox.y + closeBox.height <= 480);
  const entry = await focused(dismiss);
  await page.keyboard.press('Tab');
  const forward = await focused(dismiss);
  await page.keyboard.press('Escape');
  await modal.waitFor({state: 'detached'});
  const escape = await focused(thumb);

  await open('Space');
  await page.keyboard.press('Shift+Tab');
  const backward = await focused(dismiss);
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await modal.waitFor({state: 'detached'});
  const button = await focused(thumb);

  await open('Enter');
  await draft.focus();
  await page.keyboard.press('Escape');
  await modal.waitFor({state: 'detached'});
  const outside = await focused(draft);

  const result = {entry, forward, escape, backward, button, outside};
  t.diagnostic(JSON.stringify(result));
  assert.deepEqual(result, {entry: true, forward: true, escape: true, backward: true, button: true, outside: true});
  assert.equal(await thumb.count(), 1, 'the attachment was not removed in the background');
  assert.deepEqual(pageErrors, []);
});
