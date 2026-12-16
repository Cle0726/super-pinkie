import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {waitFirstFrame} from './helpers/browser-first-frame.mjs';

// 11-24 验收打回第 3 条：后台带写「网关 连着」，同一时刻总谱顶上却是「连接断了，正在重连」。两边要读同一份连接状态，
// 连接恢复后总谱的断线条和「此刻」必须一起恢复。流程：先断线，再恢复，再打开总谱；以及总谱开着时断线、恢复。
const file = (name) => fileURLToPath(new URL('../ui/injections/' + name, import.meta.url));
const read = (name) => fs.readFileSync(file(name), 'utf8');

// CI 提速：整个文件只起一个浏览器，各测试共用；隔离仍按测试走（每个测试自己开一个 context，结束就关）。
// B65（#96 L41）：浏览器在 before() 里起，并等它真的画出第一帧（helpers/browser-first-frame.mjs），都在任何测试的 60 s 之外。
// 原来第一次起浏览器放在第一条测试里，冷 runner 上 launch 44.9 / 49.9 s + 第一页 newPage 21.0 / 21.7 s 就超过 60 s，
// 断言和等待只要约 3 s（run 45947291015 portable-checks、45953565353 C.le. 内核、45929512920 C.le. 内核：sync-1 'test timed out after 60000ms'）。
// 等的是「浏览器能画页」这个条件，不是把测试的上限调大；没装 Playwright / 起不来时记下原因，每条测试同样跳过。
let browser = null, why = '';
before(async () => {
  let lib;
  try { lib = playwright(); } catch { why = 'Playwright is not installed here'; return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { why = 'no browser: ' + error.message.split('\n')[0]; return; }
  await waitFirstFrame(browser, `metre-backstage-sync (${engine})`);
}, {timeout: 120_000});
after(async () => { await browser?.close(); });
function sharedBrowser(t) {
  if (!browser) { t.skip(why || 'no browser'); return null; }
  return browser;
}

// 11-26 计时（#217）：前两条在 CI 上 50–60 s（本机 1–3 s），一次 60 s 超时。每一步打时间看慢在哪一步，不改任何断言。
// 每步完成立刻打一行（超时也能看出卡在哪一步之后），结束再打一行汇总。浏览器和第一帧都在 before() 里，sync-1 的 launch 不再含起浏览器。
function stopwatch(label) {
  const t0 = performance.now(); let last = t0; const laps = [];
  return {
    lap(step) { const now = performance.now(); const line = `${step} ${Math.round(now - last)}ms`; laps.push(line); last = now; console.log(`[timing ${label}] ${line} (at ${Math.round(now - t0)}ms)`); },
    done() { console.log(`[timing ${label}] total ${Math.round(performance.now() - t0)}ms: ${laps.join(' | ')}`); },
  };
}

test('the backstage band and the score read one connection state, so neither says the gateway is down after it came back', {timeout: 60_000}, async (t) => {
  const sw = stopwatch('sync-1');
  const browser = await sharedBrowser(t); if (!browser) return;
  sw.lap('launch');
  const context = await browser.newContext({viewport: {width: 1024, height: 720}});
  try {
    const tab = await context.newPage(); sw.lap('L29:newPage');
    const body = `<!doctype html><html data-laolao-mode="metre"><head><style>${read('laolao-metre-board.css')}\n${read('laolao-metre-keys.css')}</style></head>
      <body><main class="content" style="position:fixed;inset:0"></main><div class="chat-main"><section class="agent-chat__input" style="position:fixed;left:100px;top:560px;width:780px;height:92px"><div class="agent-chat__composer-controls"></div></section></div></body></html>`;
    await tab.route('http://127.0.0.1:30118/**', (route) => route.fulfill({contentType: 'text/html', body})); sw.lap('L32:route');
    await tab.goto('http://127.0.0.1:30118/chat?session=agent%3Ametre%3Atest'); sw.lap('L33:goto');
    await tab.evaluate(() => {
      window.CONN = {online: true, attempt: 0};
      window.calls = [];
      window.__pinkieRunStatus = {get state() { return {key: 'agent:metre:test', status: {active: false}, conn: {...window.CONN}}; }, refresh: async () => null};
      window.__laolaoSidebar = {gwRequest: async (method) => {
        window.calls.push(method);
        if (!window.CONN.online) throw new Error('offline');
        if (method === 'pinkie.metre.board') return {overview: {state: 'Metre 空闲', running: 0, limit: 4, started: 0, cap: 8, returned: 0, failed: 0}, sessions: [], pending: [], timeline: [], changes: [], runtime: {}, raw: []};
        if (method === 'pinkie.engines.status') return {enabled: false};
        return {};
      }};
    }); sw.lap('L45:stubs');
    for (const name of ['laolao-metre-board.js', 'laolao-metre-board-data.js', 'laolao-metre-backstage.js']) await tab.addScriptTag({content: read(name)}); sw.lap('L46:addScriptTag');
    const tick = () => tab.evaluate(() => window.dispatchEvent(new CustomEvent('pinkie:run-view', {detail: {}})));
    const band = () => tab.evaluate(() => document.querySelector('.pk-bs__pop')?.innerText.replace(/\s+/g, ' ') || '');
    const score = () => tab.evaluate(() => ({notice: document.querySelector('#pk-metre-board .pk-metre-board__notice')?.textContent || '', text: document.getElementById('pk-metre-board')?.innerText || '', stale: window.__pinkieMetreBoardData.stale}));
    await tick(); await tab.click('.pk-metre-backstage'); sw.lap('L50:tick');
    assert.match(await band(), /网关 连着/);
    // 1. 先断线，再恢复，再打开总谱
    await tab.evaluate(() => { window.CONN.online = false; window.dispatchEvent(new Event('pinkie:sidebar-gateway-lost')); }); sw.lap('L53:evaluate');
    await tick(); sw.lap('L54:tick');
    assert.match(await band(), /网关 断了/, 'the band follows the gateway store');
    await tab.evaluate(() => { window.CONN.online = true; window.dispatchEvent(new Event('pinkie:sidebar-gateway-ready')); }); sw.lap('L56:evaluate');
    await tick(); sw.lap('L57:tick');
    await tab.evaluate(() => window.__pinkieMetreBoard.open()); sw.lap('L58:evaluate');
    await tab.waitForFunction(() => window.calls.includes('pinkie.metre.board') && /Metre 空闲/.test(document.getElementById('pk-metre-board')?.innerText || ''), null, {timeout: 5000}); sw.lap('L59:waitForFunction');
    let s = await score();
    assert.equal(s.stale, false);
    assert.equal(s.notice, '', 'no 断线 strip once the gateway is back');
    assert.doesNotMatch(s.text, /连接断了/);
    assert.match(await band(), /网关 连着/);
    // 2. 总谱开着时断线：两边一起说断了；恢复：断线条和「此刻」一起恢复
    await tab.evaluate(() => { window.CONN.online = false; window.dispatchEvent(new Event('pinkie:sidebar-gateway-lost')); }); sw.lap('L66:evaluate');
    await tick(); sw.lap('L67:tick');
    s = await score();
    assert.match(s.notice, /连接断了/); assert.match(await band(), /网关 断了/);
    await tab.evaluate(() => { window.CONN.online = true; }); sw.lap('L70:evaluate');
    await tick(); sw.lap('L71:tick');
    await tab.waitForFunction(() => !document.querySelector('#pk-metre-board .pk-metre-board__notice') && /Metre 空闲/.test(document.getElementById('pk-metre-board')?.innerText || ''), null, {timeout: 5000}); sw.lap('L72:waitForFunction');
    assert.match(await band(), /网关 连着/);
    // 3. 连着、但这次总谱没读到：说「没读到」，不说「连接断了」
    await tab.evaluate(() => { const real = window.__laolaoSidebar.gwRequest; window.__laolaoSidebar.gwRequest = async (m, ...rest) => (m === 'pinkie.metre.board' ? Promise.reject(new Error('bad')) : real(m, ...rest)); window.__pinkieMetreBoardData.refresh(); }); sw.lap('L75:evaluate');
    await tab.waitForFunction(() => /没读到/.test(document.querySelector('#pk-metre-board .pk-metre-board__notice')?.textContent || ''), null, {timeout: 5000}); sw.lap('L76:waitForFunction');
    assert.doesNotMatch((await score()).text, /连接断了/);
  } finally { await context.close(); sw.lap('close'); sw.done(); }
});

// 11-24 复验第 1 条：「不同步」两个方向都要认。页面以为在跑（停止键亮着、chatRunId 有值）、后台却空闲——这正是用户最常碰到的「转圈不停」；
// 以及后台在跑、页面停着。超过 3 秒都显示「不同步」和「同步」键；对上以后（页面自己被清掉，或者点了同步）说 2 秒「已和后台对齐」再回常态。
test('the band calls out an unsynced round in both directions after 3 seconds, and says it is aligned again for 2 seconds', {timeout: 60_000}, async (t) => {
  const sw = stopwatch('sync-2');
  const browser = await sharedBrowser(t); if (!browser) return;
  sw.lap('launch');
  const context = await browser.newContext({viewport: {width: 1024, height: 720}});
  try {
    const tab = await context.newPage(); sw.lap('L91:newPage');
    const body = `<!doctype html><html data-laolao-mode="metre"><head><style>${read('laolao-metre-keys.css')}</style></head>
      <body><main class="content" style="position:fixed;inset:0"></main><div class="chat-main"><section class="agent-chat__input" style="position:fixed;left:100px;top:560px;width:780px;height:92px"><div class="agent-chat__composer-controls"></div></section></div></body></html>`;
    await tab.route('http://127.0.0.1:30119/**', (route) => route.fulfill({contentType: 'text/html', body})); sw.lap('L94:route');
    await tab.goto('http://127.0.0.1:30119/chat?session=agent%3Ametre%3Atest'); sw.lap('L95:goto');
    await tab.evaluate(() => {
      window.ACTIVE = false;
      const pane = document.createElement('openclaw-chat-pane'); pane.state = {chatRunId: null, chatSending: false, chatStream: null, chatQueue: [], sessionKey: 'agent:metre:test'}; document.body.append(pane);
      window.__pinkieRunStatus = {get state() { return {key: 'agent:metre:test', status: {active: window.ACTIVE}, conn: {online: true, attempt: 0}, live: {active: false}}; },
        refresh: async () => { if (window.FINISH_ON_REFRESH) window.ACTIVE = false; return null; }};
      window.__laolaoSidebar = {gwRequest: async (method) => (method === 'pinkie.engines.status' ? {enabled: false} : {})};
    }); sw.lap('L102:stubs');
    await tab.addScriptTag({content: read('laolao-metre-backstage.js')}); sw.lap('L103:addScriptTag');
    const tick = () => tab.evaluate(() => window.dispatchEvent(new CustomEvent('pinkie:run-view', {detail: {}})));
    // 读每一格的 title（就是全文）。带子按输入框宽度选全文 / 短档，CI 的 Linux 没有同款中文字体，780px 放不下全文就换短档，
    // 可见文字跟着环境变；title 两档一样，断言只看状态，不看字体。
    const band = () => tab.evaluate(() => [...document.querySelectorAll('.pk-bs__pop .pk-bs__seg')].map((n) => n.title).join(' '));
    const hasSync = () => tab.evaluate(() => Boolean(document.querySelector('.pk-bs__pop .pk-bs__sync')));
    // 带子自己靠一次性 setTimeout 重渲（3 秒不同步、2 秒已对齐都是真计时器），等的是这份标题文字变成某个值，不是数固定毫秒
    const bandHas = (text, timeout = 5000) => tab.waitForFunction((t) => [...document.querySelectorAll('.pk-bs__pop .pk-bs__seg')].map((n) => n.title).join(' ').includes(t), text, {timeout});
    await tick(); await tab.click('.pk-metre-backstage'); sw.lap('L109:tick');
    assert.match(await band(), /本轮 后台空闲 · 页面停着/);
    // 1. 页面以为在跑、后台空闲：不到 3 秒不喊；过了 3 秒自己变成「不同步」（中间没有任何事件，靠带子自己的一次性复查）
    await tab.evaluate(() => { document.querySelector('openclaw-chat-pane').state.chatRunId = 'stuck-run'; }); sw.lap('L112:evaluate');
    await tick(); sw.lap('L113:tick');
    await bandHas('页面在等回复'); sw.lap('L114:bandHas');
    assert.match(await band(), /本轮 后台空闲 · 页面在等回复/);
    assert.equal(await hasSync(), false);
    await bandHas('不同步 · 后台空闲 · 页面在等回复'); sw.lap('L117:bandHas');
    assert.match(await band(), /不同步 · 后台空闲 · 页面在等回复/, 'page waiting but the backend is idle is unsynced too');
    assert.equal(await hasSync(), true, 'and offers 同步');
    // 2. 页面自己被清掉（已有代码约 4 秒后会清）：先说「已和后台对齐」，停 2 秒再回常态
    await tab.evaluate(() => { document.querySelector('openclaw-chat-pane').state.chatRunId = null; }); sw.lap('L121:evaluate');
    await bandHas('已和后台对齐'); sw.lap('L122:bandHas');
    assert.match(await band(), /本轮 已和后台对齐/);
    await bandHas('后台空闲 · 页面停着'); sw.lap('L124:bandHas');
    assert.match(await band(), /本轮 后台空闲 · 页面停着/);
    // 3. 反方向：后台在跑、页面停着；过了 3 秒「不同步」，点「同步」以后后台这一轮也结束了 → 「已和后台对齐」→ 常态
    await tab.evaluate(() => { window.ACTIVE = true; window.FINISH_ON_REFRESH = false; }); sw.lap('L127:evaluate');
    await tick(); sw.lap('L128:tick');
    await bandHas('不同步 · 后台在跑 · 页面停着'); sw.lap('L129:bandHas');
    assert.match(await band(), /不同步 · 后台在跑 · 页面停着/);
    await tab.evaluate(() => { window.FINISH_ON_REFRESH = true; document.querySelector('.pk-bs__pop .pk-bs__sync').click(); }); sw.lap('L131:evaluate');
    await tab.waitForFunction(() => /已和后台对齐/.test(document.querySelector('.pk-bs__pop [data-seg="run"]')?.title || ''), null, {timeout: 3000}); sw.lap('L132:waitForFunction');
    await bandHas('后台空闲 · 页面停着'); sw.lap('L133:bandHas');
    assert.match(await band(), /本轮 后台空闲 · 页面停着/);
  } finally { await context.close(); sw.lap('close'); sw.done(); }
});

// 11-24 16:10 打回第 4 条：820 宽时状态带走短档，引擎 4 个声部（1 失败、1 等你）只剩「引擎 4」，「不同步」也只剩三个字、看不出哪边在跑。
// 复发测试：短档的引擎格留最要紧的一项（失败 > 等你 > 在跑），不同步格带上后台在跑 / 空闲；输入框窄到只能走短档时，每一格都不挤字。
// 18:06 预审第 1 条：失败和等你同时有时，短档两个数都要留，不能只剩失败。
// 11-24 21:30 派活第 3 条：「1败·1等」看不懂，写全「引擎 4 · 1 失败 · 1 等你」；格子放不下时省略号，悬停 / 读屏是全文。
// 19:50 审查建议：不用「✕」「!」符号（读屏念成乘号 / 叹号，✕ 像关闭键）；引擎格按钮的读屏名（aria-label）是全档文字。
test('the short tier of the band still says what failed or waits, and which side is running when unsynced', {timeout: 60_000}, async (t) => {
  const browser = await sharedBrowser(t); if (!browser) return;
  const context = await browser.newContext({viewport: {width: 820, height: 720}});
  try {
    const tab = await context.newPage();
    const body = `<!doctype html><html data-laolao-mode="metre"><head><style>${read('laolao-metre-keys.css')}</style></head>
      <body><main class="content" style="position:fixed;inset:0"></main><div class="chat-main"><section class="agent-chat__input" style="position:fixed;left:40px;top:560px;width:300px;height:92px"><div class="agent-chat__composer-controls"></div></section></div></body></html>`;
    await tab.route('http://127.0.0.1:30120/**', (route) => route.fulfill({contentType: 'text/html', body}));
    await tab.goto('http://127.0.0.1:30120/chat?session=agent%3Ametre%3Atest');
    await tab.evaluate(() => {
      const pane = document.createElement('openclaw-chat-pane'); pane.state = {chatRunId: null, chatSending: false, chatStream: null, chatQueue: [], sessionKey: 'agent:metre:test'}; document.body.append(pane);
      window.__pinkieRunStatus = {get state() { return {key: 'agent:metre:test', status: {active: false}, conn: {online: true, attempt: 0}, live: {active: false}}; }, refresh: async () => null};
      window.__laolaoSidebar = {gwRequest: async (method) => (method === 'pinkie.engines.status' ? {enabled: true, running: true} : {})};
      window.__pinkieMetreBoardData = {data: {sessions: [{key: 'e1', external: true, engineName: 'Codex', state: 'fail'}, {key: 'e2', external: true, engineName: 'Kiro', state: 'wait'},
        {key: 'e3', external: true, engineName: 'Claude', state: 'run'}, {key: 'e4', external: true, engineName: 'Gemini', state: 'done'}]}};
    });
    await tab.addScriptTag({content: read('laolao-metre-backstage.js')});
    // 纯函数：同样的输入同样的短档文字
    const short = await tab.evaluate(() => {
      const d = (o) => Object.fromEntries(window.PinkieMetreBackstage.describe({conn: {online: true}, page: {busy: false, writing: false}, queue: 0, engines: {enabled: true}, since: 0, now: 0, ...o}).cells.map((c) => [c.id, c.short]));
      const v = (...tones) => tones.map((tone, i) => ({key: 'k' + i, name: 'e' + i, tone}));
      return {
        failWait: d({voices: v('fail', 'wait', 'run', 'done')}).eng, failOnly: d({voices: v('fail', 'run')}).eng, fail2wait3: d({voices: v('fail', 'fail', 'wait', 'wait', 'wait')}).eng, wait: d({voices: v('wait', 'run')}).eng, run: d({voices: v('run', 'done')}).eng, done: d({voices: v('done')}).eng,
        backRunning: d({status: {active: true}, page: {busy: false}, since: 1, now: 5000, voices: []}).run,
        backIdle: d({status: {active: false}, page: {busy: true}, since: 1, now: 5000, voices: []}).run,
      };
    });
    assert.deepEqual(short, {failWait: '引擎 4 · 1 失败 · 1 等你', failOnly: '引擎 2 · 1 失败', fail2wait3: '引擎 5 · 2 失败 · 3 等你', wait: '引擎 2 · 1 等你', run: '引擎 2 · 1 在跑', done: '引擎 1',
      backRunning: '不同步 · 后台在跑', backIdle: '不同步 · 后台空闲'});
    await tab.evaluate(() => window.dispatchEvent(new Event('pinkie:run-view')));
    assert.match(await tab.textContent('.pk-metre-backstage'), /引擎 1 失败/);
    await tab.click('.pk-metre-backstage');
    const detail = await tab.locator('.pk-bs__pop [data-seg="eng"]').textContent();
    assert.match(detail, /引擎 4/);
    assert.match(detail, /1 失败/);
    assert.match(detail, /1 等你/);
    assert.equal(await tab.locator('.pk-bs__pop [data-seg]').count(), 4);
  } finally { await context.close(); }
});


test('backstage summary button names the current status without exposing voice details', {timeout: 60_000}, async (t) => {
  const browser = await sharedBrowser(t); if (!browser) return;
  const page = await browser.newPage({viewport: {width: 820, height: 720}});
  try {
    await page.setContent('<html data-laolao-mode="metre"><body><openclaw-chat-pane></openclaw-chat-pane><div class="chat-main"><div class="agent-chat__composer-controls"></div></div></body></html>');
    await page.addStyleTag({content: read('laolao-metre-keys.css')});
    await page.evaluate(() => { window.__pinkieRunStatus = {state: {conn: {online: true}, status: {active: false}}}; });
    await page.addScriptTag({content: read('laolao-metre-backstage.js')});
    const band = page.locator('.pk-metre-backstage');
    const check = async (queue, state, text, title = text) => {
      await page.evaluate(({queue, state}) => {
        document.querySelector('openclaw-chat-pane').state = {chatQueue: Array.from({length: queue}, () => ({}))};
        const sessions = state ? [{external: true, key: 'synthetic-key', engineName: '合成声部', state}] : [];
        window.__pinkieMetreBoardData = {data: {sessions}};
        window.dispatchEvent(new Event('pinkie:run-view'));
      }, {queue, state});
      assert.equal(await band.innerText(), text);
      assert.equal(await band.getAttribute('title'), title);
      assert.equal(await page.getByRole('button', {name: `后台状态：${title}`, exact: true}).count(), 1, title);
      assert.equal(await band.getAttribute('aria-expanded'), 'false');
    };
    await check(2, null, '排队 2');
    await check(2, 'wait', '引擎 1 等你');
    await check(0, 'fail', '引擎 1 失败');
    await check(0, 'run', '引擎 1 在跑');
    await check(0, 'done', '', '后台正常');
  } finally { await page.close(); }
});

test('the status stays in the composer and reserves no second-row space', {timeout: 60_000}, async (t) => {
  const browser = await sharedBrowser(t); if (!browser) return;
  const page = await browser.newPage({viewport: {width: 820, height: 720}});
  try {
    await page.setContent('<html data-laolao-mode="metre"><body><openclaw-app><div class="chat-main"><div class="agent-chat__composer-shell"><div class="agent-chat__input"><div class="agent-chat__composer-controls"></div></div></div></div></openclaw-app><div id="drawer" style="position:fixed;inset:0;z-index:100;display:none;background:#000"></div></body></html>');
    await page.addStyleTag({content: read('laolao-metre-keys.css')});
    await page.evaluate(() => { window.__pinkieRunStatus = {state: {conn: {online: true}, status: {active: false}}, refresh: async () => {}}; window.__laolaoSidebar = {gwRequest: async () => ({enabled: false})}; });
    await page.addScriptTag({content: read('laolao-metre-backstage.js')});
    await page.evaluate(() => window.dispatchEvent(new Event('pinkie:run-view')));
    const state = await page.evaluate(() => { const band = document.querySelector('.pk-metre-backstage'), shell = document.querySelector('.agent-chat__composer-shell'); return {parent: band.parentElement.className, position: getComputedStyle(band).position, margin: getComputedStyle(shell).marginBottom, reserved: document.documentElement.hasAttribute('data-metre-bs')}; });
    assert.equal(state.parent, 'agent-chat__composer-controls'); assert.notEqual(state.position, 'fixed'); assert.equal(state.reserved, false); assert.equal(state.margin, '0px');
    await page.evaluate(() => { document.querySelector('#drawer').style.display = 'block'; });
    assert.equal(await page.locator('.pk-metre-backstage').evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).id; }), 'drawer');
  } finally { await page.close(); }
});

