// 复发测试：Metre 模式窄窗口下，总谱以浮层（is-overlay）打开时盖住了顶栏，连汉堡按钮
// （.topbar-nav-toggle）也被盖住、点不到。用户感觉到的「点了 2-3 秒才出来侧栏」其实是：浮层一直
// 挡着按钮，真实点击落空，只有碰巧浮层临时让开（比如某次重排）才会落到按钮上——不是渐进延迟。
// 根因第一层：.pk-metre-board 基础规则是 position: fixed; inset: 0；is-overlay 下 place()（见
// ui/injections/laolao-metre-board.js）只覆盖了 left / width / bottom，从没设过 top，顶栏
// 高度那一条就被浮层吃掉了。
//
// #767 协调者回归，根因第二层：只让出顶栏那一条还不够。浮层 z-index:300，原生抽屉
// .shell--nav-drawer-open .shell-nav 只有 z-index:70（背景遮罩 65）。顶栏让开后汉堡按钮点得到、
// 抽屉的 shell--nav-drawer-open 状态也真的切上去了，但抽屉本身仍垫在 300 的浮层下面——用户看到的
// 仍是「点了没出来侧栏」，只在顶栏缝隙那 44px 高的一条里露出搜索/图标。要求：浮层开着时点 ☰，
// 抽屉必须整条完整可见、能点（抽屉层级高于浮层，或打开时浮层让位/收起，选一种和原生抽屉一致的做法）。
//
// 测法：真装的 Control UI，metre-board 场景、820 宽（落入浮层分支），把总谱打开成浮层，用
// elementFromPoint 在汉堡按钮中心点判断「谁会先接住这次点击」——必须是按钮本身或它内部的图标，
// 不能是浮层。再直接点一下按钮，断言抽屉在一帧内（<100ms）就打开，不是等出一段渐进延迟；然后用
// elementFromPoint 命中抽屉里会话列表第一项，必须落在侧栏自身上，不能落在浮层上。
// 反例：去掉 is-overlay 的 top 覆盖（把它设回 0），同样的点击必须被浮层吞掉，抽屉打不开。
import assert from 'node:assert/strict';
import test from 'node:test';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

async function waitForNarrowShellReady(page) {
  // 820px 下需要等原生 .shell-nav 折叠收起且顶栏汉堡按钮稳定可见后再打开浮层，
  // 否则 place() 会读到折叠过渡前的 nav.right（~240px）把浮层 left 偏到按钮右侧，导致反例抖动。
  await page.waitForFunction(() => {
    const btn = document.querySelector('.topbar-nav-toggle');
    if (!btn) return false;
    const br = btn.getBoundingClientRect();
    if (br.width < 10 || br.height < 10) return false;
    const nav = document.querySelector('.shell-nav');
    if (!nav) return true;
    const nr = nav.getBoundingClientRect();
    return nr.width <= 40 || nr.right <= 0;
  }, null, {timeout: 5_000});
}

async function openOverlay(page) {
  const opened = await page.evaluate(() => {
    const api = window.__pinkieMetreBoard;
    if (!api) return 'window.__pinkieMetreBoard';
    api.open();
    return null;
  });
  assert.equal(opened, null, `打开总谱失败：缺 ${opened}`);
  await page.waitForSelector('#pk-metre-board.is-overlay', {timeout: 5_000});
}

function hamburgerHitTest() {
  const btn = document.querySelector('.topbar-nav-toggle');
  if (!btn) return {error: '.topbar-nav-toggle'};
  const r = btn.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const top = document.elementFromPoint(cx, cy);
  const board = document.querySelector('#pk-metre-board');
  const br = board ? board.getBoundingClientRect() : null;
  return {
    hitsButton: Boolean(top && btn.contains(top)),
    hitsOverlay: Boolean(top && board?.classList.contains('is-overlay') && board.contains(top)),
    topTag: top ? `${top.tagName.toLowerCase()}.${top.className}` : null,
    rect: {top: r.top, left: r.left, width: r.width, height: r.height},
    boardRect: br ? {top: br.top, left: br.left, width: br.width, height: br.height} : null,
  };
}

