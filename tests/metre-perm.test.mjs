import {metreEngineCss} from './helpers/native-metre-engine.mjs';
// 第五批「权限、计划、用量」前端的复发测试（ui/injections/laolao-metre-perm.js / .css）。真浏览器里跑：页面上只放原生的几个外壳节点
// （按键行、openclaw-exec-approval 卡片）、假网关请求函数和本批两个文件。
// 改前（a4d141bf）：没有这两个文件，Metre 下没有放手程度 / 先出方案 / 状态键，审批卡是原生英文标题、只露第一条，
// Metre 会话的审批不提醒（laolao-run-notify.js 的会话正则没有 metre），额度用完不会到点接着做——下面每条都失败。
import {after, test} from 'node:test';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const inj = (f) => fileURLToPath(new URL('../ui/injections/' + f, import.meta.url));
const read = (f) => fs.readFileSync(inj(f), 'utf8');
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
// CI 提速：整个文件只起一个浏览器，各测试共用。每个测试仍自己开 context（viewport / 时区跟原来的 newPage 一样），结束就关。
// 起不来就跟以前一样让这个测试失败，不改成跳过。
let sharedBrowserPromise = null;
function sharedBrowser() {
  sharedBrowserPromise ??= launchRealBrowser(engine,playwright());
  return sharedBrowserPromise;
}
const launch = async () => {
  const browser = await sharedBrowser();
  const opened = [];
  return {
    async newPage(options) {
      const context = await browser.newContext(options);
      opened.push(context);
      const page = await context.newPage();
      const closePage = page.close.bind(page);
      page.close = async (...args) => {
        try { return await closePage(...args); }
        finally { await context.close().catch(() => {}); }
      };
      return page;
    },
    async close() {
      await Promise.all(opened.map((context) => context.close().catch(() => {})));
      opened.length = 0;
    },
  };
};
after(async () => {
  if (!sharedBrowserPromise) return;
  const browser = await sharedBrowserPromise.catch(() => null);
  if (browser) await browser.close();
});
const SK = 'agent:metre:dashboard:t1';

// Metre 的日夜变量（laolao-metre-skin.css 第 1036、1122、1244 行起的原值）
const VARS = `
  html[data-laolao-mode=metre]{--metre-bg:#F7F6F3;--metre-surface:#FFFFFF;--metre-text:#1B1A18;--metre-muted:#77736B;--metre-line:#E4E2DC;--metre-line-strong:#D3D0C8;--metre-hover:#EFEDE8;--metre-danger:#A8432F;--metre-cobalt:#2F4BB0;--metre-sans:sans-serif;--metre-serif:serif;--metre-mono:monospace}
  html[data-laolao-mode=metre][data-pinkie-night]{--metre-bg:#151514;--metre-surface:#232321;--metre-text:#ECEAE4;--metre-muted:#918D84;--metre-line:#272725;--metre-line-strong:#393835;--metre-hover:#1F1F1D;--metre-danger:#D0705A;--metre-cobalt:#8496E6}
  body{margin:0;background:var(--metre-bg,#fff)}`;

const page0 = (mode, night) => `<!doctype html><html data-laolao-mode="${mode}"${night ? ' data-pinkie-night' : ''}><head><style>${VARS}</style></head><body>
<div class="chat-main"><openclaw-chat-pane></openclaw-chat-pane><div class="agent-chat__input"><div class="agent-chat__composer-footer">
<div class="agent-chat__composer-controls" style="display:flex;gap:4px"><button class="pk-eng-chip"><span class="pk-eng-chip__name">Metre</span></button></div></div></div></div>
<openclaw-exec-approval><div class="exec-approval-card"><div class="exec-approval-header"><div><div class="exec-approval-title">Exec approval needed</div><div class="exec-approval-sub">expires in 2m</div></div><div class="exec-approval-queue">3 pending</div></div>
<div class="exec-approval-command mono">npm test</div><div class="exec-approval-actions"><button class="btn primary">允许一次</button><button class="btn">始终允许</button><button class="btn danger">拒绝</button></div></div></openclaw-exec-approval>
</body></html>`;

