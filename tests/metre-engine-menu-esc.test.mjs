// W17（K5-2 走查）：Metre 底栏引擎菜单打开后按 Esc 关不掉，只能点外面。
// 要求：菜单开着时 Esc 关菜单、焦点回到引擎芯片；Esc 不连带关别的（抽屉/总谱）；
// 菜单没开时 Esc 行为完全不变（别的组件照常收到、且没人被 preventDefault）。
//
// 用真实浏览器跑真实 ui/injections/laolao-metre-engine.js（假网关、隔离页面，不碰 18789），
// 先在页面里装一个「第三方 Esc 监听器」模拟抽屉/总谱，断言菜单开着时它收不到 Esc，
// 菜单关着时它照常收到（且 defaultPrevented === false）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {bootNativeMetreEngine,metreEngineCss,metreEngineOwnerCode} from './helpers/native-metre-engine.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';

const read = name => fs.readFileSync(fileURLToPath(new URL('../ui/injections/' + name, import.meta.url)), 'utf8');
const js=await metreEngineOwnerCode();
const css=await metreEngineCss();

// 静态护栏：Esc 监听只在本文件里、只在菜单开着时拦；别加新全局、新观察器、说明文字。
test('静态护栏：Esc 处理写在引擎脚本里，只作用于菜单开着时，不加新全局名/观察器', () => {
  assert.match(js,/addEventListener\(`keydown`,[\w$]+,!0\)/,'compiled window capture key listener');
  assert.match(js,/\.key!==`Escape`/,'menu handler guards Escape');
  assert.match(js,/stopImmediatePropagation\(\)/,'open menu swallows Esc');
  assert.match(js,/\.focus\(/,'focus returns to opener');
  assert.doesNotMatch(js, /window\.__[\p{ID_Continue}$]*\s*=(?!=|>)/u, 'no new window.__ global assignment');
  assert.doesNotMatch(js, /MutationObserver/, 'no new observer');
});

async function openPage(t) {
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return null; }
  let browser;
  try { browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium',lib); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return null; }
  const tab = await browser.newPage();
  const page = `<!doctype html><html data-laolao-mode="metre"><head><style>${css}</style></head><body>
    <div class="chat-main" style="position:relative;width:900px;height:700px"><div class="chat-thread">native</div>
    <div class="agent-chat__composer-controls"><div class="pinkie-chip pinkie-baton"></div></div></div>
    <div id="other-handler" data-open="0"></div></body></html>`;
  await tab.route('http://127.0.0.1:30217/**', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: page}));
  await tab.goto('http://127.0.0.1:30217/chat?session=agent%3Ametre%3Aesc');
  await tab.evaluate(() => {
    window.escLog = [];
    // 模拟抽屉/总谱的 Esc 监听器：记录自己有没有收到 Escape。
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      window.escLog.push({seen: true, prevented: event.defaultPrevented});
      document.getElementById('other-handler').dataset.open = '0';
    });
    document.getElementById('other-handler').dataset.open = '1';
    window.__laolaoToast = () => {};
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (method === 'pinkie.engines.session') return {sessionKey: params.sessionKey, pref: {engine: 'metre'}, summary: null, error: '', service: {running: true}};
      if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, source: 'live', levels: [], engines: [
        {id: 'codex', name: 'Codex · 本机网关', state: 'ready', text: '', enabled: true, installed: true, signedIn: true, quota: {state: 'ok'},
          setup: {canInstall: false, canAuthenticate: false}, guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false},
          models: [{slug: 'm1', name: 'Model One', isDefault: true}]}]};
      return {};
    }};
  });
  await bootNativeMetreEngine(tab);
  const chip = tab.locator('.agent-chat__composer-controls > .pk-eng-chip');
  await chip.waitFor({timeout: 10_000});
  return {browser, tab, chip};
}

test('in a browser: focus returned by Esc survives the next engine-dock repaint', {timeout: 60_000}, async t => {
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium',lib);
  const tab = await browser.newPage();
  const page = `<!doctype html><html data-laolao-mode="metre"><head><style>${css}</style></head><body>
    <div class="chat-main" style="position:relative;width:900px;height:700px"><div class="chat-thread">native</div>
    <section class="pk-eng-stage"><div class="pk-eng-controls"><span class="pk-eng-controls__left"></span><span class="pk-eng-controls__right"></span></div></section></div></body></html>`;
  await tab.route('http://127.0.0.1:30218/**', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: page}));
  await tab.goto('http://127.0.0.1:30218/chat?session=agent%3Ametre%3Aesc-repaint');
  await tab.evaluate(() => {
    window.__laolaoToast = () => {};
    let tick = 0;
    window.__laolaoSidebar = {gwRequest: async (method, params) => {
      if (method === 'pinkie.engines.session') return {sessionKey: params.sessionKey, pref: {engine: 'codex', model: 'm1', threadId: 't1'},
        summary: {status: 'done', changes: [], items: []}, error: '', service: {running: true}};
      if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, source: 'live', levels: [], engines: [
        {id: 'codex', name: 'Codex · 本机网关', state: 'ready', text: '', enabled: true, installed: true, signedIn: true, quota: {state: 'ok'},
          setup: {canInstall: false, canAuthenticate: false}, guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false},
          models: [{slug: 'm1', name: 'Model One', isDefault: true}]}]};
      return {};
    }};
    void tick;
  });
  try {
    await bootNativeMetreEngine(tab);
    const chip = tab.locator('.pk-eng-stage .pk-eng-controls__left > .pk-eng-chip').first();
    await chip.waitFor({timeout: 10_000});
    await chip.focus();
    // 等一次真实的定时 refresh 重画底栏（引擎台闲时 4 秒）。
    await tab.waitForTimeout(4600);
    assert.equal(await tab.evaluate(() => document.activeElement?.classList.contains('pk-eng-chip')), true,
      'focus on the engine chip survives a dock repaint');
  } finally { await browser.close(); }
});

test('in a browser: Esc closes the engine menu and focuses the chip; it does not touch other Esc handlers', {timeout: 60_000}, async t => {
  const ctx = await openPage(t);
  if (!ctx) return;
  const {browser, tab, chip} = ctx;
  try {
    await chip.click();
    await tab.locator('.pk-eng-menu .pk-eng-menu__item').first().waitFor({timeout: 10_000});
    assert.equal(await tab.locator('.pk-eng-menu').count(), 1, 'menu is open');
    // 焦点进菜单里，模拟用户用键盘在菜单里走。
    await tab.locator('.pk-eng-menu__item').first().focus();
    await tab.keyboard.press('Escape');
    await tab.waitForFunction(() => !document.querySelector('.pk-eng-menu'), null, {timeout: 3000});
    assert.equal(await tab.locator('.pk-eng-menu').count(), 0, 'Esc closed the menu');
    assert.equal(await tab.evaluate(() => document.activeElement?.classList.contains('pk-eng-chip')), true, 'focus returned to the chip');
    assert.deepEqual(await tab.evaluate(() => window.escLog), [], 'the open menu swallowed Esc: drawer/board never saw it');
    assert.equal(await tab.locator('#other-handler').getAttribute('data-open'), '1', 'the other handler did not close its panel');

    // 反例：菜单没开时按 Esc，行为完全不变——别的组件照常收到，且没人 preventDefault。
    await tab.keyboard.press('Escape');
    assert.deepEqual(await tab.evaluate(() => window.escLog), [{seen: true, prevented: false}], 'Esc passes through when the menu is closed');
    assert.equal(await tab.locator('#other-handler').getAttribute('data-open'), '0', 'the other handler still closes on Esc');
  } finally { await browser.close(); }
});