// 从页面捕获到真实点击时开始计时，并用 .shell 的 class 变更时间测抽屉实际打开耗时，
// 避免并发无头浏览器下 Chromium IPC 排队与软件渲染首帧抖动把正常的「一帧内打开」误报成超时。
// 同步卡顿或定时器延迟打开仍会真实推高 elapsed 与 openedFrame；已打开的抽屉不能作证。
async function clickAndMeasureDrawer(page, rect, selector, frames) {
  const probe = await page.evaluateHandle(({selector, frames}) => {
    if (document.querySelector('.shell.shell--nav-drawer-open')) throw new Error('点击前抽屉已打开，无法验证本次点击');
    const shell = document.querySelector('.shell');
    const result = {};
    let start = null;
    let openedAt = null;
    const observer = shell ? new MutationObserver(() => {
      if (openedAt === null && start !== null && shell.classList.contains('shell--nav-drawer-open')) {
        openedAt = performance.now() - start;
      }
    }) : null;
    observer?.observe(shell, {attributes: true, attributeFilter: ['class']});
    window.addEventListener('click', (event) => {
      start = performance.now();
      const expected = document.querySelector(selector);
      result.hit = event.isTrusted && expected && event.composedPath().includes(expected);
      if (document.querySelector('.shell.shell--nav-drawer-open')) openedAt = 0;
      result.outcome = (async () => {
        try {
          for (let i = 0; i < frames; i++) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            if (document.querySelector('.shell.shell--nav-drawer-open')) {
              return {elapsed: openedAt ?? (performance.now() - start), frame: i + 1};
            }
          }
          return {elapsed: -1, frame: -1};
        } finally {
          observer?.disconnect();
        }
      })();
    }, {capture: true, once: true});
    return result;
  }, {selector, frames});
  try {
    await page.mouse.click(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const {hit, outcome} = await probe.evaluate(async (result) => ({hit: result.hit, outcome: await result.outcome}));
    assert.ok(hit, `实际点击未命中 ${selector} 或其子元素`);
    return outcome;
  } finally {
    await probe.dispose();
  }
}

// #767：抽屉打开之后，整条抽屉（不只是顶栏那一条缝）必须完整可见、能点。拿会话列表第一项
// 做命中测试——如果浮层还垫在抽屉上面，elementFromPoint 会命中浮层（.pk-metre-board 及其子元素），
// 不会命中会话行。只命中侧栏还不够：行隐藏、坍缩或被相邻元素挡住时也会命中侧栏。
function drawerFirstSessionHitTest() {
  const shell = document.querySelector('.shell.shell--nav-drawer-open');
  if (!shell) return {error: '.shell.shell--nav-drawer-open'};
  const nav = shell.querySelector('.shell-nav');
  if (!nav) return {error: '.shell-nav'};
  // 必须从 #laolao-session-manager（真实渲染、可见的会话列表）里找行，不能直接从 .shell-nav
  // 查——原生会话列表（.sidebar-recent-sessions）接管后仍留在 DOM 里、只是 display:none
  // (ui/injections/laolao-sidebar.css `.laolao-managed-sessions .sidebar-recent-sessions`)，
  // 它的行在文档顺序上排在真实列表前面，querySelector 不加范围会先命中那个隐藏行（永远 0x0），
  // 制造假的「抽屉被浮层盖住」信号。
  const manager = nav.querySelector('#laolao-session-manager');
  if (!manager) return {error: '#laolao-session-manager'};
  const row = manager.querySelector('.sidebar-recent-session, a.sidebar-recent-session__link');
  if (!row) return {error: '.sidebar-recent-session'};
  const r = row.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const top = document.elementFromPoint(cx, cy);
  const overlay = document.querySelector('.pk-metre-board.is-overlay');
  return {
    hitsSidebar: Boolean(top && nav.contains(top)),
    hitsRow: Boolean(top && row.contains(top)),
    hitsOverlay: Boolean(top && overlay && overlay.contains(top)),
    topTag: top ? `${top.tagName.toLowerCase()}.${top.className}` : null,
    rect: {top: r.top, left: r.left, width: r.width, height: r.height},
  };
}

