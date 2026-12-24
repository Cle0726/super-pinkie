import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {mountControlStyles} from './helpers/control-ui-native.mjs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';

const injection = ext => fileURLToPath(new URL(`../ui/injections/laolao-ask-user.${ext}`, import.meta.url));

test('820px real ask card: Escape and Later return focus without replying or changing the draft', async t => {
  const browser = await playwright().chromium.launch({headless: true});
  t.after(() => browser.close());
  const context = await browser.newContext({viewport: {width: 820, height: 480}, deviceScaleFactor: 1.25});
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  // Give the real injection a session URL and localStorage without booting a kernel.
  const url = 'https://ask-fixture.invalid/?session=agent%3Amain%3Aask-fixture';
  await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
    ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
    : route.abort());
  await page.goto(url);
  await page.setContent(`<!doctype html><html data-theme-mode="light" data-laolao-mode="chat"><body>
    <form class="agent-chat__input" style="position:fixed;inset:auto 24px 24px">
      <div class="agent-chat__composer-combobox"><textarea rows="3"></textarea></div>
    </form>
  </body></html>`);
  await mountControlStyles(page, await controlStyles('.laolao-ask'));
  await page.evaluate(() => {
    const form = document.querySelector('form');
    window.askReplies = [];
    form.addEventListener('submit', event => { event.preventDefault(); window.askReplies.push('submit'); });
    form.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isTrusted) window.askReplies.push('composer Enter');
    });
  });
  await page.addScriptTag({path: injection('js')});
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
  assert.deepEqual(await page.evaluate(() => window.askReplies), []);
  assert.deepEqual(pageErrors, []);
});
