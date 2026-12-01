// 用户 11-30 (ui4 dev-build bug 1 & 3): engine menu dev-build issues.
// Bug 3: upstream plan/auth-method labels (e.g. "ChatGPT Plus Subscription", "Custom API endpoint") are the engine
// service's own English text and were shown verbatim in the menu's engine notes. Now a small known-label table
// translates the common ones to Chinese; anything unrecognised is shown as-is (never invented/mistranslated).
// Bug 1: the "+ 再加一个账号" / "+ 把现在这一套记成乐手" / "+ 更多引擎" rows used .pk-eng-menu__item--row (a flex
// row that puts title and note on the SAME line, designed for short name + short status). With the longer note
// text these rows carry, title and note got crushed onto one line. Dropping --row restores the default
// .pk-eng-menu__item grid layout: title and note on separate lines, like every other add row in the menu.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const read = name => fs.readFileSync(fileURLToPath(new URL('../ui/injections/' + name, import.meta.url)), 'utf8');
const js = read('laolao-metre-engine.js');
const css = read('laolao-metre-engine.css');

test('known upstream plan/auth labels are translated to Chinese; unknown ones pass through', () => {
  assert.match(js, /PLAN_ZH_EXACT/, 'laolao-metre-engine.js: has a known-label translation table');
  assert.match(js, /ChatGPT Plus 订阅/, 'laolao-metre-engine.js: translates the common ChatGPT Plus Subscription label');
  assert.match(js, /自定义接口/, 'laolao-metre-engine.js: translates Custom API endpoint');
});

test('the three "+" account/player/registry rows no longer force title and note onto one crushed line', () => {
  assert.doesNotMatch(js, /pk-eng-menu__item--row pk-eng-menu__item--add/, 'laolao-metre-engine.js: the add rows no longer use the row layout');
  assert.match(js, /pk-eng-menu__item pk-eng-menu__item--add/, 'laolao-metre-engine.js: the add rows keep their own styling hook');
});

async function openMenu(browser, catalog) {
  const tab = await browser.newPage({viewport: {width: 1024, height: 700}});
  try {
    const page = `<!doctype html><html data-laolao-mode="metre"><head><style>${css}</style></head><body style="margin:0">
      <div class="chat-main" style="position:relative;height:100vh"><div class="chat-thread">native</div>
      <div class="agent-chat__composer-controls"><div class="pinkie-chip pinkie-baton"></div></div></div></body></html>`;
    await tab.route('http://127.0.0.1:30210/**', route => route.fulfill({contentType: 'text/html', body: page}));
    await tab.goto('http://127.0.0.1:30210/chat?session=agent%3Ametre%3Azh');
    await tab.evaluate(catalog => {
      window.__laolaoToast = () => {};
      window.__laolaoSidebar = {gwRequest: async method => {
        if (method === 'pinkie.engines.session') return {sessionKey: 'agent:metre:zh', pref: {engine: 'metre'}, summary: null, error: '', service: {running: true}};
        if (method === 'pinkie.engines.catalog') return catalog;
        return {};
      }};
    }, catalog);
    await tab.addScriptTag({content: js});
    const chip = tab.locator('.agent-chat__composer-controls > .pk-eng-chip');
    await chip.waitFor({timeout: 10_000});
    await chip.click();
    await tab.locator('.pk-eng-menu .pk-eng-menu__item').first().waitFor({timeout: 10_000});
    return tab;
  } catch (error) { await tab.close(); throw error; }
}

test('in a browser: an account signed in with "ChatGPT Plus Subscription" shows the Chinese translation, not the English original', {timeout: 60_000}, async t => {
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  try {
    const catalog = {enabled: true, running: true, source: 'live', levels: [], engines: [
      {id: 'codex', name: 'Codex', state: 'ready', text: '', plan: 'ChatGPT Plus Subscription', version: '0.172.0',
        enabled: true, installed: true, signedIn: true, quota: {state: 'unknown'}, setup: {canInstall: false, canAuthenticate: false},
        guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false}, models: [{slug: 'm1', name: 'M1', isDefault: true}]},
    ]};
    const tab = await openMenu(browser, catalog);
    try {
      const note = await tab.locator('.pk-eng-menu__item', {hasText: 'Codex'}).locator('.pk-eng-menu__note').textContent();
      assert.match(note, /ChatGPT Plus 订阅/, `the note shows the Chinese translation (got: ${note})`);
      assert.doesNotMatch(note, /\bSubscription\b/, `the English word "Subscription" is not shown verbatim (got: ${note})`);
    } finally { await tab.close(); }
  } finally { await browser.close(); }
});

test('in a browser: an unrecognised upstream plan label is shown as-is, never dropped or mistranslated', {timeout: 60_000}, async t => {
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  try {
    const catalog = {enabled: true, running: true, source: 'live', levels: [], engines: [
      {id: 'cursor', name: 'Cursor', state: 'ready', text: '', plan: 'Some Brand New Tier We Have Never Heard Of', version: '1.0.0',
        enabled: true, installed: true, signedIn: true, quota: {state: 'unknown'}, setup: {canInstall: false, canAuthenticate: false},
        guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false}, models: [{slug: 'm1', name: 'M1', isDefault: true}]},
    ]};
    const tab = await openMenu(browser, catalog);
    try {
      const note = await tab.locator('.pk-eng-menu__item', {hasText: 'Cursor'}).locator('.pk-eng-menu__note').textContent();
      assert.match(note, /Some Brand New Tier We Have Never Heard Of/, `unknown labels pass through unchanged (got: ${note})`);
    } finally { await tab.close(); }
  } finally { await browser.close(); }
});

test('in a browser: the "+ 再加一个账号" row title and note sit on separate lines, not crushed together', {timeout: 60_000}, async t => {
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  try {
    const row = (id, name) => ({id, name, state: 'ready', text: '', enabled: true, installed: true, signedIn: true, quota: {state: 'unknown'},
      setup: {canInstall: false, canAuthenticate: false}, guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false},
      models: [{slug: 'm1', name: 'M1', isDefault: true}]});
    const catalog = {enabled: true, running: true, source: 'live', levels: [], engines: [row('claudeAgent', 'Claude Code'), row('codex', 'Codex')],
      accountEngines: [{id: 'claudeAgent', name: 'Claude Code'}, {id: 'codex', name: 'Codex'}, {id: 'antigravity', name: 'Antigravity'}, {id: 'cursor', name: 'Cursor'}]};
    const tab = await openMenu(browser, catalog);
    try {
      const addRow = tab.locator('.pk-eng-menu__item--add', {hasText: '再加一个账号'});
      await addRow.waitFor({timeout: 10_000});
      const name = addRow.locator('.pk-eng-menu__name'), note = addRow.locator('.pk-eng-menu__note');
      const [nameBox, noteBox] = await Promise.all([name.boundingBox(), note.boundingBox()]);
      assert.ok(nameBox && noteBox, 'both the name and the note render');
      assert.ok(noteBox.y - nameBox.y > 8, `title and note are on separate lines (name y=${nameBox.y}, note y=${noteBox.y})`);
      assert.equal(await addRow.evaluate(el => el.classList.contains('pk-eng-menu__item--row')), false, 'the add row no longer uses the crushed single-line layout');
    } finally { await tab.close(); }
  } finally { await browser.close(); }
});
