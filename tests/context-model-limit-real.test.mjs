import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createModelSetup} from '../services/mode-architecture/model-setup.mjs';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

test('context ring sets model-specific budgets without compacting or sending a message', {timeout: 300_000}, async t => {
  const ui = installRealControlUi();
  let browser, server;
  t.after(async () => {
    try { await browser?.close(); } finally {
      try { await server?.close(); } finally { ui.cleanup(); }
    }
  });
  server = await startRealUiServer({controlUiDir: ui.controlUiDir, runDir: ui.runDir});
  browser = await launchRealBrowser();
  for (const [theme, width] of [['day', 1280], ['night', 820]]) {
    const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme);
    try {
      const model = {id: 'vendor/newchat', name: '新月 · NewChat', contextWindow: 1000000, contextTokens: 1000000};
      const small = {id: 'small', contextWindow: 128000, contextTokens: 128000};
      const cfg = {models: {providers: {official: {models: [model, small]}}}};
      const setup = createModelSetup({stateDir: path.join(ui.runDir, theme),
        config: {current: () => cfg, async mutateConfigFile({mutate}) { await mutate(cfg); }}});
      const calls = [];
      await page.exposeFunction('limitFixture', async (method, params) => {
        calls.push(method);
        if (method === 'sessions.list') return {sessions: [{
          key: params.key, modelProvider: 'official', model: params.small ? small.id : model.id,
          contextTokens: params.small ? small.contextTokens : model.contextTokens, totalTokens: 128000,
        }]};
        if (method === 'pinkie.modelSetup.getContextLimit') return setup.getContextLimit(params);
        if (method === 'pinkie.modelSetup.setContextLimit') return setup.setContextLimit(params);
        throw Error(method);
      });
      await page.setViewportSize({width, height: 800});
      await page.evaluate(() => {
        const sidebar = window.__laolaoSidebar;
        const request = sidebar.gwRequest;
        sidebar.gwRequest = (method, params, timeout) => {
          if (method === 'sessions.list') return window.limitFixture(method, {
            key: window.__laolaoContextCompact.currentSessionKey(), small: window.__fake.state.small,
          });
          if (/^pinkie\.modelSetup\.|^sessions\.compact$|^chat\.send$/.test(method)) return window.limitFixture(method, params);
          return request(method, params, timeout);
        };
        window.dispatchEvent(new Event('laolao:sessions-changed'));
      });
      const ring = page.locator('.laolao-context-viewer > summary');
      const panel = page.locator('.laolao-context-viewer__popover.is-floating');
      const choices = panel.locator('.lcv-choices');
      const active = choices.locator('[aria-pressed="true"]');
      await ring.click();
      await choices.waitFor();
      assert.deepEqual(await choices.locator('button').allTextContents(), ['自动', '300K', '500K', '800K', '1M']);
      await choices.getByText('300K', {exact: true}).click();
      await panel.locator('.lcv-amount').filter({hasText:'300k'}).waitFor();
      assert.equal(model.contextTokens, 300000);
      assert.equal(await active.textContent(), '300K');
      assert.match(await ring.textContent(), /43%/);
      const rect = await panel.boundingBox();
      assert.ok(rect.y >= 0 && rect.x >= 0 && rect.x + rect.width <= width);
      if (process.env.PINKIE_LIMIT_SHOTS) {
        const folder = process.env.PINKIE_LIMIT_SHOTS;
        fs.mkdirSync(folder, {recursive: true});
        await page.mouse.move(5, 5);
        await page.screenshot({path: path.join(folder, `context-${theme}.png`)});
        await panel.screenshot({path: path.join(folder, `context-panel-${theme}.png`)});
      }
      await page.keyboard.press('Escape');
      await panel.waitFor({state:'hidden'});
      await ring.click();
      await choices.waitFor();
      assert.equal(await active.textContent(), '300K');
      await choices.getByText('自动', {exact: true}).click();
      await panel.locator('.lcv-amount').filter({hasText:'1M'}).waitFor();
      assert.equal(model.contextTokens, 1000000);
      await page.evaluate(() => { window.__fake.state.small = true; });
      await choices.getByText('500K', {exact: true}).click();
      await choices.getByText('64K', {exact:true}).waitFor();
      assert.equal(await choices.getByText('500K', {exact:true}).count(), 0);
      assert.equal(calls.filter(m => m === 'pinkie.modelSetup.setContextLimit').length, 2);
      assert.equal(calls.includes('sessions.compact') || calls.includes('chat.send'), false);
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  }
});
