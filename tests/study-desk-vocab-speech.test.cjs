'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('生词本：考试筛选只停止新列表中已消失的朗读，返回对话后不续播', {timeout: 120_000}, async () => {
  const {isolatedService, launchWithHarness, playwright, startHarness} = await import('../tools/study-desk/harness.mjs');
  const service = await isolatedService();
  let harness, browser;
  try {
    service.store.vocab.write([
      {id: 'one', word: 'ambulance', meaning: '救护车', status: 'ready', exams: [{id: 'pretco-b', tier: '核心'}]},
      {id: 'two', word: 'reliable', meaning: '可靠的', status: 'ready', exams: [{id: 'cet4', tier: '核心'}]},
    ], {settings: {primary: 'pretco-b', exams: ['pretco-b', 'cet4']}});
    harness = await startHarness(service);
    const {chromium} = playwright();
    browser = await launchWithHarness(harness, () => chromium.launch({headless: true, channel: 'chrome'}));
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(harness.url).origin ? route.continue() : route.abort());
    // Do not exercise a real voice or send study text to a browser speech service.
    await page.addInitScript(() => {
      window.qaSpeech = {playing: null, utterances: []};
      window.speechSynthesis.cancel = () => { window.qaSpeech.playing = null; };
      window.speechSynthesis.speak = utterance => {
        window.qaSpeech.playing = utterance.text;
        window.qaSpeech.utterances.push(utterance);
      };
    });
    const voice = word => page.getByRole('button', {name: '朗读 ' + word, exact: true}).first();
    const current = () => page.evaluate(() => window.qaSpeech.playing);
    await page.goto(harness.url);
    await page.locator('#pinkie-study-desk').waitFor();
    await page.evaluate(() => window.Pinkie.learning.desk.go('vocab'));
    await voice('ambulance').click();
    await voice('reliable').click();
    await page.evaluate(() => window.qaSpeech.utterances[0].dispatchEvent(new Event('error')));
    assert.equal(await current(), 'reliable');
    const exam = page.getByLabel('按考试筛选');
    await exam.selectOption('cet4');
    await voice('ambulance').waitFor({state: 'detached'});
    assert.equal(await current(), 'reliable');
    await exam.selectOption('pretco-b');
    await voice('reliable').waitFor({state: 'detached'});
    assert.equal(await current(), null);
    await voice('ambulance').click();
    await page.getByRole('button', {name: '对话', exact: true}).first().click();
    assert.equal(await current(), null);
    await page.evaluate(() => window.Pinkie.learning.desk.go('vocab'));
    await voice('ambulance').waitFor();
    assert.equal(await current(), null);
  } finally {
    try { await browser?.close(); } finally { try { await harness?.close(); } finally { await service.close(); } }
  }
});
