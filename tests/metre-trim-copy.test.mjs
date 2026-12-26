import {bootNativeMetreEngine,metreEngineCss} from './helpers/native-metre-engine.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const file = name => fileURLToPath(new URL('../ui/injections/' + name, import.meta.url));

test('引擎浮层、关闭状态设置卡和总谱不渲染说明段落', {timeout: 30000}, async () => {
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  const channel = process.env.PINKIE_UI_CHANNEL || (process.platform === 'win32' ? 'msedge' : '');
  const browser = await launchRealBrowser(engine,playwright());
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    await page.route('http://127.0.0.1:30117/**', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!doctype html><html data-laolao-mode="metre"><body>
      <aside class="sidebar"><div class="laolao-session-controls"></div></aside>
      <main class="chat-main"><div class="chat-thread"></div><div class="agent-chat__composer-controls"><div class="pinkie-chip pinkie-baton"></div></div></main>
      <div class="pinkie-user-settings__engines"></div></body></html>`}));
    await page.goto('http://127.0.0.1:30117/chat?session=agent%3Ametre%3Atest');
    await page.evaluate(() => {
      window.__laolaoToast = () => {};
      window.__laolaoSidebar = {gwRequest: async method => method === 'pinkie.engines.session'
        ? {pref: {engine: 'metre'}, summary: null} : {enabled: false, running: false, levels: [], engines: []}};
      document.querySelector('.pinkie-user-settings__engines').pinkieKit = {
        row(parent, title, hint) {
          const item = document.createElement('div');
          item.textContent = title + hint;
          const control = document.createElement('div'); item.append(control); parent.append(item);
          return {item, control};
        },
        setPressed(node, value) { node.setAttribute('aria-pressed', String(value)); },
      };
    });
    await page.addStyleTag({content:await metreEngineCss()});await bootNativeMetreEngine(page);
    await page.locator('.agent-chat__composer-controls .pk-eng-chip').click();
    await page.locator('.pk-eng-menu__off').waitFor();
    const menu = await page.locator('.pk-eng-menu').innerText();
    assert.match(menu, /外部引擎未开启/);
    assert.match(menu, /默认/);
    for (const text of ['这段对话交给谁来做', '打开后才会下载', '用本机网关里配好的模型', '从公开的注册表里找别家的']) assert.ok(!menu.includes(text), text);
    const settings = await page.locator('.pinkie-user-settings__engines').innerText();
    assert.match(settings, /外部引擎/);
    assert.ok(!settings.includes('170MB'));
    assert.ok(!settings.includes('关着时什么都不下载'));

    await page.addScriptTag({path: file('laolao-metre-board.js')});
    await page.evaluate(() => window.__pinkieMetreBoard.open());
    const board = await page.locator('#pk-metre-board').innerText();
    assert.match(board, /总谱/);
    for (const text of ['一件事的全部声部', '这件事拆成的几支曲子', '从第一拍算起', '同时在奏的声部']) assert.ok(!board.includes(text), text);
    assert.equal(await page.locator('.pk-metre-board__note, .pk-metre-board__stat-hint').count(), 0);
  } finally { await browser.close(); }
});
