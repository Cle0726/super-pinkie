// 复发测试：同一份代码不能因为今天是几号就红。
// 2027-01-01 起 K8-7、Metre 引擎输入框、启动首页三个文件在没改代码时全红：
// 月初 7 天首页会读 pinkie.recap.month，而它们的夹具不认识这个读取。
import assert from 'node:assert/strict';
import test from 'node:test';
import {bootNativeMetreEngine} from './helpers/native-metre-engine.mjs';
import {bootNativeSessionTools} from './helpers/native-session-tools-fixture.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const origin = 'https://recap-calendar.test.invalid';
const boots = [
  ['Metre 引擎夹具', 'metre', (page, options) => bootNativeMetreEngine(page, options)],
  ['启动首页夹具', 'project', (page, options) => bootNativeSessionTools(page, {startupHome: true, ...options})],
];

test('月初 7 天里，共用夹具不会多出「上月回顾」的读取', {timeout: 120_000}, async t => {
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(() => browser.close());

  async function open(mode, boot, options) {
    const context = await browser.newContext({serviceWorkers: 'block', viewport: {width: 820, height: 700}});
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({contentType: 'text/html; charset=utf-8', body: `<!doctype html><html data-laolao-mode="${mode}"><div class="chat-main"></div></html>`})
      : route.abort());
    // 当地时间 1 月 3 日中午，在哪个时区的机器上都落在头 7 天里。
    await page.clock.setFixedTime(new Date(2027, 0, 3, 12));
    await page.goto(`${origin}/chat?session=${encodeURIComponent(`agent:${mode}:dashboard:blank`)}`);
    await page.evaluate(() => {
      window.recapReads = 0;
      window.__laolaoSidebar = {
        async gwRequest(method) {
          if (method === 'pinkie.recap.month') window.recapReads += 1;
          return method === 'sessions.list' ? {sessions: []} : {};
        },
      };
    });
    await boot(page, options);
    return {context, page};
  }

  for (const [name, mode, boot] of boots) {
    await t.test(`${name}：默认不读`, async () => {
      const {context, page} = await open(mode, boot);
      try {
        await page.waitForFunction(() => document.documentElement.getAttribute('data-laolao-startup-home') === '1');
        await page.waitForTimeout(3500); // 首页每 1.5 秒复查一次，等过两轮。
        assert.equal(await page.evaluate(() => window.recapReads), 0);
      } finally { await context.close(); }
    });
    await t.test(`${name}：反例，不关回顾就会读到`, async () => {
      const {context, page} = await open(mode, boot, {recap: true});
      try {
        await page.waitForFunction(() => window.recapReads > 0);
      } finally { await context.close(); }
    });
  }
});
