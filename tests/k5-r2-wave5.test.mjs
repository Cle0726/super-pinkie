// R2 Wave 5 (real-browser QA round 2) regression tests.
// Each test pins one bug fixed in this batch and is written to fail on the old code:
//   1. message-actions: opaque popover / feedback input, wrapped native copy button
//   2. composer tray: English attach labels, welcome-screen clipping
//   3. process card: thinking label stuck on 正在思考 after the reply finished
//   4. phrases: OPENCLAW_* / `openclaw mcp` env leaks, MCP page code still protected in chat
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {messageActionRules, messageActionRule} from './helpers/native-message-actions-style.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const require = createRequire(import.meta.url);
const {createDocument} = require('./fixtures/mini-dom.cjs');

// ---------------------------------------------------------------- 1. message actions
const compact = value => value.replace(/\s/g, '');

test('R2-P1：消息菜单和反馈输入框用不透明底色，不再透出下面的代码和表格', async () => {
  assert.equal(compact((await messageActionRule('.pinkie-msg-menu')).background), 'var(--pk-solid,#fffafc)');
  const inputs = await messageActionRule('.pinkie-msg-edit__input,.pinkie-msg-feedback__input');
  assert.equal(compact(inputs.background), 'var(--pk-solid,#fff)');
  assert.doesNotMatch(inputs.background, /var\(--bg/);
  const night = await messageActionRule('html[data-pinkie-night] :is(.pinkie-msg-edit__input,.pinkie-msg-feedback__input)');
  assert.equal(night.background, 'rgb(31, 23, 35)');
  assert.equal(night.color, 'rgb(243, 233, 239)');
  // The one pre-existing opacity exception must not multiply in the native action rules.
  const actionRules = await messageActionRules();
  assert.equal(actionRules.reduce((sum, rule) => sum + rule.important.length, 0), 1);
});

test('R2-P1：cle-core c.5 把原生复制按钮包进 openclaw-tooltip 后，助手的重复复制按钮仍被收起', async () => {
  const rule = await messageActionRule('.chat-group.assistant .chat-group-footer-actions:has(.pinkie-msg-row) > :is(.chat-copy-btn,openclaw-tooltip:has(.chat-copy-btn))');
  assert.equal(rule.display, 'none');
  // The bare direct-child rule alone would leave the wrapped button visible.
  assert.ok(!(await messageActionRules()).some(rule => />\s*\.chat-copy-btn$/.test(rule.selector)));
  const {launchRealBrowser} = await import('./visual/lib/real-harness.mjs');
  const {messageActionStyleText} = await import('./helpers/native-message-actions-style.mjs');
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  try {
    const page = await browser.newPage();
    await page.setContent('<div class="chat-group assistant"><div class="chat-group-footer-actions"><div class="pinkie-msg-row"></div><button id="direct" class="chat-copy-btn">复制</button><openclaw-tooltip><span><button id="nested" class="chat-copy-btn">复制</button></span></openclaw-tooltip></div><div class="chat-bubble"><button id="body" class="chat-copy-btn">复制</button></div></div>');
    await page.addStyleTag({content: await messageActionStyleText()});
    assert.deepEqual(await page.evaluate(() => ['direct','nested','body'].map(id => getComputedStyle(document.getElementById(id)).display === 'none')), [true,true,false]);
  } finally {await browser.close();}

});

// ---------------------------------------------------------------- 2. composer tray
async function trayHarness({innerWidth = 1440, innerHeight = 900, anchorTop = 427, menuHeight = 455} = {}) {
  const {launchRealBrowser}=await import('./visual/lib/real-harness.mjs');
  const {bootNativeComposerTray}=await import('./helpers/native-composer-tray-fixture.mjs');
  const browser=await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  try {
    const page=await browser.newPage({viewport:{width:innerWidth,height:innerHeight}});
    const origin='http://composer-wave5-fixture.test';
    await page.route('**/*',route=>route.request().url()===origin+'/'?route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html><head><meta charset="utf-8"></head><body><div class="agent-chat__input"><div class="agent-chat__composer-actions"></div><div class="agent-chat__attach-menu-popover">'+['Take photo','Photo','File','照片'].map(label=>'<button class="agent-chat__attach-menu-option">'+label+'</button>').join('')+'</div></div></body></html>'}):route.abort());
    await page.goto(origin+'/');
    await bootNativeComposerTray(page);
    // Exercise the packaged geometry function with the same original fixture
    // geometry. The fixed menu reports its desired height even after placement.
    await page.evaluate(({anchorTop,menuHeight})=>{
      const trigger=document.querySelector('.pinkie-tray-btn');if(!trigger)throw Error('工具箱按钮没有挂上');
      trigger.getBoundingClientRect=()=>new DOMRect(200,anchorTop,40,28);
      const original=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'offsetHeight').get;
      Object.defineProperty(HTMLElement.prototype,'offsetHeight',{configurable:true,get(){return this.classList.contains('pinkie-tray')?menuHeight:original.call(this)}});
    },{anchorTop,menuHeight});
    await page.locator('.pinkie-tray-btn').click();
    const menu=page.locator('.pinkie-tray');
    await menu.waitFor();
    return {menu,page,close:()=>browser.close()};
  } catch(e){await browser.close();throw e;}
}

test('P1-N3：工具箱「添加」把上游英文附件名换成简短中文，已中文的原样保留', async t => {
  const h=await trayHarness();t.after(()=>h.close());
  assert.ok(await h.menu.count(), '工具箱没有打开');
  const names=await h.menu.locator('.pinkie-tray__tiles .pinkie-tray__name').allTextContents();
  assert.deepEqual(names,['拍照','图片','文件','照片']);
  const {nativeComposerCode}=await import('./helpers/native-composer-tray-fixture.mjs');
  const {tray}=await nativeComposerCode();
  assert.match(tray,/\{"take photo":`拍照`,photo:`图片`,file:`文件`\}/);
  assert.match(tray,/\[[^\]]+\.toLowerCase\(\)\]\|\|[\w$]+\([^)]*\)/);
});

