// B11 项目模式「工作程度」chip 日间看不清的真页面复发测试（mac-coord 7222525019，mac2 7219007441 实测 3.28~4.03）。
// 根：chip 在输入盒外的第 2 行，压在 .card.chat::after 的雾色和模糊壁纸上，--muted-strong #4c7478 不够；
// 修法是项目模式日间默认态改用 --chat-text，小箭头 stroke:currentColor 跟着达标。
// 测法：真装的 Control UI，项目模式几个场景 × 1440 / 820 日间，按截图像素量字（≥4.5）和箭头（≥3）。
// 每个场景只开一次页，同页依次量 1440 → 820；每个宽度先量现在、再注回旧色量反例、移掉旧色再换宽。
// 反例：页内注回 main 的旧色，最差那格必须 < 4.5。PINKIE_VISUAL_ENGINE=webkit 由 launchRealBrowser 走 WebKit。
import assert from 'node:assert/strict';
import test, {after, before, describe} from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  resolveRealEngine,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';
import {OLD_CHIP_CSS, measureChip, pixelPair, ratio, shot} from './visual/lib/work-level-chip-contrast.mjs';

// 报告仍取两位小数，选最强前景、判门槛和找旧色最差样本都要用原色计算。
function measuredRatio(pair) {
  assert.ok(pair, '工作程度对比度缺少采样像素');
  return ratio(pair.fg, pair.bg);
}

for (const [minimum, below, above] of [
  [4.5, [95, 99, 102], [88, 100, 110]],   // 4.49979… / 4.50006…
  [3, [90, 134, 135], [96, 132, 143]],    // 2.99994… / 3.00001…
]) {
  test(`pixelPair: 不把显示精度当成 ${minimum}:1 的判定精度`, () => {
    const bg = [205, 226, 227];
    const sample = (...ink) => pixelPair([bg, bg, bg, ...ink]);
    const low = sample(below), high = sample(above);
    assert.equal(low.ratio, minimum);
    assert.equal(high.ratio, minimum);
    assert.ok(measuredRatio(low) < minimum);
    assert.ok(measuredRatio(high) > minimum);
    assert.deepEqual(sample(below, above), high);
    assert.deepEqual(sample(above, below), high);
  });
}

const SCENES = ['home-project', 'sidebar-collapsed', 'model-picker', 'long-conversation'];
const WIDTHS = [1440, 820];

// 换宽的媒体查询重排和注回旧色都是同步 CSS、没有 transitionend 可等，用同一个判据代替固定 waitForTimeout(ms)：
// 反复在页面里跑 read()，连续两帧结果不再变就认为已经稳定。read 必须是一个无参纯函数（会被 toString() 搬进
// page.evaluate），返回值要能被 JSON.stringify 序列化。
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

// chip 的位置（换宽重排）和颜色（注回旧色）是否已经稳定；选择器字面量写死，因为这个函数要被 toString() 搬进页面跑。
function readChipState() {
  const chip = document.querySelector('.agent-chat__input .pinkie-chip--mode:not(.pinkie-baton)');
  if (!chip) return {missing: true, w: window.innerWidth};
  const el = chip.querySelector(':scope > span');
  const caret = chip.querySelector('.pinkie-chip__caret');
  const r = chip.getBoundingClientRect();
  return {
    w: window.innerWidth,
    box: [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 100) / 100),
    color: el ? getComputedStyle(el).color : null,
    caretOpacity: caret ? getComputedStyle(caret).opacity : null,
  };
}

describe('真浏览器（server / browser 全文件复用一次）', () => {
  const engine = resolveRealEngine();
  let installed = null;
  let server = null;
  let browser = null;
  const closeAll = async () => {
    const [b, s, i] = [browser, server, installed];
    browser = server = installed = null;
    try { await b?.close(); }
    finally {
      try { await s?.close(); }
      finally { i?.cleanup(); }
    }
  };
  before(async () => {
    try {
      installed = installRealControlUi({repoRoot: REPO_ROOT});
      server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
      browser = await launchRealBrowser(engine);
    } catch (error) {
      await closeAll();
      throw error;
    }
  }, {timeout: 120_000});
  after(closeAll);

  test('项目模式「工作程度」日间字 ≥ 4.5、箭头 ≥ 3；注回旧色最差那格必须 < 4.5', async (t) => {
    const oldWorst = [];
    for (const scene of SCENES) {
      await t.test(`${engine} ${scene}`, async (st) => {
        const started = Date.now();
        const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, scene, 'day');
        try {
          for (const width of WIDTHS) {
            await page.setViewportSize({width, height: 900});
            await page.mouse.move(0, 0);
            await waitForStableEval(page, readChipState);   // 换宽重排，等 chip 的位置 / 颜色连续两帧不再变
            const now = await measureChip(page, await shot(page));
            st.diagnostic(`${width} 现在 ${JSON.stringify(now)}`);
            assert.ok(!now.missing, `${scene}/${width} 有「工作程度」chip（mode=${now.mode}）`);
            assert.equal(now.mode, 'project');
            assert.equal(now.value, 'default');
            assert.equal(now.hover || now.focus, false, `${scene}/${width} 量的是默认态，不是悬停 / 聚焦`);
            assert.ok(measuredRatio(now.textPx) >= 4.5, `${scene}/${width} 字 ${now.textPx.ratio} ≥ 4.5（${JSON.stringify(now.textPx)}）`);
            assert.ok(now.caretPx && measuredRatio(now.caretPx) >= 3, `${scene}/${width} 箭头 ${now.caretPx?.ratio} ≥ 3（${JSON.stringify(now.caretPx)}）`);
            const tag = await page.addStyleTag({content: OLD_CHIP_CSS});
            await waitForStableEval(page, readChipState);   // 注回旧色，等 chip 颜色连续两帧不再变
            const old = await measureChip(page, await shot(page));
            st.diagnostic(`${width} 旧色 ${JSON.stringify(old)}`);
            oldWorst.push({scene, width, ratio: measuredRatio(old.textPx)});
            await tag.evaluate((n) => n.remove());
          }
          assert.deepEqual(pageErrors, [], `${scene} 页面没有报错`);
        } finally {
          await context.close();
        }
        st.diagnostic(`${scene} 用时 ${Date.now() - started}ms`);
      });
    }
    assert.equal(oldWorst.length, SCENES.length * WIDTHS.length, '反例每个场景 × 宽度都量到了');
    const worst = oldWorst.reduce((a, b) => (b.ratio < a.ratio ? b : a), {ratio: Infinity});
    const report = (sample) => ({...sample, ratio: +sample.ratio.toFixed(2)});
    t.diagnostic(`旧色最差 ${JSON.stringify(report(worst))}`);
    assert.ok(worst.ratio < 4.5, `反例：旧色最差那格必须 < 4.5（${JSON.stringify(oldWorst.map(report))}）`);
  });
});
