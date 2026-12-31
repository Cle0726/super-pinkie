// B-C3 夜间复发防护（真页面）：在真实安装的 OpenClaw Control UI + 碧琪注入上，按像素量 Metre 夜间 diff 代码块的对比度。
// 11-24 uireview 打回 #85：静态页上量的夜间 6.78 / 6.23，真页面上只有 1.78——所有模式共用的 laolao-theme.css 给
// 对话里的 code / pre 铺了不分日夜的 rgba(255,255,255,.52) !important，夜间叠成浅灰底，浅色字看不清（main 上普通代码 1.36）。
// 读 CSS 文本抓不到这种「被别的文件压掉」的情况，所以这里截图读像素。
// 反例写在同一个测试里：把 laolao-metre-code.css 里夜间代码块底色那条规则从页面上删掉，再量一次。
// 11-25 合 main 3434e8a2 后：#b4 的 laolao-metre-chat.css（B-C2）用满铺内阴影给 .code-block-wrapper pre 盖了谱纸底，
// 围栏代码块不再靠这条规则（删掉后 diff 行仍有 8.9:1 以上，原反例不再成立）。这条规则现在护的是正文里的行内 code，
// 所以反例改量行内 code：删掉后它必须掉到 4.5 以下；围栏代码块各行删掉后仍要 ≥ 4.5（两条规则各管一块）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

const DIFF_REPLY = '改动如下：\n\n```diff\n@@ -1,3 +1,3 @@\n const a = 1;\n-const color = "red";\n+const color = "blue";\n export default a;\n```\n\n这是一段中英混排 mixed text，跑 `npm test` 看结果。';

// 滚动没有 transitionend 可等；矩形连续两帧（raf）没挪动再算画稳，替代固定 200ms 死等。
async function waitScrollSettled(page) {
  await page.waitForFunction(() => {
    const code = document.querySelector('.chat-text pre code.language-diff');
    if (!code) return false;
    const r = code.getBoundingClientRect();
    const key = `${Math.round(r.top)},${Math.round(r.left)}`;
    const s = window.__pkMetreScrollSettle || (window.__pkMetreScrollSettle = {});
    if (s.key === key) s.n = (s.n || 0) + 1; else { s.key = key; s.n = 0; }
    if (s.n >= 2) { delete window.__pkMetreScrollSettle; return true; }
    return false;
  }, null, {polling: 'raf', timeout: 5000});
}

// 在页面里：用同一张整屏截图按各行矩形裁切像素，取出现最多的颜色当底色、离它最远的颜色当字，算 WCAG 对比度。
// 截图前后校验代码块位置未漂移，避免关闭面板或自动滚动在多次独立 clip 间把坐标挪偏一行。
async function measureRows(page) {
  await page.evaluate(() => {
    window.__pinkieMetreBoard?.close?.();
    document.querySelector('.chat-text pre code.language-diff')?.scrollIntoView({block: 'center'});
  });
  let boxes = null;
  let buf = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    await waitScrollSettled(page);
    const snap = await page.evaluate(() => {
      const code = document.querySelector('.chat-text pre code.language-diff');
      if (!code) return null;
      const out = {};
      for (const [k, sel] of [['deletion', '.hljs-deletion'], ['addition', '.hljs-addition'], ['meta', '.hljs-meta']]) {
        const r = code.querySelector(sel)?.getClientRects()[0];
        if (r) out[k] = {x: r.left, y: r.top, width: Math.min(r.width, 300), height: r.height};
      }
      const tn = [...code.childNodes].find((n) => n.nodeType === 3 && /const a/.test(n.textContent));
      if (tn) {
        const rg = document.createRange();
        const i = tn.textContent.indexOf('const a');
        rg.setStart(tn, i); rg.setEnd(tn, i + 11);
        const r = rg.getBoundingClientRect();
        out.context = {x: r.left, y: r.top, width: r.width, height: r.height};
      }
      // 正文里的行内 code（不在 pre 里）
      const inl = [...document.querySelectorAll('.chat-text code')].find((c) => !c.closest('pre') && /npm test/.test(c.textContent));
      const ri = inl?.getClientRects()[0];
      if (ri) out.inline = {x: ri.left, y: ri.top, width: ri.width, height: ri.height};
      return {anchorTop: code.getBoundingClientRect().top, out};
    });
    assert.ok(snap, 'Metre 对话里没有渲染出 diff 代码块');
    for (const [k, bx] of Object.entries(snap.out)) {
      assert.ok(bx.width > 4 && bx.height > 4, `${k} 行没有尺寸`);
    }
    const shot = await page.screenshot();
    const afterTop = await page.evaluate(
      () => document.querySelector('.chat-text pre code.language-diff')?.getBoundingClientRect().top ?? null,
    );
    boxes = snap.out;
    buf = shot;
    if (afterTop !== null && Math.abs(afterTop - snap.anchorTop) <= 0.5) break;
  }
  return page.evaluate(async ({b64, rects}) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const sx = img.width / window.innerWidth;
    const sy = img.height / window.innerHeight;
    const full = document.createElement('canvas');
    full.width = img.width; full.height = img.height;
    const g = full.getContext('2d');
    g.drawImage(img, 0, 0);
    const L = (r, gg, bb) => [r, gg, bb].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const res = {};
    for (const [k, bx] of Object.entries(rects)) {
      const x = Math.max(0, Math.round(bx.x * sx));
      const y = Math.max(0, Math.round(bx.y * sy));
      const w = Math.max(1, Math.min(full.width - x, Math.round(bx.width * sx)));
      const h = Math.max(1, Math.min(full.height - y, Math.round(bx.height * sy)));
      const d = g.getImageData(x, y, w, h).data;
      const cnt = new Map();
      for (let i = 0; i < d.length; i += 4) { const key = `${d[i]},${d[i + 1]},${d[i + 2]}`; cnt.set(key, (cnt.get(key) || 0) + 1); }
      const bg = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
      const lb = L(...bg);
      let ink = bg; let far = -1;
      for (const key of cnt.keys()) { const px = key.split(',').map(Number); const dl = Math.abs(L(...px) - lb); if (dl > far) { far = dl; ink = px; } }
      const li = L(...ink);
      res[k] = {bg: `rgb(${bg})`, ink: `rgb(${ink})`, ratio: (Math.max(lb, li) + 0.05) / (Math.min(lb, li) + 0.05)};
    }
    return res;
  }, {b64: buf.toString('base64'), rects: boxes});
}