// 假网关：记下每次请求；exec.approvals.set 可以先回几次「别人刚写过」
const STUBS = (sk) => `
  window.__calls = [];
  window.__file = {version: 1, defaults: {}, agents: {main: {allowlist: [{id: 'a', pattern: 'git *'}]}}};
  window.__hash = 'h1'; window.__conflicts = 0;
  window.__resp = {
    'pinkie.metre.planMode.get': () => ({on: !!window.__planOn}),
    'pinkie.metre.planMode.set': (p) => { window.__planOn = p.on === true; return {on: window.__planOn}; },
    'pinkie.plan.get': () => ({plan: window.__plan || null}),
    'usage.status': () => ({providers: [{provider: 'anthropic', displayName: 'Claude', windows: [{label: '5h', usedPercent: 60, resetAt: Date.now() + 3600e3}, {label: 'Week', usedPercent: 20}]}]}),
    'sessions.usage': (p) => ({sessions: [{key: p.key, model: 'hy4flash-free', modelProvider: 'workbuddy', usage: {input: 12000, output: 3400, totalTokens: 15400, totalCost: 0.0123, firstActivity: Date.now() - 600e3}}]}),
    'pinkie.project.bind': () => ({binding: {root: 'F:/work/demo'}}),
    'exec.approvals.get': () => ({exists: true, hash: window.__hash, file: JSON.parse(JSON.stringify(window.__file))}),
    'exec.approvals.set': (p) => {
      if (window.__conflicts > 0) { window.__conflicts--; window.__hash = 'h' + Math.random(); throw new Error('exec approvals changed since last load; re-run exec.approvals.get and retry'); }
      if (p.baseHash !== window.__hash) throw new Error('exec approvals changed since last load; re-run exec.approvals.get and retry');
      window.__file = p.file; window.__hash = 'h' + Math.random(); return {hash: window.__hash};
    },
    'exec.approval.resolve': () => ({ok: true}),
    'plugin.approval.resolve': () => ({ok: true}),
    'pinkie.model.failure': () => ({failure: window.__failure || null}),
    'chat.send': () => ({ok: true}),
  };
  window.__laolaoSidebar = {
    gwRequest: async (method, params) => { window.__calls.push({method, params: JSON.parse(JSON.stringify(params || {}))}); const f = window.__resp[method]; if (!f) throw new Error('unknown method: ' + method); return f(params || {}); },
    toast: (t) => { window.__toast = t; }, navigateSession() {},
  };
  document.querySelector('openclaw-chat-pane').state = {sessionKey: ${JSON.stringify(sk)}};
  window.__attn = []; window.__notes = [];
  window.pywebview = {api: {request_attention: (k) => window.__attn.push(k), notify: (m) => window.__notes.push(m)}};
  window.__pinkieRunNotify = {decide: () => ({list: 'attention', title: '? ', attention: true, system: true}), prefs: {list: true, title: true, system: true}, notify: {done: true, waiting: true}};
  document.title = 'Metre';
`;
const gw = (event, payload) => `window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {event: ${JSON.stringify(event)}, payload: ${JSON.stringify(payload)}}}))`;

