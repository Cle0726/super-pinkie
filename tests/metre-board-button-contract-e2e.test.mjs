// K8-4 N5 / L110：总谱每个「真」按键的契约测试（briefs/cle-core-1120/METRE-BOARD-SPEC.md 第三节 3.1–3.4、第六节 1）。
// 每条：点下去 → 发的网关方法和参数对 → 该禁用时禁用 → 界面变化；没有「点了没反应」的假按键。
// 正反例：每条正例都配一个「去掉这个按钮的处理」的变异——把数据层里那句调用改名后重跑同一个点击，
//         预期调用消失；也就是说，谁哪天删了处理函数，对应的正例会变红。
// 范围：3.1 头部、3.2 卡片、3.4 侧栏入口。3.3「全部会话」栏有 session-board*.test.mjs 管，这里不重复。
// 外部引擎声部「停止」：#742 已合，走 pinkie.engines.stop {threadId}，这里是真跑的契约测试。
// 输入框里的 Esc：只关输入框 / 取消编辑，不收起整个总谱；面板自己的 Esc 照旧收起（含去掉拦下处理的反例）。
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const file = (name) => fileURLToPath(new URL('../ui/injections/' + name, import.meta.url));
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'webkit';
const PORT = 30126;
const SESSION = 'agent:metre:contract';
const DATA_JS = fs.readFileSync(file('laolao-metre-board-data.js'), 'utf8');
const BOARD_JS = fs.readFileSync(file('laolao-metre-board.js'), 'utf8');

let browser;
before(async () => { browser = await playwright()[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: 'chrome'} : {})}); });
after(async () => { await browser?.close(); });

function view(overrides = {}) {
  const now = Date.now();
  return {
    ok: true, at: now,
    overview: {state: '在跑（1）', running: 2, limit: 8, returned: 0, failed: 0, parentRunning: true, paused: false, stopped: false},
    plan: {title: '契约', items: [{text: '一步', status: 'active'}]},
    sessions: [
      {key: 'agent:metre:subagent:gw1', title: '网关声部', role: 'coder', model: 'm', status: 'running', state: 'run', statusText: '在奏',
        startedAt: now - 60_000, lastActiveAt: now - 1000, spans: [{from: now - 60_000, to: now, kind: 'run'}]},
      {key: 'agent:metre:subagent:ext1', title: '外部声部', role: 'coder', model: 'm', status: 'running', state: 'run', statusText: '在奏',
        external: true, threadId: 'thr-ext1', startedAt: now - 60_000, lastActiveAt: now - 1000, spans: [{from: now - 60_000, to: now, kind: 'run'}]},
    ],
    pending: [{id: 'p1', title: 'Metre', kind: 'ask_user', text: '问你一件事', askedAt: now, sessionKey: 'agent:metre:subagent:gw1'}],
    timeline: [], raw: [], runtime: {},
    changes: [{title: '声部', files: [{path: 'src/a.js', added: 3, removed: 1}]}],
    ...overrides,
  };
}

// 开一页：假网关记下每次调用（window.__calls），按 cfg 给回答；返回 {tab, calls(), method(m)}。
async function openBoard({cfg = {}, mutate, mutateBoard, noSession = false} = {}) {
  const tab = await browser.newPage({viewport: {width: 1440, height: 900}});
  await tab.route(`http://127.0.0.1:${PORT}/**`, (route) => route.fulfill({contentType: 'text/html', body: `<!doctype html><html data-laolao-mode="metre"><body style="margin:0">
<div class="shell" style="display:flex;height:100vh"><aside class="sidebar shell-nav" style="width:260px;flex:none"></aside>
<main style="flex:1;display:flex;flex-direction:column"><div class="chat-thread" style="flex:1"></div><div class="agent-chat__input" style="height:90px"></div></main></div></body></html>`}));
  await tab.goto(`http://127.0.0.1:${PORT}/chat${noSession ? '' : '?session=' + SESSION}`);
  for (const css of ['laolao-metre-board.css', 'laolao-metre-skin.css']) await tab.addStyleTag({path: file(css)});
  await tab.evaluate((c) => {
    window.__calls = []; window.__nav = []; window.__toasts = []; window.__wb = []; window.__fail = new Set(c.fail || []); window.__down = false;
    const mem = c.memory || [{id: 'm1', category: 'overview', categoryName: '概况', text: '一条记忆', pinned: false, updatedAt: 1}];
    window.__pinkieWorkbench = {open: (p, o) => { window.__wb.push({p, o}); return Promise.resolve(); }};
    window.__laolaoSidebar = {
      navigateSession: (k) => window.__nav.push(k), toast: (t) => window.__toasts.push(t),
      gwRequest: async (method, params, timeout) => {
        window.__calls.push({method, params: JSON.parse(JSON.stringify(params || {})), timeout});
        if (window.__down) throw new Error('boom');
        if (window.__fail.has(method) || window.__fail.has(method + ':' + (params?.action || ''))) return {ok: false, error: '后端说不行'};
        if (method === 'pinkie.metre.board') return c.view;
        if (method === 'pinkie.fs.stat') return {stats: []};
        if (method === 'pinkie.metre.memory') {
          if (params.action === 'stats') return {ok: true, folder: '/p', name: 'p', byCategory: {overview: mem.length}, count: mem.length, known: 1};
          if (params.action === 'list' || params.action === 'search') return {ok: true, items: mem};
        }
        return {ok: true};
      },
    };
  }, {...cfg, view: cfg.view || view()});
  if (mutate || mutateBoard) {
    if (mutate) assert.ok(DATA_JS.includes(mutate[0]), `变异前提：数据层里要有 ${mutate[0]}`);
    if (mutateBoard) assert.ok(BOARD_JS.includes(mutateBoard[0]), `变异前提：骨架里要有 ${mutateBoard[0]}`);
    await tab.addScriptTag({content: mutateBoard ? BOARD_JS.replace(mutateBoard[0], mutateBoard[1]) : BOARD_JS});
    await tab.addScriptTag({content: mutate ? DATA_JS.replace(mutate[0], mutate[1]) : DATA_JS});
  } else {
    await Promise.all(['laolao-metre-board.js', 'laolao-metre-board-data.js'].map((js) => tab.addScriptTag({path: file(js)})));
  }
  await tab.evaluate(() => window.__pinkieMetreBoard.open());
  if (!noSession) await tab.waitForFunction(() => document.getElementById('pk-metre-board-pending')?.dataset.metreState === 'live');
  return {
    tab,
    calls: () => tab.evaluate(() => window.__calls),
    called: async (method, pick) => (await tab.evaluate(() => window.__calls)).filter((c) => c.method === method && (!pick || pick(c))),
  };
}
const rowOf = (tab, title) => tab.locator('.pk-mb-score__row', {hasText: title});
// 声部行里的按钮平时是透明的，鼠标移到行上才露出来；记忆行里的按钮平时是 display:none。所以都先 hover 再点，和真人一样。
const actBtn = (tab, title, text) => rowOf(tab, title).locator('.pk-mb-act', {hasText: new RegExp('^' + text + '$')});
const hoverRow = (tab, title) => rowOf(tab, title).hover();
const memAct = async (tab, text) => { await tab.locator('.pk-mb-memory__list li').first().hover(); return tab.locator('.pk-mb-memory__acts .pk-mb-act', {hasText: text}); };

