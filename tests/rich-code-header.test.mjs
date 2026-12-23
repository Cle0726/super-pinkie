// 原生代码块标题栏：五个非 Metre 模式 × 日夜，小字对实际背景 ≥ 4.5:1。
// 使用隔离的已构建 Control UI 与真实聊天渲染。关闭旧 rich 样式，证明内核规则独立生效。
// 保留最坏壁纸色及反例（删掉内核标题栏规则后项目日间回到低对比度）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

const HISTORY = [
  {role: 'user', content: [{type: 'text', text: '给我一个例子'}], timestamp: 1},
  {role: 'assistant', content: [{type: 'text', text: '例子：\n\n```javascript\nconst example = 1;\n```\n\n完。'}], stopReason: 'stop', timestamp: 2},
];
const initScript = new Function(`window.__fakeSeedHistory = ${JSON.stringify(HISTORY)};`);

// 保留产品其它注入；只关闭旧 rich CSS，不复制原生 CSS 或手写聊天 DOM。
async function prepare(page, night) {
  await page.waitForSelector('.chat-text .code-block-header .code-block-copy', {state: 'attached'});
  await page.evaluate(() => {
    for (const s of document.styleSheets)
      if (s.href && new URL(s.href).pathname.endsWith('/laolao-rich.css')) s.disabled = true;
  });
  // 同旧测试，给消息背面铺最坏的壁纸实色。
  await page.locator('.chat-text .code-block-header').scrollIntoViewIfNeeded();
  await page.locator('.chat-text .code-block-header').evaluate((header, bg) => {
    const message = header.closest('.chat-text');
    message.style.setProperty('background-color', bg, 'important');
    message.style.setProperty('background-image', 'none', 'important');
  }, night ? '#1a1418' : '#d9598f');
}

// 标题栏小字对它实际看到的底：从标题栏往上一层层叠背景色，叠到页面底为止。
const headerProblems = (tab) => tab.evaluate(() => {
  const parse = (s) => { const m = /rgba?\(([^)]+)\)/.exec(s || ''); if (!m) return null; const v = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return {r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1}; };
  const over = (top, under) => ({r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1});
  const lum = (c) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
  const seenBg = (node) => {
    const layers = [];
    for (let n = node; n && n.nodeType === 1; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) layers.push(c); }
    let acc = {r: 255, g: 255, b: 255, a: 1};
    for (const c of layers.reverse()) acc = over(c, acc);
    return acc;
  };
  const out = [];
  for (const sel of ['.code-block-lang', '.code-block-copy']) {
    const el = document.querySelector('.code-block-header ' + sel);
    const bg = seenBg(el);
    const fg = over(parse(getComputedStyle(el).color), bg);
    const r = ratio(fg, bg);
    if (r < 4.5) out.push(`${el.textContent} ${r.toFixed(2)}:1（字 ${getComputedStyle(el).color}，底 ${getComputedStyle(el.closest('.code-block-header')).backgroundColor}）`);
  }
  return out;
});

const MODES = ['chat', 'project', 'thinking', 'learning', 'unrestricted'];

test('原生代码块标题栏：非 Metre 五个模式 × 日夜，语言名和「复制」对实际底 ≥ 4.5:1；关闭内核覆盖后项目日间要红', {timeout: 300000}, async (t) => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => { try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } } });
  server = await startRealUiServer({...installed, ports: [0]});
  browser = await launchRealBrowser();
  for (const mode of MODES) for (const theme of ['day', 'night']) {
    const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'home-' + mode, theme, {withHistory: true, initScript});
    try {
      assert.equal(await page.locator('html').getAttribute('data-laolao-mode'), mode);
      await prepare(page, theme === 'night');
      assert.deepEqual(await headerProblems(page), [], mode + ' ' + theme);
      if (theme === 'day') {
        assert.equal(await page.locator('.chat-text .code-block-header').evaluate(n => getComputedStyle(n).backgroundColor), 'rgba(244, 240, 242, 0.9)', '内核的近实底覆盖应实际生效');
      }
      if (mode === 'project' && theme === 'day') {
        const removed = await page.evaluate(() => {
          let count = 0;
          for (const sheet of document.styleSheets) {
            if (!sheet.href || !new URL(sheet.href).pathname.includes('/assets/') || sheet.disabled) continue;
            for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
              const rule = sheet.cssRules[i];
              if (rule.selectorText?.includes('data-laolao-mode') && rule.selectorText.includes('.chat-text') && rule.selectorText.includes('.code-block-header')) {
                sheet.deleteRule(i);
                count++;
              }
            }
          }
          return count;
        });
        assert.ok(removed >= 2, '负对照必须实际删除内核标题栏规则');
        // 其它产品主题在真实页面也提供对比度保护；明确还原原问题的透明条与原 muted 色，
        // 不把这些额外保护误当作负对照。
        await page.locator('.chat-text .code-block-header').evaluate(n => {
          n.style.setProperty('background-color', 'rgba(0,0,0,.08)', 'important');
          for (const child of n.querySelectorAll('.code-block-lang,.code-block-copy')) child.style.setProperty('color', '#6e6960', 'important');
        });
        assert.ok((await headerProblems(page)).length >= 1, '反例：回到原生旧样式时项目日间要红');
      }
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  }
});
