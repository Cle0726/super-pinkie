// B57 复发防护（真页面）：Metre /cron 1440 下 laolao-memory.js 挂上「独立长期记忆」入口（.laolao-memory-entry）的那一帧，
// 底栏露出三个按钮，设置齿轮被挤到 149..179，压连接方灯（141..151）。CI 里 B22 那几次「偶发」红就是它
// （job 140168945282 night：设置 149..179、更多工具 181..213、记忆 215..245，onLamp ["设置"]）。
// 原因：入口由 laolao-memory.js 的 1200ms 轮询挂进 .sidebar-footer-bar，classic-shell 要等下一帧（rAF）才给它标
// data-laolao-footer-secondary、收进「更多工具」，中间那一帧入口是看得见的（本机干净 main 日夜各 4 次：挂上后露 10–20ms）。
// B22 只等 300ms，慢 runner 偶尔正好量在那一帧里。修法：classic-shell 激活时 .laolao-memory-entry 直接藏，不等标记。
// 这里确定地复现那一帧（不靠时机）：等已有入口收起后拿掉它，照 ensureEntry() 同步挂一个新的，在同一个任务里、下一帧之前量。
// 反例写在测试里：把藏规则里的 .laolao-memory-entry 去掉，入口必须重新露出来、把设置往模式卡那边挤；再挤一个就压住卡。
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';
import {waitFirstFrame} from './helpers/browser-first-frame.mjs';

// 入口标上 data-laolao-footer-secondary 之后，没有可观察的 transitionend 落点能等 classic-shell 的
// rAF 收尾彻底跑完；复用仓库里已验证过的判据：反复量底栏快照，连续两帧不再变才算稳定。read 必须是
// 一个无参纯函数（会被 toString() 搬进 page.evaluate），返回值要能被 JSON.stringify 序列化。
async function waitForStableEval(page, read) {
  const result = await page.evaluate(async (readSrc) => {
    const fn = new Function(`return (${readSrc})();`);
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    let last = JSON.stringify(fn());
    let same = 0;
    for (let i = 0; i < 600 && same < 2; i++) {
      await frame();
      const now = JSON.stringify(fn());
      same = now === last ? same + 1 : 0;
      last = now;
    }
    return {settled: same >= 2, value: last};
  }, read.toString());
  if (!result.settled) throw new Error(`value never held still for two frames: ${result.value.slice(0, 200)}`);
  return JSON.parse(result.value);
}

// 底栏快照：classic-shell 的 rAF 还在收尾时这段 outerHTML 会继续变，稳定下来就说明两边都跑完了。
function footerSnapshot() {
  return document.querySelector('.sidebar-shell__footer')?.outerHTML ?? '';
}

// 照 laolao-memory.js ensureEntry() 同步挂入口，然后立刻量（同一个任务里，classic-shell 的 rAF 还没跑）。
// copies > 1 只给反例用：证明底栏一挤，onCard 真的量得出压住模式卡。
function remountAndRead(copies = 1) {
  document.querySelectorAll('.laolao-memory-entry').forEach((n) => n.remove());
  const host = document.querySelector('.sidebar-shell__footer .sidebar-footer-bar') || document.querySelector('.sidebar-shell__footer');
  if (!host) return null;
  const entry = document.createElement('button');
  entry.type = 'button';
  entry.className = 'laolao-memory-entry';
  entry.title = '当前模式的独立长期记忆';
  entry.setAttribute('aria-label', '打开当前模式的独立长期记忆');
  host.append(entry);
  for (let i = 1; i < copies; i++) host.append(entry.cloneNode(true));

  const side = document.querySelector('aside.sidebar');
  const lamp = side?.querySelector('.pinkie-connection-status');
  const box = (e) => { const r = e.getBoundingClientRect(); return {l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom)}; };
  const shown = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden'; };
  const lb = lamp && shown(lamp) ? box(lamp) : null;
  const items = [];
  for (const e of side?.querySelectorAll('.sidebar-shell__footer :is(button, a, [role="button"])') || []) {
    if (e.closest('.laolao-mode-switcher, .pinkie-connection-status') || !shown(e)) continue;
    items.push({id: e.getAttribute('aria-label') || e.id || e.title || e.className.split(' ')[0], ...box(e)});
  }
  const over = (b) => (b ? items.filter((i) => i.l < b.r && b.l < i.r && i.t < b.b && b.t < i.b).map((i) => i.id) : []);
  const modeCard = side?.querySelector('.laolao-mode-switcher');
  const card = modeCard && shown(modeCard) ? box(modeCard) : null;
  return {
    memoryDisplay: getComputedStyle(entry).display,
    secondary: entry.dataset.laolaoFooterSecondary || null,
    shell: document.documentElement.getAttribute('data-laolao-classic-shell'),
    lamp: lb, card, items, onLamp: over(lb), onCard: over(card),
  };
}