// now：把页面里的「现在」钉在这一刻（UTC 时区），跟跑测试的钟点无关；定时器照常走
async function open(browser, {mode = 'metre', night = false, sk = SK, clock = false, width = 1024, height = 760, now = null} = {}) {
  const p = await browser.newPage({viewport: {width, height}, ...(now != null ? {timezoneId: 'UTC'} : {})});
  if (clock) await p.clock.install();
  if (now != null) await p.clock.setFixedTime(now);
  await p.setContent(page0(mode, night));
  await p.addScriptTag({content: STUBS(sk)});
  await p.addStyleTag({content: await metreEngineCss()});   // 按键外形（.pk-eng-chip）是引擎台的样式，真页面上也是它
  await p.addStyleTag({content: read('laolao-metre-perm.css')});
  await p.addScriptTag({content: read('laolao-metre-perm.js')});
  return p;
}
// 装了假时钟以后 waitForFunction 的轮询也停了：每次推进 50ms 假时间再看一次
async function until(p, fn, tries = 60) { for (let i = 0; i < tries; i++) { if (await p.evaluate(fn)) return; await p.clock.runFor(50); } throw new Error('没等到：' + fn); }
// 这些固定等待不是在测「必须等满这段」。fitSoon 会在 60 / 400 / 1500ms 再量，approvalSoon 会在 30 / 250 / 800ms 再画。
// 页面用 open(..., {clock: true}) 把假时钟先停住；这里把同样的毫秒快进掉，断言看到的和真等满一样。
// 后面要点、要等选择器时再 clock.resume()，让动画和 ResizeObserver 走真时间。
async function elapse(p, ms) { await p.clock.runFor(ms); }
const calls = (p, m) => p.evaluate((m) => window.__calls.filter((c) => c.method === m), m);
// color-mix() 算出来是 color(srgb 0.84 0.53 0.46)，分量是 0–1，不是 0–255
const lum = (rgb) => { const k = /^color\(srgb/.test(rgb) ? 1 : 255; const [r, g, b] = rgb.replace(/^color\(srgb/, '').match(/\d*\.?\d+/g).slice(0, 3).map(Number).map((v) => { v /= k; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test(`permission and plan controls work through the more menu (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const p = await open(browser);
    await p.evaluate(() => { window.__plan = {items: [{id: '1', text: 'x', status: 'in_progress'}]}; window.__conflicts = 1; return window.PinkieMetrePerm.refresh(); });
    const detail = async () => { await p.click('.pk-perm-chip--stat'); await p.locator('.pk-perm-pop--more .pk-perm-pop__item').first().click(); };
    await detail(); await p.locator('.pk-perm-pop__acts button').first().click();
    await p.locator('.pk-perm-pop--menu [role=menuitemradio]').nth(1).click();
    await p.waitForFunction(() => window.__file.agents?.metre?.security === 'allowlist');
    const file = await p.evaluate(() => window.__file);
    assert.deepEqual(file.agents.metre, {security: 'allowlist', ask: 'on-miss'});
    assert.deepEqual(file.agents.main, {allowlist: [{id: 'a', pattern: 'git *'}]});
    const sets = await calls(p, 'exec.approvals.set'); assert.equal(sets.length, 2); assert.ok(sets.every((c) => c.params.baseHash));
    await detail(); await p.locator('.pk-perm-pop__acts button').nth(1).click();
    await p.waitForSelector('.pk-perm-pop__btn--go'); await p.click('.pk-perm-pop__btn--go');
    await p.waitForFunction(() => window.__calls.some((c) => c.method === 'chat.send'));
    const seq = (await p.evaluate(() => window.__calls)).filter((c) => /planMode\.set|chat\.send/.test(c.method)).map((c) => c.method + ':' + (c.params.on ?? c.params.message));
    assert.deepEqual(seq, ['pinkie.metre.planMode.set:true', 'pinkie.metre.planMode.set:false', 'chat.send:\u7167\u8fd9\u4e2a\u65b9\u6848\u505a\u3002']);
  } finally { await browser.close(); }
});

// 「现在」钉在 2026-03-15 12:00 UTC：原来用真钟，开始时间 = 现在 − 10 分钟，每天 00:00–00:10 跑就跨了日、多出「月 日」而红
const NOON = Date.UTC(2026, 2, 15, 12, 0);
const detailRows = (p) => p.$$eval('.pk-perm-pop--detail .pk-perm-pop__row', (n) => Object.fromEntries(n.map((r) => [r.children[0].textContent, r.children[1].textContent])));

test(`R1 / U3: the status key opens session details with model, start, folder, tokens, cost, plan and quota (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const p = await open(browser, {now: NOON});
    await p.evaluate(() => { window.__plan = {items: [{id: '1', text: 'a', status: 'completed'}, {id: '2', text: 'b', status: 'in_progress'}]}; });
    await p.evaluate(() => window.PinkieMetrePerm.refresh());
    await p.click('.pk-perm-chip--stat');
    await p.locator('.pk-perm-pop--more .pk-perm-pop__item').first().click();
    const rows = await detailRows(p);
    assert.equal(rows['模型'], 'workbuddy / hy4flash-free');
    assert.equal(rows['工作目录'], 'F:/work/demo');
    assert.equal(rows['本会话令牌'], '15.4k（读 12.0k · 写 3.4k）');
    assert.equal(rows['本会话花费'], '$0.012（估算）');
    assert.equal(rows['额度'], 'Claude 5h 还剩 40% · 13:00 重置', '同一天的重置时间只写钟点');
    assert.equal(rows['开始'], '11:50', '今天开始的会话只写钟点，不带日期');
    assert.equal(await p.getAttribute('.pk-perm-bar', 'aria-valuenow'), '1');
    await p.keyboard.press('Escape');
    assert.equal(await p.$('.pk-perm-pop'), null, 'Esc 关掉');
  } finally { await browser.close(); }
});

test(`R1 / U3: a session that started on an earlier day shows its start with the date (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    // 前一天 23:00 开始（现在 − 13 小时）：只写「23:00」会让人当成今天晚上
    const p = await open(browser, {now: NOON});
    await p.evaluate(() => { const f = window.__resp['sessions.usage']; window.__resp['sessions.usage'] = (q) => { const r = f(q); r.sessions[0].usage.firstActivity = Date.now() - 13 * 3600e3; return r; }; });
    await p.evaluate(() => window.PinkieMetrePerm.refresh());
    await p.click('.pk-perm-chip--stat');
    await p.locator('.pk-perm-pop--more .pk-perm-pop__item').first().click();
    const rows = await detailRows(p);
    assert.equal(rows['开始'], '3 月 14 日 23:00');
    assert.equal(rows['额度'], 'Claude 5h 还剩 40% · 13:00 重置', '同一页上今天的时间仍只写钟点');
  } finally { await browser.close(); }
});

test(`P1 / P4 / N1: approval card in Metre gets a Chinese title, lists the others with their own buttons, and a Metre approval reminds (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const p = await open(browser);
    await p.evaluate(() => {
      const mk = (id, cmd, sk) => ({id, kind: 'exec', request: {command: cmd, sessionKey: sk}, createdAtMs: 1, expiresAtMs: Date.now() + 120e3});
      document.querySelector('openclaw-exec-approval').props = {queue: [mk('a1', 'npm test', 'agent:metre:dashboard:t1'), mk('a2', 'rm -rf build', 'agent:metre:dashboard:t2'), {id: 'p3', kind: 'plugin', pluginTitle: '读邮箱', request: {sessionKey: 'agent:metre:dashboard:t1', allowedDecisions: ['allow-once', 'deny']}, createdAtMs: 1, expiresAtMs: Date.now() + 1e5}]};
    });
    await p.evaluate(gw('exec.approval.requested', {id: 'a2', request: {command: 'rm -rf build', sessionKey: 'agent:metre:dashboard:t2'}}));
    await p.waitForSelector('.pk-perm-q');
    const title = await p.$eval('.exec-approval-title', (e) => getComputedStyle(e, '::after').content);
    assert.equal(title, '"要跑一条命令，等你批"');
    assert.equal(await p.textContent('.pk-perm-q__head'), '还有 2 处在等你批');
    assert.deepEqual(await p.$$eval('.pk-perm-q__cmd', (n) => n.map((e) => e.textContent)), ['rm -rf build', '读邮箱']);
    await p.click('.pk-perm-q__row:nth-of-type(2) .pk-perm-q__btn--yes');
    await p.waitForFunction(() => window.__calls.some((c) => c.method === 'exec.approval.resolve'));
    assert.deepEqual((await calls(p, 'exec.approval.resolve'))[0].params, {id: 'a2', decision: 'allow-once'});
    await p.click('.pk-perm-q__row:nth-of-type(3) .pk-perm-q__btn:not(.pk-perm-q__btn--yes)');
    await p.waitForFunction(() => window.__calls.some((c) => c.method === 'plugin.approval.resolve'));
    assert.deepEqual((await calls(p, 'plugin.approval.resolve'))[0].params, {id: 'p3', decision: 'deny'});
    // N1：标题「? 」、任务栏、系统通知各一次；同一条不重复
    await p.evaluate(gw('exec.approval.requested', {id: 'a2', request: {command: 'rm -rf build', sessionKey: 'agent:metre:dashboard:t2'}}));
    assert.equal(await p.title(), '? Metre');
    assert.deepEqual(await p.evaluate(() => window.__attn), ['ask']);
    const notes = await p.evaluate(() => window.__notes);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].sessionKey, 'agent:metre:dashboard:t2');
    assert.match(notes[0].body, /rm -rf build/);
    // 别的模式的会话这里不管（那边是 laolao-run-notify.js 管）
    await p.evaluate(gw('exec.approval.requested', {id: 'x9', request: {command: 'ls', sessionKey: 'agent:main:chat:x'}}));
    assert.equal((await p.evaluate(() => window.__notes)).length, 1);
  } finally { await browser.close(); }
});

// 原生 openclaw-modal-dialog 的影子样式照抄（top/left 50% + translate(-50%, -50%)）：卡高为奇数时上下边落在半像素上，
// 1px 横线被拆成两行、实测 2.0–2.9:1。改前 Metre 下 dialog 仍是 translate，下面「transform 为 none」失败。
const FAKE_MODAL = `
  customElements.define('openclaw-modal-dialog', class extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const sr = this.attachShadow({mode: 'open'});
      sr.innerHTML = '<style>:host{position:fixed;inset:0;z-index:200;display:block;padding:24px;box-sizing:border-box;background:rgba(0,0,0,.8)}'
        + 'dialog{position:fixed;top:50%;left:50%;width:min(540px,calc(100vw - 48px));max-height:calc(100dvh - 48px);margin:0;padding:0;border:0;background:transparent;transform:translate(-50%,-50%);overflow:visible}</style><dialog open><slot></slot></dialog>';
    }
  });
  const host = document.querySelector('openclaw-exec-approval'), card = host.querySelector('.exec-approval-card');
  card.style.height = '301px'; card.style.boxSizing = 'border-box';
  const m = document.createElement('openclaw-modal-dialog'); host.append(m); m.append(card);   // 重新插入会重放 pk-perm-born
`;
for (const mode of ['metre', 'classic']) {
  test(`P1: in ${mode} the approval dialog is ${mode === 'metre' ? 'centred by layout (no half-pixel translate)' : 'left as native'} (${engine})`, {timeout: 60_000}, async () => {
    const browser = await launch();
    try {
      const p = await open(browser, {mode, clock: true});
      await p.addScriptTag({content: FAKE_MODAL});
      await p.evaluate(() => window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {event: 'exec.approval.requested', payload: {id: 'a1', request: {command: 'npm test', sessionKey: 'agent:metre:dashboard:t1'}}}})));
      await elapse(p, 1200);
      const r = await p.evaluate(() => {
        const m = document.querySelector('openclaw-modal-dialog'), d = m.shadowRoot.querySelector('dialog'), c = d.getBoundingClientRect();
        return {snap: m.hasAttribute('data-pk-snap'), transform: getComputedStyle(d).transform, top: c.top, bottom: c.bottom, left: c.left, right: c.right, h: c.height, vw: innerWidth, vh: innerHeight};
      });
      if (mode === 'metre') {
        assert.equal(r.snap, true);
        assert.equal(r.transform, 'none');
        assert.ok(Math.abs(r.top - (r.vh - r.bottom)) <= 1, `上下不居中：${r.top} / ${r.vh - r.bottom}`);
        assert.ok(Math.abs(r.left - (r.vw - r.right)) <= 1, `左右不居中：${r.left} / ${r.vw - r.right}`);
        assert.equal(Math.round(r.h), 301);
      } else {
        assert.equal(r.snap, false);
        assert.notEqual(r.transform, 'none');
      }
    } finally { await browser.close(); }
  });
}

