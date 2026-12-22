import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const injection = name => fileURLToPath(new URL(`../ui/injections/${name}`, import.meta.url));

test('学习台笔记本：取消行内编辑后回焦原笔记，不保存草稿', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  for (const width of [390, 820]) for (const theme of ['day', 'night']) {
    await t.test(width + 'px ' + theme, async () => {
      const context = await browser.newContext({viewport: {width, height: 820}, colorScheme: theme === 'night' ? 'dark' : 'light'});
      try {
        const url = 'https://study-notes-fixture.invalid/?session=agent%3Alearning%3Astudy-notes';
        const page = await context.newPage();
        await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
          ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
          : route.abort());
        await page.goto(url);
        await page.setContent(`<!doctype html><html data-laolao-mode="learning" data-pinkie-desk-preview data-theme-mode="${theme === 'night' ? 'dark' : 'light'}"><body>
          <aside class="sidebar"><nav class="sidebar-nav"><div class="nav-section__items"></div></nav></aside>
          <main class="shell shell--chat"><openclaw-chat-pane></openclaw-chat-pane></main>
        </body></html>`);
        await page.addStyleTag({path: injection('laolao-study-desk.css')});
        await page.addStyleTag({path: injection('laolao-study-desk-notes.css')});
        page.setDefaultTimeout(8000);
        await page.evaluate(() => {
          const sidebar = window.__laolaoSidebar = {};
          window.testNoteWrites = 0;
          sidebar.gwRequest = (method, params) => {
            if (method === 'pinkie.learning.notes.toc') return Promise.resolve({inbox: 0, resting: 2, exams: []});
            if (method === 'pinkie.learning.notes.list') {
              const notes = params.view === 'resting' ? ['甲笔记', '乙笔记'].map((title, index) => ({id: String(index), title, content: title + '原正文'})) : [];
              return Promise.resolve({notes});
            }
            if (['pinkie.learning.notes.update', 'pinkie.learning.notes.save'].includes(method)) {
              window.testNoteWrites++;
              throw new Error('取消不应发送保存请求');
            }
            return Promise.resolve({});
          };
        });
        await page.addScriptTag({path: injection('laolao-study-desk.js')});
        await page.addScriptTag({path: injection('laolao-study-desk-notes.js')});
        await page.locator('.pinkie-desk-entry[title="回到学习台"]').click();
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