// ---------------------------------------------------------------------------------------------
// 3.1 头部：暂停 / 继续、全体收住 / 接着奏
// ---------------------------------------------------------------------------------------------
const PAUSE_BREAK = ["rpc('pinkie.metre.pause'", "rpc('pinkie.metre.pause_removed'"];
const STOP_BREAK = ["rpc('pinkie.metre.stopAll'", "rpc('pinkie.metre.stopAll_removed'"];
const RESUME_BREAK = ["rpc('pinkie.metre.resume'", "rpc('pinkie.metre.resume_removed'"];

test(`3.1 暂停分谱：点了发 pinkie.metre.pause {key, paused:true}（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    await p.tab.locator('[data-metre-action="pause"]').click();
    const calls = await p.called('pinkie.metre.pause');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, {key: SESSION, paused: true});
    await p.tab.waitForFunction(() => window.__calls.filter((c) => c.method === 'pinkie.metre.board').length >= 2, null, {timeout: 5000}); // 点完立刻重读一次
  } finally { await p.tab.close(); }
});

test(`3.1 继续分谱：已暂停时按钮字、aria-pressed 对，点了发 paused:false（${engine}）`, {timeout: 30_000}, async () => {
  const v = view(); v.overview.paused = true;
  const p = await openBoard({cfg: {view: v}});
  try {
    const btn = p.tab.locator('[data-metre-action="pause"]');
    assert.equal((await btn.textContent()).trim(), '继续分谱');
    assert.equal(await btn.getAttribute('aria-pressed'), 'true');
    await btn.click();
    assert.deepEqual((await p.called('pinkie.metre.pause'))[0].params, {key: SESSION, paused: false});
  } finally { await p.tab.close(); }
});

test(`3.1 反例：去掉暂停的处理，点了就不再发 pinkie.metre.pause（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard({mutate: PAUSE_BREAK});
  try {
    await p.tab.locator('[data-metre-action="pause"]').click();
    await p.tab.waitForTimeout(300);
    assert.equal((await p.called('pinkie.metre.pause')).length, 0, '变异后正例必须变红：调用消失了');
  } finally { await p.tab.close(); }
});

test(`3.1 全体收住：点了发 pinkie.metre.stopAll {key}，等 20 秒（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    const btn = p.tab.locator('[data-metre-action="stop"]');
    assert.equal((await btn.textContent()).trim(), '全体收住');
    await btn.click();
    const calls = await p.called('pinkie.metre.stopAll');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, {key: SESSION});
    assert.equal(calls[0].timeout, 20_000);
  } finally { await p.tab.close(); }
});

test(`3.1 接着奏：已收住时按钮字对，点了发 pinkie.metre.resume {sessionKey}，不再调 stopAll（${engine}）`, {timeout: 30_000}, async () => {
  const v = view(); v.overview.stopped = true;
  const p = await openBoard({cfg: {view: v}});
  try {
    const btn = p.tab.locator('[data-metre-action="stop"]');
    assert.equal((await btn.textContent()).trim(), '接着奏');
    await btn.click();
    const calls = await p.called('pinkie.metre.resume');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, {sessionKey: SESSION});
    assert.equal(calls[0].timeout, 12_000);
    assert.equal((await p.called('pinkie.metre.stopAll')).length, 0);
  } finally { await p.tab.close(); }
});

test(`3.1 收住 / 接着奏失败：toast 说没成功，不是悄悄吞掉（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard({cfg: {fail: ['pinkie.metre.stopAll']}});
  try {
    await p.tab.locator('[data-metre-action="stop"]').click();
    await p.tab.waitForFunction(() => window.__toasts.length === 1);
    assert.deepEqual(await p.tab.evaluate(() => window.__toasts), ['后端说不行']);
  } finally { await p.tab.close(); }
});

test(`3.1 反例：去掉收住 / 接着奏的处理，点了就不再发对应调用（${engine}）`, {timeout: 40_000}, async () => {
  let p = await openBoard({mutate: STOP_BREAK});
  try {
    await p.tab.locator('[data-metre-action="stop"]').click();
    await p.tab.waitForTimeout(300);
    assert.equal((await p.called('pinkie.metre.stopAll')).length, 0);
  } finally { await p.tab.close(); }
  const v = view(); v.overview.stopped = true;
  p = await openBoard({cfg: {view: v}, mutate: RESUME_BREAK});
  try {
    await p.tab.locator('[data-metre-action="stop"]').click();
    await p.tab.waitForTimeout(300);
    assert.equal((await p.called('pinkie.metre.resume')).length, 0);
  } finally { await p.tab.close(); }
});

