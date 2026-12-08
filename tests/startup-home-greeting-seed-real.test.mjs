// 首页问候语在真实页面截图里不随别的脚本抽随机数的次数变（C7 压测下 home-thinking-day 换句 1.5%）。
// 根：real-harness 以前把 __laolaoStartupHomeRandom 直接设成全局 Math.random（同一个种子），
// 问候语拿到第几个数取决于它之前别的注入抽了几次；忙的 runner 上先后一变就换一句。
// 测法：真页面，在页面脚本之前先从共享 Math.random 抽掉 0 / 1 / 2 个数，想法与聊天两个模式各自
// 三次的问候语必须同一句；问候语也不能再直接用全局 Math.random。
// 不写死是哪一句：冻结时钟落在哪个时段看本机时区（Linux runner 是 UTC，落深夜档），基线逐像素由 real-scene 管。
import assert from 'node:assert/strict';
import test from 'node:test';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

const BURNS = [0, 1, 2];

test('startup-home greeting does not depend on how many shared Math.random draws ran first', {timeout: 300_000}, async (t) => {
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  let server = null;
  let browser = null;
  t.after(async () => {
    try { await browser?.close(); } catch {}
    try { await server?.close(); }
    finally { installed.cleanup(); }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser();
  const first = {};
  for (const [scene, burn] of ['home-thinking', 'home-chat'].flatMap((s) => BURNS.map((b) => [s, b]))) {
    const {context, page} = await openRealScenePage(browser, server.origin, scene, 'day', {
      // Runs after the harness init script and before any page script.
      initScript: new Function(`for (let i = 0; i < ${burn}; i += 1) Math.random();`),
    });
    try {
      const got = await page.evaluate(() => ({
        line: document.querySelector('.laolao-startup-home__greeting')?.textContent?.trim(),
        separate: window.__laolaoStartupHomeRandom !== Math.random,
      }));
      assert.equal(got.separate, true, `${scene} burn ${burn}: greeting still draws from the shared Math.random`);
      assert.ok(got.line, `${scene} burn ${burn}: no greeting rendered`);
      first[scene] ??= got.line;
      assert.equal(got.line, first[scene], `${scene} burn ${burn}: greeting changed vs burn ${BURNS[0]}`);
    } finally {
      await context.close();
    }
  }
});
