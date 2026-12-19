import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('820px real ask card: Escape and Later return focus without replying or changing the draft', {timeout: 120_000}, async t => {
  const ui = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, repoRoot: REPO_ROOT, runDir: ui.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day', {deviceScaleFactor: 1.25});
  t.after(() => context.close());
  page.setDefaultTimeout(7000);
  await page.setViewportSize({width: 820, height: 480});
  const draft = page.locator('.agent-chat__composer-combobox textarea').first();
  const card = page.locator('.laolao-ask');
  const other = card.getByRole('textbox');
  const later = card.getByRole('button', {name: '稍后再说'});
  const focused = locator => locator.evaluate(node => document.activeElement === node);
  const text = '合成草稿，不发送';
  async function show(id) {
    await page.evaluate(id => {
      const record = {
        id, question: '合成问题', multiSelect: true, options: [{label: '合成甲'}, {label: '合成乙'}],
      };
      const sessionKey = new URL(location.href).searchParams.get('session');
      const result = [{type: 'text', text: '[[PINKIE_ASK_V1]]' + JSON.stringify(record)}];
      const data = {name: 'ask_user', phase: 'result', toolCallId: id, result};
      const detail = {event: 'session.tool', payload: {sessionKey, stream: 'tool', data}};
      window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail}));
    }, id);
    await card.waitFor();
  }

  await draft.fill(text);
  await show('focus-escape');
  const liveDoesNotSteal = await focused(draft);
  await other.focus();
  await page.evaluate(() => {
    window.__askEscapeReachedPage = false;
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') window.__askEscapeReachedPage = true;
    }, {once: true});
  });
  await page.keyboard.press('Escape');
  await card.waitFor({state: 'detached'});
  const escape = await focused(draft);
  const escapedToPage = await page.evaluate(() => window.__askEscapeReachedPage);

  await show('focus-later');
  await later.focus();
  await page.keyboard.press('Enter');
  await card.waitFor({state: 'detached'});
  const laterReturned = await focused(draft);

  await show('focus-outside');
  await draft.focus();
  await page.keyboard.press('Escape');
  const outside = {open: await card.isVisible(), focus: await focused(draft)};
  const result = {liveDoesNotSteal, escape, escapedToPage, laterReturned, outside, draft: await draft.inputValue()};
  t.diagnostic(JSON.stringify(result));
  assert.deepEqual(result, {
    liveDoesNotSteal: true, escape: true, escapedToPage: false, laterReturned: true,
    outside: {open: true, focus: true}, draft: text,
  });
  assert.deepEqual(pageErrors, []);
});