test(`3.1 禁用条件：没有会话 / 读失败（断线）时暂停和收住都禁用，点了不发请求（${engine}）`, {timeout: 40_000}, async () => {
  let p = await openBoard({noSession: true});
  try {
    for (const name of ['pause', 'stop']) assert.equal(await p.tab.locator(`[data-metre-action="${name}"]`).isDisabled(), true, `没会话时 ${name} 要禁用`);
  } finally { await p.tab.close(); }

  p = await openBoard();
  try {
    for (const name of ['pause', 'stop']) assert.equal(await p.tab.locator(`[data-metre-action="${name}"]`).isDisabled(), false, `读到数据后 ${name} 可点`);
    await p.tab.evaluate(() => { window.__down = true; window.__calls.length = 0; window.__pinkieMetreBoardData.refresh(); });
    await p.tab.waitForFunction(() => window.__pinkieMetreBoardData.stale === true, null, {timeout: 10_000});
    await p.tab.waitForFunction(() => [...document.querySelectorAll('[data-metre-action]')].every((b) => b.disabled), null, {timeout: 5000});
    await p.tab.locator('[data-metre-action="pause"]').click({force: true});
    await p.tab.waitForTimeout(200);
    assert.equal((await p.called('pinkie.metre.pause')).length, 0, '禁用的按钮点了不该发请求');
  } finally { await p.tab.close(); }
});

// 收起（×）、Esc：纯前端，但也是「真」按键：要真收起并发事件。
test(`3.1 收起（×）和 Esc：面板收起、派发 pinkie:metre-board-closed（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    await p.tab.evaluate(() => { window.__closed = 0; window.addEventListener('pinkie:metre-board-closed', () => { window.__closed++; }); });
    assert.equal(await p.tab.evaluate(() => window.__pinkieMetreBoard.isOpen), true);
    await p.tab.locator('.pk-metre-board__close').click();
    await p.tab.waitForFunction(() => window.__pinkieMetreBoard.isOpen === false, null, {timeout: 5000});
    await p.tab.waitForFunction(() => window.__closed === 1, null, {timeout: 5000});
    await p.tab.evaluate(() => window.__pinkieMetreBoard.open());
    assert.equal(await p.tab.evaluate(() => window.__pinkieMetreBoard.isOpen), true);
    await p.tab.locator('.pk-metre-board__close').focus();
    await p.tab.keyboard.press('Escape');
    await p.tab.waitForFunction(() => window.__pinkieMetreBoard.isOpen === false, null, {timeout: 5000});
    await p.tab.waitForFunction(() => window.__closed === 2, null, {timeout: 5000});
  } finally { await p.tab.close(); }
});

// ---------------------------------------------------------------------------------------------
// 3.2 声部行：打开 / 停止 / 发消息
// ---------------------------------------------------------------------------------------------
test(`3.2 声部「打开」：跳到那个子会话（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    await hoverRow(p.tab, '网关声部');
    await actBtn(p.tab, '网关声部', '打开').click();
    assert.deepEqual(await p.tab.evaluate(() => window.__nav), ['agent:metre:subagent:gw1']);
  } finally { await p.tab.close(); }
});