const fmt = (res) => Object.entries(res).map(([k, v]) => `${k} ${v.ink} on ${v.bg} ${v.ratio.toFixed(2)}:1`).join('; ');

test('B-C3 real page: Metre night diff rows and plain code reach 4.5:1 (pixels), and fail without the override', async (t) => {
  // 每起一样东西就登记一样清理：前一样起来了、后一样失败时（例如找不到 Playwright），也不会留着服务把进程挂住。
  let installed; let server; let browser;
  t.after(async () => { await browser?.close(); await server?.close(); installed?.cleanup(); });
  installed = installRealControlUi({repoRoot: REPO_ROOT});
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser();

  // openRealScenePage 只收函数（typeof === 'function'），在它自己的种子之后跑，覆盖默认的短对话。
  // 函数会被序列化进页面，拿不到闭包，所以用 new Function 把历史直接写进函数体。
  // eslint-disable-next-line no-new-func
  const initScript = new Function(`window.__fakeSeedHistory = ${JSON.stringify([
    {role: 'user', content: [{type: 'text', text: '把登录页的按钮改成蓝色'}], timestamp: 1},
    {role: 'assistant', content: [{type: 'text', text: DIFF_REPLY}], stopReason: 'stop', timestamp: 2},
  ])};`);

  for (const theme of ['night', 'day']) {
    const {context, page} = await openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript});
    try {
      assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-laolao-mode')), 'metre');
      assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-pinkie-night')), theme === 'night');
      await page.waitForSelector('.chat-text pre code.language-diff .hljs-addition', {timeout: 10_000});
      const res = await measureRows(page);
      for (const k of ['deletion', 'addition', 'context', 'meta', 'inline']) {
        assert.ok(res[k]?.ratio >= 4.5, `${theme}: ${k} 对比度不到 4.5:1 — ${fmt(res)}`);
      }
      console.log(`ℹ ${theme}: ${fmt(res)}`);
      if (theme === 'night') {
        // 反例：去掉夜间代码块底色的覆盖，正文里的行内 code 必须掉回 4.5 以下（证明测试真能抓到这个问题）；
        // 围栏代码块现在由 laolao-metre-chat.css 的内阴影铺底，删掉这条后各行仍要 ≥ 4.5。
        const removed = await page.evaluate(() => {
          let n = 0;
          for (const sh of document.styleSheets) {
            for (let i = sh.cssRules.length - 1; i >= 0; i--) {
              const s = sh.cssRules[i].selectorText || '';
              if (s.includes('data-pinkie-night') && s.includes('.cm-code-block') && s.includes('#_mc')) { sh.deleteRule(i); n++; }
            }
          }
          return n;
        });
        assert.equal(removed, 1, '没找到夜间代码块底色那条规则');
        const bad = await measureRows(page);
        console.log(`ℹ night without override: ${fmt(bad)}`);
        assert.ok(bad.inline.ratio < 4.5, `反例没生效：去掉覆盖后行内 code 仍有 ${bad.inline.ratio.toFixed(2)}:1 — ${fmt(bad)}`);
        for (const k of ['deletion', 'addition', 'context', 'meta']) {
          assert.ok(bad[k].ratio >= 4.5, `围栏代码块不该靠这条规则：去掉后 ${k} 行只有 ${bad[k].ratio.toFixed(2)}:1 — ${fmt(bad)}`);
        }
      }
    } finally {
      await context.close();
    }
  }
});
