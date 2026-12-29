import assert from 'node:assert/strict';
import {shoot} from './duet-scenes.mjs';

function mixed() {
  document.addEventListener('readystatechange', () => {
    if (document.readyState !== 'interactive') return;
    const proto = window.WebSocket.prototype, send = proto.send;
    let config = {agents:{defaults:{model:{primary:'official/glm-5.2'}}}};
    proto.send = function (data) {
      const frame = JSON.parse(data);
      if (!['config.get','config.apply'].includes(frame.method)) return send.call(this, data);
      if (frame.method === 'config.apply') config = JSON.parse(frame.params.raw);
      queueMicrotask(() => this._raw({type:'res', id:frame.id, ok:true, payload:{config, hash:'fixture', ok:true}}));
    };
  });
  const rows = [
    {provider:'official', id:'glm-5.2', name:'GLM 5.2'},
    {provider:'official', id:'kimi-k3', name:'Kimi K3'},
    {provider:'custom', id:'glm-5.2', name:'GLM 5.2'},
    {provider:'custom', id:'gpt-5.2', name:'GPT 5.2'},
    {provider:'official', id:'gpt-image-2', name:'GPT Image 2'},
    {provider:'official', id:'veo-3', name:'Veo 3'},
    {provider:'custom', id:'tts-1', name:'TTS 1'},
  ];
  Object.defineProperty(window, '__realHarnessModels', {get: () => rows, set() {}});
}
function official() {
  const rows = ['glm-5.2','kimi-k3','deepseek-v4-flash'].map((id,i) =>
    ({provider:'official', id, name:['GLM 5.2','Kimi K3','DeepSeek V4 Flash'][i]}));
  Object.defineProperty(window, '__realHarnessModels', {get: () => rows, set() {}});
}
function own() {
  const rows = ['glm-5.2','kimi-k3','gpt-5.2'].map((id,i) =>
    ({provider:'custom', id, name:['GLM 5.2','Kimi K3','GPT 5.2'][i]}));
  Object.defineProperty(window, '__realHarnessModels', {get: () => rows, set() {}});
}

await shoot('v2560', async scene => {
  for (const [init, label] of [[official,'只有官方'], [own,'只有自己的模型'], [mixed,'两边同名']]) {
    await scene('model-picker', init, async (page, save) => {
      const menu = page.locator('details[open] [data-pinkie-picker-surface]:visible').first();
      const tab = key => menu.locator(`[data-pinkie-model-filter="${key}"]`);
      await tab('all').waitFor();
      assert.equal(await tab('official').count(), init === own ? 0 : 1);
      await tab(init === official ? 'official' : 'all').click();
      const visible = menu.locator('.pinkie-fallback-catalog [data-chat-model-option]:visible');
      assert.equal(await visible.count(), init === mixed ? 4 : 3);
      await save(label, menu);
      if (init !== mixed) return;
      await menu.locator('input[type=search]').fill('glm');
      await page.waitForFunction(() => document.querySelectorAll('.pinkie-fallback-catalog [data-chat-model-option]:not([hidden])').length === 2);
      await save('搜索同名模型', menu);
    });
  }
  await scene('settings', mixed, async (page, save) => {
    const root = page.locator('#laolao-user-settings');
    const card = text => root.locator('.pinkie-user-settings__card').filter({hasText:text}).first();
    await root.locator('.pinkie-user-settings__model-button').click();
    const brands = root.locator('.pinkie-user-settings__brand');
    await brands.first().waitFor();
    assert.equal(await brands.first().innerText(), '官方模型');
    await brands.first().click();
    const choices = root.locator('.pinkie-user-settings__model-choice');
    assert.equal(await choices.count(), 4);
    assert.deepEqual((await root.locator('.pinkie-user-settings__model-choice:visible').allTextContents()).sort(), ['GLM 5.2 · 官方','Kimi K3']);
    assert.equal(await root.locator('.pinkie-user-settings__model-button').innerText(), 'GLM 5.2 · 官方');
    await save('设置 · 默认模型', card('模型与思考'));
    await brands.nth(1).click();
    assert.equal(await root.locator('.pinkie-user-settings__model-choice:visible').count(), 1);
    const about = card('关于与更新');
    assert.equal(await about.getByRole('link', {name:'cle0726.cv'}).getAttribute('href'), 'https://cle0726.cv/');
    await save('设置 · 关于与更新', about);
  });
});