test(`3.2 声部「停止」（网关声部）：发 chat.abort {sessionKey, preserveSideRuns:false}，按钮立刻禁用（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    const btn = actBtn(p.tab, '网关声部', '停止');
    await hoverRow(p.tab, '网关声部');
    await p.tab.evaluate(() => {
      let clickedStop;
      document.addEventListener('click', (event) => {
        const stop = event.target.closest('.pk-mb-act');
        if (stop?.textContent.trim() === '停止' && stop.closest('.pk-mb-score__row')?.textContent.includes('网关声部')) {
          clickedStop = stop;
        }
      }, {capture: true});
      const gateway = window.__laolaoSidebar;
      const request = gateway.gwRequest;
      gateway.gwRequest = function(method, ...args) {
        // Observe the real click's button before the fake reply can trigger a
        // board refresh and replace it with a different node.
        if (method === 'chat.abort') {
          window.__stopDisabledAtAbort = clickedStop?.disabled === true;
        }
        return request.call(this, method, ...args);
      };
    });
    await btn.click();
    await p.tab.waitForFunction(() => typeof window.__stopDisabledAtAbort === 'boolean', null, {timeout: 5000});
    const calls = await p.called('chat.abort');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, {sessionKey: 'agent:metre:subagent:gw1', preserveSideRuns: false});
    assert.equal(await p.tab.evaluate(() => window.__stopDisabledAtAbort), true, '发出请求前被点击的停止按钮必须已经禁用');
  } finally { await p.tab.close(); }
});

test(`3.2 声部「停止」只给在奏的声部：已奏完的行没有这个按钮（${engine}）`, {timeout: 30_000}, async () => {
  const v = view();
  v.sessions[0] = {...v.sessions[0], status: 'done', state: 'done', statusText: '奏完', endedAt: Date.now()};
  const p = await openBoard({cfg: {view: v}});
  try {
    assert.equal(await actBtn(p.tab, '网关声部', '停止').count(), 0);
    assert.equal(await actBtn(p.tab, '外部声部', '停止').count(), 1);
  } finally { await p.tab.close(); }
});

// 外部引擎声部不吃 chat.abort，要走 pinkie.engines.stop {threadId}（#742）。
test(`3.2 声部「停止」（外部引擎声部）：走 pinkie.engines.stop {threadId}，不调 chat.abort（${engine}）`,
  {timeout: 30_000}, async () => {
    const p = await openBoard();
    try {
      await hoverRow(p.tab, '外部声部');
      await actBtn(p.tab, '外部声部', '停止').click();
      await p.tab.waitForTimeout(200);
      const stops = await p.called('pinkie.engines.stop');
      assert.equal(stops.length, 1, '外部声部的停止要走引擎接口');
      assert.equal(stops[0].params.threadId, 'thr-ext1');
      assert.equal((await p.called('chat.abort')).length, 0, '外部声部不吃 chat.abort');
    } finally { await p.tab.close(); }
  });

// CI flake 复发测试：总谱刷新会整行重建，以前会把正在打字的「发消息」表单连同节点一起换掉，
// Playwright 的 fill 之后 press 报 "element was detached from the DOM"。刷新后必须是同一个节点、
// 草稿还在，接着按 Enter 仍能发出去。
test(`3.2 声部「发消息」：刷新重画时输入框不被换掉，草稿保留、按 Enter 照常发（${engine}）`, {timeout: 40_000}, async () => {
  const p = await openBoard();
  try {
    await hoverRow(p.tab, '外部声部');
    await actBtn(p.tab, '外部声部', '发消息').click();
    const input = rowOf(p.tab, '外部声部').locator('.pk-mb-msg input');
    await input.waitFor();
    await input.evaluate((el) => { el.__probe = 'kept'; });
    await input.fill('刷新也要保住');

    // 触发一次整份重读（和定时/事件刷新同一条路径），等它真的画完。
    await p.tab.evaluate(() => window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {event: 'agent', payload: {}}})));
    await p.tab.waitForFunction(() => window.__calls.filter((c) => c.method === 'pinkie.metre.board').length >= 2, null, {timeout: 5000});
    await p.tab.waitForTimeout(300);

    const kept = await rowOf(p.tab, '外部声部').evaluate((row) => {
      const box = row.querySelector('.pk-mb-msg input');
      return box ? {probe: box.__probe, value: box.value} : null;
    });
    assert.deepEqual(kept, {probe: 'kept', value: '刷新也要保住'}, '刷新后输入框必须还是同一个节点，草稿不能丢');

    await rowOf(p.tab, '外部声部').locator('.pk-mb-msg input').press('Enter');
    const says = await p.called('pinkie.engines.say');
    assert.equal(says.length, 1);
    assert.deepEqual(says[0].params, {sessionKey: 'agent:metre:subagent:ext1', text: '刷新也要保住'});
    await p.tab.waitForFunction(() => !document.querySelector('.pk-mb-score__row .pk-mb-msg'));
  } finally { await p.tab.close(); }
});

// 不用 locator.press：它会重新聚焦，掩盖整行刷新后焦点掉到 body 的问题。
test(`3.2 声部草稿：刷新后能续写、Esc 回到原行，不抢别处焦点（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    const row = rowOf(p.tab, '外部声部');
    await row.hover();
    await actBtn(p.tab, '外部声部', '发消息').click();
    const input = row.locator('.pk-mb-msg input');
    await input.fill('abcd');
    await input.evaluate(el => el.setSelectionRange(1, 3, 'backward'));
    // 同一声部由在奏转为终态，同时交换两行，旧「发消息」按钮不再是当前行的按钮。
    const next = view();
    Object.assign(next.sessions[1], {status: 'done', state: 'done', statusText: '奏完'});
    next.sessions.reverse();
    await p.tab.evaluate(snapshot => {
      const gw = window.__laolaoSidebar.gwRequest;
      window.__laolaoSidebar.gwRequest = (method, ...args) => method === 'pinkie.metre.board' ? snapshot : gw(method, ...args);
      window.__pinkieMetreBoardData.refresh();
    }, next);
    await row.locator('.pk-mb-chip', {hasText: '奏完'}).waitFor();
    assert.deepEqual(await input.evaluate(el => [el === document.activeElement, el.selectionStart, el.selectionEnd, el.selectionDirection]), [true, 1, 3, 'backward']);
    await p.tab.keyboard.type('X');
    assert.equal(await input.inputValue(), 'aXd');

    const close = p.tab.locator('.pk-metre-board__close');
    await close.focus();
    await p.tab.evaluate(() => window.dispatchEvent(new Event('pinkie:thread-events-updated')));
    assert.equal(await close.evaluate(el => el === document.activeElement), true, '刷新不抢走外部焦点');
    await input.focus();
    await input.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, isComposing: true})));
    assert.equal(await input.count(), 1, '输入法处理 Esc 时不收起草稿');
    await p.tab.keyboard.press('Escape');
    assert.equal(await input.count(), 0);
    assert.equal(await actBtn(p.tab, '外部声部', '发消息').evaluate(el => el === document.activeElement), true);
    assert.equal(await p.tab.evaluate(() => window.__pinkieMetreBoard.isOpen), true);
    assert.equal((await p.called('pinkie.engines.say')).length, 0);
    await p.tab.keyboard.press('Escape');
    assert.equal(await p.tab.evaluate(() => window.__pinkieMetreBoard.isOpen), false, '第二次 Esc 收起总谱');
  } finally { await p.tab.close(); }
});