test(`A2: when quota runs out with a reset time, Metre shows it and sends "接着做" after the reset; starting a run yourself cancels it (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const p = await open(browser, {clock: true});
    await p.evaluate(() => { void window.PinkieMetrePerm.refresh(); });
    await until(p, () => !!document.querySelector('.pk-perm-chip--stat'));
    await p.evaluate(() => { window.__failure = {kind: 'account', resetAt: new Date(Date.now() + 60_000).toISOString()}; });
    await p.evaluate(gw('chat', {sessionKey: SK, state: 'error'}));
    await until(p, () => window.PinkieMetrePerm.snapshot().resume?.armed === true);
    assert.equal(await p.textContent('.pk-perm-chip--stat'), '\u22ef');
    await p.clock.runFor(70_000);
    assert.equal((await calls(p, 'chat.send')).length, 0, '恢复后再等 20 秒才发，别卡在边上');
    await p.clock.runFor(15_000);
    const sent = await calls(p, 'chat.send');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].params.sessionKey, SK);
    assert.match(sent[0].params.message, /接着做/);
    // 第二次：用户自己先发了话（这一轮开始跑）就不再自动发
    await p.evaluate(() => { window.__failure = {kind: 'account', resetAt: new Date(Date.now() + 60_000).toISOString()}; });
    await p.evaluate(gw('chat', {sessionKey: SK, state: 'error'}));
    await until(p, () => window.PinkieMetrePerm.snapshot().resume?.armed === true);
    await p.evaluate(gw('agent', {sessionKey: SK, stream: 'lifecycle', data: {phase: 'start'}}));
    await p.clock.runFor(120_000);
    assert.equal((await calls(p, 'chat.send')).length, 1);
  } finally { await browser.close(); }
});

// 审批卡走查第二轮：主题 laolao-theme.css 给不是 .danger 的 .btn 强制透明底、白色半透明边框和粉字，日间「允许一次 / 始终允许」看着像纯文字；
// 详情区标签和值是英文（CWD / allowlist / on-miss）、过期时间是「2m」、代理值小写 metre；待批行来源取了侧栏整行文字，出来是「harness 刚刚」。改前三处都不对，这条失败。
// 夹具在页面画完以后才加这几条样式，按钮自带的 120ms 底色过渡会让读数停在浏览器默认的 #F0F0F0 起点；真页面主题一开始就在，这里关掉过渡。
const THEME_BTN = `*,*::before{transition:none!important}
  :is(.btn):not(:disabled):not(.danger){background:linear-gradient(180deg,rgba(255,250,253,.78),rgba(251,220,241,.33))!important;border-color:rgba(255,255,255,.72)!important;color:var(--mode-button-ink,#ad4f7f)!important}
  html[data-laolao-mode="metre"]:not(#_m1):not(#_m2) .btn{background-image:none!important;box-shadow:none!important}
  .btn{border:1px solid transparent;border-radius:6px;height:32px}`;
test(`P1: approval buttons stay filled although the theme forces glass on .btn, details read in Chinese, and the queue source is just the session name (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    for (const night of [false, true]) {
      const p = await open(browser, {night});
      await p.addStyleTag({content: THEME_BTN});
      await p.evaluate(() => {
        const row = document.createElement('a'); row.className = 'sidebar-recent-session'; row.dataset.sessionKey = 'agent:metre:dashboard:t2';
        row.innerHTML = '<span class="sidebar-recent-session__name">harness</span><span class="sidebar-recent-session__time">刚刚</span>';
        document.body.prepend(row);
        const meta = document.createElement('div'); meta.className = 'exec-approval-meta';
        meta.innerHTML = [['代理', 'metre'], ['CWD', '~/demo'], ['安全', 'allowlist'], ['询问策略', 'on-miss']].map(([k, v]) => `<div class="exec-approval-meta-row"><span>${k}</span><span>${v}</span></div>`).join('');
        document.querySelector('.exec-approval-actions').before(meta);
        const mk = (id, cmd, sk) => ({id, kind: 'exec', request: {command: cmd, sessionKey: sk}, createdAtMs: 1, expiresAtMs: Date.now() + 120e3});
        document.querySelector('openclaw-exec-approval').props = {queue: [mk('a1', 'npm test', 'agent:metre:dashboard:t1'), mk('a2', 'rm -rf build', 'agent:metre:dashboard:t2')]};
      });
      await p.evaluate(gw('exec.approval.requested', {id: 'a2', request: {command: 'rm -rf build', sessionKey: 'agent:metre:dashboard:t2'}}));
      await p.waitForSelector('.pk-perm-q');
      const r = await p.evaluate(() => {
        const clear = (c) => /rgba\(0, 0, 0, 0\)|transparent/.test(c);
        const btns = [...document.querySelectorAll('.exec-approval-actions .btn')].map((e) => {
          const own = getComputedStyle(e), b = getComputedStyle(e, '::before');
          const fill = !clear(own.backgroundColor) && own.backgroundImage === 'none' ? own.backgroundColor : b.content !== 'none' ? b.backgroundColor : 'none';
          const edge = b.content !== 'none' && b.borderTopWidth !== '0px' ? b.borderTopColor : own.borderTopWidth !== '0px' ? own.borderTopColor : 'none';
          return {text: e.textContent.trim(), fill, edge, color: own.color};
        });
        const v = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
        return {btns, cobalt: v('--metre-cobalt'), card: getComputedStyle(document.querySelector('.exec-approval-card')).backgroundColor,
          meta: [...document.querySelectorAll('.exec-approval-meta-row')].map((row) => [...row.children].map((c) => c.dataset.pkZh || c.textContent.trim())),
          who: [...document.querySelectorAll('.pk-perm-q__who')].map((e) => e.textContent.trim()),
          sub: getComputedStyle(document.querySelector('.exec-approval-sub'), '::after').content,
          qEdge: getComputedStyle(document.querySelector('.exec-approval-queue')).borderTopColor,
          qYes: (() => { const c = getComputedStyle(document.querySelector('.pk-perm-q__btn--yes')); return {bg: c.backgroundColor, edge: c.borderTopColor, color: c.color}; })()};
      });
      const tag = night ? '夜' : '日';
      const [once, always, deny] = r.btns;
      const hex = (c) => { const [a, b, d] = c.match(/\d+/g).map(Number); return '#' + [a, b, d].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase(); };
      assert.notEqual(once.fill, 'none', `${tag}：「允许一次」有底色（${JSON.stringify(once)}）`);
      assert.equal(hex(once.fill), r.cobalt.toUpperCase(), `${tag}：「允许一次」是钴蓝底（${JSON.stringify(once)}）`);
      assert.ok(ratio(once.color, once.fill) >= 4.5, `${tag}：「允许一次」字和底 ${ratio(once.color, once.fill).toFixed(2)}`);
      for (const b of [always, deny]) {
        assert.notEqual(b.fill, 'none', `${tag}：「${b.text}」有底色`);
        assert.ok(!/255, 255, 255, 0\.72/.test(b.edge) && b.edge !== 'none', `${tag}：「${b.text}」边框不是主题的白色半透明（${b.edge}）`);
        assert.ok(ratio(b.color, b.fill) >= 4.5, `${tag}：「${b.text}」字和底 ${ratio(b.color, b.fill).toFixed(2)}（${JSON.stringify(b)}）`);
      }
      assert.equal(r.sub, '"2 分钟后过期"', `${tag}：过期时间用中文单位`);
      // 控件轮廓 ≥ 3:1（look.py 第三轮：始终允许 1.34–1.54、拒绝 2.35–2.76、夜间胶囊 1.87）
      for (const b of [always, deny]) assert.ok(ratio(b.edge, b.fill) >= 3, `${tag}：「${b.text}」边框 ${ratio(b.edge, b.fill).toFixed(2)}`);
      assert.ok(ratio(r.qEdge, always.fill) >= 3, `${tag}：待处理胶囊轮廓 ${ratio(r.qEdge, always.fill).toFixed(2)}`);
      // 待批列表的「允许一次」不是实心钴蓝底，底部「允许一次」是唯一的实心按钮；字和边看得清
      assert.notEqual(hex(r.qYes.bg), r.cobalt.toUpperCase(), `${tag}：列表里的允许一次不抢主按钮（${JSON.stringify(r.qYes)}）`);
      assert.ok(ratio(r.qYes.color, r.qYes.bg) >= 4.5 && ratio(r.qYes.edge, r.qYes.bg) >= 3, `${tag}：列表允许一次字 ${ratio(r.qYes.color, r.qYes.bg).toFixed(2)} 边 ${ratio(r.qYes.edge, r.qYes.bg).toFixed(2)}`);
      assert.deepEqual(r.meta, [['代理', 'Metre'], ['工作目录', '~/demo'], ['安全', '只跑允许清单里的'], ['询问策略', '不在清单里就问']], `${tag}：详情区中文`);
      assert.ok(r.who.includes('harness') && !r.who.some((w) => /刚刚/.test(w)), `${tag}：来源只取会话名（${JSON.stringify(r.who)}）`);
      await p.close();
    }
  } finally { await browser.close(); }
});

test(`other modes are untouched, and Metre text on these keys and popovers is at least 4.5:1 in day and night (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const other = await open(browser, {mode: 'main', sk: 'agent:main:chat:x', clock: true});
    await other.evaluate(() => window.PinkieMetrePerm.refresh());
    await other.evaluate(gw('exec.approval.requested', {id: 'z', request: {command: 'ls', sessionKey: 'agent:main:chat:x'}}));
    await elapse(other, 900);
    assert.equal(await other.$('.pk-perm-chips'), null);
    assert.equal(await other.$('.pk-perm-q'), null);
    assert.equal(await other.$eval('.exec-approval-title', (e) => e.dataset.pkTitle ?? null), null);
    assert.equal(await other.$eval('.exec-approval-card', (e) => getComputedStyle(e).animationName), 'none');
    const out = {};
    for (const night of [false, true]) {
      const p = await open(browser, {night});
      await p.evaluate(() => { window.__plan = {items: [{id: '1', text: 'a', status: 'completed'}]}; });
      await p.evaluate(() => window.PinkieMetrePerm.refresh());
      await p.click('.pk-perm-chip--stat');
      await p.locator('.pk-perm-pop--more .pk-perm-pop__item').first().click();
      const pairs = await p.evaluate(() => {
        const bg = (e) => { for (let n = e; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; } return getComputedStyle(document.body).backgroundColor; };
        return [...document.querySelectorAll('.pk-perm-chip .pk-eng-chip__name, .pk-perm-pop__k, .pk-perm-pop__v, .pk-perm-pop__title, .exec-approval-sub, .exec-approval-queue, .exec-approval-command')]
          .map((e) => ({cls: e.className, fg: getComputedStyle(e).color, bg: bg(e)}));
      });
      for (const x of pairs) {
        const r = ratio(x.fg, x.bg), k = (night ? 'night ' : 'day ') + x.cls;
        out[k] = Math.min(out[k] ?? 99, Math.round(r * 100) / 100);
        assert.ok(r >= 4.5, `${night ? '夜' : '日'} ${x.cls} ${x.fg} on ${x.bg} = ${r.toFixed(2)}`);
      }
    }
    console.log('contrast', JSON.stringify(out));
  } finally { await browser.close(); }
});

// 合并 #90 后真页面 1280 宽：本批键先画、引擎台 Metre 键后插，按键行成了「⋯ · Metre」（同为 order 6，按 DOM 先后）。改前这条失败。
test(`the visual order is fixed even when the Metre engine key is inserted later (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const p = await open(browser, {clock: true});
    await p.addStyleTag({content: read('laolao-metre-skin.css')});
    await p.evaluate(() => { document.querySelector('.agent-chat__composer-controls > .pk-eng-chip').remove(); return window.PinkieMetrePerm.refresh(); });
    await p.waitForSelector('.pk-perm-chips');
    await p.evaluate(() => {
      const c = document.querySelector('.agent-chat__composer-controls');
      const baton = document.createElement('button'); baton.className = 'pinkie-chip pinkie-baton'; baton.textContent = 'Baton'; c.append(baton);
      const eng = document.createElement('button'); eng.className = 'pk-eng-chip'; eng.innerHTML = '<span class="pk-eng-chip__name">Metre</span>'; c.append(eng);
    });
    await elapse(p, 1700);   // 画完以后隔一会儿还会再量几次
    const orders = await p.evaluate(() => ['.pinkie-baton', '.agent-chat__composer-controls > .pk-eng-chip', '.pk-perm-chips'].map((sel) => Number(getComputedStyle(document.querySelector(sel)).order)));
    assert.ok(orders[0] < orders[1] && orders[1] < orders[2], JSON.stringify(orders));
  } finally { await browser.close(); }
});

// look.py 场景一轮：网关全挂时按键行和详情与空场一模一样，看不出读失败；会话详情里「不自动接着做」折成两行。改前这条失败。
test(`when the gateway does not answer, details list what failed with a retry; popover buttons do not wrap (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const p = await open(browser);
    await p.evaluate(() => { window.__save = {...window.__resp}; for (const m of ['exec.approvals.get', 'pinkie.metre.planMode.get', 'sessions.usage', 'pinkie.project.bind', 'usage.status']) delete window.__resp[m]; return window.PinkieMetrePerm.refresh(); });
    await p.waitForSelector('.pk-perm-chip--stat');
    await p.click('.pk-perm-chip--stat');
    await p.locator('.pk-perm-pop--more .pk-perm-pop__item').first().click();
    const fail = await p.textContent('.pk-perm-pop__fail');
    // 清单和下面写「没读到」的行用同样的名字（look.py 场景三轮）
    for (const k of ['放手程度', '先出方案', '模型', '开始', '令牌', '花费', '工作目录', '额度']) assert.match(fail, new RegExp(k), `没读到清单里有${k}（${fail}）`);
    // 读失败的行写「没读到」，不借用「没绑文件夹」「这个账号没给额度数据」「—」这类「本来就没有」的说法（look.py 场景二轮）
    const rows = Object.fromEntries(await p.$$eval('.pk-perm-pop--detail .pk-perm-pop__row', (n) => n.map((r) => [r.querySelector('.pk-perm-pop__k').textContent, r.querySelector('.pk-perm-pop__v').textContent])));
    for (const k of ['模型', '开始', '工作目录', '本会话令牌', '本会话花费', '额度']) assert.equal(rows[k], '没读到', `${k}：${rows[k]}`);
    assert.equal(await p.$eval('.pk-perm-pop__fail .pk-perm-pop__btn', (e) => getComputedStyle(e).whiteSpace), 'nowrap', '弹层按钮不折行');
    await p.evaluate(() => { Object.assign(window.__resp, window.__save); });
    await p.click('.pk-perm-pop__fail .pk-perm-pop__btn');
    await p.waitForFunction(() => !document.querySelector('.pk-perm-pop__fail'));
    assert.equal(await p.$('.pk-perm-pop__fail'), null, '重试读到以后提示消失');
  } finally { await browser.close(); }
});

// look.py 弹层一轮：按键展开 / 「先出方案」打开只多一块底色，对按键行 1.12 / 1.15，状态看不出。改前这条失败。
test(`more menu is stable, keyboard dismissible and never hidden (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    for (const [width, night] of [[1440, false], [820, false], [320, true]]) {
      const p = await open(browser, {width, height: 420, night});
      await p.evaluate(() => window.PinkieMetrePerm.refresh());
      const button = p.locator('.pk-perm-chip--stat');
      const widthBefore = await button.evaluate((el) => el.getBoundingClientRect().width);
      assert.equal(await button.textContent(), '\u22ef');
      await button.click(); assert.equal(await button.getAttribute('aria-expanded'), 'true');
      assert.equal(await p.locator('.pk-perm-pop--more [role=menuitem]').count(), 2);
      assert.equal(await button.evaluate((el) => el.getBoundingClientRect().width), widthBefore);
      await p.keyboard.press('Escape'); assert.equal(await button.getAttribute('aria-expanded'), 'false');
      await p.close();
    }
  } finally { await browser.close(); }
});

