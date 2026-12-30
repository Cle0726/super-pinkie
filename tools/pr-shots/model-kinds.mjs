import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const out = path.resolve(process.argv[process.argv.indexOf('--out') + 1]);
fs.mkdirSync(out, {recursive: true});
const installed = H.installRealControlUi();
let server, browser;

// Fake only the gateway. The shell, model controls and settings are the installed UI.
function fixture() {
  const rows = [
    ['glm-5.3', 'GLM 5.3'], ['gpt-6-luna', 'GPT 6 Luna'], ['kimi-k3', 'Kimi K3'],
    ['claude-sonnet-5', 'Claude Sonnet 5'], ['gpt-5.6-terra', 'GPT 5.6 Terra'],
    ['gemini-3-pro', 'Gemini 3 Pro'], ['deepseek-v4.1-flash', 'DeepSeek V4.1 Flash'],
    ['glm-5.2', 'GLM 5.2'], ['claude-opus-5', 'Claude Opus 5'],
  ].map(([id, name]) => ({provider: 'official', id, name, contextWindow: 128000}));
  rows.push({provider: 'custom', id: 'glm-5.3', name: 'GLM 5.3'}, {provider: 'openai', id: 'gpt-6-luna', name: 'GPT 6 Luna'});
  const models = [
    ['official', 'gpt-image-2', 'image'], ['official', 'gemini-3.1-flash-image', 'image'],
    ['official', 'grok-imagine-image', 'image'], ['official', 'veo-3.1', 'video'],
    ['official', 'grok-imagine-video', 'video'], ['openai', 'gpt-image-2', 'image'], ['openai', 'sora-2', 'video'],
  ].map(([provider, id, kind]) => ({provider, id, name: id, kind, selected: provider === 'official' && ['gpt-image-2', 'veo-3.1'].includes(id)}));
  Object.defineProperty(window, '__realHarnessModels', {get: () => rows, set() {}});
  window.onlyOfficial = () => {
    rows.splice(rows.findIndex(m => m.provider !== 'official'));
    models.splice(models.findIndex(m => m.provider !== 'official'));
    window.dispatchEvent(new CustomEvent('pinkie:models-changed'));
  };
  window.writes = [];
  document.addEventListener('readystatechange', () => {
    if (document.readyState !== 'interactive') return;
    const proto = window.WebSocket.prototype, send = proto.send;
    proto.send = function (data) {
      const frame = JSON.parse(data);
      let payload;
      if (frame.method === 'pinkie.models.generation') {
        payload = {models, officialChat: rows.filter(r => r.provider === 'official').map(r => r.id)};
      } else if (frame.method === 'pinkie.models.setGeneration') {
        const model = frame.params.model;
        const {kind} = models.find(m => m.provider + '/' + m.id === model);
        for (const m of models) if (m.kind === kind) m.selected = m.provider + '/' + m.id === model;
        window.writes.push(model);
        payload = {kind, model};
      } else if (frame.method === 'config.get') {
        payload = {config: {agents: {defaults: {model: {primary: 'official/glm-5.3'}}}}, hash: 'fixture'};
      } else {
        if (frame.method === 'sessions.patch' || frame.method === 'config.apply') window.writes.push(frame.method);
        return send.call(this, data);
      }
      queueMicrotask(() => this._raw({type: 'res', id: frame.id, ok: true, payload}));
    };
  });
}

async function shot(page, name, target) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(220);
  const file = name + '.png';
  const png = await target.screenshot({path: path.join(out, file), animations: 'disabled'});
  const row = {name, file, os: process.platform, browser: browser.__pinkieEngine, width: png.readUInt32BE(16),
    height: png.readUInt32BE(20), bytes: png.length, sha256: createHash('sha256').update(png).digest('hex')};
  fs.appendFileSync(path.join(out, 'shots.jsonl'), JSON.stringify(row) + '\n');
  console.log(name);
}

try {
  server = await H.startRealUiServer({...installed, ports: [42171, 42172, 42173]});
  browser = await H.launchRealBrowser();
  for (const theme of ['day', 'night']) for (const scene of ['model-picker', 'settings']) {
    const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, scene, theme, {initScript: fixture});
    page.setDefaultTimeout(10000);
    try {
      if (scene === 'model-picker') {
        const menu = page.locator('details[open] [data-pinkie-picker-surface]:visible').first();
        const tab = kind => menu.locator('[data-pinkie-model-kind="' + kind + '"]');
        const brand = key => menu.locator('[data-pinkie-model-filter="' + key + '"]');
        const option = ref => menu.locator('.pinkie-fallback-catalog [data-chat-model-option="' + ref + '"]:visible');
        for (const side of ['both', 'official']) {
          if (side === 'official') {
            await page.evaluate(() => window.onlyOfficial());
            await menu.locator('.pinkie-fallback-catalog [data-chat-model-option="openai/sora-2"]').waitFor({state: 'detached'});
          }
          await tab('chat').click();
          await brand('official').click();
          await menu.locator('.pinkie-model-maker').first().waitFor();
          await shot(page, side + '-chat-' + theme, menu);
          if (side === 'both') {
            await brand('all').click();
            await shot(page, side + '-all-' + theme, menu);
          }
          for (const kind of ['image', 'video']) {
            await tab(kind).click();
            await menu.locator('[data-pinkie-generation="' + kind + '"][aria-pressed=true]:visible').first().waitFor();
            await shot(page, side + '-' + kind + '-' + theme, menu);
          }
          if (side === 'both') {
            const search = menu.locator('input[type=search]');
            await search.fill('gpt');
            await option('official/gpt-image-2').waitFor();
            await option('official/gpt-6-luna').waitFor();
            await shot(page, 'search-' + theme, menu);
            await search.fill('');
          } else {
            await option('official/grok-imagine-video').click();
            await menu.locator('[data-chat-model-option="official/grok-imagine-video"][aria-pressed=true]').waitFor();
            await tab('image').click();
            await option('official/gemini-3.1-flash-image').click();
            await menu.locator('[data-chat-model-option="official/gemini-3.1-flash-image"][aria-pressed=true]').waitFor();
            await tab('video').click();
            await menu.locator('[data-chat-model-option="official/grok-imagine-video"][aria-pressed=true]:visible').waitFor();
            assert.deepEqual(await page.evaluate(() => window.writes), ['official/grok-imagine-video', 'official/gemini-3.1-flash-image']);
          }
        }
      } else {
        const root = page.locator('#laolao-user-settings');
        await root.locator('.pinkie-user-settings__model-button').click();
        for (const [name, label] of [['chat', '官方模型'], ['image', '图片生成'], ['video', '视频生成']]) {
          await root.locator('.pinkie-user-settings__brand').filter({hasText: label}).first().click();
          await shot(page, 'settings-' + name + '-' + theme, root.locator('.pinkie-user-settings__card').filter({hasText: '模型与思考'}).first());
        }
        await root.locator('.pinkie-user-settings__model-choice:visible').filter({hasText: 'sora-2'}).click();
        await root.locator('.pinkie-user-settings__model-choice.is-selected:visible').filter({hasText: 'sora-2'}).waitFor();
        assert.deepEqual(await page.evaluate(() => window.writes), ['openai/sora-2']);
      }
      assert.deepEqual(pageErrors, []);
    } catch (error) {
      await page.screenshot({path: path.join(out, 'failure-' + scene + '-' + theme + '.png')});
      console.error(pageErrors);
      throw error;
    } finally { await context.close(); }
  }
} finally {
  await browser?.close();
  await server?.close();
  installed.cleanup();
}