// 护栏：声部这一轮从列表里消失了，它开着的那张表单不能继续挂在 detached 状态里，
// 更不能在声部回来时被当成「还开着」又搬回去。
test(`3.2 声部「发消息」：声部从列表消失时，打开中的输入框被清理掉（${engine}）`, {timeout: 40_000}, async () => {
  const v = view();
  const p = await openBoard({cfg: {view: v}});
  try {
    await hoverRow(p.tab, '外部声部');
    await actBtn(p.tab, '外部声部', '发消息').click();
    await rowOf(p.tab, '外部声部').locator('.pk-mb-msg input').fill('还没发出去');

    // 让外部声部这一轮不再出现在 sessions 里（模拟它结束/被移出总谱），再刷新。
    await p.tab.evaluate((next) => { window.__laolaoSidebar.gwRequest = (m, params, t) => m === 'pinkie.metre.board' ? next : {ok: true}; },
      {...v, sessions: v.sessions.filter((s) => s.title !== '外部声部')});
    await p.tab.evaluate(() => window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {event: 'agent', payload: {}}})));
    await p.tab.waitForFunction(() => !document.querySelector('.pk-mb-score__row .pk-mb-msg'), null, {timeout: 5000});
    assert.equal(await p.tab.evaluate(() => document.querySelectorAll('.pk-mb-msg').length), 0, '声部消失后不该留着 detached 的表单');

    // 声部回来时，不该把那张旧表单（连同旧草稿）又搬出来。
    await p.tab.evaluate((back) => { window.__laolaoSidebar.gwRequest = (m) => m === 'pinkie.metre.board' ? back : {ok: true}; }, v);
    await p.tab.evaluate(() => window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {detail: {event: 'agent', payload: {}}})));
    await p.tab.waitForFunction(() => (document.getElementById('pk-metre-board-sessions')?.innerText || '').includes('外部声部'), null, {timeout: 5000});
    assert.equal(await rowOf(p.tab, '外部声部').locator('.pk-mb-msg').count(), 0, '声部回来后不该自动恢复已清理的输入框');
  } finally { await p.tab.close(); }
});

test(`3.2 声部「发消息」：网关声部发 chat.send，外部声部发 pinkie.engines.say；发完输入框消失（${engine}）`, {timeout: 40_000}, async () => {
  const p = await openBoard();
  try {
    await hoverRow(p.tab, '网关声部');
    await actBtn(p.tab, '网关声部', '发消息').click();
    await rowOf(p.tab, '网关声部').locator('.pk-mb-msg input').fill('  你好  ');
    await rowOf(p.tab, '网关声部').locator('.pk-mb-msg button[type="submit"]').click();
    const sends = await p.called('chat.send');
    assert.equal(sends.length, 1);
    assert.equal(sends[0].params.sessionKey, 'agent:metre:subagent:gw1');
    assert.equal(sends[0].params.message, '你好', '去掉首尾空白');
    assert.match(sends[0].params.idempotencyKey, /^pinkie-board-/);
    await p.tab.waitForFunction(() => !document.querySelector('.pk-mb-score__row .pk-mb-msg'));

    await hoverRow(p.tab, '外部声部');
    await actBtn(p.tab, '外部声部', '发消息').click();
    await rowOf(p.tab, '外部声部').locator('.pk-mb-msg input').fill('外部你好');
    await rowOf(p.tab, '外部声部').locator('.pk-mb-msg input').press('Enter');
    const says = await p.called('pinkie.engines.say');
    assert.equal(says.length, 1);
    assert.deepEqual(says[0].params, {sessionKey: 'agent:metre:subagent:ext1', text: '外部你好'});
    assert.equal((await p.called('chat.send')).length, 1, '外部声部不走 chat.send');
  } finally { await p.tab.close(); }
});

test(`3.2 声部「发消息」：空消息不发；发失败时输入框留着、按钮恢复、提示「没发出去」（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard({cfg: {fail: []}});
  try {
    await hoverRow(p.tab, '网关声部');
    await actBtn(p.tab, '网关声部', '发消息').click();
    const input = rowOf(p.tab, '网关声部').locator('.pk-mb-msg input');
    await input.fill('   ');
    await input.press('Enter');
    assert.equal((await p.called('chat.send')).length, 0, '空白消息不发');
    // chat.send 抛错：假网关里让它 reject
    await p.tab.evaluate(() => { const gw = window.__laolaoSidebar.gwRequest; window.__laolaoSidebar.gwRequest = (m, ...a) => (m === 'chat.send' ? Promise.reject(new Error('x')) : gw(m, ...a)); });
    await input.fill('会失败');
    await input.press('Enter');
    await p.tab.waitForFunction(() => document.querySelector('.pk-mb-msg input')?.validationMessage === '没发出去，再试一次');
    assert.equal(await rowOf(p.tab, '网关声部').locator('.pk-mb-msg').count(), 1, '失败后输入框留着');
    assert.equal(await rowOf(p.tab, '网关声部').locator('.pk-mb-msg button[type="submit"]').isDisabled(), false);
  } finally { await p.tab.close(); }
});

test(`3.2 反例：去掉停止 / 发消息的处理，点了就不再发对应调用（${engine}）`, {timeout: 50_000}, async () => {
  let p = await openBoard({mutate: ["rpc('chat.abort'", "rpc('chat.abort_removed'"]});
  try {
    await hoverRow(p.tab, '网关声部');
    await actBtn(p.tab, '网关声部', '停止').click();
    await p.tab.waitForTimeout(300);
    assert.equal((await p.called('chat.abort')).length, 0);
  } finally { await p.tab.close(); }
  p = await openBoard({mutate: ["rpc('pinkie.engines.stop'", "rpc('pinkie.engines.stop_removed'"]});
  try {
    await hoverRow(p.tab, '外部声部');
    await actBtn(p.tab, '外部声部', '停止').click();
    await p.tab.waitForTimeout(300);
    assert.equal((await p.called('pinkie.engines.stop')).length, 0, '外部声部停止的处理被去掉后不再发 pinkie.engines.stop');
  } finally { await p.tab.close(); }
  p = await openBoard({mutate: ["rpc('pinkie.engines.say'", "rpc('pinkie.engines.say_removed'"]});
  try {
    await hoverRow(p.tab, '外部声部');
    await actBtn(p.tab, '外部声部', '发消息').click();
    await rowOf(p.tab, '外部声部').locator('.pk-mb-msg input').fill('x');
    await rowOf(p.tab, '外部声部').locator('.pk-mb-msg input').press('Enter');
    await p.tab.waitForTimeout(300);
    assert.equal((await p.called('pinkie.engines.say')).length, 0);
  } finally { await p.tab.close(); }
});

// ---------------------------------------------------------------------------------------------
// 3.2 等你 / 改谱 / 项目规矩
// ---------------------------------------------------------------------------------------------
test(`3.2 等你「去回答」：跳到提问的会话，只跳转不在总谱里直接答（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    await p.tab.locator('#pk-metre-board-pending .pk-mb-cue__opts button', {hasText: '去回答'}).click();
    assert.deepEqual(await p.tab.evaluate(() => window.__nav), ['agent:metre:subagent:gw1']);
    assert.equal((await p.called('chat.send')).length, 0);
  } finally { await p.tab.close(); }
});

