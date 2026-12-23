import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';
import {createExploreState, normalizeExplore} from '../services/mode-architecture/learning-explore.mjs';

async function openLab(page) {
  const spec = normalizeExplore({kind: 'timing_lab', visual: {device: 'jk', clocks: 4, inputs: {J: [0, 0, 0, 0], K: [0, 0, 0, 0]}}});
  await page.evaluate(async visual => {
    // Open the shipped practice picker; only the four learning RPC replies are in-memory.
    const sessionKey = 'agent:learning:dashboard:timing-keyboard';
    const inline = {v: 1, kind: visual.kind, id: 'timing-fixture', title: 'JK 触发器', sessionKey};
    const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest;
    sidebar.gwRequest = (method, params, ...args) => {
      if (method === 'pinkie.learning.practice.list') return Promise.resolve({items: []});
      if (method === 'pinkie.learning.practice.open') return Promise.resolve({inline});
      if (method === 'pinkie.learning.inline.get') return Promise.resolve({visual: structuredClone(visual)});
      if (method === 'pinkie.learning.inline.save') {
        visual.state = {...visual.state, ...params.state, inputs: {...visual.state.inputs, ...params.state.inputs}};
        return Promise.resolve({visual: structuredClone({...visual, revision: ++visual.revision})});
      }
      return request.call(sidebar, method, params, ...args);
    };
    await window.Pinkie.learning.practice.open(sessionKey);
  }, {...spec, state: createExploreState(spec), revision: 1});
  await page.getByRole('button', {name: 'JK 触发器', exact: true}).click();
  await page.locator('.pinkie-learning-inline').scrollIntoViewIfNeeded();
}

test('timing diagram keyboard edits preserve the current signal and clock across redraws', {timeout: 120_000}, async t => {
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
      await openLab(page);
      const name = (clock, value) => 'K 第 ' + clock + ' 个周期 = ' + value + '，点击切换';
      const cell = (clock, value) => page.getByRole('button', {name: name(clock, value), exact: true});
      const focusName = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
      await cell(2, 0).focus();
      await page.keyboard.down('Enter');
      try {
        await cell(2, 1).waitFor();
        assert.equal(await focusName(), name(2, 1), 'redraw must keep focus on K2');
        await page.keyboard.down('Enter'); // held key: not a second deliberate edit
      } finally { await page.keyboard.up('Enter'); }
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert.equal(await focusName(), name(2, 1), 'repeat must not toggle K2 back');
      await page.keyboard.press('Tab');
      assert.equal(await focusName(), name(3, 0), 'Tab advances from the edited cell');
      await page.keyboard.press('Space');
      await cell(3, 1).waitFor();
      assert.equal(await focusName(), name(3, 1), 'Space retains the next cell, not K2');
      await page.keyboard.press('Shift+Tab');
      assert.equal(await focusName(), name(2, 1));
      // A redraw while the focus is on the separate Q control must not reclaim K2.
      const oldCell = await cell(2, 1).elementHandle();
      const initial = page.getByRole('button', {name: /^初态 Q/});
      await initial.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(el => !el.isConnected, oldCell);
      assert.ok(await initial.evaluate(el => el === document.activeElement));
      await oldCell.dispose();
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
});
