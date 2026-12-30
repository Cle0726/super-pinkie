// #113 打回（uireview 11-26 00:49Z）复发防护（真页面）：白板浮层 `position: fixed; inset: 24px`，没有遮罩、没有 aria-modal / inert，
// 上边切过页面顶栏，四周露出页面，而且背后的键还能点。
// 现在：四周垫一层实的遮罩（点了不穿透、点它就关）、根标 aria-modal、背后页面 inert、关掉后全部撤掉。
// 量法：真实安装的 Control UI + 碧琪注入，想法模式首页，1440 / 1024 / 820 × 日 / 夜，打开白板后
// 白板四角外留白的中点、上边留白中点、顶栏中心点，elementFromPoint 都要命中白板或遮罩。
// 反例写在同一个测试里：把遮罩藏掉、撤掉 inert（= 打回时的样子），四角外的点必须命中页面原有的东西。
import assert from 'node:assert/strict';
import test, {after} from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

// CI 提速：整个文件只起一个浏览器、一个假服务，两个测试共用。每个主题只开一次 home-thinking：测试 1 量完这个主题不关页面，
// 交给测试 2 在同一页接着量（测试 2 放的桌面壳替身不撤，所以只能排在测试 1 之后）；测试 1 没跑完的主题自己关掉，测试 2 另开一页。
// 起浏览器的 Promise 只建一次。起不来时记住这次失败，后面的测试抛同一个错误，不改成跳过。
let sharedBrowser = null;
async function browserForTest() {
  sharedBrowser ??= launchRealBrowser().then((browser) => ({browser}), (error) => ({error}));
  const got = await sharedBrowser;
  if (got.error) throw got.error;
  return got.browser;
}
const handoff = new Map();

// 安装（拷上游包 + bundle install/stamp/check）也整个文件只做一次：CI 上一次约 25s，原来两个测试各做一遍。
// 装不上时记住那次失败，两个测试都重抛（不改成跳过）。
let sharedInstall = null;
function installForFile() {
  if (!sharedInstall) {
    try { sharedInstall = {installed: installRealControlUi({repoRoot: REPO_ROOT})}; }
    catch (error) { sharedInstall = {error}; }
  }
  if (sharedInstall.error) throw sharedInstall.error;
  return sharedInstall.installed;
}
// 假服务整个文件也只起一个（原来每个测试各起一个）：两组检查已并到同一页上量，不再需要各自的 state 子目录。
// 起不来时记住那次失败，后面重抛同一个错误（不改成跳过）。
let sharedServer = null;
async function serverForFile() {
  sharedServer ??= (async () => {
    const installed = installForFile();
    return {server: await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir})};
  })().catch((error) => ({error}));
  const got = await sharedServer;
  if (got.error) throw got.error;
  return got.server;
}

// 逆序收：没交接出去的页面 → 浏览器 → 假服务 → 安装目录。
after(async () => {
  try {
    for (const {context} of handoff.values()) await context.close().catch(() => {});
    const got = await sharedBrowser;
    if (got?.browser) await got.browser.close();
  } finally {
    try {
      const s = await sharedServer;
      if (s?.server) await s.server.close();
    } finally {
      sharedInstall?.installed?.cleanup();
    }
  }
});

const SIZES = [[1440, 900], [1024, 768], [820, 900]];
const CORNERS = ['tl', 'tr', 'bl', 'br'];
const SCRIM_POINTS = ['left', 'aboveBoard', 'top', 'bottom', ...CORNERS, 'bar'];
// 真页面框架会加载 app/windows_bridge_scripts.py（桌面壳的拖动条 / 改大小 / 窗口键），它们浮在一切之上、白板开着也要能用。
const NATIVE_SEL = '[id^="pinkie-native-"], [id^="pinkie-update-"], [id^="laolao-native-"]';