test(`3.2 改谱文件名：在工作台里打开该文件（pinned）（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    await p.tab.locator('.pk-mb-files .pk-mb-file', {hasText: 'src/a.js'}).click();
    assert.deepEqual(await p.tab.evaluate(() => window.__wb), [{p: 'src/a.js', o: {pinned: true}}]);
  } finally { await p.tab.close(); }
});

test(`3.2 调音「查看不合格原因」/ 排练记录「展开 N 条事件」：真的展开，重画后保持展开（${engine}）`, {timeout: 30_000}, async () => {
  const v = view({
    runtime: {metreRoles: {valid: 1, invalid: 1, issues: [{file: 'x.md', source: 'user', reason: '缺字段'}]}},
    raw: [{at: Date.now(), event: 'dispatch', data: {a: 1}}],
  });
  const p = await openBoard({cfg: {view: v}});
  try {
    const roles = p.tab.locator('.pk-mb-role-issues'), raw = p.tab.locator('.pk-mb-raw');
    const summary = raw.locator('summary'), close = p.tab.locator('.pk-metre-board__close');
    const focused = (target) => target.evaluate((node) => document.activeElement === node);
    const refresh = async (session) => {
      const count = await p.tab.evaluate((next) => {
        // 等待新的合成记录真的上屏，而不是猜刷新耗时。
        const n = window.__pinkieMetreBoardData.data.raw.push({at: Date.now(), event: 'tick'});
        if (next) {
          history.replaceState(null, '', '?session=' + next);
          window.dispatchEvent(new Event('pinkie:session-selected'));
        } else window.__pinkieMetreBoardData.refresh();
        return n;
      }, session);
      await p.tab.waitForFunction((n) => document.querySelectorAll('.pk-mb-raw .pk-mb-log span').length === n, count);
      assert.equal(await summary.textContent(), `展开 ${count} 条事件`);
    };
    assert.equal(await roles.evaluate((d) => d.open), false);
    assert.equal(await raw.evaluate((d) => d.open), false);
    await roles.locator('summary').click();
    await summary.click();
    await summary.focus();
    assert.equal(await roles.evaluate((d) => d.open), true);
    assert.equal(await raw.evaluate((d) => d.open), true);
    await refresh();
    assert.equal(await roles.evaluate((d) => d.open), true, '不合格原因重画后保持展开');
    assert.equal(await raw.evaluate((d) => d.open), true, '排练记录重画后保持展开');
    assert.equal(await focused(summary), true, '键盘焦点留在摘要');
    await summary.click();
    await refresh();
    assert.equal(await raw.evaluate((d) => d.open), false, '手动收起后不自动展开');
    await summary.click();
    await close.focus();
    await refresh();
    assert.equal(await raw.evaluate((d) => d.open), true);
    assert.equal(await focused(close), true, '重画不抢其他控件的焦点');
    await summary.focus();
    await refresh('agent:metre:other');
    assert.equal(await raw.evaluate((d) => d.open), false, '切会话不继承展开状态');
    assert.equal(await focused(summary), false, '切会话不转移到新摘要');
    // A reinstalled host can coexist briefly with the old hidden panel.
    await summary.click();
    await p.tab.evaluate(() => window.__pinkieMetreBoard.close());
    await p.tab.waitForFunction(() => document.querySelector('#pk-metre-board').hidden);
    const n = await p.tab.evaluate(() => {
      delete window.__pinkieMetreBoard;
      return window.__pinkieMetreBoardData.data.raw.push({at: Date.now(), event: 'remount'});
    });
    await p.tab.addScriptTag({content: BOARD_JS});
    await p.tab.evaluate(() => window.__pinkieMetreBoard.open());
    await p.tab.waitForFunction(() => document.querySelector('.pk-metre-board:not([hidden]) [data-metre-slot="runtime"]')?.dataset.metreState === 'live');
    assert.deepEqual(await p.tab.locator('.pk-metre-board').evaluateAll((boards) => boards.map((board) => board.querySelectorAll('.pk-mb-log span').length)), [n - 1, n], '重挂只更新当前总谱，不复用旧面板');
  } finally { await p.tab.close(); }
});

// ---------------------------------------------------------------------------------------------
// 3.2 项目记忆：搜索 / 钉住 / 编辑 / 删除（失败要提示，不能吞）
// ---------------------------------------------------------------------------------------------
test(`3.2 项目记忆搜索：回车发 pinkie.metre.memory {action:'search', query}（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    const search = p.tab.locator('.pk-mb-search');
    await search.waitFor();
    await search.fill('构建');
    await search.press('Enter');
    await p.tab.waitForFunction(() => window.__calls.some((c) => c.method === 'pinkie.metre.memory' && c.params.action === 'search'));
    const calls = await p.called('pinkie.metre.memory', (c) => c.params.action === 'search');
    assert.equal(calls[0].params.query, '构建');
    assert.equal(calls[0].params.sessionKey, SESSION);
  } finally { await p.tab.close(); }
});

