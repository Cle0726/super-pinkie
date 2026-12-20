import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('学习台笔记本：取消行内编辑后回焦原笔记，不保存草稿', async t => {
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
        page.setDefaultTimeout(8000);
        await assertRealPageLoaded(page);
        await page.evaluate(() => {
          const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest.bind(sidebar);
          window.testNoteWrites = 0;
          sidebar.gwRequest = (method, params, ...args) => {
            if (method === 'pinkie.learning.notes.toc') return Promise.resolve({inbox: 0, resting: 2, exams: []});
            if (method === 'pinkie.learning.notes.list') {
              const notes = params.view === 'resting' ? ['甲笔记', '乙笔记'].map((title, index) => ({id: String(index), title, content: title + '原正文'})) : [];
              return Promise.resolve({notes});
            }
            if (['pinkie.learning.notes.update', 'pinkie.learning.notes.save'].includes(method)) {
              window.testNoteWrites++;
              throw new Error('取消不应发送保存请求');
            }
            return request(method, params, ...args);
          };
        });
        await page.getByRole('button', {name: '回到学习台', exact: true}).filter({visible: true}).first().click();
        await page.setViewportSize({width, height: 820});
        await page.getByRole('button', {name: '笔记本', exact: true}).click();
        const notes = page.locator('.pinkie-desk-notes');
        const resting = notes.getByRole('button', {name: /^过几天/});
        const directory = notes.getByRole('button', {name: '目录', exact: true});
        await notes.getByRole('heading', {name: '收集箱', exact: true}).waitFor();
        if (await directory.isVisible() && !(await resting.isVisible())) await directory.click();
        await resting.click();
        const card = notes.getByRole('article', {name: '乙笔记', exact: true});
        const title = notes.getByRole('textbox', {name: '笔记标题', exact: true});
        const cancel = notes.getByRole('button', {name: '取消', exact: true});
        await card.focus();
        await page.keyboard.press('Enter');
        assert.ok(await title.evaluate(el => el === document.activeElement));
        await title.fill('不保存的标题');
        await cancel.focus();
        await page.keyboard.press('Enter');
        await title.waitFor({state: 'detached'});
        assert.match(await card.textContent(), /乙笔记原正文/);
        assert.equal(await page.evaluate(() => window.testNoteWrites), 0);
        assert.ok(await card.evaluate(el => el === document.activeElement), 'cancel must focus the same note card');
        await page.keyboard.press('Enter');
        assert.equal(await title.inputValue(), '乙笔记');
      } finally { await context.close(); }
    });
  }
});
