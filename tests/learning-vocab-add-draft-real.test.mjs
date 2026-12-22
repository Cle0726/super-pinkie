import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('生词本：上一次加入完成时不抹掉下一份草稿', async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + 'px ' + theme, async () => {
      const {context, page} = await openRealScenePage(browser, server.origin, 'study-desk', theme);
      try {
        await assertRealPageLoaded(page);
        await page.setViewportSize({width, height: 820});
        await page.evaluate(() => {
          const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest.bind(sidebar);
          const added = [], pending = [];
          window.vocabTest = {pending, finish() {
            const {text, resolve} = pending.shift();
            const word = {id: String(added.length), word: text, meaning: '合成释义', status: 'ready'};
            added.push(word);
            resolve({added: [word], duplicates: []});
          }};
          sidebar.gwRequest = (method, params, ...args) => {
            if (method === 'pinkie.learning.vocab.list') return Promise.resolve({words: [...added]});
            if (method === 'pinkie.learning.vocab.add') return new Promise(resolve => pending.push({text: params.text, resolve}));
            return request(method, params, ...args);
          };
        });
        await page.getByRole('button', {name: '生词本', exact: true}).first().click({timeout: 10000});
        const book = page.locator('.pinkie-desk-vocab');
        await book.getByRole('button', {name:'管理', exact:true}).click({timeout:10000});
        const draft = book.getByRole('textbox', {name:'要加入生词本的单词或短语'});
        const add = book.getByRole('button', {name:'加入生词本'});
        await draft.fill('    ambulance    ', {timeout:10000});
        await add.click();
        await page.waitForFunction(() => window.vocabTest.pending[0]?.text === 'ambulance');
        await draft.fill('look forward to 期待');
        const close = page.getByRole('dialog', {name:'生词本管理'}).getByRole('button', {name:'关闭', exact:true});
        await close.focus();
        await page.evaluate(() => window.vocabTest.finish());
        await page.waitForFunction(() => !document.querySelector('.v-add-button')?.disabled);
        assert.equal(await draft.inputValue(), 'look forward to 期待');
        assert.ok(await close.evaluate(el => el === document.activeElement), 'late reply must not take focus from Close');
        assert.ok(await book.getByText('ambulance', {exact:true}).first().count());
        await add.click();
        await page.waitForFunction(() => window.vocabTest.pending[0]?.text === 'look forward to 期待');
        await page.evaluate(() => window.vocabTest.finish());
        await page.waitForFunction(() => !document.querySelector('.v-add-button')?.disabled);
        assert.equal(await draft.inputValue(), '');
      } finally { await context.close(); }
    });
  }
});
