// ui4 12-01 14:5xZ（协调者 05:4x 派活）：#769 图 run 46655618884 退回——碧琪模式 820 宽（日/夜都是），
// composer 上方「本会话 输入 X · 输出 Y · 缓存命中 Z%」胶囊（.pk-chat-usage-total）和右边模型选择器
// （.chat-composer-model-control）视觉重叠，「缓存命中」百分号被模型图标挡住。
// 根因：composer 网格给列 9（项目文件夹）/10（模型）/11（深度思考）/12（容量圈）都在 laolao-theme.css
// 写了显式 grid-column，胶囊是用量组件后插进去的新节点，没有列号，落进左侧自动列、
// 把本该 0px 的列撑宽，视觉上盖进了列 10。
// 用真实安装的 OpenClaw Control UI + 碧琪注入、820 宽 long-conversation 场景，注入和
// tools/pr-shots/769-chat-usage.mjs 同一份带 usage 字段的历史，量两个真实矩形：
// 正例：胶囊右边缘 <= 模型选择器左边缘（不相交）；胶囊文字没被自身 overflow:hidden 截（scrollWidth <= clientWidth）。
// 12-24：cle-core#1671 起合计挪进圆环点开的「上下文」面板，不再占输入框一行。两种内核都认：
// 旧位置照旧量不重叠；新位置先点开圆环，量它在面板里、看得见、文字没被截。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

const t = (text) => [{type: 'text', text}];
const FROZEN = Date.now();
// 和 tools/pr-shots/769-chat-usage.mjs 同一份历史：两条带 usage（一条含缓存字段、一条只有 input/output），
// 第三条不带——本会话合计会算出「缓存命中」百分比，和截图退回时的真实内容一致。
const HISTORY = [
  {role: 'user', content: t('帮我核对一下今天要改的三个界面文件，顺便跑一下测试。'), timestamp: FROZEN - 600_000},
  {role: 'assistant', content: t('三个文件都已经核对完毕，棘轮测试 3/3 通过，可以进入下一步。'), stopReason: 'stop', timestamp: FROZEN - 540_000,
    usage: {input: 12300, output: 845, cacheRead: 9100, cacheWrite: 0}},
  {role: 'user', content: t('好，继续检查输入框浮层和夜间模式对比度。'), timestamp: FROZEN - 480_000},
  {role: 'assistant', content: t('输入框和夜间模式的布局与对比度均已验证正常，没有遮挡。'), stopReason: 'stop', timestamp: FROZEN - 420_000,
    usage: {input: 4200, output: 980}},
  {role: 'user', content: t('最后清一下沙盘，把临时文件删掉。'), timestamp: FROZEN - 360_000},
  {role: 'assistant', content: t('临时目录已清空，没有残留文件。'), stopReason: 'stop', timestamp: FROZEN - 300_000},
];
const initScript = new Function(`window.__fakeSeedHistory = ${JSON.stringify(HISTORY)};`);

const MEASURE = () => {
  const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return {x: r.x, right: r.right, w: r.width, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, text: el.textContent.trim()}; };
  return {chip: rect('.pk-chat-usage-total'), modelCtl: rect('.chat-composer-model-control'), panel: rect('.laolao-context-viewer__popover')};
};

let ctx = null;
async function setup() {
  if (ctx) return ctx;
  let browser;
  try { browser = await launchRealBrowser(); } catch (error) { return {skip: `没有可用浏览器：${String(error?.message || error).slice(0, 120)}`}; }
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  ctx = {browser, installed, server};
  return ctx;
}

test.after(async () => {
  if (!ctx) return;
  await ctx.browser.close().catch(() => {});
  await ctx.server.close().catch(() => {});
  ctx.installed.cleanup();
});

async function measureAt(t, theme) {
  const c = await setup();
  if (c.skip) { t.skip(c.skip); return null; }
  const {context, page} = await openRealScenePage(c.browser, c.server.origin, 'long-conversation', theme, {initScript});
  try {
    await page.setViewportSize({width: 820, height: 900});
    await page.waitForFunction(() => Boolean(document.querySelector('.pk-chat-usage-total')), null, {timeout: 10_000}).catch(() => {});
    await page.waitForTimeout(300);
    // cle-core#1872 移除单条气泡底部的冗余用量行，只保留上下文面板本会话合计与侧栏「用量」入口；
    // 兼容新旧两种内核：旧内核照旧断言两条单回复用量行，新内核允许为空并继续验证本会话合计与侧栏入口。
    const lines = await page.locator('.pk-chat-usage-line').allTextContents();
    if (lines.length > 0) {
      assert.deepEqual(lines, ['输入 12.3k · 输出 845 · 缓存读 9.1k (43%) · 缓存写 0', '输入 4.2k · 输出 980']);
    }
    const inPanel = await page.evaluate(() => Boolean(document.querySelector('.laolao-context-viewer__popover .pk-chat-usage-total')));
    if (inPanel) {
      assert.equal(await page.locator('.pk-chat-usage-total').isVisible(), false, '面板没点开时合计不该露在输入区');
      await page.locator('.laolao-context-viewer > summary').click();
      await page.locator('.pk-chat-usage-total').waitFor({state: 'visible', timeout: 5000});
    }
    const rects = {...await page.evaluate(MEASURE), inPanel};
    assert.equal(rects.chip?.text, '本会话 输入 16.5k · 输出 1.8k · 缓存命中 36%');
    const nav = page.locator('aside.sidebar .pk-chat-usage-nav');
    assert.equal(await nav.count(), 1);
    assert.equal(await nav.locator('span').textContent(), '用量');
    assert.equal(await nav.locator('svg.pinkie-ic[aria-hidden="true"][viewBox="0 0 24 24"] path[d]').count(), 1);
    // A sidebar redraw must restore the entry before the fallback poll.
    const restored = await nav.evaluate(async button => {
      const parent = button.parentElement;
      button.remove();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return parent.querySelectorAll('.pk-chat-usage-nav').length;
    });
    assert.equal(restored, 1);
    await page.evaluate(() => window.Pinkie.chatUsage.paint());
    assert.equal(await nav.count(), 1);
    await page.locator('.pk-chat-usage-total').click();
    await page.waitForURL(url => url.pathname.endsWith('/usage'), {timeout: 3000});
    return rects;
  } finally {
    await context.close();
  }
}

for (const theme of ['day', 'night']) {
  test(`碧琪模式 820 宽（${theme}）：本会话用量合计不挡模型选择器、文字没被截`, async (t) => {
    const r = await measureAt(t, theme);
    if (!r) return;
    t.diagnostic(JSON.stringify(r));
    assert.ok(r.chip, '应已画出 .pk-chat-usage-total 合计胶囊');
    assert.ok(r.modelCtl, '应已画出 .chat-composer-model-control 模型选择器');
    if (r.inPanel) {
      assert.ok(r.chip.w > 0 && r.chip.x >= r.panel.x && r.chip.right <= r.panel.right, `合计要整行落在上下文面板里：${JSON.stringify(r)}`);
    } else assert.ok(
      r.chip.right <= r.modelCtl.x,
      `合计胶囊（右边缘 ${r.chip.right}）不能越过模型选择器左边缘（${r.modelCtl.x}），820 宽下两者相交会把「缓存命中 Z%」挡住`,
    );
    assert.ok(
      r.chip.scrollWidth <= r.chip.clientWidth + 1,
      `合计胶囊文字「${r.chip.text}」不能被自身 overflow 截断（scrollWidth=${r.chip.scrollWidth} clientWidth=${r.chip.clientWidth}）`,
    );
  });
}
