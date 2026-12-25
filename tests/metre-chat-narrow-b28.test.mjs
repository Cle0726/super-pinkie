import {metreKeysCss} from './helpers/metre-native-style-subsets.mjs';
import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

// B28（uireview #218 记，main 已有）：1440 开着工作台时 Metre 聊天栏只有约 340px 宽——
// 1. 后台带短档也放不下，四格定宽 flex: none，最右「排队」被带子右沿截掉。→ 紧档：格子可缩、省略号，「排队」不缩。
// 2. 框下那排控件折成两行，外壳高了一行，工具键、发送 / 麦克风键按外壳下沿 49px 摆，就骑到输入框下框线上。
//    → 锚点定位挂在输入框本体下沿（laolao-metre-skin.css :714）；一行时位置和原来一样。
// 模型名截断本来就有省略号（laolao-workbench.css :518）和 title（laolao-model-picker.js :1743），这里不重复测。
const file = (name) => fileURLToPath(new URL('../ui/injections/' + name, import.meta.url));
const read = (name) => fs.readFileSync(file(name), 'utf8');

let shared = null;
async function sharedBrowser(t) {
  shared ??= (async () => {
    let lib;
    try { lib = playwright(); } catch { return {skip: 'Playwright is not installed here'}; }
    const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
    try { return {browser: await launchRealBrowser(engine, lib)}; }
    catch (error) { return {skip: 'no browser: ' + error.message.split('\n')[0]}; }
  })();
  const got = await shared;
  if (got.skip) { t.skip(got.skip); return null; }
  return got.browser;
}
after(async () => { const got = await shared; if (got?.browser) await got.browser.close(); });

test('B28: a narrow composer retains full queue and engine information in the popup', {timeout: 60_000}, async (t) => {
  const browser = await sharedBrowser(t); if (!browser) return;
  const page = await browser.newPage({viewport: {width: 1440, height: 800}});
  try {
    await page.setContent('<html data-laolao-mode="metre"><body><div class="chat-main"><section class="agent-chat__input" style="position:fixed;left:1076px;top:640px;width:340px"><div class="agent-chat__composer-controls"></div></section></div><openclaw-chat-pane></openclaw-chat-pane></body></html>');
    await page.addStyleTag({content: await metreKeysCss()});
    await page.evaluate(() => {
      document.querySelector('openclaw-chat-pane').state = {sessionKey: 'agent:metre:test', chatQueue: [1, 2, 3]};
      window.__pinkieRunStatus = {state: {key: 'agent:metre:test', status: {active: false}, conn: {online: true}}, refresh: async () => {}};
      window.__laolaoSidebar = {gwRequest: async () => ({enabled: true})};
      window.__pinkieMetreBoardData = {data: {sessions: [{external: true, engineName: 'Codex', state: 'fail'}, {external: true, engineName: 'Kiro', state: 'wait'}]}};
    });
    await page.addScriptTag({content: read('laolao-metre-backstage.js')});
    await page.evaluate(() => window.dispatchEvent(new Event('pinkie:run-view')));
    await page.click('.pk-metre-backstage');
    const r = await page.locator('.pk-bs__pop').evaluate((pop) => { const b = pop.getBoundingClientRect(); return {left: b.left, right: b.right, width: innerWidth, queue: pop.querySelector('[data-seg="queue"]').textContent, engine: pop.querySelector('[data-seg="eng"]').textContent}; });
    assert.ok(r.left >= 0 && r.right <= r.width, JSON.stringify(r)); assert.equal(r.queue, '\u6392\u961f 3'); assert.match(r.engine, /1 \u5931\u8d25/); assert.match(r.engine, /1 \u7b49\u4f60/);
  } finally { await page.close(); }
});

test('B28: the tools and send keys stay inside the input box when the control row under it wraps to two lines', {timeout: 60_000}, async (t) => {
  const browser = await sharedBrowser(t); if (!browser) return;
  const context = await browser.newContext({viewport: {width: 1440, height: 800}});
  try {
    const tab = await context.newPage();
    // 和真页面同样的结构：外壳 .agent-chat__input（定位祖先）里，输入框本体在上，框下一排控件；工具键、发送键绝对定位
    const ctl = (w) => `<span class="pk-fake-ctl" style="order:6;flex:none;width:${w}px;height:30px"></span>`;
    const body = `<!doctype html><html data-laolao-mode="metre"><head><style>${read('laolao-metre-skin.css')}</style></head>
      <body style="margin:0"><div class="agent-chat__composer-shell" style="position:fixed;left:40px;top:300px;width:780px"><section class="agent-chat__input">
        <div class="agent-chat__composer-combobox"><textarea placeholder="要做什么?"></textarea></div>
        <button class="pinkie-tray-btn" type="button" style="height:30px"><span>工具</span></button>${ctl(200)}${ctl(150)}${ctl(150)}
        <button class="chat-send-btn chat-send-btn--voice" type="button"></button></section></div></body></html>`;
    await tab.route('http://127.0.0.1:30129/**', (route) => route.fulfill({contentType: 'text/html', body}));
    await tab.goto('http://127.0.0.1:30129/chat');
    const supported = await tab.evaluate(() => CSS.supports('anchor-name: --a'));
    if (!supported) { t.skip('这个浏览器不支持锚点定位，走 bottom 49px 老路，和修之前一样'); return; }
    const look = (w) => tab.evaluate((width) => {
      document.querySelector('.agent-chat__composer-shell').style.width = width + 'px';
      const box = document.querySelector('.agent-chat__composer-combobox').getBoundingClientRect();
      const keys = ['.pinkie-tray-btn', '.chat-send-btn'].map((s) => document.querySelector(s).getBoundingClientRect());
      const rows = new Set([...document.querySelectorAll('.pk-fake-ctl')].map((n) => Math.round(n.getBoundingClientRect().top))).size;
      return {rows, gaps: keys.map((k) => Math.round(box.bottom - k.bottom)), inside: keys.every((k) => k.top >= box.top && k.bottom <= box.bottom - 2)};
    }, w);
    const dropRule = () => tab.evaluate(() => {
      for (const sheet of document.styleSheets) for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
        if (sheet.cssRules[i] instanceof CSSSupportsRule && /anchor-name/.test(sheet.cssRules[i].conditionText)) sheet.deleteRule(i);
      }
    });
    const wide = await look(780), narrow = await look(340);
    assert.equal(wide.rows, 1, '780 宽：框下控件一行');
    assert.equal(narrow.rows, 2, '340 宽：框下控件折成两行（B28 的场景）');
    assert.ok(narrow.inside, '两行时工具键、发送键仍在输入框里：离框下沿 ' + narrow.gaps.join(' / '));
    assert.deepEqual(narrow.gaps, wide.gaps, '两行时离框下沿的距离和一行时一样');
    // 反例：去掉锚点规则（修之前），一行时位置不变，两行时键掉到框线上
    await dropRule();
    const wideOld = await look(780), narrowOld = await look(340);
    for (const [a, b] of wide.gaps.map((g, i) => [g, wideOld.gaps[i]])) assert.ok(Math.abs(a - b) <= 1, `一行时和修之前一样（${wide.gaps} vs ${wideOld.gaps}）`);
    assert.equal(narrowOld.inside, false, '反例：没有锚点规则时两行就骑到框线上：离框下沿 ' + narrowOld.gaps.join(' / '));
  } finally { await context.close(); }
});
