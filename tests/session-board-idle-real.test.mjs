// #229 · 真页面：页面空闲时「在跑」胶囊不自己重画。
// 起因：侧栏用 Pinkie.domWatch.watch('aside.sidebar .laolao-session-controls', …) 调 paintPill()；
// domWatch 观察整页（childList + attributes + characterData，subtree），每批变化排一帧 rAF 调回调。
// paintPill 以前每次都把文字和属性原样写回，同值写回也算一次变化 → 又触发 watch → 每帧重绘一次，
// 所有带侧栏的真页面都一直占着 CPU（#229 windows-checks 整步慢一倍、撞 30 分钟超时）。
// 这里量胶囊上的变化记录：空闲 2 秒内应接近 0（每帧重绘时会有上百条）。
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

const IDLE_MS = 2000;
const MAX_RECORDS = 2;

// #96（提速去抖动）：浏览器在 before() 里起一次，文件级共用，和 connection-banner-overlap-real.test.mjs 同一套做法；
// 这个文件目前只有一条测试，但把冷启动挪到测试计时之外，不受单条测试超时预算影响。
let browser = null, why = '';
before(async () => {
  try { browser = await launchRealBrowser(); }
  catch (error) { why = 'no browser: ' + error.message.split('\n')[0]; return; }
  await waitFirstFrame(browser, 'session-board-idle-real');
}, {timeout: 120_000});
after(async () => { await browser?.close(); });

// 在页面里数 IDLE_MS 内胶囊（含子节点）的变化记录；整页的也一起数，写进失败信息方便看。
const countIdleMutations = (page, ms) => page.evaluate((wait) => new Promise((resolve) => {
  const pill = document.querySelector('aside.sidebar .pk-sb-pill');
  let onPill = 0;
  let onPage = 0;
  const pillObs = new MutationObserver((records) => { onPill += records.length; });
  const pageObs = new MutationObserver((records) => { onPage += records.length; });
  pillObs.observe(pill, {attributes: true, childList: true, characterData: true, subtree: true});
  pageObs.observe(document.documentElement, {attributes: true, childList: true, characterData: true, subtree: true});
  setTimeout(() => { pillObs.disconnect(); pageObs.disconnect(); resolve({onPill, onPage}); }, wait);
}), ms);

// 载入时胶囊还有几次正常重画，没有 transitionend 落点可等；量的是「空闲窗口内几乎没有变化」，所以不能
// 在还在重画的时候就开始数——等胶囊连续一轮（2 帧）都没有新的 mutation 记录，才算载入的那几次画完了，
// 代替原来死等的固定 500ms。
async function waitForPillQuiet(page, timeoutMs = 10_000) {
  const ok = await page.evaluate((timeout) => new Promise((resolve) => {
    const pill = document.querySelector('aside.sidebar .pk-sb-pill');
    if (!pill) return resolve(false);
    const started = Date.now();
    let dirty = true;
    const obs = new MutationObserver(() => { dirty = true; });
    obs.observe(pill, {attributes: true, childList: true, characterData: true, subtree: true});
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    (async () => {
      while (Date.now() - started < timeout) {
        dirty = false;
        await frame();
        if (!dirty) { obs.disconnect(); return resolve(true); }
      }
      obs.disconnect();
      resolve(false);
    })();
  }), timeoutMs);
  if (!ok) throw new Error('pill mutations never settled before the idle-count window started');
}

test('#229 真页面：空闲 2 秒内「在跑」胶囊几乎没有变化记录（paintPill 只写有变化的值，不和 domWatch 互相触发）', {timeout: 240_000}, async (t) => {
  if (!browser) { t.skip(why || 'no browser'); return; }
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  let server = null;
  t.after(async () => {
    try { await server?.close(); }
    finally { installed.cleanup(); }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});

  for (const scene of ['sidebar-expanded', 'metre-board']) {
    await t.test(scene, async () => {
      const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, scene, 'day');
      try {
        await page.waitForSelector('aside.sidebar .pk-sb-pill', {state: 'attached', timeout: 20_000});
        await waitForPillQuiet(page);
        const {onPill, onPage} = await countIdleMutations(page, IDLE_MS);
        assert.ok(onPill <= MAX_RECORDS,
          `${scene}：空闲 ${IDLE_MS} ms 内胶囊有 ${onPill} 条变化记录（整页 ${onPage} 条），应 ≤ ${MAX_RECORDS}；多半是 paintPill 同值写回又触发了 domWatch`);
        assert.deepEqual(pageErrors, [], '页面不能报错');
      } finally { await context.close(); }
    });
  }
});
