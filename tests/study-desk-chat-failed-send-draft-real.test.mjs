import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('学习台：发送失败只恢复未碰过的草稿，不覆盖等待期间的新输入或主动清空', async t => {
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
        await page.setViewportSize({width, height: 840});
        await page.evaluate(() => {
          const sidebar = window.__laolaoSidebar;
          const original = sidebar.gwRequest.bind(sidebar);
          sidebar.gwRequest = (method, ...args) => {
            if (method === 'chat.send') return new Promise((_, reject) => {
              window.rejectDeskSend = () => { delete window.rejectDeskSend; reject(new Error('fixture refusal')); };
            });
            return original(method, ...args);
          };
          window.Pinkie.learning.desk.go('deskchat');
        });
        const chat = page.locator('#pinkie-desk-chat');
        const field = chat.getByRole('textbox', {name: '学习台聊天输入'});
        for (const action of ['untouched', 'rewrite', 'clear']) {
          await field.fill('先问这个');
          await field.press('Enter');
          await page.waitForFunction(() => typeof window.rejectDeskSend === 'function');
          assert.equal(await field.inputValue(), '');
          if (action !== 'untouched') await field.fill('下一题的草稿');
          if (action === 'clear') await field.fill('');
          await page.evaluate(() => window.rejectDeskSend());
          await chat.locator('.pk-chat-stop').waitFor({state: 'hidden'});
          assert.match(await chat.getByRole('status').textContent(), /fixture refusal/);
          const expected = action === 'untouched' ? '先问这个' : action === 'rewrite' ? '下一题的草稿' : '';
          assert.equal(await field.inputValue(), expected, action);
          assert.equal(await chat.locator('.pk-chat-send').isEnabled(), Boolean(expected), action);
        }
      } finally { await context.close(); }
    });
  }
});