test('context ring and all status dots have sufficient day and night contrast', {timeout: 60_000}, async (t) => {
  const browser = await sharedBrowser(t); if (!browser) return;
  const page = await browser.newPage();
  try {
    await page.setContent('<html data-laolao-mode="metre"><head><style>html{--metre-muted:#77736B}html[data-pinkie-night]{--metre-muted:#918D84}</style></head><body><details class="laolao-context-viewer"><summary><svg><circle class="laolao-context-viewer__track"/></svg><span style="color:var(--metre-muted)">-</span></summary></details><button class="pk-metre-backstage"><i></i></button></body></html>');
    await page.addStyleTag({content: read('laolao-metre-keys.css')});
    const lum = (rgb) => { const v = rgb.match(/\d+/g).slice(0, 3).map((n) => +n / 255).map((c) => c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
    for (const night of [false, true]) {
      await page.evaluate((n) => document.documentElement.toggleAttribute('data-pinkie-night', n), night);
      const bg = night ? 'rgb(21,21,20)' : 'rgb(247,246,243)';
      const ring = await page.locator('.laolao-context-viewer__track').evaluate((el) => getComputedStyle(el).stroke);
      const text = await page.locator('.laolao-context-viewer span').evaluate((el) => getComputedStyle(el).color);
      assert.ok(ratio(ring, bg) >= 3); assert.ok(ratio(text, bg) >= 4.5);
      for (const tone of ['ok', 'run', 'wait', 'fail']) {
        await page.locator('.pk-metre-backstage').evaluate((el, value) => { el.dataset.tone = value; }, tone);
        const color = await page.locator('.pk-metre-backstage i').evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.ok(ratio(color, bg) >= 3, JSON.stringify({night, tone, color, contrast: ratio(color, bg)}));
      }
    }
  } finally { await page.close(); }
});
