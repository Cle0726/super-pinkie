import assert from 'node:assert/strict';
import test from 'node:test';
import {createPracticeState, normalizePractice} from '../services/mode-architecture/learning-practice.mjs';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

async function openMathLab(page) {
  const spec = normalizePractice({kind: 'math_check', visual: {operation: 'derivative', expression: 'x^2'}});
  await page.evaluate(async spec => {
    // Model a committed run with a slow response, plus the normal save-conflict retry.
    const sessionKey = 'agent:learning:dashboard:practice-order';
    const inline = {v: 1, id: 'practice-order', kind: spec.kind, title: spec.title, sessionKey};
    const visual = {...spec, revision: 1};
    const fixture = window.__practiceOrderFixture = {runs: [], conflicts: 0, saves: []};
    const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest;
    sidebar.gwRequest = async (method, params, ...args) => {
      if (method === 'pinkie.learning.practice.list') return {items: []};
      if (method === 'pinkie.learning.practice.open') return {inline};
      if (method === 'pinkie.learning.inline.get') return {visual: structuredClone(visual)};
      if (method === 'pinkie.learning.inline.save') {
        if (params.revision !== visual.revision) {
          fixture.conflicts++;
          throw Error('交互内容已更新，请重新读取后保存');
        }
        visual.state = {...visual.state, ...params.state, result: null};
        visual.revision++;
        fixture.saves.push(visual.state.expression);
        return {visual: structuredClone(visual)};
      }
      if (method === 'pinkie.learning.practice.run') {
        if (params.revision !== visual.revision) throw Error('交互内容已更新，请重新读取后运行');
        fixture.runs.push(visual.state.expression);
        visual.state.result = {result: visual.state.expression === 'x^2' ? '2*x' : '3*x^2', message: ''};
        visual.revision++;
        const response = {visual: structuredClone(visual)};
        if (fixture.runs.length === 1) return new Promise(resolve => { fixture.release = () => resolve(response); });
        return response;
      }
      return request.call(sidebar, method, params, ...args);
    };
    await window.__pinkieLearningPractice.open(sessionKey);
  }, {...spec, state: createPracticeState(spec)});
  await page.getByRole('button', {name: '数学', exact: true}).click();
}

test('a late math verification cannot overwrite an edit whose save already finished', {timeout: 120_000}, async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) await t.test(width + ' ' + theme, async () => {
    const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme);
    try {
      await page.setViewportSize({width, height: 840});
      await openMathLab(page);
      const card = page.locator('.pinkie-learning-inline');
      const run = card.getByRole('button', {name: '运行核验', exact: true});
      const expression = card.getByRole('textbox', {name: '表达式', exact: true});
      const output = card.locator('.pinkie-practice-output');
      const status = card.getByRole('status');
      assert.equal(await expression.inputValue(), 'x^2');
      await run.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => typeof window.__practiceOrderFixture.release === 'function');
      await expression.fill('x^3');
      await status.getByText('已保存', {exact: true}).waitFor();
      await page.evaluate(() => window.__practiceOrderFixture.release());
      await page.waitForFunction(() => {
        const status = document.querySelector('.pinkie-learning-inline [role="status"]')?.textContent;
        return ['输入已修改，请重新运行', '核验完成'].includes(status);
      });
      assert.equal(await expression.inputValue(), 'x^3', 'late response must not take the editor back to x^2');
      assert.equal(await output.count(), 0, 'the old derivative must not appear');
      assert.equal(await expression.evaluate(el => el === document.activeElement), true);
      assert.equal(await status.textContent(), '输入已修改，请重新运行');
      await run.press('Enter');
      await output.getByText('3*x^2', {exact: true}).waitFor();
      assert.deepEqual(await page.evaluate(() => {
        const {runs, conflicts, saves} = window.__practiceOrderFixture;
        return {runs, conflicts, saves};
      }), {runs: ['x^2', 'x^3'], conflicts: 1, saves: ['x^3']});
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
});
