import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './visual/lib/real-harness.mjs';

test('Metre drawer responds immediately and the animated quote stays below navigation and board', {timeout: 180000}, async () => {
  const installed = H.installRealControlUi(); let server, browser;
  try {
    server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: H.REPO_ROOT, runDir: installed.runDir});
    browser = await H.launchRealBrowser();
    const {page, context} = await H.openRealScenePage(browser, server.origin, 'metre-board', 'night', {
      initScript: () => { localStorage.removeItem('pinkie.motion.reduce.v1'); localStorage.removeItem('laolao:motion-preference'); },
    });
    try {
      await page.emulateMedia({reducedMotion: 'no-preference'});
      await page.setViewportSize({width: 1024, height: 800});
      await page.evaluate(() => window.__pinkieMetreBoard.close());
      await page.waitForTimeout(500);
      await page.click('.topbar-nav-toggle');
      const immediate = await page.evaluate(async () => {
        await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
        const nav = document.querySelector('.shell-nav');
        return {left: nav.getBoundingClientRect().left, opacity: Number(getComputedStyle(nav).opacity)};
      });
      assert.ok(immediate.left >= -1 && immediate.opacity > .99, `drawer must be visible without waiting for transition: ${JSON.stringify(immediate)}`);
      await page.evaluate(() => window.__pinkieMetreBoard.open());
      await page.waitForTimeout(300);
      const stack = await page.evaluate(() => {
        const line = document.createElement('p');
        line.innerHTML = '<span class=pk-metre-ch>X</span>';
        document.querySelector('main.content').append(line);
        window.PinkieMetreStage.melody(line);
        const layer = document.querySelector('.pk-metre-fly');
        if (!layer) throw new Error('melody did not create its animated layer');
        layer.style.pointerEvents = 'auto';
        const at = (x, y) => document.elementsFromPoint(x, y).map(el => el.className?.toString() || el.tagName);
        const nav = at(100, 200), board = at(700, 200);
        layer.remove(); line.remove(); return {nav, board};
      });
      assert.ok(stack.nav.indexOf('pk-metre-fly') >= 0 && stack.nav.some(s => s.includes('sidebar')), JSON.stringify(stack.nav));
      assert.ok(stack.board.indexOf('pk-metre-fly') >= 0 && stack.board.some(s => s.includes('pk-metre-board')), JSON.stringify(stack.board));
      assert.ok(stack.board.indexOf('shell-nav-backdrop') >= 0 && stack.board.indexOf('shell-nav-backdrop') < stack.board.indexOf('pk-metre-fly'), JSON.stringify(stack.board));
      assert.ok(stack.nav.findIndex(s => s.includes('sidebar')) < stack.nav.indexOf('pk-metre-fly'), `quote covers sidebar: ${JSON.stringify(stack.nav)}`);
      assert.ok(stack.board.findIndex(s => s.includes('pk-metre-board')) < stack.board.indexOf('pk-metre-fly'), `quote covers board: ${JSON.stringify(stack.board)}`);
      await page.evaluate(() => { window.__pinkieMetreBoard.close(); document.querySelector('.topbar-nav-toggle').click(); });
      await page.setViewportSize({width: 820, height: 800});
      await page.waitForTimeout(500);
      await page.click('.topbar-nav-toggle');
      const narrow = await page.evaluate(async () => {
        await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
        const nav = document.querySelector('.shell-nav');
        return {left: nav.getBoundingClientRect().left, opacity: Number(getComputedStyle(nav).opacity)};
      });
      assert.ok(narrow.left >= -1 && narrow.opacity > .99, `820px drawer must open immediately: ${JSON.stringify(narrow)}`);
      await page.evaluate(() => window.__pinkieMetreBoard.open());
      await page.waitForSelector('#pk-metre-board.is-overlay');
      const narrowStack = await page.evaluate(() => {
        const line = document.createElement('p'); line.innerHTML = '<span class=pk-metre-ch>X</span>';
        document.querySelector('main.content').append(line); window.PinkieMetreStage.melody(line);
        const layer = document.querySelector('.pk-metre-fly'); layer.style.pointerEvents = 'auto';
        const at = (x, y) => document.elementsFromPoint(x, y).map(el => el.className?.toString() || el.tagName);
        const nav = at(100, 200), board = at(700, 200); layer.remove(); line.remove(); return {nav, board};
      });
      for (const [stack, target] of [[narrowStack.nav, 'sidebar'], [narrowStack.board, 'pk-metre-board'], [narrowStack.board, 'shell-nav-backdrop']]) {
        const subject = stack.findIndex(s => s.includes(target)), quote = stack.indexOf('pk-metre-fly');
        assert.ok(subject >= 0 && quote >= 0 && subject < quote, `${target}: ${JSON.stringify(stack)}`);
      }
      await page.evaluate(() => window.__pinkieMetreBoard.close());
      await page.setViewportSize({width: 1440, height: 800});
      await page.waitForTimeout(500);
      const desktop = await page.evaluate(() => {
        const line = document.createElement('p'); line.innerHTML = '<span class=pk-metre-ch>X</span>';
        document.querySelector('main.content').append(line); window.PinkieMetreStage.melody(line);
        const layer = document.querySelector('.pk-metre-fly'); layer.style.pointerEvents = 'auto';
        const at = (x, y) => document.elementsFromPoint(x, y).map(el => el.className?.toString() || el.tagName);
        const nav = at(100, 200), content = at(700, 200); layer.remove(); line.remove(); return {nav, content};
      });
      assert.ok(desktop.nav.findIndex(s => s.includes('sidebar')) < desktop.nav.indexOf('pk-metre-fly'), `quote covers desktop sidebar: ${JSON.stringify(desktop.nav)}`);
      assert.equal(desktop.content[0], 'pk-metre-fly', `animation must remain above the home content: ${JSON.stringify(desktop.content)}`);
    } finally { await context.close(); }
  } finally { await browser?.close(); await server?.close(); installed.cleanup(); }
});