test(`3.2 项目记忆钉住：发 {action:'pin', id, pinned:true}，已钉住的再点是取消（${engine}）`, {timeout: 30_000}, async () => {
  let p = await openBoard();
  try {
    await (await memAct(p.tab, /^钉住$/)).click();
    const calls = await p.called('pinkie.metre.memory', (c) => c.params.action === 'pin');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, {sessionKey: SESSION, action: 'pin', id: 'm1', pinned: true});
  } finally { await p.tab.close(); }
  p = await openBoard({cfg: {memory: [{id: 'm1', category: 'overview', text: '一条记忆', pinned: true, updatedAt: 1}]}});
  try {
    await (await memAct(p.tab, /^取消钉住$/)).click();
    assert.equal((await p.called('pinkie.metre.memory', (c) => c.params.action === 'pin'))[0].params.pinned, false);
  } finally { await p.tab.close(); }
});

test(`3.2 项目记忆编辑：回车发 {action:'edit', id, text}（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    await (await memAct(p.tab, /^编辑$/)).click();
    await p.tab.locator('.pk-mb-edit').fill('改过的记忆');
    await p.tab.locator('.pk-mb-edit').press('Enter');
    const calls = await p.called('pinkie.metre.memory', (c) => c.params.action === 'edit');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, {sessionKey: SESSION, action: 'edit', id: 'm1', text: '改过的记忆'});
  } finally { await p.tab.close(); }
});

test(`3.2 项目记忆删除：第一次点只变「确定删除」，第二次才发 {action:'delete', id}（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    const del = await memAct(p.tab, /^删除$/);
    await del.click();
    assert.equal((await p.called('pinkie.metre.memory', (c) => c.params.action === 'delete')).length, 0, '第一次点不删');
    const sure = await memAct(p.tab, /^确定删除$/);
    await sure.click();
    const calls = await p.called('pinkie.metre.memory', (c) => c.params.action === 'delete');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].params, {sessionKey: SESSION, action: 'delete', id: 'm1'});
  } finally { await p.tab.close(); }
});

test(`3.2 项目记忆钉住 / 编辑 / 删除失败：界面有「没…，再试一次」的提示，不是悄悄吞掉（${engine}）`, {timeout: 40_000}, async () => {
  const cases = [
    {fail: 'pinkie.metre.memory:pin', click: async (t) => (await memAct(t, /^钉住$/)).click(), text: '没钉住，再试一次'},
    {fail: 'pinkie.metre.memory:delete', click: async (t) => { await (await memAct(t, /^删除$/)).click(); await (await memAct(t, /^确定删除$/)).click(); }, text: '没删除，再试一次'},
    {fail: 'pinkie.metre.memory:edit', click: async (t) => { await (await memAct(t, /^编辑$/)).click(); await t.locator('.pk-mb-edit').fill('新'); await t.locator('.pk-mb-edit').press('Enter'); }, text: '没保存，再试一次'},
  ];
  for (const c of cases) {
    const p = await openBoard({cfg: {fail: [c.fail]}});
    try {
      await c.click(p.tab);
      const alert = p.tab.locator('.pk-mb-memory__side [role="alert"]');
      await alert.waitFor({timeout: 5000});
      assert.equal((await alert.textContent()).trim(), c.text);
    } finally { await p.tab.close(); }
  }
});

test(`3.2 反例：去掉钉住 / 编辑 / 删除 / 搜索的处理，点了就不再发对应调用（${engine}）`, {timeout: 50_000}, async () => {
  // 这四个动作共用一个 rpc('pinkie.metre.memory', …)：把 save() 里那一处调用改名，钉住 / 编辑 / 删除全断。
  const SAVE = ["rpc('pinkie.metre.memory', {sessionKey: key, ...params})", "rpc('pinkie.metre.memory_removed', {sessionKey: key, ...params})"];
  let p = await openBoard({mutate: SAVE});
  try {
    await (await memAct(p.tab, /^钉住$/)).click();
    await p.tab.waitForTimeout(300);
    assert.equal((await p.called('pinkie.metre.memory', (c) => c.params.action === 'pin')).length, 0);
  } finally { await p.tab.close(); }
  p = await openBoard({mutate: ["const params = memoryQuery ?", "const params = false ?"]});
  try {
    const search = p.tab.locator('.pk-mb-search');
    await search.waitFor();
    await search.fill('构建');
    await search.press('Enter');
    await p.tab.waitForTimeout(300);
    assert.equal((await p.called('pinkie.metre.memory', (c) => c.params.action === 'search')).length, 0, '搜索的处理被去掉后不再发 search');
  } finally { await p.tab.close(); }
});

test(`3.2 项目规矩文件名：点开在工作台里打开该文件（pinned）（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    await p.tab.evaluate(() => {
      const gw = window.__laolaoSidebar.gwRequest;
      window.__laolaoSidebar.gwRequest = (m, params, t) => (m === 'pinkie.fs.stat'
        ? (window.__calls.push({method: m, params}), Promise.resolve({stats: [{path: 'AGENTS.md', exists: true, kind: 'file'}]})) : gw(m, params, t));
      window.__pinkieMetreBoardData.refresh();
    });
    const rule = p.tab.locator('.pk-mb-rules .pk-mb-file', {hasText: 'AGENTS.md'});
    await rule.waitFor({timeout: 5000});
    await rule.click();
    assert.deepEqual(await p.tab.evaluate(() => window.__wb), [{p: 'AGENTS.md', o: {pinned: true}}]);
  } finally { await p.tab.close(); }
});

// 输入框里按 Esc 先关输入框 / 取消编辑，不收起整个总谱；面板自己的 Esc（焦点不在输入框时）照旧收起。
// 修复前是跳过的：document 捕获阶段的总谱 Esc 处理抢在输入框自己的处理之前，输入框里的 Esc 永远是死代码。
test(`3.2 输入框里按 Esc：只关输入框 / 取消编辑，不收起整个总谱（${engine}）`,
  {timeout: 30_000}, async () => {
    const p = await openBoard();
    try {
      await hoverRow(p.tab, '网关声部');
      await actBtn(p.tab, '网关声部', '发消息').click();
      await rowOf(p.tab, '网关声部').locator('.pk-mb-msg input').press('Escape');
      assert.equal(await rowOf(p.tab, '网关声部').locator('.pk-mb-msg').count(), 0, 'Esc 关掉输入框');
      assert.equal(await p.tab.evaluate(() => window.__pinkieMetreBoard.isOpen), true, '总谱还开着');
    } finally { await p.tab.close(); }
  });

test(`3.2 记忆编辑框里按 Esc：只取消编辑，不收起整个总谱（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    await (await memAct(p.tab, /^编辑$/)).click();
    const edit = p.tab.locator('.pk-mb-edit');
    await edit.waitFor();
    await edit.fill('改到一半');
    await edit.press('Escape');
    assert.equal(await p.tab.locator('.pk-mb-edit').count(), 0, 'Esc 取消编辑');
    assert.equal(await p.tab.evaluate(() => window.__pinkieMetreBoard.isOpen), true, '总谱还开着');
    assert.equal((await p.called('pinkie.metre.memory', (c) => c.params.action === 'edit')).length, 0, '取消不写盘');
  } finally { await p.tab.close(); }
});

