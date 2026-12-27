import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createModelSetup} from '../services/mode-architecture/model-setup.mjs';
import {createModelSynchronizer} from '../services/mode-architecture/model-sync.mjs';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

function picker() {
  const window = {addEventListener() {}, removeEventListener() {}};
  const source = fs.readFileSync(new URL('../ui/injections/laolao-model-picker.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, {window, document: {addEventListener() {}}, requestAnimationFrame() {}});
  return window.__laolaoModelPickerCatalog;
}

test('a third-party alias cannot shadow an unknown official route; unavailable models stay hidden', () => {
  const api = picker();
  const catalog = [
    {provider: 'custom', id: 'snow-orchid'},
    {provider: 'official', id: 'snow-orchid'},
    {provider: 'official', id: 'blocked', available: false},
    {provider: 'custom', id: 'official/snow-orchid'},
  ];
  for (const rows of [catalog, catalog.toReversed()]) {
    const shown = api.present(rows);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].provider, 'official');
    assert.equal(shown[0].name, 'snow-orchid');
    assert.equal(api.group(shown[0]), '其他模型');
    assert.equal(api.present(rows, 'custom/snow-orchid')[0].provider, 'custom');
  }
});

test('official setup and subsequent discovery use the same directory, even beyond row 200', async t => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'official-models-'));
  t.after(() => fs.rmSync(stateDir, {recursive: true, force: true}));
  const cfg = {};
  let writes = 0;
  const config = {current: () => cfg, async mutateConfigFile({mutate}) {
    writes++; await mutate(cfg); return {nextConfig: cfg};
  }};
  const setup = createModelSetup({config, stateDir});
  const models = Array.from({length: 200}, (_, i) => `gpt-fixture-${i}`);
  models.push('snow-orchid', 'vendor/renamed');
  await setup.save({preset: 'official', apiKey: 'test-fixture', baseUrl: 'https://example.invalid/v1',
    models, defaultModel: 'snow-orchid'});
  const stored = cfg.models.providers.official.models;
  assert.equal(stored.length, models.length);
  assert.equal(cfg.agents.defaults.model.primary, 'official/snow-orchid');
  stored.find(entry => entry.id === 'vendor/renamed').name = '自己起的名字';
  const api = picker();
  const visible = () => api.present(stored.map(row => ({...row, provider: 'official'})));
  assert.ok(visible().some(row => row.id === 'snow-orchid'));
  const sync = createModelSynchronizer({runtime: {config}}, {fetchImpl: async () => Response.json({data: [
    {id: 'snow-orchid', display_name: '雪兰'},
    {id: 'vendor/renamed', name: '不要覆盖'},
    {id: 'vendor/new@fast', name: '高速版', context_length: 256000, reasoning_efforts: ['high']},
    {id: 'vendor/new@fast'}, {id: 'orchard', name: '<unsafe>'}, {id: 'vendor/no-name'},
    {id: 'vendor/../wrong'}, {id: 'photo-image'}, {id: 'retired', available: false},
  ]})});
  const report = await sync.sync();
  assert.equal(report.added, 3);
  assert.equal(report.unnamed, 0);
  const rows = new Map(visible().map(row => [row.id, row]));
  assert.equal(rows.get('snow-orchid').name, '雪兰');
  assert.equal(rows.get('vendor/renamed').name, '自己起的名字');
  assert.equal(rows.get('vendor/no-name').name, 'vendor/no-name');
  assert.equal(rows.get('orchard').name, 'orchard');
  const fast = rows.get('vendor/new@fast');
  assert.equal(fast.name, '高速版');
  assert.equal(fast.contextWindow, 256000);
  assert.deepEqual([...fast.compat.supportedReasoningEfforts], ['high']);
  assert.deepEqual([...fast.sources], ['official/vendor/new@fast']);
  assert.equal((await sync.sync({force: true})).added, 0);
  assert.equal(writes, 2, 'an unchanged poll must not rewrite the configuration');
});

test('desktop picker saves the full route and replaces an open catalog on account changes', {timeout: 300_000}, async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); } finally {
      try { await server?.close(); } finally { installed.cleanup(); }
    }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir});
  browser = await launchRealBrowser();
  const {page, pageErrors} = await openRealScenePage(browser, server.origin, 'model-picker', 'day', {
    initScript: () => {
      const rows = [
        {id: 'gpt-5.2', provider: 'openai', name: 'GPT 5.2'},
        {id: 'vendor/newchat', provider: 'official', name: '新月'},
        {id: 'blocked', provider: 'official', name: '不可用', available: false},
        {id: 'legacy', provider: 'custom', name: '第三方'},
      ];
      Object.defineProperty(window, '__realHarnessModels', {get: () => rows, set() {}});
    },
  });
  const menu = page.locator('details[open]').filter({has: page.locator('.pinkie-model-filters')}).first();
  const all = menu.locator('[data-pinkie-model-filter="all"]');
  await all.click();
  assert.equal(await all.textContent(), '全部 2');
  await menu.locator('[data-pinkie-model-filter="crossmodel"]').click();
  await menu.locator('.chat-controls__model-search:visible').fill('新月');
  const option = menu.locator('[data-chat-model-option="official/vendor/newchat"]:visible');
  await option.waitFor();
  // Capture the actual outgoing frame on the in-memory fake gateway, not a label or a DOM hint.
  await page.evaluate(() => {
    for (const socket of window.__fake.state.sockets) {
      const send = socket.send;
      socket.send = function (data) {
        const frame = JSON.parse(data);
        if (frame.method === 'sessions.patch') window.__fake.state.savedModel = frame.params.model;
        return send.call(this, data);
      };
    }
  });
  await option.click();
  await page.waitForFunction(() => window.__fake.state.savedModel);
  assert.equal(await page.evaluate(() => window.__fake.state.savedModel), 'official/vendor/newchat');
  await page.evaluate(() => {
    const rows = window.__realHarnessModels;
    rows.splice(0, rows.length, {id: 'spring-breeze', provider: 'official', name: '春风'});
    window.dispatchEvent(new CustomEvent('pinkie:models-changed'));
  });
  const catalog = menu.locator('.pinkie-fallback-catalog');
  await catalog.locator('[data-chat-model-option="official/spring-breeze"]').waitFor({state: 'attached'});
  assert.equal(await catalog.locator('[data-chat-model-option]').count(), 1);
  assert.deepEqual(pageErrors, []);
});