// 每个点命中的是什么：白板 / 遮罩 / 桌面壳 / 页面（带上标签和类名，失败时好看）
const probe = (page) => page.evaluate((NATIVE) => {
  const r = document.querySelector('.pk-whiteboard').getBoundingClientRect();
  const W = innerWidth; const H = innerHeight;
  const gx = r.left / 2; const gy = r.top / 2; const gr = (W + r.right) / 2; const gb = (H + r.bottom) / 2;
  const pts = {aboveBoard: [W / 2, r.top - 4], tl: [gx, gy], tr: [gr, gy], bl: [gx, gb], br: [gr, gb], top: [W / 2, gy], bar: [W / 2, 20], left: [gx, H / 2], bottom: [W / 2, gb]};
  const out = {gap: [r.left, r.top, W - r.right, H - r.bottom].map(Math.round)};
  for (const [k, [x, y]] of Object.entries(pts)) {
    const e = document.elementFromPoint(x, y);
    const own = e ? (e.closest('.pk-whiteboard') ? 'board' : e.closest('.pk-whiteboard__scrim') ? 'scrim' : e.closest(NATIVE) ? 'native' : '') : '';
    const cls = e && typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    out[k] = {own, at: [Math.round(x), Math.round(y)], tag: e ? e.tagName.toLowerCase() + cls : null};
  }
  return out;
}, NATIVE_SEL);

const backdrop = (page) => page.evaluate((NATIVE) => {
  const root = document.querySelector('.pk-whiteboard');
  const scrim = document.querySelector('.pk-whiteboard__scrim');
  const kids = [...document.body.children].filter((n) => n !== root && n !== scrim && !/^(SCRIPT|STYLE|LINK)$/.test(n.tagName));
  const others = kids.filter((n) => !n.matches(NATIVE));
  const native = kids.filter((n) => n.matches(NATIVE));
  return {
    open: Boolean(root && !root.hidden), modal: root?.getAttribute('aria-modal') || null,
    scrim: Boolean(scrim && !scrim.hidden && getComputedStyle(scrim).display !== 'none'),
    alpha: scrim ? Number((getComputedStyle(scrim).backgroundColor.match(/[\d.]+(?=\)$)/) || [1])[0]) : null,
    others: others.length, inert: others.filter((n) => n.inert).length,
    native: native.map((n) => n.id), nativeInert: native.filter((n) => n.inert).map((n) => n.id),
  };
}, NATIVE_SEL);

const openBoard = (page) => page.evaluate(() => Promise.resolve(window.Pinkie.whiteboard.open()).then(() => true, () => true));

// 等白板和遮罩一起显 / 隐（laolao-whiteboard.js 的 setBackdrop 同步改 hidden 和 inert）。
// 等不到不在这里报错，交给后面原有断言给出原来的失败信息。
const boardShown = (page, on) => page.waitForFunction((want) => {
  const root = document.querySelector('.pk-whiteboard'); const scrim = document.querySelector('.pk-whiteboard__scrim');
  return Boolean(root && scrim) && root.hidden === !want && scrim.hidden === !want;
}, on, {timeout: 5_000}).catch(() => {});