test(`quota warning dot follows both threshold boundaries (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const p = await open(browser);
    for (const [used, tone] of [[74, null], [75, 'warn'], [89, 'warn'], [90, 'danger']]) {
      await p.evaluate((value) => { window.__resp['usage.status'] = () => ({providers: [{provider: 'test', windows: [{label: '5h', usedPercent: value}]}]}); return window.PinkieMetrePerm.refresh(); }, used);
      assert.equal(await p.getAttribute('.pk-perm-chip--stat', 'data-tone'), tone);
      assert.equal(await p.textContent('.pk-perm-chip--stat'), '\u22ef');
    }
  } finally { await browser.close(); }
});

test(`details opened from the menu remain inside a 320 x 420 viewport (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    for (const night of [false, true]) {
      const p = await open(browser, {night, width: 320, height: 420});
      await p.evaluate(() => window.PinkieMetrePerm.refresh());
      await p.click('.pk-perm-chip--stat'); await p.locator('.pk-perm-pop--more .pk-perm-pop__item').first().click();
      const r = await p.locator('.pk-perm-pop--detail').evaluate((pop) => { const b = pop.getBoundingClientRect(); return {top: b.top, bottom: b.bottom, left: b.left, right: b.right, h: innerHeight, w: innerWidth, actions: !!pop.querySelector('.pk-perm-pop__acts'), rows: pop.querySelectorAll('.pk-perm-pop__row').length, scrollHeight: pop.scrollHeight, clientHeight: pop.clientHeight}; });
      assert.ok(r.top >= 0 && r.bottom <= r.h && r.left >= 0 && r.right <= r.w, JSON.stringify(r));
      assert.ok(r.actions); assert.equal(r.rows, 6); assert.ok(r.scrollHeight <= r.clientHeight + 1, JSON.stringify(r)); await p.close();
    }
  } finally { await browser.close(); }
});

