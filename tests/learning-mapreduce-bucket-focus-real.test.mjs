import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('词频实验：键盘放入桶后，焦点仍在同一个桶的按钮上', async t => {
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
        await assertRealPageLoaded(page);
        await page.setViewportSize({width, height: 820});
        await page.evaluate(() => {
          const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest.bind(sidebar);
          const visual = {revision: 1, definition: {workers: 2}, state: {input: 'cat dog', assignments: {}, phase: 'map'}};
          sidebar.gwRequest = (method, params, ...args) => {
            if (method === 'pinkie.learning.inline.get') return Promise.resolve({visual: structuredClone(visual)});
            if (method === 'pinkie.learning.inline.save') {
              visual.revision++;
              Object.assign(visual.state, {...params.state, assignments: {...visual.state.assignments, ...params.state.assignments}});
              return Promise.resolve({visual: structuredClone(visual)});
            }
            return request(method, params, ...args);
          };
          const desk = window.__pinkieStudyDesk, deskRequest = desk.request.bind(desk);
          desk.request = (method, params, ...args) => {
            if (method === 'chat.history' && params.sessionKey === desk.conversationKey()) {
              const inline = {v: 1, kind: 'mapreduce_lab', id: 'bucket-focus', sessionKey: params.sessionKey, title: '词频实验'};
              return Promise.resolve({messages: [{role: 'toolResult', content: JSON.stringify({inline})}]});
            }
            return deskRequest(method, params, ...args);
          };
          document.documentElement.setAttribute('data-pinkie-desk-preview', '');
          desk.go('deskchat');
        });
        const card = page.locator('#pinkie-desk-chat [data-pinkie-learning-id="bucket-focus"]');
        const cat = card.getByRole('button', {name: '(cat, 1)', exact: true});
        const first = card.getByRole('button', {name: '放入桶 1', exact: true});
        const second = card.getByRole('button', {name: '放入桶 2', exact: true});
        const focused = button => button.evaluate(el => el === document.activeElement);
        await cat.focus();
        await page.keyboard.press('Enter');
        assert.ok(await focused(first));
        await page.keyboard.press('Tab');
        assert.ok(await focused(second));
        await page.keyboard.press('Enter');
        assert.equal(await card.locator('[data-pinkie-bucket="1"]').getByRole('button', {name: '(cat, 1)', exact: true}).count(), 1);
        assert.ok(await focused(second), 'focus must stay on bucket 2, not body or the first bucket');
        await page.keyboard.press('Shift+Tab');
        assert.ok(await focused(first), 'keyboard navigation can continue between buckets');
      } finally { await context.close(); }
    });
  }
});