// 等 selector 的位置 / 大小连续两帧不变，用来确认改窗口大小触发的媒体查询 / 回流已经稳定（没有单一的「已就绪」标志位）。
// 等不到（selector 还没出现）不在这里报错，交给后面原有断言给出真正的失败信息。
const layoutStable = (page, selector) => page.evaluate((sel) => new Promise((resolve) => {
  const el = document.querySelector(sel);
  if (!el) { resolve(); return; }
  let last = null;
  let frames = 0;
  const tick = () => {
    const r = el.getBoundingClientRect();
    const now = `${r.top}|${r.left}|${r.width}|${r.height}`;
    frames += 1;
    if (now === last || frames > 90) { resolve(); return; }
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}), selector);

test('#113 real page: whiteboard overlay has a solid scrim, aria-modal and inert page behind; old look (no scrim) fails', async (t) => {
  const server = await serverForFile();
  const browser = await browserForTest();

  for (const theme of ['day', 'night']) {
    const {context, page} = await openRealScenePage(browser, server.origin, 'home-thinking', theme);
    let done = false;
    try {
      await page.waitForFunction(() => typeof window.Pinkie?.whiteboard?.open === 'function', null, {timeout: 10_000});
      for (const [W, H] of SIZES) {
        const tag = `${W}-${theme}`;
        await page.setViewportSize({width: W, height: H});
        // 等布局 / 媒体查询（窄屏 inset: 8px）切换稳定：.topbar 连续两帧位置不变才算数。
        await layoutStable(page, '.topbar');
        await openBoard(page);
        await boardShown(page, true);

        const bd = await backdrop(page);
        t.diagnostic(`${tag} backdrop ${JSON.stringify(bd)}`);
        assert.equal(bd.open, true, `${tag}: 想法模式首页打不开白板`);
        assert.equal(bd.modal, 'true', `${tag}: 白板根要 aria-modal="true"`);
        assert.equal(bd.scrim, true, `${tag}: 打开白板时要有遮罩`);
        // 夜间页面本来就暗，遮罩要比日间深（uireview 04:17Z「夜间遮罩太淡」）；日间不变 0.48
        if (theme === 'night') assert.ok(bd.alpha >= 0.6, `${tag}: 夜间遮罩太淡（不透明度 ${bd.alpha}）`);
        else assert.equal(bd.alpha, 0.48, `${tag}: 日间遮罩不该变（不透明度 ${bd.alpha}）`);
        assert.ok(bd.others > 0 && bd.inert === bd.others, `${tag}: 背后页面没全设 inert（${bd.inert}/${bd.others}）`);
        assert.deepEqual(bd.nativeInert, [], `${tag}: 桌面壳的 ${bd.nativeInert.join(', ')} 不能设 inert`);

        const hit = await probe(page);
        t.diagnostic(`${tag} hits ${JSON.stringify(hit)}`);
        assert.ok(hit.gap.every((g) => g >= 2), `${tag}: 白板四周没有留白，量不了 ${JSON.stringify(hit.gap)}`);
        // 顶栏整条露出（协调者 19:59）：白板顶边在顶栏下沿以下；反例：去掉让位（回到原 CSS）顶栏被切
        const cut = await page.evaluate(() => {
          const b = document.querySelector('.topbar')?.getBoundingClientRect(); const wb = document.querySelector('.pk-whiteboard');
          const now = wb.getBoundingClientRect().top; const keep = wb.style.top; wb.style.removeProperty('top');
          const old = wb.getBoundingClientRect().top; wb.style.top = keep;
          return {bar: b && b.height > 0 ? Math.round(b.bottom) : null, now: Math.round(now), old: Math.round(old)};
        });
        t.diagnostic(`${tag} topbar ${JSON.stringify(cut)}`);
        assert.ok(cut.bar !== null, `${tag}: 想法模式首页找不到顶栏 .topbar`);
        assert.ok(cut.now >= cut.bar, `${tag}: 白板顶边 ${cut.now} 切到了顶栏（下沿 ${cut.bar}）`);
        assert.ok(cut.old < cut.bar, `反例没生效（${tag}）：去掉让位后顶边 ${cut.old} 也没切到顶栏（下沿 ${cut.bar}）`);
        // 每个点只能是白板、遮罩或桌面壳自己的键，不能是页面原有的东西
        for (const k of SCRIM_POINTS) assert.ok(hit[k].own, `${tag}: ${k} 点 ${JSON.stringify(hit[k].at)} 命中了页面的 ${hit[k].tag}，不是白板、遮罩或桌面壳`);
        for (const k of [...CORNERS, 'left', 'bottom']) assert.ok(hit[k].own === 'scrim' || hit[k].own === 'native', `${tag}: ${k} 角外应该是遮罩，命中了 ${hit[k].tag}`);
        // 窄屏留白只有 8px，四边的改大小把手会盖住边上的点；点击挑一个确实落在遮罩上的点
        const clickKey = SCRIM_POINTS.find((k) => hit[k].own === 'scrim');
        assert.ok(clickKey, `${tag}: 没有一个点落在遮罩上 ${JSON.stringify(hit)}`);

        // 点遮罩：不穿透、白板关掉、inert 全撤
        const before = await page.evaluate(() => location.href);
        await page.mouse.click(...hit[clickKey].at);
        // 等白板真正关掉（正确行为）；这也给了「点遮罩穿透导致导航」这个错误行为足够的时间窗去发生，交给下面的地址断言去抓。
        await boardShown(page, false);
        const after = await backdrop(page);
        assert.equal(after.open, false, `${tag}: 点遮罩要关白板`);
        assert.equal(after.scrim, false, `${tag}: 关掉后遮罩要藏`);
        assert.equal(after.inert, 0, `${tag}: 关掉后 inert 要撤干净（还剩 ${after.inert}）`);
        assert.equal(await page.evaluate(() => location.href), before, `${tag}: 点遮罩穿透到页面了（地址变了）`);

        // Esc 也能关，且一样撤 inert
        await openBoard(page);
        await boardShown(page, true);
        await page.evaluate(() => document.querySelector('.pk-whiteboard').focus());
        await page.keyboard.press('Escape');
        await boardShown(page, false);
        const esc = await backdrop(page);
        assert.deepEqual([esc.open, esc.inert], [false, 0], `${tag}: Esc 关白板后 ${JSON.stringify(esc)}`);

        // 反例：打开后藏掉遮罩、撤掉 inert（= 打回时的样子），四角外的点必须命中页面
        await openBoard(page);
        await boardShown(page, true);
        // 重开后桌面拖动条可能已就位。反例须与本次打开时同一批遮罩点比较。
        const reopened = await probe(page);
        await page.evaluate(() => {
          document.querySelector('.pk-whiteboard__scrim').hidden = true;
          for (const n of document.body.children) n.inert = false;
        });
        const old = await probe(page);
        // 只看原来是遮罩的点（桌面壳盖着的点本来就不是页面，不算）
        const masked = SCRIM_POINTS.filter((k) => reopened[k].own === 'scrim');
        const leaked = masked.filter((k) => !old[k].own).map((k) => `${k}:${old[k].tag}`);
        t.diagnostic(`${tag} counter-example leaks ${leaked.join(' ')} (of ${masked.join(',')})`);
        assert.ok(masked.length >= 1, `${tag}: 没有点落在遮罩上 ${JSON.stringify(reopened)}`);
        assert.equal(leaked.length, masked.length, `反例没生效（${tag}）：没遮罩时还有点命中白板 ${JSON.stringify(old)}`);
        await page.evaluate(() => window.Pinkie.whiteboard.close());
        await boardShown(page, false);
      }
      done = true;
    } finally {
      if (done) handoff.set(theme, {context, page});
      else await context.close();
    }
  }
});

// mac1 任务 54（WebKit 真页面，#113@e432b648）：桌面壳的窗口键胶囊和拖动条（app/windows_bridge_scripts.py 注入，z-index ≈ 2^31，
// 压在一切之上）盖住白板工具条——820 宽「全部」整个被盖、「便签」「选择」点不到，1440 宽「导出 PNG」「关闭」上沿被压。
// 另外它们是 body 的直接子节点，遮罩那一版会把它们一起设 inert，白板开着时窗口最小化 / 关闭 / 拖动都用不了。
// 这里照 windows_bridge_scripts.py 的位置和层级放两个替身（CI 的真页面没有桌面壳），量：
//   白板顶边让到替身下面、工具条每颗键的上沿和中心都点得到它自己、替身不是 inert 且点得动、点替身不关白板；
//   反例：把白板顶边改回原来的 CSS（去掉让位），至少一颗工具条键被替身盖住。
const NATIVE_STUB = (W) => {
  for (const id of ['pinkie-native-drag-strip', 'pinkie-native-window-controls']) document.getElementById(id)?.remove();
  const narrow = W <= 900;
  const drag = document.createElement('div');
  drag.id = 'pinkie-native-drag-strip';
  drag.style.cssText = `position:fixed;z-index:2147483000;top:0;left:${narrow ? 54 : 264}px;right:204px;height:34px`;
  const ctl = document.createElement('div');
  ctl.id = 'pinkie-native-window-controls';
  ctl.style.cssText = `position:fixed;z-index:2147483647;top:4px;right:${narrow ? 10 : 12}px;width:190px;height:36px;display:flex`;
  const min = document.createElement('button');
  min.type = 'button'; min.textContent = '–'; min.style.cssText = 'flex:1';
  window.__stubClicks = 0;
  min.addEventListener('click', () => { window.__stubClicks += 1; });
  ctl.append(min);
  document.body.append(drag, ctl);
};

const toolbarHits = (page) => page.evaluate(() => {
  const root = document.querySelector('.pk-whiteboard');
  const out = [];
  for (const b of root.querySelectorAll('.pk-whiteboard__bar button')) {
    const r = b.getBoundingClientRect();
    if (!r.width) continue;
    for (const [k, y] of [['top', r.top + 3], ['mid', r.top + r.height / 2]]) {
      const e = document.elementFromPoint(r.left + r.width / 2, y);
      const own = Boolean(e && (e === b || b.contains(e)));
      out.push({b: b.textContent.trim() || b.getAttribute('aria-label') || '?', k, own, by: own ? '' : (e?.closest('[id]')?.id || e?.tagName || null)});
    }
  }
  return {top: Math.round(root.getBoundingClientRect().top), hits: out};
});

test('#113 real page: whiteboard toolbar clears the desktop shell window controls / drag strip, which stay usable (not inert); old offset is covered', async (t) => {
  const server = await serverForFile();
  const browser = await browserForTest();

  for (const theme of ['day', 'night']) {
    const reused = handoff.get(theme);
    handoff.delete(theme);
    t.diagnostic(`${theme}: ${reused ? 'reuse test 1 page' : 'open own page'}`);
    const {context, page} = reused ?? await openRealScenePage(browser, server.origin, 'home-thinking', theme);
    try {
      await page.waitForFunction(() => typeof window.Pinkie?.whiteboard?.open === 'function', null, {timeout: 10_000});
      for (const [W, H] of [[1440, 900], [820, 900]]) {
        const tag = `${W}-${theme}`;
        await page.setViewportSize({width: W, height: H});
        await page.evaluate(NATIVE_STUB, W);
        // 等布局稳定：窗口键替身连续两帧位置不变才算数（白板打开时按当时替身 / 顶栏的位置让位，没有单一的就位标志位）。
        await layoutStable(page, '#pinkie-native-window-controls');
        await openBoard(page);
        await boardShown(page, true);

        const ctlBottom = await page.evaluate(() => Math.max(...['pinkie-native-window-controls', 'pinkie-native-drag-strip'].map((id) => document.getElementById(id).getBoundingClientRect().bottom)));
        const now = await toolbarHits(page);
        const covered = now.hits.filter((h) => !h.own);
        t.diagnostic(`${tag} board top ${now.top} (shell bottom ${ctlBottom}); ${now.hits.length / 2} toolbar keys; covered ${JSON.stringify(covered)}`);
        assert.ok(now.top >= ctlBottom + 4, `${tag}: 白板顶边 ${now.top} 没让到窗口键 / 拖动条（下沿 ${ctlBottom}）下面`);
        assert.ok(now.hits.length >= 20, `${tag}: 工具条键太少 ${now.hits.length / 2}`);
        assert.deepEqual(covered, [], `${tag}: 工具条有键被盖住`);

        const shell = await page.evaluate(() => ['pinkie-native-window-controls', 'pinkie-native-drag-strip'].map((id) => document.getElementById(id).inert));
        assert.deepEqual(shell, [false, false], `${tag}: 白板开着时桌面壳的窗口键 / 拖动条不能设 inert`);
        const btn = await page.locator('#pinkie-native-window-controls button').boundingBox();
        await page.mouse.click(btn.x + btn.width / 2, btn.y + btn.height / 2);
        // 等点击回调跑完（window.__stubClicks 变成 1）；这也给了「点窗口键关白板」这个错误行为足够的时间窗去发生，交给下面的 open 断言去抓。
        await page.waitForFunction(() => window.__stubClicks === 1, null, {timeout: 5_000}).catch(() => {});
        const after = await page.evaluate(() => ({clicks: window.__stubClicks, open: window.Pinkie.whiteboard.isOpen()}));
        assert.deepEqual(after, {clicks: 1, open: true}, `${tag}: 白板开着时窗口键要点得动、点了不关白板 ${JSON.stringify(after)}`);

        // 反例：去掉让位（顶边回到原来的 CSS），至少一颗键被替身盖住
        await page.evaluate(() => document.querySelector('.pk-whiteboard').style.removeProperty('top'));
        // 去掉行内 top 是同步的样式改动；万一别处给白板配了过渡（laolao-whiteboard.css 里只有 reduced-motion 下关过渡那一条），等它停下再量。等不到不在这里报错，交给下面原有断言。
        await page.waitForFunction(() => document.querySelector('.pk-whiteboard').getAnimations().every((a) => a.playState !== 'running'), null, {timeout: 5_000}).catch(() => {});
        const old = await toolbarHits(page);
        const oldCovered = old.hits.filter((h) => !h.own);
        t.diagnostic(`${tag} counter-example top ${old.top}; covered ${oldCovered.map((h) => `${h.b}/${h.k}<${h.by}`).join(' ')}`);
        assert.ok(oldCovered.length >= 1, `反例没生效（${tag}）：顶边 ${old.top} 时工具条一颗都没被盖住`);
        await page.evaluate(() => window.Pinkie.whiteboard.close());
        await boardShown(page, false);
        const closed = await page.evaluate(() => ['pinkie-native-window-controls', 'pinkie-native-drag-strip'].map((id) => document.getElementById(id).inert));
        assert.deepEqual(closed, [false, false], `${tag}: 关掉白板后窗口键 / 拖动条状态被改了`);
      }
    } finally {
      await context.close();
    }
  }
});