test('820 宽 Metre 浮层打开后，汉堡按钮点得到、抽屉立刻开（不是盖住按钮等出来）', {timeout: 60_000}, async (t) => {
  let installed, server, browser;
  t.after(async () => { await browser?.close(); await server?.close(); installed?.cleanup(); });
  installed = installRealControlUi({repoRoot: REPO_ROOT});
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser();

  const {context, page} = await openRealScenePage(browser, server.origin, 'metre-board', 'day');
  t.after(() => context.close());
  await page.setViewportSize({width: 820, height: 900});
  await waitForNarrowShellReady(page);

  await openOverlay(page);

  // 1) 浮层打开之后，汉堡按钮中心点的命中测试必须落在按钮上，不是浮层。
  const hit = await page.evaluate(hamburgerHitTest);
  assert.equal(hit.error, undefined, `找不到 ${hit.error}`);
  assert.ok(hit.hitsButton, `汉堡按钮被盖住，点击会落到 ${hit.topTag}（${JSON.stringify(hit.rect)}）`);

  // 2) 真点一下：抽屉必须在一帧内（<100ms）出现，不是等一段「渐进延迟」才出来。
  const drawer = await clickAndMeasureDrawer(page, hit.rect, '.topbar-nav-toggle', 40);
  assert.ok(drawer.elapsed >= 0, '点了汉堡按钮，抽屉始终没打开');
  assert.equal(drawer.frame, 1, `抽屉在第 ${drawer.frame} 帧才打开，应当在首帧内打开`);
  assert.ok(drawer.elapsed < 100, `抽屉打开用了 ${drawer.elapsed.toFixed(1)}ms，应当一帧内（<100ms）`);

  // 3) #767 回归：抽屉的 shell--nav-drawer-open 状态开了，不代表看得到、点得到——浮层（z-index:300）
  //    可能仍然垫在只有 z-index:70 的抽屉上面。会话列表第一项的命中测试必须落在侧栏自身上。
  const sessionHit = await page.evaluate(drawerFirstSessionHitTest);
  assert.equal(sessionHit.error, undefined, `找不到 ${sessionHit.error}`);
  assert.ok(!sessionHit.hitsOverlay, `抽屉被浮层盖住：会话列表第一项的命中测试落到了浮层上（${JSON.stringify(sessionHit.rect)}）`);
  assert.ok(sessionHit.rect.width > 0 && sessionHit.rect.height > 0, `会话列表第一项没有可点击区域：${JSON.stringify(sessionHit.rect)}`);
  assert.ok(sessionHit.hitsSidebar, `会话列表第一项点不到：命中测试落到了 ${sessionHit.topTag}（${JSON.stringify(sessionHit.rect)}）`);
  assert.ok(sessionHit.hitsRow, `会话列表第一项被侧栏内其他元素挡住：命中 ${sessionHit.topTag}（${JSON.stringify(sessionHit.rect)}）`);
});

test('反例：若浮层不让出顶栏高度（去掉 top 覆盖），同一次点击会被浮层吞掉', {timeout: 60_000}, async (t) => {
  let installed, server, browser;
  t.after(async () => { await browser?.close(); await server?.close(); installed?.cleanup(); });
  installed = installRealControlUi({repoRoot: REPO_ROOT});
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser();

  const {context, page} = await openRealScenePage(browser, server.origin, 'metre-board', 'day');
  t.after(() => context.close());
  await page.setViewportSize({width: 820, height: 900});
  await waitForNarrowShellReady(page);

  await openOverlay(page);

  // 反例：把本次修复加的 top 覆盖撬掉，模拟修复前的样子（is-overlay 的 top 回到基础规则的 0）。
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'pk-regress-no-top-fix';
    style.textContent = '#pk-metre-board.is-overlay { top: 0 !important; }';
    document.head.append(style);
  });
  await page.waitForFunction(() => {
    const board = document.querySelector('#pk-metre-board.is-overlay');
    if (!board) return false;
    const br = board.getBoundingClientRect();
    return br.top <= 1 && br.left <= 1 && br.width > 100 && br.height > 100;
  }, null, {timeout: 5_000});

  const hit = await page.evaluate(hamburgerHitTest);
  assert.equal(hit.error, undefined, `找不到 ${hit.error}`);
  assert.ok(!hit.hitsButton, `反例没生效：按钮本该被浮层盖住，命中测试却落到了按钮上（btn=${JSON.stringify(hit.rect)}, board=${JSON.stringify(hit.boardRect)}）`);
  assert.ok(hit.hitsOverlay, `反例没生效：盖住按钮的不是总谱浮层，命中 ${hit.topTag}`);

  const drawer = await clickAndMeasureDrawer(page, hit.rect, '#pk-metre-board.is-overlay', 10);
  assert.equal(drawer.elapsed, -1, '反例没生效：去掉 top 覆盖后点击仍然打开了抽屉');
});