test('P1-N3：欢迎页居中输入框上方放不下整托盘时，仍完整显示每一项（不被切掉底部的拆分视图）', async t => {
  const h=await trayHarness({innerWidth:1440,innerHeight:900,anchorTop:427,menuHeight:455});
  t.after(()=>h.close());
  const {menu}=h;
  assert.ok(await menu.count(), '工具箱没有打开');
  const {maxHeight,top}=await menu.evaluate(e=>({maxHeight:parseFloat(e.style.maxHeight),top:parseFloat(e.style.top)}));
  assert.ok(maxHeight>=455,`maxHeight ${maxHeight} 会把托盘切掉`);
  assert.ok(top>=8,`top ${top} 跑到视口上方`);
  assert.ok(top+455<=900-8,`top ${top} 让托盘底边超出视口`);
  const {nativeTrayRule}=await import('./helpers/native-composer-tray-style.mjs');
  assert.equal((await nativeTrayRule('.pinkie-tray')).overflow,'auto');
});

// ---------------------------------------------------------------- 3. process card
function cardHarness() {
  const session = 'agent:main:test', key = `pinkie:process:${session}:user1`;
  const document = createDocument();
  const proto = Object.getPrototypeOf(document.createElement('div'));
  if (!Object.getOwnPropertyDescriptor(proto, 'parentNode')) Object.defineProperty(proto, 'parentNode', {get() { return this.parentElement; }});
  const pane = document.createElement('openclaw-chat-pane');
  pane.requestUpdate = () => {};
  const card = document.createElement('div');
  card.className = 'chat-group chat-group--process';
  card.dataset.pinkieProcess = key;
  card.dataset.pinkieRowCount = '0';
  const details = document.createElement('details');
  details.className = 'pinkie-process'; details.dataset.live = '1'; details.open = true;
  const top = document.createElement('div');
  top.dataset.pinkieThinking = key; top.dataset.pinkieThinkingSeg = '0';
  const rows = document.createElement('div'); rows.className = 'pinkie-process__rows';
  const tail = document.createElement('div');
  tail.dataset.pinkieThinking = key; tail.dataset.pinkieThinkingSeg = '0'; tail.dataset.pinkieThinkingTail = '1';
  details.append(top, rows, tail); card.append(details); pane.append(card); document.body.append(pane);
  const listeners = new Map(), frames = [];
  let observer;
  const clock = {now: 1};
  const window = {
    addEventListener(name, handler) { listeners.set(name, handler); },
    Pinkie: {domWatch: {createObserver: (fn) => ({watch() { observer = fn; }, observe() { observer = fn; }, disconnect() {}}), poll: () => ({stop() {}})}},
    __pinkieChatViewport: {preserve(_pane, change) { return change(); }},
  };
  let script = read('ui/injections/laolao-process-card.js')
    .replace('window.__laolaoProcessCard = {store, keep, run, schedule};', 'window.__laolaoProcessCard = {store, keep, run, schedule, typing};');
  vm.runInNewContext(script, {
    window, document, location: {href: 'http://localhost/chat?session=' + encodeURIComponent(session)},
    localStorage: {getItem: () => '{}', setItem() {}}, Image: class {}, URL, CSS: {escape: (value) => value},
    performance: {now: () => clock.now}, matchMedia: () => ({matches: false}),
    MutationObserver: class { constructor(fn) { observer = fn; } observe() {} },
    requestAnimationFrame(fn) { frames.push(fn); return frames.length; }, cancelAnimationFrame() {},
    setTimeout() { return 0; }, clearTimeout() {}, setInterval() {}, console,
  });
  const flush = () => { for (let i = 0; i < 8 && frames.length; i++) for (const fn of frames.splice(0)) fn(); };
  const render = () => { window.__laolaoProcessCard.schedule(); flush(); };
  const send = (stream, data) => { listeners.get('pinkie:gateway-event')({detail: {event: 'agent', payload: {sessionKey: session, stream, data}}}); render(); };
  flush();
  return {window, card, key, clock, send, render,
    label: () => card.querySelector('.pinkie-thinking__label')?.textContent || '',
    live: () => card.querySelector('.pinkie-thinking')?.classList.contains('is-live')};
}

