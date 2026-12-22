import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('考场：退出选卷弹层留在大厅，焦点回到对应试卷，不开始或放弃考试', {timeout: 180_000}, async t => {
  const installed = installRealControlUi();
  let browser, server;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const theme of ['day', 'night']) for (const width of [390, 820]) await t.test(`${width}px · ${theme}`, async () => {
    const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme);
    try {
      await assertRealPageLoaded(page);
      await page.setViewportSize({width, height: 900});
      await page.waitForFunction(() => window.__pinkieGameExam && window.__pinkieStudyDesk);
      await page.evaluate(() => {
        const game = window.__pinkieGame;
        const read = game.call.bind(game);
        window.unexpectedExamCalls = [];
        game.call = async (method, ...args) => {
          if (method === 'exam.papers') return {papers: [], real: [false, true].map((open, i) => ({
            paperId: 'fixture-' + i, title: '练习卷 ' + i, month: 6 + i, year: 2025,
            attempts: 1, lastAttemptId: 'prev-' + i, open, openAttemptId: open ? 'draft' : null,
          })), realStatus: {found: 2, ready: 2}};
          if (method.startsWith('exam.')) { window.unexpectedExamCalls.push(method); throw new Error('unexpected exam action: ' + method); }
          return read(method, ...args);
        };
        const url = new URL(location.href);
        url.searchParams.set('session', 'agent:learning:dashboard:exam-fixture');
        history.replaceState(history.state, '', url);
        document.documentElement.dataset.laolaoMode = 'learning';
        window.dispatchEvent(new Event('laolao:modechange'));
      });
      await page.waitForSelector('#pinkie-study-desk', {state: 'attached'});
      await page.evaluate(() => {
        document.documentElement.setAttribute('data-pinkie-desk-preview', '');
        window.__pinkieStudyDesk.go('gameexam');
      });
      const dialog = page.locator('.pke-lobby-modal');
      const dismiss = async (opener, by) => {
        if (by === 'Escape') await page.keyboard.press('Escape');
        else await dialog.getByRole('button', {name: by, exact: true}).click();
        assert.equal(await dialog.count(), 0, theme + ': only the popup closes');
        assert.equal(await page.evaluate(() => window.__pinkieStudyDesk.pane().view), 'gameexam', theme + ': keep exam lobby');
        assert.ok(await opener.evaluate(el => el === document.activeElement), theme + ': restore the matching paper');
      };
      for (const i of [0, 1]) {
        const chip = page.locator('.pke-chip').filter({has: page.locator('b', {hasText: i ? '07' : '06'})});
        await chip.click();
        await dialog.getByRole('button', {name: '取消', exact: true}).waitFor();
        await dismiss(chip, 'Escape');
        await page.keyboard.press('Enter');
        await dismiss(chip, '取消');
        if (i) {
          await page.keyboard.press('Enter');
          await dialog.getByRole('button', {name: '放弃草稿', exact: true}).click();
          for (const by of ['Escape', '再看看']) {
            if (by !== 'Escape') {
              await page.keyboard.press('Enter');
              await dialog.getByRole('button', {name: '放弃草稿', exact: true}).click();
            }
            await dialog.getByRole('button', {name: '再看看'}).waitFor();
            await dismiss(chip, by);
          }
        }
      }
      assert.deepEqual(await page.evaluate(() => window.unexpectedExamCalls), []);
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
});
