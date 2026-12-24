const test = require('node:test');
const assert = require('node:assert/strict');

test('原生用量页刷新时只绘制一张缓存卡，按模型和合计显示命中率', async t => {
  const {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} =
    await import('./visual/lib/real-harness.mjs');
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'metre-board', 'day');
  try {
    await page.evaluate(() => {
      const shell = document.querySelector('openclaw-app-shell');
      (shell.navigate ? shell : shell.context).navigate('usage');
    });
    const panel = page.locator('openclaw-usage-page .pk-cache');
    await panel.locator('.pk-cache__empty').waitFor({timeout: 15000});
    assert.match(await panel.textContent(), /暂无缓存用量数据/);
    const update = models => page.locator('openclaw-usage-page').evaluate(async (el, byModel) => {
      el.usageResult = {...el.usageResult, aggregates: {
        messages: {total: 0, user: 0, assistant: 0, toolCalls: 0, toolResults: 0, errors: 0},
        tools: {totalCalls: 0, uniqueTools: 0, tools: []},
        byProvider: [], byAgent: [], byChannel: [], daily: [], byModel,
      }};
      el.requestUpdate();
      await el.updateComplete;
    }, models);
    await update([{provider:'p',model:'high',totals:{input:20,cacheRead:70,cacheWrite:10}},
      {model:'low',totals:{input:100,cacheRead:0,cacheWrite:0}}]);
    assert.equal(await panel.count(), 1);
    assert.match(await panel.textContent(), /合计命中率 35\.0%/);
    assert.match(await panel.textContent(), /p \/ high/);
    assert.match(await panel.textContent(), /总输入 100 · 缓存命中 70 · 缓存写入 10/);
    assert.equal(await panel.locator('.pk-cache__fill').first().evaluate(el => el.style.width), '70%');
    assert.match(await panel.locator('.pk-cache__rate').last().textContent(), /0\.0%/);
    for (const mode of ['metre', 'project']) {
      await page.evaluate(mode => {
        document.documentElement.dataset.laolaoMode = mode;
        dispatchEvent(new Event('laolao:modechange'));
      }, mode);
      await update([{model:'missing',totals:{input:2}}]);
      assert.equal(await panel.count(), 1);
      assert.match(await panel.textContent(), /合计命中率 —/);
      assert.equal(await panel.locator('.pk-cache__note, .pk-cache__bar').count(), 0);
    }
    assert.deepEqual(pageErrors.map(e => String(e)), []);
  } finally { await context.close(); }
});
test('日夜文字与色块对比度', async t => {
  const {controlStyles} = await import('../tools/study-desk/control-assets.mjs');
  const {launchRealBrowser} = await import('./visual/lib/real-harness.mjs');
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const page = await browser.newPage({reducedMotion: 'reduce'});
  await page.setContent('<section class="pk-cache"><strong class="pk-cache__rate">70%</strong><div class="pk-cache__numbers">100</div><div class="pk-cache__bar"><span class="pk-cache__fill"></span></div></section>');
  await page.addStyleTag({content: await controlStyles('.pk-cache__fill')});
  for (const mode of ['chat', 'metre']) {
    for (const night of [false, true]) {
      const colors = await page.evaluate(({mode, night}) => {
        const root = document.documentElement;
        root.dataset.laolaoMode = mode;
        root.dataset.themeMode = night ? 'dark' : 'light';
        root.toggleAttribute('data-pinkie-night', night);
        for (const animation of document.getAnimations()) {
          if (animation instanceof CSSTransition) animation.finish();
        }
        const css = selector => getComputedStyle(document.querySelector(selector));
        return {
          bg: css('.pk-cache').backgroundColor,
          text: css('.pk-cache__rate').color,
          muted: css('.pk-cache__numbers').color,
          hit: css('.pk-cache__fill').backgroundColor,
          miss: css('.pk-cache__bar').backgroundColor,
        };
      }, {mode, night});
      t.diagnostic(JSON.stringify({mode,night,colors}));
      const luminance = rgb => {
        assert.match(rgb, /^rgb\(/, '面板和色块必须不透明');
        const [r, g, b] = rgb.match(/\d+/g).map(Number).map(v => v / 255)
          .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return .2126*r + .7152*g + .0722*b;
      };
      for (const [key, min] of [['text',4.5],['muted',4.5],['hit',3],['miss',3]]) {
        const a = luminance(colors.bg), b = luminance(colors[key]);
        const ratio = (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
        assert.ok(ratio >= min, `${mode} night=${night} ${key}: ${ratio}`);
      }
    }
  }
});
