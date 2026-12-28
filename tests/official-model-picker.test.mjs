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

test('the same model on both sides stays two choices, and each one keeps its own route', () => {
  const source = fs.readFileSync(new URL('../ui/injections/laolao-model-picker.js', import.meta.url), 'utf8')
    .replace(/\}\)\(\);\s*$/, 'window.__test = {fallbackModelName, modelSelectionPatch};})();');
  const window = {addEventListener() {}, removeEventListener() {}};
  vm.runInNewContext(source, {window, document: {addEventListener() {}}, requestAnimationFrame() {}});
  const api = window.__laolaoModelPickerCatalog;
  const catalog = [
    {provider: 'custom', id: 'glm-5.2', name: 'GLM 5.2'},
    {provider: 'official', id: 'glm-5.2', name: 'GLM 5.2'},
    {provider: 'official', id: 'kimi-k3', name: 'Kimi K3'},
    {provider: 'relay', id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash'},
    {provider: 'relay2', id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash'},
    // Different IDs that read the same are told apart too.
    {provider: 'custom', id: 'vendor/hy4-flash-thinking', name: 'Hy4 Flash'},
    {provider: 'official', id: 'hy4-flash', name: 'Hy4 Flash'},
  ];
  for (const rows of [catalog, catalog.toReversed()]) {
    for (const selected of ['', 'custom/glm-5.2', 'official/glm-5.2']) {
      const shown = api.present(rows, selected);
      const names = Object.fromEntries(shown.map(row => [`${row.provider}/${row.id}`, row.name]));
      assert.equal(names['custom/glm-5.2'], 'GLM 5.2');
      assert.equal(names['official/glm-5.2'], 'GLM 5.2 · 官方');
      assert.equal(names['official/hy4-flash'], 'Hy4 Flash · 官方');
      assert.equal(names['official/kimi-k3'], 'Kimi K3', 'no mark when only one side has the model');
      assert.equal(shown.filter(row => row.id === 'deepseek-v4.1-flash').length, 1, 'two of my own routes still fold');
      for (const route of ['custom/glm-5.2', 'official/glm-5.2']) {
        const row = shown.filter(item => item.sources.includes(route));
        assert.equal(row.length, 1);
        assert.deepEqual([...row[0].sources], [route]);
        assert.equal(window.__test.modelSelectionPatch(route, row[0].family ? route : '', rows).model, route);
      }
    }
  }
  const label = (modelProvider, model) => window.__test.fallbackModelName({models: catalog, session: {modelProvider, model}});
  assert.equal(label('official', 'glm-5.2'), 'GLM 5.2 · 官方');
  assert.equal(label('custom', 'glm-5.2'), 'GLM 5.2');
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
  await menu.locator('[data-pinkie-model-filter="official"]').click();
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

test('desktop picker keeps official and own models apart and calls the one that was picked', {timeout: 300_000}, async t => {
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
        {id: 'glm-5.2', provider: 'custom', name: 'GLM 5.2'},
        {id: 'glm-5.2', provider: 'official', name: 'GLM 5.2'},
        {id: 'kimi-k3', provider: 'official', name: 'Kimi K3'},
        {id: 'gpt-5.2', provider: 'custom', name: 'GPT 5.2'},
      ];
      Object.defineProperty(window, '__realHarnessModels', {get: () => rows, set() {}});
    },
  });
  const menu = page.locator('details[open]').filter({has: page.locator('.pinkie-model-filters')}).first();
  const tab = name => menu.locator(`[data-pinkie-model-filter="${name}"]`);
  const visible = () => menu.locator('.pinkie-fallback-catalog [data-chat-model-option]:visible')
    .evaluateAll(rows => rows.map(row => `${row.dataset.chatModelOption} ${row.textContent}`).sort());
  await tab('official').waitFor();
  assert.equal(await tab('official').textContent(), '官方模型');
  // The new tab is on screen without scrolling and its label is not clipped.
  const box = await tab('official').evaluate(node => {
    const own = node.getBoundingClientRect(), bar = node.parentElement.getBoundingClientRect();
    return {inside: own.left >= bar.left - 1 && own.right <= bar.right + 1, clipped: node.scrollWidth > node.clientWidth + 1, height: Math.round(own.height)};
  });
  assert.deepEqual([box.inside, box.clipped], [true, false], JSON.stringify(box));
  await tab('official').click();
  assert.deepEqual(await visible(), ['official/glm-5.2 GLM 5.2 · 官方', 'official/kimi-k3 Kimi K3']);
  await tab('zai').click();
  assert.deepEqual(await visible(), ['custom/glm-5.2 GLM 5.2']);
  await page.evaluate(() => {
    window.__fake.state.savedModels = [];
    for (const socket of window.__fake.state.sockets) {
      const send = socket.send;
      socket.send = function (data) {
        const frame = JSON.parse(data);
        if (frame.method === 'sessions.patch' && frame.params.model) window.__fake.state.savedModels.push(frame.params.model);
        return send.call(this, data);
      };
    }
  });
  const pick = async (filter, route) => {
    const count = await page.evaluate(() => window.__fake.state.savedModels.length);
    await tab(filter).click();
    await menu.locator(`.pinkie-fallback-catalog [data-chat-model-option="${route}"]`).click();
    await page.waitForFunction(n => window.__fake.state.savedModels.length > n, count);
    return page.evaluate(() => window.__fake.state.savedModels.at(-1));
  };
  assert.equal(await pick('zai', 'custom/glm-5.2'), 'custom/glm-5.2');
  if (!(await menu.count())) await page.locator('details.chat-controls__model > summary, details.chat-controls__model-picker > summary').first().click();
  assert.equal(await pick('official', 'official/glm-5.2'), 'official/glm-5.2');
  assert.deepEqual(pageErrors, []);
});

