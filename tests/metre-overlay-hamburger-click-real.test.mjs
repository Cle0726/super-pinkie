// 复发测试：Metre 模式窄窗口下，总谱以浮层（is-overlay）打开时盖住了顶栏，连汉堡按钮
// （.topbar-nav-toggle）也被盖住、点不到。用户感觉到的「点了 2-3 秒才出来侧栏」其实是：浮层一直
// 挡着按钮，真实点击落空，只有碰巧浮层临时让开（比如某次重排）才会落到按钮上——不是渐进延迟。
// 根因：.pk-metre-board 基础规则是 position: fixed; inset: 0；is-overlay 下 place()（见
// ui/injections/laolao-metre-board.js）只覆盖了 left / width / bottom，从没设过 top，顶栏
// 高度那一条就被浮层吃掉了。
//
// 测法：真装的 Control UI，metre-board 场景、820 宽（落入浮层分支），把总谱打开成浮层，用
// elementFromPoint 在汉堡按钮中心点判断「谁会先接住这次点击」——必须是按钮本身或它内部的图标，
// 不能是浮层。再直接点一下按钮，断言抽屉在一帧内（<100ms）就打开，不是等出一段渐进延迟。
// 反例：去掉 is-overlay 的 top 覆盖（把它设回 0），同样的点击必须被浮层吞掉，抽屉打不开。
import assert from 'node:assert/strict';
import test from 'node:test';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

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
  return {
    hitsButton: Boolean(top && btn.contains(top)),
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
  await page.waitForTimeout(300);

  await openOverlay(page);

  // 1) 浮层打开之后，汉堡按钮中心点的命中测试必须落在按钮上，不是浮层。
  const hit = await page.evaluate(hamburgerHitTest);
  assert.equal(hit.error, undefined, `找不到 ${hit.error}`);
  assert.ok(hit.hitsButton, `汉堡按钮被盖住，点击会落到 ${hit.topTag}（${JSON.stringify(hit.rect)}）`);

  // 2) 真点一下：抽屉必须在一帧内（<100ms）出现，不是等一段「渐进延迟」才出来。
  await page.evaluate(() => { window.__pkClickAt = performance.now(); });
  await page.click('.topbar-nav-toggle');
  const drawerAt = await page.evaluate(async () => {
    const start = performance.now();
    for (let i = 0; i < 40; i++) {
      if (document.querySelector('.shell.shell--nav-drawer-open')) return performance.now() - start;
      await new Promise((r) => requestAnimationFrame(r));
    }
    return -1;
  });
  assert.ok(drawerAt >= 0, '点了汉堡按钮，抽屉始终没打开');
  assert.ok(drawerAt < 100, `抽屉打开用了 ${drawerAt.toFixed(1)}ms，应当一帧内（<100ms）`);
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
  await page.waitForTimeout(300);

  await openOverlay(page);

  // 反例：把本次修复加的 top 覆盖撬掉，模拟修复前的样子（is-overlay 的 top 回到基础规则的 0）。
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'pk-regress-no-top-fix';
    style.textContent = '#pk-metre-board.is-overlay { top: 0 !important; }';
    document.head.append(style);
  });
  await page.waitForTimeout(50);

  const hit = await page.evaluate(hamburgerHitTest);
  assert.equal(hit.error, undefined, `找不到 ${hit.error}`);
  assert.ok(!hit.hitsButton, `反例没生效：按钮本该被浮层盖住，命中测试却落到了按钮上（${JSON.stringify(hit.rect)}）`);

  await page.mouse.click(hit.rect.left + hit.rect.width / 2, hit.rect.top + hit.rect.height / 2);
  const stillClosed = await page.evaluate(async () => {
    for (let i = 0; i < 10; i++) {
      if (document.querySelector('.shell.shell--nav-drawer-open')) return false;
      await new Promise((r) => requestAnimationFrame(r));
    }
    return true;
  });
  assert.ok(stillClosed, '反例没生效：去掉 top 覆盖后点击仍然打开了抽屉');
});
