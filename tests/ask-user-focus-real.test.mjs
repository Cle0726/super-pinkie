import assert from 'node:assert/strict';
import test from 'node:test';
import {openNativeAsk} from './helpers/native-ask-fixture.mjs';

test('820px real ask card: Escape and Later return focus without replying or changing the draft', {timeout:120000}, async t => {
  const fixture=await openNativeAsk();
  t.after(()=>fixture.close());
  const {page,pageErrors,failedRequests}=fixture;
  page.setDefaultTimeout(7000);
  const draft = page.locator('.agent-chat__composer-combobox textarea').first();
  const card = page.locator('.laolao-ask');
  const other = card.getByRole('textbox');
  const later = card.getByRole('button', {name: '稍后再说'});
  const focused = locator => locator.evaluate(node => document.activeElement === node);
  const text = '合成草稿，不发送';
  async function show(id) {
    await fixture.sendEvent({id,question:'合成问题',multiSelect:true,options:[{label:'合成甲'},{label:'合成乙'}]});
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
  assert.deepEqual(await page.evaluate(() => window.__fake.log.filter(x=>x.method==='chat.send'||x.kind==='normal-send'||x.kind==='steer-request')), []);
  assert.deepEqual(failedRequests, []);
  assert.deepEqual(pageErrors, []);
});