test('desktop picker sorts models into categories by what they make', {timeout: 300_000}, async t => {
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
        {id: 'glm-5.2', provider: 'official', name: 'GLM 5.2'},
        {id: 'gpt-5.2', provider: 'custom', name: 'GPT 5.2'},
        {id: 'gpt-image-2', provider: 'official', name: 'GPT Image 2'},
        {id: 'veo-3.1', provider: 'official', name: 'Veo 3.1'},
        {id: 'tts-1', provider: 'custom', name: 'TTS 1'},
      ];
      Object.defineProperty(window, '__realHarnessModels', {get: () => rows, set() {}});
    },
  });
  const menu = page.locator('details[open]').filter({has: page.locator('.pinkie-model-kinds')}).first();
  const kind = name => menu.locator(`[data-pinkie-model-kind="${name}"]`);
  const visible = () => menu.locator('.pinkie-fallback-catalog [data-chat-model-option]:visible')
    .evaluateAll(rows => rows.map(row => row.dataset.chatModelOption).sort());
  const note = menu.locator('.pinkie-model-kind-note');
  await kind('chat').waitFor();
  assert.deepEqual(await menu.locator('[data-pinkie-model-kind]').allTextContents(), ['对话', '图片生成', '视频生成', '语音']);
  await menu.locator('[data-pinkie-model-filter="all"]').click();
  assert.deepEqual(await visible(), ['custom/gpt-5.2', 'official/glm-5.2']);
  assert.equal(await note.count(), 0);
  await kind('image').click();
  assert.deepEqual(await visible(), ['official/gpt-image-2']);
  assert.equal(await note.isVisible(), true);
  // The category row sits above the brand tabs and every label fits without scrolling.
  const layout = await menu.locator('.pinkie-model-kinds').evaluate(bar => {
    const box = bar.getBoundingClientRect(), tabs = [...bar.children].map(tab => tab.getBoundingClientRect());
    const filters = bar.parentElement.querySelector('.pinkie-model-filters:not(.pinkie-model-kinds)').getBoundingClientRect();
    const list = bar.parentElement.querySelector('.pinkie-fallback-catalog [data-chat-model-option]:not([hidden])').getBoundingClientRect();
    const hint = bar.parentElement.querySelector('.pinkie-model-kind-note').getBoundingClientRect();
    return {
      bar: [box.width, box.height].map(Math.round), tabs: tabs.map(tab => [tab.left - box.left, tab.width, tab.height].map(Math.round)),
      overflow: bar.scrollWidth - bar.clientWidth, noteHeight: Math.round(hint.height),
      order: box.bottom <= hint.top + 1 && hint.bottom <= filters.top + 1 && filters.bottom <= list.top + 1,
    };
  });
  t.diagnostic(`category layout ${JSON.stringify(layout)}`);
  assert.equal(layout.order, true, JSON.stringify(layout));
  assert.ok(layout.overflow <= 1, JSON.stringify(layout));
  await kind('video').click();
  assert.deepEqual(await visible(), ['official/veo-3.1']);
  await kind('voice').click();
  assert.deepEqual(await visible(), ['custom/tts-1']);
  await menu.locator('.chat-controls__model-search:visible').fill('gpt');
  // Search redraws on the next frame, unlike the tabs, so wait for the list before reading it.
  await menu.locator('.pinkie-fallback-catalog [data-chat-model-option="custom/gpt-5.2"]').waitFor({state: 'visible'});
  assert.deepEqual(await visible(), ['custom/gpt-5.2', 'official/gpt-image-2']);
  assert.equal(await note.count(), 0);
  await menu.locator('.chat-controls__model-search:visible').fill('');
  await kind('chat').click();
  await menu.locator('[data-pinkie-model-filter="official"]').click();
  assert.deepEqual(await visible(), ['official/glm-5.2']);
  assert.deepEqual(pageErrors, []);
});
