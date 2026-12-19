import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

const initScript = () => {
  const read = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) {
    if (key === 'pinkie-buddy-quotes-queue-v1') {
      return JSON.stringify({project: ['合成便签一', '合成便签二', '合成便签三', '合成便签四', '合成便签五']});
    }
    return read.call(this, key);
  };
};

test('820px real chat: companion Escape does not steal external focus', {timeout: 120_000}, async t => {
  const ui = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, repoRoot: REPO_ROOT, runDir: ui.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day', {initScript});
  t.after(() => context.close());
  page.setDefaultTimeout(7000);
  await page.setViewportSize({width: 820, height: 480});
  const figure = page.locator('.pinkie-buddy__figure');
  const quote = page.locator('.pinkie-buddy__bubble.is-shown.is-quote');
  const menu = page.locator('.pinkie-buddy__menu.is-shown');
  const draft = page.locator('.agent-chat__composer-combobox textarea');
  const focused = locator => locator.evaluate(node => document.activeElement === node);
  await figure.waitFor();
  async function showQuote() {
    await page.evaluate(() => {
      if (!window.__pinkieBuddy.quotes.speak()) throw Error('synthetic companion quote queue empty');
    });
    await quote.waitFor({state: 'attached'});
  }

  await draft.fill('合成草稿');
  await showQuote();
  await draft.focus();
  await draft.evaluate(node => {
    window.__companionDraftEscape = null;
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape' && event.target === node) {
        window.__companionDraftEscape = event.defaultPrevented;
      }
    }, {once: true});
  });
  await page.keyboard.press('Escape');
  await quote.waitFor({state: 'detached'});
  const draftResult = {
    focus: await focused(draft),
    cancelled: await page.evaluate(() => window.__companionDraftEscape),
    value: await draft.inputValue(),
  };

  await showQuote();
  const externalAction = page.getByRole('button', {name: '合成外部操作'});
  await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.id = 'synthetic-external-dialog';
    const button = document.createElement('button');
    button.textContent = '合成外部操作';
    dialog.append(button);
    document.body.append(dialog);
    window.__externalCompanionCancel = 0;
    dialog.addEventListener('cancel', () => { window.__externalCompanionCancel += 1; });
    dialog.showModal();
  });
  assert.equal(await focused(externalAction), true);
  await page.keyboard.press('Escape');
  await quote.waitFor({state: 'detached'});
  const externalDialog = await page.evaluate(() => ({
    open: document.querySelector('#synthetic-external-dialog').open,
    cancels: window.__externalCompanionCancel,
  }));
  await page.evaluate(() => document.querySelector('#synthetic-external-dialog').remove());

  await showQuote();
  const nextQuote = quote.getByRole('button', {name: '换一句'});
  await nextQuote.focus();
  assert.equal(await focused(nextQuote), true);
  await page.keyboard.press('Escape');
  await quote.waitFor({state: 'detached'});
  const quoteReturned = await focused(figure);

  await figure.focus();
  await page.keyboard.press('ArrowDown');
  const first = menu.getByRole('menuitem').first();
  assert.equal(await focused(first), true);
  await page.keyboard.press('Escape');
  await menu.waitFor({state: 'detached'});
  const menuReturned = await focused(figure);
  t.diagnostic(JSON.stringify({draftResult, externalDialog, quoteReturned, menuReturned}));
  assert.deepEqual(draftResult, {focus: true, cancelled: false, value: '合成草稿'});
  assert.deepEqual(externalDialog, {open: false, cancels: 1});
  assert.equal(quoteReturned, true);
  assert.equal(menuReturned, true);
  assert.deepEqual(pageErrors, []);
});
