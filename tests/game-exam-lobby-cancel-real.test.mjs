import assert from 'node:assert/strict';
import test from 'node:test';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';

test('考场：退出选卷弹层留在大厅，焦点回到对应试卷，不开始或放弃考试', async t => {
  const browser = await playwright()[process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'].launch({headless: true});
  t.after(() => browser.close());
  for (const theme of ['day', 'night']) for (const width of [390, 820]) await t.test(`${width}px · ${theme}`, async () => {
    const context = await browser.newContext({viewport: {width, height: 900}});
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(error.message));
      await page.route('**/*', route => route.abort());
      await page.route('http://game-fixture.test/', route => route.fulfill({contentType: 'text/html', body: '<!doctype html>'}));
      await page.goto('http://game-fixture.test/');
      // The bundled native game module registers and renders the view; the desk and backend are isolated.
      const night = theme === 'night';
      await page.setContent(`<!doctype html><html data-theme-mode="${night ? 'dark' : 'light'}"
        data-laolao-mode="learning"${night ? ' data-pinkie-night' : ''}><body>
        <main id="pinkie-study-desk" data-theme="${theme}"><section class="view"></section></main>
      </body></html>`);

      await page.evaluate(() => {
        // Keep the synthetic desk host via the native coexistence guard.
        // This inert marker is not a script request; the game views boot natively.
        const hostMarker = document.createElement('script');
        hostMarker.type = 'application/json';
        hostMarker.setAttribute('src', '/laolao-study-desk.js');
        document.head.append(hostMarker);
        const views = new Map();
        const pane = {view: 'gameexam'};
        window.unexpectedExamCalls = [];
        window.__pinkieStudyDesk = {
          registerView: (id, view) => views.set(id, view),
          pane: () => pane,
          go: view => { pane.view = view; },
        };
        window.examFixtureReady = () => views.has(pane.view);
        window.mountExamFixture = async () => {
          const runtime = await views.get(pane.view).mount(document.querySelector('.view'), {});
          // Match the desk's capture-phase contract: unhandled Escape exits the view.
          document.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || pane.view !== 'gameexam') return;
            runtime.keydown(event);
            if (!event.defaultPrevented) window.__pinkieStudyDesk.go('today');
          }, {capture: true});
        };
        window.__pinkieGame = {
          art: () => '',
          manifest: async () => ({}),
          forms: async () => [],
          state: async () => ({}),
          async call(method) {
            if (method === 'boss.state') return {daysLeft: 1};
            if (method === 'exam.papers') return {papers: [], real: [false, true].map((open, i) => ({
              paperId: 'fixture-' + i, title: '练习卷 ' + i, month: 6 + i, year: 2025,
              attempts: 1, lastAttemptId: 'prev-' + i, open, openAttemptId: open ? 'draft' : null,
            })), realStatus: {found: 2, ready: 2}};
            window.unexpectedExamCalls.push(method);
            throw new Error('unexpected exam action: ' + method);
          },
        };
      });
      await bootControlUi(page, () => window.__pinkieGameExam && window.examFixtureReady());
      await page.evaluate(() => window.mountExamFixture());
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