test('P1-3：回复结束时已播完的思考立刻收成「思考了」，不会卡在「正在思考 · Ns」', () => {
  const h = cardHarness();
  h.send('lifecycle', {phase: 'start'});
  h.send('thinking', {delta: '很长很长的思考'.repeat(200)});
  h.clock.now = 4000; h.render(); // typewriter finished, reading hold still running
  h.send('assistant', {delta: '回答正文'});
  h.send('lifecycle', {phase: 'end'});
  assert.match(h.label(), /^思考了/, `回复结束后仍显示 ${h.label()}`);
  assert.equal(h.live(), false);
  assert.deepEqual([...h.window.__laolaoProcessCard.typing.keys()], []);
  // Still settled long after the balloons popped.
  h.clock.now = 60000; h.render();
  assert.match(h.label(), /^思考了/);
});

test('P1-3：思考还在逐字播放时结束，不抢跑；播完并停留后照常自动折叠', () => {
  const h = cardHarness();
  h.send('lifecycle', {phase: 'start'});
  h.send('thinking', {delta: '很长很长的思考'.repeat(200)});
  h.send('assistant', {delta: '答'});
  h.send('lifecycle', {phase: 'end'});
  h.clock.now = 1000; h.render();
  assert.match(h.label(), /^正在思考/, '逐字播放中提前折掉了');
  assert.equal(h.live(), true);
  h.clock.now = 10000; h.render(); // typewriter done; the reading hold is still running
  assert.equal(h.live(), true);
  h.clock.now = 13000; h.render();
  assert.match(h.label(), /^思考了/, '播完停留后没有收起来');
  assert.equal(h.live(), false);
});