// 反例：把实际加载的原生经典壳藏规则里的 .laolao-memory-entry 去掉（回到只认 data-laolao-footer-secondary）。
function dropMemoryFromHideRule() {
  for (const sh of document.styleSheets) {
    if (!/\/assets\/index-[^/]+\.css(?:\?|$)/.test(sh.href || '')) continue;
    for (const r of sh.cssRules) {
      const sel = r.selectorText || '';
      if (!sel.includes('laolao-classic-shell.css') || !sel.includes('.laolao-memory-entry') || !sel.includes('data-laolao-footer-secondary')) continue;
      r.selectorText = sel.replace(/,\s*\.laolao-memory-entry/, '');
      return r.selectorText.includes('.laolao-memory-entry') ? -1 : 1;
    }
  }
  return 0;
}

// #96（提速去抖动）：浏览器在 before() 里起一次，文件级共用，和 session-board-idle-real.test.mjs 同一套做法；
// 这个文件目前只有一条测试，但把冷启动挪到测试计时之外，不受单条测试超时预算影响。
let browser = null, why = '';
before(async () => {
  try { browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium'); }
  catch (error) { why = 'no browser: ' + error.message.split('\n')[0]; return; }
  await waitFirstFrame(browser, 'metre-memory-entry-fold-b57-real');
}, {timeout: 120_000});
after(async () => { await browser?.close(); });

test('B57 real page: in Metre /cron 1440 the memory entry is hidden in the very frame it mounts, so nothing in the footer sits on the lamp; without .laolao-memory-entry in the hide rule it shows again', async (t) => {
  if (!browser) { t.skip(why || 'no browser'); return; }
  let installed; let server;
  t.after(async () => { await server?.close(); installed?.cleanup(); });
  installed = installRealControlUi({repoRoot: REPO_ROOT});
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});

  for (const theme of ['day', 'night']) {
    const {context, page, meta} = await openRealScenePage(browser, server.origin, 'metre-board', theme);
    try {
      await page.setViewportSize({width: 1440, height: 900});
      await page.goto(`${server.origin}/cron?harnessSession=active&session=${encodeURIComponent(meta.sessionKey)}`, {waitUntil: 'load', timeout: 60_000});
      await page.waitForFunction(() => document.documentElement.getAttribute('data-laolao-mode') === 'metre', null, {timeout: 30_000});
      await page.waitForSelector('aside.sidebar .sidebar-shell__footer .pinkie-connection-status', {timeout: 30_000});
      // 等 laolao-memory.js 挂上入口、classic-shell 把它收起一次，说明两边都跑起来了。
      await page.waitForFunction(() => document.querySelector('.laolao-memory-entry')?.dataset.laolaoFooterSecondary === '1', null, {timeout: 30_000});
      await waitForStableEval(page, footerSnapshot);

      const got = await page.evaluate(remountAndRead);
      const show = JSON.stringify(got);
      console.log(`ℹ ${theme}: ${show}`);
      assert.ok(got, `${theme}: 找不到底栏，挂不上记忆入口`);
      assert.ok(got.lamp, `${theme}: 没量到方灯 — ${show}`);
      assert.equal(got.shell, '1', `${theme}: classic-shell 没激活 — ${show}`);
      assert.equal(got.memoryDisplay, 'none', `${theme}: 记忆入口挂上那一帧露出来了 — ${show}`);
      assert.deepEqual(got.onLamp, [], `${theme}: 底栏有按钮压在账号条上 — ${show}`);
      assert.ok(got.card, `${theme}: 没量到模式卡 — ${show}`);
      assert.deepEqual(got.onCard, [], `${theme}: 底栏有按钮压在模式卡上 — ${show}`);

      if (theme === 'day') {
        const dropped = await page.evaluate(dropMemoryFromHideRule);
        assert.equal(dropped, 1, '没找到带 .laolao-memory-entry 的 classic-shell 藏规则（或去不掉）');
        const bad = await page.evaluate(remountAndRead);
        console.log(`ℹ day without .laolao-memory-entry in the hide rule: ${JSON.stringify(bad)}`);
        assert.notEqual(bad.memoryDisplay, 'none', '反例没生效：去掉后记忆入口挂上那一帧仍是 display none');
        // 连接灯换成账号条后单独占一行，设置齿轮左边是模式卡：漏一个入口就往卡那边挤一格，再多一个就压上去。
        const gear = (snap) => snap.items.find((i) => i.id === '设置')?.l;
        assert.ok(gear(got) - gear(bad) >= 24, `反例没生效：去掉后设置齿轮没被挤开 — ${JSON.stringify(bad)}`);
        const worse = await page.evaluate(remountAndRead, 2);
        console.log(`ℹ day with two visible entries: ${JSON.stringify(worse)}`);
        assert.notDeepEqual(worse.onCard, [], '反例没生效：底栏挤满后仍量不出有按钮压住模式卡');
      }
    } finally {
      await context.close();
    }
  }
});