test(`key text stays at least 4.5:1 over the stave lines behind the key row, and the night plan bar track is visible (${engine})`, {timeout: 60_000}, async () => {
  const browser = await launch();
  try {
    const out = {};
    for (const night of [false, true]) {
      const p = await open(browser, {night});
      await p.evaluate(() => {
        window.__plan = {items: [{id: '1', text: 'a', status: 'completed'}, {id: '2', text: 'b', status: 'pending'}]};
        window.__resp['usage.status'] = () => ({providers: [{provider: 'anthropic', displayName: 'Claude', windows: [{label: '5h', usedPercent: 78}]}]});
      });
      await p.evaluate(() => window.PinkieMetrePerm.refresh());
      assert.equal(await p.getAttribute('.pk-perm-chip--stat', 'data-tone'), 'warn', '额度只剩 22%：状态键是提醒色');
      const stave = night ? 'rgb(35, 36, 41)' : 'rgb(200, 196, 187)';
      const fg = (sel) => p.$eval(sel, (e) => getComputedStyle(e).color);
      const check = (k, c, bg) => {
        const r = ratio(c, bg);
        out[(night ? 'night ' : 'day ') + k] = Math.round(r * 100) / 100;
        assert.ok(r >= 4.5, `${night ? '夜' : '日'} ${k} ${c} on ${bg} = ${r.toFixed(2)}`);
      };
      check('stat', await fg('.pk-perm-chip--stat .pk-eng-chip__name'), stave);
      await p.click('.pk-perm-chip--stat'); await p.locator('.pk-perm-pop--more .pk-perm-pop__item').first().click();
      const [track, card] = await p.evaluate(() => {
        const card = getComputedStyle(document.querySelector('.pk-perm-pop--detail')).backgroundColor;
        const tr = getComputedStyle(document.querySelector('.pk-perm-bar')).backgroundColor;
        const c = document.createElement('canvas'); c.width = c.height = 1; const g = c.getContext('2d');
        g.fillStyle = card; g.fillRect(0, 0, 1, 1); g.fillStyle = tr; g.fillRect(0, 0, 1, 1);
        const d = g.getImageData(0, 0, 1, 1).data;
        return [`rgb(${d[0]}, ${d[1]}, ${d[2]})`, card];
      });
      const r = ratio(track, card);
      out[(night ? 'night ' : 'day ') + 'bar track'] = Math.round(r * 100) / 100;
      if (night) assert.ok(r >= 1.5, `夜 进度条底槽 ${track} on ${card} = ${r.toFixed(2)}`);
      await p.close();
    }
    console.log('stave contrast', JSON.stringify(out));
  } finally { await browser.close(); }
});