// ---------------------------------------------------------------- 4. phrases
function loadPhrases() {
  const source = read('ui/injections/laolao-phrases.js')
    .replace(/\}\)\(\);\s*$/, 'window.__phrasesTest = {localizeText};})();');
  const window = {addEventListener() {}, dispatchEvent() {}};
  const document = {readyState: 'loading', addEventListener() {}};
  class MutationObserver { observe() {} disconnect() {} }
  vm.runInNewContext(source, {
    window, document, MutationObserver, Node: {TEXT_NODE: 3, ELEMENT_NODE: 1}, NodeFilter: {SHOW_TEXT: 4},
    CustomEvent: class {}, console,
  });
  return window.__phrasesTest.localizeText;
}
const textNode = (nodeValue, parentElement) => ({nodeType: 3, nodeValue, parentElement});
function element(classes, parent = null, tag = 'span') {
  const node = {
    tagName: tag.toUpperCase(), classes: new Set(classes.split(/\s+/).filter(Boolean)), parentElement: parent,
    dataset: {}, setAttribute() {}, getAttribute() { return null; },
    matches(selector) { return selector.split(',').some((alt) => chain(node, alt.trim().split(/\s+/))); },
    closest(selector) {
      for (let current = node; current; current = current.parentElement) if (current.matches(selector)) return current;
      return null;
    },
  };
  return node;
}
function compound(node, part) {
  const match = /^([a-z-]*)((?:\.[\w-]+)*)$/i.exec(part);
  if (!match) return false;
  if (match[1] && node.tagName !== match[1].toUpperCase()) return false;
  return match[2].split('.').filter(Boolean).every((name) => node.classes.has(name));
}
function chain(node, parts) {
  if (!compound(node, parts.at(-1))) return false;
  let rest = parts.slice(0, -1);
  for (let ancestor = node.parentElement; rest.length && ancestor; ancestor = ancestor.parentElement) {
    if (compound(ancestor, rest.at(-1))) rest = rest.slice(0, -1);
  }
  return rest.length === 0;
}

test('P1-2：泄漏的 OPENCLAW_ 环境变量和 `openclaw mcp` 命令换成 CLE 品牌，已中文原样', () => {
  const localize = loadPhrases();
  const run = (text) => { const node = textNode(text, element('', null, 'div')); localize(node); localize(node); return node.nodeValue; };
  assert.equal(run('OPENCLAW_DISCORD_TOKEN'), 'CLE_DISCORD_TOKEN');
  assert.equal(run('set OPENCLAW_STATE_DIR=/tmp/x'), 'set CLE_STATE_DIR=/tmp/x');
  assert.equal(run('openclaw mcp status --verbose'), 'cle mcp status --verbose');
  assert.equal(run('openclaw mcp login <name>'), 'cle mcp login <name>');
  assert.equal(run('已经全是中文'), '已经全是中文');
});

test('P2-4：MCP 设置页里的命令 code 能本地化；聊天里的 code / pre 仍然 100% 保护', () => {
  const localize = loadPhrases();
  const run = (node) => { localize(node); localize(node); return node.nodeValue; };
  const mcpCode = element('', element('mcp-command-card', element('mcp-page', null, 'div'), 'div'), 'code');
  assert.equal(run(textNode('openclaw mcp status --verbose', mcpCode)), 'cle mcp status --verbose');

  // Chat bubbles keep every code block untouched, even the same command text.
  const chatCode = element('', element('chat-text', element('chat-bubble', element('chat-group assistant', null, 'div'), 'div'), 'div'), 'code');
  assert.equal(run(textNode('openclaw mcp status --verbose', chatCode)), 'openclaw mcp status --verbose');
  const chatPreCode = element('', element('pre', element('chat-text', element('chat-bubble', null, 'div'), 'div'), 'div'), 'code');
  assert.equal(run(textNode('OPENCLAW_STATE_DIR=/tmp/x', chatPreCode)), 'OPENCLAW_STATE_DIR=/tmp/x');
  // Even a stray code node inside the MCP page but under chat text stays protected.
  const mcpChatCode = element('', element('chat-text', element('mcp-page', null, 'div'), 'div'), 'code');
  assert.equal(run(textNode('OPENCLAW_DISCORD_TOKEN', mcpChatCode)), 'OPENCLAW_DISCORD_TOKEN');
});
