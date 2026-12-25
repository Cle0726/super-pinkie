import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('学习台背一背：焦点在选项时 Enter 和空格选答案，不提交旧选项', async t => {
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
      const {context, page} = await openRealScenePage(browser, server.origin, 'home-learning', theme);
      try {
        page.setDefaultTimeout(20_000);   // 这条查的是按键，不是速度；Windows CI 忙时打开学习台那一下就能超过 8 秒
        await assertRealPageLoaded(page);
        await page.evaluate(() => {
          document.documentElement.setAttribute('data-pinkie-desk-preview', '');
          const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest.bind(sidebar);
          window.testDrillAnswers = [];
          sidebar.gwRequest = (method, params, ...args) => {
            if (method === 'pinkie.learning.notes.toc') return Promise.resolve({inbox: 0, today: {count: 1}, exams: []});
            if (method === 'pinkie.learning.notes.list') return Promise.resolve({notes: []});
            if (method === 'pinkie.learning.drill.settings.get') return Promise.resolve({soundDefault: false});
            if (method === 'pinkie.learning.drill.session') return Promise.resolve({
              sessionId: 'choice-key', items: [{itemId: 'choice-one', cardRef: {book: 'notes', noteId: 'note-1'}, mode: 'choice', strength: 1,
                prompt: '三加四等于多少？', options: ['六', '七', '八'], answer: 1, reveal: {question: '三加四等于多少？', answer: '七'}}],
            });
            if (method === 'pinkie.learning.drill.answer') { window.testDrillAnswers.push(params); return Promise.resolve({stars: 0, requeue: false}); }
            return request(method, params, ...args);
          };
        });
        await page.locator('.pinkie-desk-entry').filter({visible: true}).first().click();
        await page.setViewportSize({width, height: 820});
        await page.getByRole('button', {name: '笔记本', exact: true}).click();
        await page.getByRole('button', {name: '背一背', exact: true}).click();
        const drill = page.locator('#pinkie-study-desk .pk-drill');
        const first = drill.getByRole('button', {name: /六/});
        const second = drill.getByRole('button', {name: /七/});
        await first.click();
        assert.equal(await first.getAttribute('aria-pressed'), 'true');
        await page.keyboard.press('Tab');
        assert.ok(await second.evaluate(el => el === document.activeElement));
        await page.keyboard.press('Enter');
        assert.equal(await second.getAttribute('aria-pressed'), 'true', 'Enter must select the focused answer without grading the previous one');
        assert.deepEqual(await page.evaluate(() => window.testDrillAnswers), []);
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Space');
        assert.equal(await first.getAttribute('aria-pressed'), 'true');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Space');
        assert.equal(await second.getAttribute('aria-pressed'), 'true');
        assert.deepEqual(await page.evaluate(() => window.testDrillAnswers), []);
        await drill.getByRole('button', {name: '检查', exact: true}).focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => window.testDrillAnswers.length === 1);
        assert.deepEqual(await page.evaluate(() => window.testDrillAnswers.map(({itemId, correct}) => ({itemId, correct}))), [{itemId: 'choice-one', correct: true}]);
      } finally { await context.close(); }
    });
  }
});