test(`3.2 反例：去掉 Esc 的拦下处理，输入框里的 Esc 仍收起整个总谱（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard({mutateBoard: ["document.activeElement?.matches?.('input, textarea, select, [contenteditable=\"true\"]')", "false"]});
  try {
    await hoverRow(p.tab, '网关声部');
    await actBtn(p.tab, '网关声部', '发消息').click();
    await rowOf(p.tab, '网关声部').locator('.pk-mb-msg input').press('Escape');
    await p.tab.waitForFunction(() => window.__pinkieMetreBoard.isOpen === false, null, {timeout: 5000});
  } finally { await p.tab.close(); }
});

// ---------------------------------------------------------------------------------------------
// 3.4 总谱入口：侧栏「总谱」、首页三张卡
// ---------------------------------------------------------------------------------------------
test(`3.4 入口：toggle() 开 / 关总谱，open(区块) 打开并定位到该区块（${engine}）`, {timeout: 30_000}, async () => {
  const p = await openBoard();
  try {
    assert.equal(await p.tab.evaluate(() => window.__pinkieMetreBoard.toggle()), false, '开着时 toggle 关掉');
    await p.tab.waitForFunction(() => window.__pinkieMetreBoard.isOpen === false);
    await p.tab.evaluate(() => window.__pinkieMetreBoard.toggle());
    assert.equal(await p.tab.evaluate(() => window.__pinkieMetreBoard.isOpen), true, '关着时 toggle 打开');
    await p.tab.evaluate(() => { window.__pinkieMetreBoard.close(); });
    await p.tab.waitForFunction(() => window.__pinkieMetreBoard.isOpen === false);
    await p.tab.evaluate(() => window.__pinkieMetreBoard.open('runtime'));
    assert.equal(await p.tab.evaluate(() => window.__pinkieMetreBoard.isOpen), true);
  } finally { await p.tab.close(); }
});

// ---------------------------------------------------------------------------------------------
// 没有「点了没反应」的假按键：总谱里每个能点的东西都是下面表里有契约测试的那几种；
// 长得像按键的 span / div（旧版式示例里的「保留英文 / 加中文 / 你定」那种）一个也不许有。
// ---------------------------------------------------------------------------------------------
test(`没有假按键：能点的东西都在契约表里，没有长得像按键的 span（${engine}）`, {timeout: 30_000}, async () => {
  const v = view({
    runtime: {metreRoles: {valid: 1, invalid: 1, issues: [{file: 'x.md', source: 'user', reason: '缺字段'}]}},
    raw: [{at: Date.now(), event: 'dispatch', data: {a: 1}}],
  });
  const p = await openBoard({cfg: {view: v}});
  try {
    await p.tab.locator('.pk-mb-memory__acts .pk-mb-act').first().waitFor({state: 'attached'});
    const found = await p.tab.evaluate(() => {
      const known = [
        ['[data-metre-action="pause"]', '暂停 / 继续'], ['[data-metre-action="stop"]', '收住 / 接着奏'], ['.pk-metre-board__close', '收起'],
        ['.pk-mb-score__acts .pk-mb-act', '声部 打开 / 停止 / 发消息'], ['.pk-mb-cue__opts button', '去回答'], ['.pk-mb-files .pk-mb-file', '改谱文件'],
        ['.pk-mb-memory__acts .pk-mb-act', '记忆 钉住 / 编辑 / 删除'], ['.pk-mb-rules .pk-mb-file', '规矩文件'],
      ];
      const page = document.getElementById('pk-metre-board');
      const unknown = [...page.querySelectorAll('button, a[href], [role="button"], [onclick]')]
        .filter((el) => !el.disabled && !known.some(([sel]) => el.matches(sel)) && !el.closest('summary, details'))
        .map((el) => el.outerHTML.slice(0, 120));
      const fakeOpts = [...page.querySelectorAll('.pk-mb-cue__opts > *')].filter((el) => el.tagName !== 'BUTTON').map((el) => el.outerHTML.slice(0, 120));
      const sampleTraces = page.innerHTML.match(/pk-metre-board__sample|示例\s*·\s*待接入/g) || [];
      return {unknown, fakeOpts, sampleTraces};
    });
    assert.deepEqual(found.unknown, [], '总谱里出现了契约表之外、能点的东西：要么补契约测试，要么删掉');
    assert.deepEqual(found.fakeOpts, [], '「等你」卡里不能有长得像按键的非按键');
    assert.deepEqual(found.sampleTraces, []);
  } finally { await p.tab.close(); }
});
