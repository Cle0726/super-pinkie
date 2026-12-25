import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {nativeSkinRules,ruleText} from './helpers/native-skin-style.mjs';
// 11-24 ui2：悬停助手消息时「从这里分出去」键（laolao-session-cards.css：绝对定位在气泡右上角）盖住第一行正文。
// main 上 1440 / 1024 / 820 × 日夜都有（uireview ui-1124-2035.md 第五节第 3 条）。
// Metre 的修法（不改静止排版，metre-board 真页面基线不变）：
// - 组里最后一条带键气泡：键挪到这一组页脚行的最右端（和原生「删除 / 画布 / 复制」同一行），页脚让出 94px 给它；
//   悬停整组消息区（含页脚）都显示键，鼠标从正文移到键上不会丢。
// - 同组前面的带键气泡：气泡底部多留一行键高，键放在那里。
// - 正在输出、没有键的气泡：什么都不改。其他模式不受影响。
import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const inj = (name) => fs.readFileSync(path.join(root, 'ui', 'injections', name), 'utf8');
// Pull the compiled native card/fork selectors only. The isolated fork fixture
// deliberately loads the Metre workaround separately so its negative control
// (removing that workaround) remains a real negative.
async function nativeCardCss() {
  const css=await controlStyles('.pinkie-fork-action','.pinkie-session-card__button');
  const rules=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([,selector])=>
    (/pinkie-fork-action|pinkie-session-card__button|\.chat-group\.assistant \.chat-bubble\[data-message-id\]/.test(selector))
    && !/data-laolao-mode=["']?metre|#_m[123]/.test(selector));
  assert.ok(rules.length>=10,'compiled card/fork CSS required');
  return rules.map(([,selector,body])=>selector.trim()+' { '+body+' }').join('\n');
}
const RULE = /^html\[data-laolao-mode="metre"\][^\n{]*\.chat-group\.assistant > \.chat-group-messages \{ position: relative; \}[^\n]*\n/m;

test('Metre：分叉键挪到页脚行的规则只在 Metre 下生效，不用 !important、不嵌套 :has()、不再用正文浮动占位', {timeout:90000}, async t => {
  const css = inj('laolao-metre-skin.css');
  const rule = css.match(RULE);
  assert.ok(rule, '找不到 Metre 下把分叉键挪到页脚行的规则');
  assert.match(rule[0], /:has\(\+ \.chat-group-footer\) > \.pinkie-fork-action \{ top: auto; bottom: 0; right: 0;/);
  assert.match(rule[0], /\.chat-bubble:has\(> \.pinkie-fork-action\) \+ \.chat-group-footer \{ padding-right: 94px; \}/);
  assert.match(rule[0], /\.chat-group\.assistant:not\(\.chat-group--timeline-step\) [^{]*::after \{ content: ""; display: block; height: 30px; \}/, '留键高的 ::after 不能落到工作过程步骤上（会让工作过程块常驻多 30px）');
  assert.match(rule[0], /\.chat-group--timeline-step > [^{]*::after \{ content: ""; display: block; position: absolute;/, '工作过程步骤的悬停桥要绝对定位，不占位');
  assert.doesNotMatch(rule[0], /!important/, '这组规则不需要 !important');
  assert.doesNotMatch(rule[0], /:has\([^)]*:has\(/, ':has() 不能嵌套，浏览器会把整条规则丢掉');
  assert.doesNotMatch(css, /pinkie-fork-action\) > \.chat-text::before/, '正文开头的浮动占位会改静止排版，不能再用');
  // 非 Metre 的键改挂回答下方操作栏（fork-btn-no-overlap）；Metre 下 session-cards.js 仍把键留在气泡里，session-cards.css 的页脚规则只认页脚里的键，碰不到 Metre。
  const {nativeCardPage}=await import('./helpers/native-session-cards.mjs');
  const {page}=await nativeCardPage(t,{scene:'metre-board'});
  const button=page.locator('.chat-bubble > .pinkie-fork-action').first();
  await button.waitFor({state:'attached'});
  assert.ok(await button.evaluate(el=>el.parentElement.matches('.chat-bubble')&&document.documentElement.dataset.laolaoMode==='metre'),'Metre 下键必须留在气泡里');
  const cards=await nativeCardCss();
  for (const line of cards.split('\n').filter((l) => /chat-group-footer/.test(l))) for (const sel of line.split('{')[0].split(',').filter((s) => /chat-group-footer/.test(s))) assert.match(sel, /\.chat-group-footer \.pinkie-fork-action/, '内核共用卡片样式只许给页脚里的键写样式');
  assert.doesNotMatch(cards, /\.chat-group-footer\s*\{|\.chat-group-footer-actions/, '内核共用卡片样式不改页脚行本身，Metre 的 padding-right 排法不受影响');
});

const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
// CI 提速：整个文件只起一个浏览器，日间 / 夜间两轮共用。每轮仍自己开 context（viewport 跟原来的 newPage 一样），结束就关。
// 起不来就跟以前一样让这个测试失败，不改成跳过。
let sharedBrowserPromise = null;
function sharedBrowser() {
  sharedBrowserPromise ??= launchRealBrowser(engine, playwright());
  return sharedBrowserPromise;
}
const launch = async () => {
  const browser = await sharedBrowser();
  const opened = [];
  return {
    async newPage(options) {
      const context = await browser.newContext(options);
      opened.push(context);
      const page = await context.newPage();
      const closePage = page.close.bind(page);
      page.close = async (...args) => {
        try { return await closePage(...args); }
        finally { await context.close().catch(() => {}); }
      };
      return page;
    },
    async close() {
      await Promise.all(opened.map((context) => context.close().catch(() => {})));
      opened.length = 0;
    },
  };
};
after(async () => {
  if (!sharedBrowserPromise) return;
  const browser = await sharedBrowserPromise.catch(() => null);
  if (browser) await browser.close();
});
const LONG = '好。我先派一个声部去改按钮颜色，再让另一个声部检查注册页和登录页是不是用的同一个按钮样式。'.repeat(2);
const BODIES = [
  ['段落', `<p>${LONG}</p><p>第二段。</p>`],
  ['短话', '<p>好。</p>'],
  ['小标题开头', '<h3>小标题</h3><p>正文一行。</p>'],
  ['列表开头', `<ul><li>${LONG}</li><li>第二项</li></ul>`],
  ['代码块', '<pre><code>const x = someFunctionCall(argumentOne, argumentTwo, argumentThree);\nconst y = 2;</code></pre>'],
  ['表格', '<table><tr><th>列一</th><th>列二</th></tr><tr><td>一</td><td>二</td></tr></table>'],
];
const KEY = '<button class="pinkie-session-card__button pinkie-fork-action" type="button">从这里分出去</button>';
// 页脚照真页面：行高 26px（碧琪的消息键是 26px），左边 11px / 13.2px 的时间，右边原生三个 24px 键（删除 / 在画布中打开 / 复制）。
const FOOTER = '<div class="chat-group-footer" style="display:flex;align-items:center;gap:8px;margin-top:8px;min-height:26px"><span class="chat-group-timestamp" style="font-size:11px;line-height:13.2px">19:00</span>'
  + `<div class="chat-group-footer-actions" style="margin-left:auto;display:flex;gap:4px">${'<button type="button" aria-label="原生键" style="width:24px;height:24px;padding:0"></button>'.repeat(3)}</div></div>`;
const bubble = (id, html, key = true, cls = '') => `<div class="chat-bubble${cls}" style="width:fit-content;max-width:100%" data-message-id="${id}"><div class="chat-text">${html}</div>${key ? KEY : ''}</div>`;
const group = (w, inner, attr = '') => `<div class="chat-group assistant"${attr} style="display:flex;margin-bottom:16px"><div class="chat-group-messages" style="width:${w}px">${inner}${FOOTER}</div></div>`;
const page = (mode, night, w) => [
  `<!doctype html><html data-laolao-mode="${mode}"${night ? ' data-pinkie-night="1"' : ''}><head><meta charset="UTF-8"><style>.chat-bubble { position: relative; } .chat-text :where(pre) { overflow: auto; }</style></head>`,
  '<body style="margin:0;font:15px/1.7 sans-serif"><div class="chat-thread">',
  ...BODIES.map(([, html], i) => group(w, bubble(`msg:assistant:${i}:0`, html))),
  // 工作过程块（真页面「碧琪的工作过程」）：步骤气泡后面接工具行，没有页脚。它不能比 main 多占高，否则后面各组都会下移。
  `<div class="chat-group assistant chat-group--process" style="display:flex;margin-bottom:16px"><div class="chat-group-messages" style="width:${w}px"><div class="pinkie-process__rows">`
    + `<div class="chat-group assistant chat-group--timeline-step" style="margin:0 6px"><div class="chat-group-messages">${bubble('msg:assistant:8:0', `<p>${LONG}</p>`)}</div></div>`
    + '<div class="chat-group tool chat-group--timeline-step" style="margin:0 6px"><button type="button" class="cle-run" style="display:flex;width:210px;height:28px;margin:2px 0">读了 1 个文件</button></div>'
    + '</div></div></div>',
  group(w, bubble('msg:assistant:9:0', '<p>正在输出的这条没有键。</p>', false, ' streaming'), ' id="nokey"'),
  // 同组连着两条带键气泡（真机上「文字、工具卡、文字」）：放在最后，它让出的键高不影响上面各组的位置。
  group(w, bubble('msg:assistant:7:0', `<p>${LONG}</p>`) + bubble('msg:assistant:7:1', '<p>工具卡后面接着说的一段。</p>'), ' data-multi="1"'),
  '</div></body></html>',
].join('');

// 静止（鼠标在页面外）时每条气泡里文字行框的位置：单气泡组记绝对位置，多气泡组记相对气泡的位置。
const restRects = (tab) => tab.evaluate(() => {
  const rects = (el, dx = 0, dy = 0) => { const out = []; const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let t = tw.nextNode(); t; t = tw.nextNode()) { if (!t.data.trim()) continue; const g = document.createRange(); g.selectNodeContents(t); for (const a of g.getClientRects()) if (a.width > 1) out.push([a.left - dx, a.top - dy, a.right - dx, a.bottom - dy].map((v) => Math.round(v * 100) / 100).join(',')); } return out; };
  const single = []; const multi = [];
  for (const b of document.querySelectorAll('.chat-bubble')) {
    const text = b.querySelector('.chat-text');
    if (b.closest('[data-multi]')) { const q = b.getBoundingClientRect(); multi.push(...rects(text, q.left, q.top)); } else single.push(...rects(text));
  }
  return {single, multi};
});

// 悬停每条带键气泡的正文，再一步步移到键中心：键压几条字、压几个原生键、是否在组里、途中最低 opacity、终点是不是键。
async function measure(tab) {
  const ids = await tab.evaluate(() => [...document.querySelectorAll('.chat-bubble:has(> .pinkie-fork-action)')].map((b) => b.dataset.messageId));
  const out = {};
  for (const id of ids) {
    const sel = `.chat-bubble[data-message-id="${id}"]`;
    await tab.mouse.move(1, 1);
    const from = await tab.evaluate((s) => { const r = document.querySelector(`${s} .chat-text`).getBoundingClientRect(); return [r.left + 8, r.top + 8]; }, sel);
    await tab.mouse.move(from[0], from[1]);
    const r = await tab.evaluate((s) => {
      const bub = document.querySelector(s); const k = bub.querySelector(':scope > .pinkie-fork-action'); const q = k.getBoundingClientRect();
      const ov = (a) => Math.min(a.right, q.right) - Math.max(a.left, q.left) > 0 && Math.min(a.bottom, q.bottom) - Math.max(a.top, q.top) > 0;
      let hits = 0; const tw = document.createTreeWalker(document.querySelector('.chat-thread'), NodeFilter.SHOW_TEXT);
      for (let t = tw.nextNode(); t; t = tw.nextNode()) { if (!t.data.trim() || t.parentElement.closest('.pinkie-fork-action')) continue; const g = document.createRange(); g.selectNodeContents(t); hits += [...g.getClientRects()].filter((a) => a.width > 1 && ov(a)).length; }
      const grp = bub.closest('.chat-group'); const gq = (bub.closest('.pinkie-process__rows') || grp).getBoundingClientRect();
      const btnHit = [...document.querySelectorAll('.chat-thread button')].filter((e) => !e.matches('.pinkie-fork-action') && ov(e.getBoundingClientRect())).length;
      const last = Boolean(bub.nextElementSibling?.matches('.chat-group-footer'));
      const fq = grp.querySelector('.chat-group-footer')?.getBoundingClientRect();
      // 页脚行里：键的竖直中线和页脚行、原生键、时间一致；字号、行高和时间一样。
      const ts = grp.querySelector('.chat-group-timestamp'); const ks = getComputedStyle(k); const tss = ts && getComputedStyle(ts);
      // 字号 / 行高按数值比到 0.1px：WebKit 把 11px × 1.2 算成 13.200001px（Mac 任务报告），按字符串比会一直红
      const px1 = (v) => (/^[\d.]+px$/.test(v) ? Math.round(parseFloat(v) * 10) / 10 + 'px' : v); const type = (c) => [px1(c.fontSize), px1(c.lineHeight)].join('/');
      const mid = (a) => (a.top + a.bottom) / 2; const nb = grp.querySelector('.chat-group-footer-actions button')?.getBoundingClientRect();
      const align = fq && ts && nb ? {dRow: Math.abs(mid(q) - mid(fq)), dTime: Math.abs(mid(q) - mid(ts.getBoundingClientRect())), dNative: Math.abs(mid(q) - mid(nb)), type: type(ks), timeType: type(tss)} : null;
      return {hits, btnHit, last, align, inGroup: q.left >= gq.left - 0.5 && q.right <= gq.right + 0.5 && q.top >= gq.top - 0.5 && q.bottom <= gq.bottom + 0.5,
        inFooterRow: Boolean(fq) && q.top >= fq.top - 0.5 && q.bottom <= fq.bottom + 0.5, op: getComputedStyle(k).opacity, to: [(q.left + q.right) / 2, (q.top + q.bottom) / 2]};
    }, sel);
    let minOp = 1;
    for (let s = 1; s <= 10; s += 1) {
      await tab.mouse.move(from[0] + (r.to[0] - from[0]) * s / 10, from[1] + (r.to[1] - from[1]) * s / 10);
      minOp = Math.min(minOp, Number(await tab.evaluate((x) => getComputedStyle(document.querySelector(`${x} > .pinkie-fork-action`)).opacity, sel)));
    }
    const onKey = await tab.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.pinkie-fork-action')), r.to);
    out[id] = {...r, minOp, onKey};
  }
  await tab.mouse.move(1, 1);
  return out;
}

// 三种对话栏宽度：1440 / 1024 / 820 下真页面里组消息区大约这么宽。
const WIDTHS = [752, 560, 400];
for (const night of [false, true]) {
  test(`Metre（真浏览器，${night ? '夜间' : '日间'}）：分叉键在页脚行不压正文、不压原生键、鼠标移过去不丢；静止排版和 main 一致；反例：去掉规则就压 (${engine})`, {timeout: 120_000}, async () => {
    const cards = await nativeCardCss(); const skin = inj('laolao-metre-skin.css');
    assert.ok(RULE.test(skin), '找不到页脚行规则');
    const mainSkin = skin.replace(RULE, '');
    const browser = await launch();
    try {
      const tab = await browser.newPage({viewport: {width: 820, height: 2600}});
      const open = async (mode, css, w) => {
        await tab.route('http://127.0.0.1:30119/**', (route) => route.fulfill({contentType: 'text/html; charset=utf-8', body: page(mode, night, w)}));
        await tab.goto('http://127.0.0.1:30119/');
        // Real Control UI declares UTF-8 itself. WebKit can ignore the
        // route.fulfill charset and decode the bare fixture as windows-1252.
        assert.deepEqual(await tab.evaluate(() => [document.characterSet, document.querySelector('.pinkie-fork-action').textContent]), ['UTF-8', '从这里分出去']);
        for (const c of css) await tab.addStyleTag({content: c});
        await tab.unroute('http://127.0.0.1:30119/**');
        await tab.mouse.move(1, 1);
      };
      for (const w of WIDTHS) {
        await open('metre', [cards, mainSkin], w);
        const restMain = await restRects(tab);
        const broken = w === WIDTHS[0] ? await measure(tab) : null;
        await open('metre', [cards, skin], w);
        const restFixed = await restRects(tab);
        assert.deepEqual(restFixed.single, restMain.single, `宽${w}：单气泡组静止时正文排版和 main 不一样（metre-board 基线会变）`);
        assert.deepEqual(restFixed.multi, restMain.multi, `宽${w}：多气泡组里正文相对气泡的排版变了`);
        const fixed = await measure(tab);
        const ids = Object.keys(fixed);
        assert.equal(ids.length, BODIES.length + 3, `宽${w}：带键气泡数不对`);
        for (const id of ids) {
          const m = fixed[id]; const tag = `宽${w} ${id}`;
          assert.equal(m.op, '1', `${tag}：悬停正文时键要显示出来`);
          assert.equal(m.hits, 0, `${tag}：键压到 ${m.hits} 行字`);
          assert.equal(m.btnHit, 0, `${tag}：键压到 ${m.btnHit} 个原生页脚键`);
          assert.ok(m.inGroup, `${tag}：键跑出了自己这一组`);
          assert.equal(m.minOp, 1, `${tag}：鼠标从正文移到键的路上键消失了`);
          assert.ok(m.onKey, `${tag}：鼠标到了键中心却点不到键`);
          if (m.last) assert.ok(m.inFooterRow, `${tag}：组里最后一条的键应该在页脚行里`);
          if (m.last && m.align) {
            assert.ok(m.align.dRow <= 0.5 && m.align.dTime <= 0.5 && m.align.dNative <= 0.5, `${tag}：页脚行里键和行、时间、原生键的中线没对齐 ${JSON.stringify(m.align)}`);
            assert.equal(m.align.type, m.align.timeType, `${tag}：页脚行里键的字号 / 行高要和时间一样`);
          }
        }
        // 反例：键回到 24px 高、不设字号行高（738c4dfa 的写法），中线差 1px、字号比时间大。
        if (w === WIDTHS[0]) {
          const OLD = 'min-height: 24px; }'; const NEW = 'min-height: 26px; font-size: 11px; line-height: 1.2; }';
          assert.ok(skin.includes(NEW), '找不到页脚行键的对齐写法');
          await open('metre', [cards, skin.replace(NEW, OLD)], w);
          const old = Object.values(await measure(tab)).filter((m) => m.last && m.align);
          assert.ok(old.length > 0 && old.every((m) => m.align.dRow > 0.5 && m.align.type !== m.align.timeType), `反例没抓到对不齐：${JSON.stringify(old.map((m) => m.align))}`);
        }
        const nokey = await tab.evaluate(() => { const g = document.getElementById('nokey'); return [getComputedStyle(g.querySelector('.chat-group-footer')).paddingRight, getComputedStyle(g.querySelector('.chat-bubble')).paddingBottom]; });
        assert.deepEqual(nokey, ['0px', '0px'], `宽${w}：没有键的气泡（正在输出）不该让位`);
        // 反例：同一页面去掉这组规则（等同 main），段落、短话、列表开头、工作过程步骤悬停时都会被键压住。
        if (broken) assert.ok(broken['msg:assistant:8:0'].hits > 0, '反例没压字（工作过程步骤）：这条测试抓不住复发');
        if (broken) for (const name of ['段落', '短话', '列表开头']) {
          const i = BODIES.findIndex(([n]) => n === name);
          assert.ok(broken[`msg:assistant:${i}:0`].hits > 0, `反例没压字（${name}）：这条测试抓不住复发`);
        }
      }
      // 其他模式不受影响：换成唠嗑模式，键仍在气泡右上角，组消息区不改定位。
      await open('laolao', [cards, skin], WIDTHS[0]);
      const other = await tab.evaluate(() => [getComputedStyle(document.querySelector('.chat-group-messages')).position, getComputedStyle(document.querySelector('.pinkie-fork-action')).top, getComputedStyle(document.querySelector('.chat-group-footer')).paddingRight]);
      assert.deepEqual(other, ['static', '2px', '0px'], '唠嗑模式下不该出现 Metre 的页脚行规则');
    } finally { await browser.close(); }
  });
}

// 11-24 22:04：工作过程步骤键（挂在步骤气泡下沿外）要和页脚行键一样 11px / 1.2、高 26px，右沿离气泡右沿 6px（真页面上就和工作过程块、页脚键对齐）；
// 悬停时 ::after 悬停桥沿气泡下沿画一条细线、键底下画同色的一片，看得出键属于上面这条气泡，静止时什么都不画。
// 原生时间戳（悬停才出现，原生 color: var(--muted); opacity: .7，日约 2.7:1）在 Metre 下悬停时满不透明、小字色，对页面底 ≥ 4.5:1；其他模式不变。
const STEP = '.chat-bubble[data-message-id="msg:assistant:8:0"]';
const NATIVE_TS = '<style>.chat-group-timestamp { color: #77736B; opacity: .7; } :where(html[data-pinkie-night]) .chat-group-timestamp { color: #918D84; }</style>';
const STEP_NEW = 'right: 6px; z-index: 1; width: 80px; min-height: 26px; padding: 0; justify-content: center; font-size: 11px; line-height: 1.2; border-radius: 0 0 6px 6px; }';
const STEP_TAB = / html\[data-laolao-mode="metre"\]:not\(#_m1\):not\(#_m2\) \.chat-group\.assistant\.chat-group--timeline-step > \.chat-group-messages:is\(:hover, :focus-within\) > [^{]*::after \{ background:[^}]*\}/;
const TS_RULE = /html\[data-laolao-mode="metre"\] \.chat-group:is\(:hover, :focus-within\) \.chat-group-footer \.chat-group-timestamp \{[^}]*\}/;
const stepAndTime = (tab) => tab.evaluate((sel) => {
  const px = (c) => { const cv = document.createElement('canvas'); cv.width = cv.height = 1; const x = cv.getContext('2d'); x.fillStyle = '#000'; x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const bub = document.querySelector(sel); const k = bub.querySelector(':scope > .pinkie-fork-action'); const q = k.getBoundingClientRect(); const b = bub.getBoundingClientRect(); const ks = getComputedStyle(k);
  const ts = document.querySelector('.chat-group-timestamp'); const tss = getComputedStyle(ts); const op = Number(tss.opacity);
  const fg = px(tss.color); const bg = px(getComputedStyle(document.body).backgroundColor); const eff = fg.map((v, i) => v * op + bg[i] * (1 - op));
  const [hi, lo] = [lum(eff), lum(bg)].sort((x, y) => y - x);
  const px1 = (v) => (/^[\d.]+px$/.test(v) ? Math.round(parseFloat(v) * 10) / 10 + 'px' : v);   // WebKit 给 13.200001px，按 0.1px 比
  return {stepType: [px1(ks.fontSize), px1(ks.lineHeight)].join('/'), stepH: +q.height.toFixed(1), dRight: +(b.right - q.right).toFixed(1), dTop: +(q.top - b.bottom).toFixed(1), stepOp: ks.opacity,
    tab: getComputedStyle(bub, '::after').backgroundImage, tsOp: op, tsContrast: +((hi + 0.05) / (lo + 0.05)).toFixed(2)};
}, STEP);
for (const night of [false, true]) {
  test(`Metre（真浏览器，${night ? '夜间' : '日间'}）：工作过程步骤键 11px / 26px 高、右沿 6px、悬停时挂在上面气泡下沿；原生时间戳悬停时 ≥ 4.5:1；反例：去掉规则就不行 (${engine})`, {timeout: 120_000}, async () => {
    const cards = await nativeCardCss(); const skin = inj('laolao-metre-skin.css'); const chat = (await nativeSkinRules()).filter(rule => rule.selector.includes('.chat-group-timestamp') && rule.selector.includes('data-laolao-mode')).map(ruleText).join('\n');
    assert.ok(skin.includes(STEP_NEW), '找不到工作过程步骤键的字号 / 右沿写法');
    assert.match(skin, STEP_TAB, '找不到工作过程步骤键悬停时的归属底片');
    assert.match(chat, TS_RULE, '找不到 Metre 下原生时间戳的对比度规则');
    const browser = await launch();
    try {
      const tab = await browser.newPage({viewport: {width: 820, height: 2600}});
      const open = async (mode, css) => {
        await tab.route('http://127.0.0.1:30119/**', (route) => route.fulfill({contentType: 'text/html; charset=utf-8', body: page(mode, night, WIDTHS[0]).replace('</head>', `${NATIVE_TS}</head>`)}));
        await tab.goto('http://127.0.0.1:30119/');
        // Real Control UI declares UTF-8 itself. WebKit can ignore the
        // route.fulfill charset and decode the bare fixture as windows-1252.
        assert.deepEqual(await tab.evaluate(() => [document.characterSet, document.querySelector('.pinkie-fork-action').textContent]), ['UTF-8', '从这里分出去']);
        for (const c of css) await tab.addStyleTag({content: c});
        await tab.unroute('http://127.0.0.1:30119/**');
        await tab.mouse.move(1, 1);
      };
      const hover = async (sel) => { const p = await tab.evaluate((s) => { const r = document.querySelector(`${s} .chat-text`).getBoundingClientRect(); return [r.left + 8, r.top + 8]; }, sel); await tab.mouse.move(p[0], p[1]); };
      const run = async (css) => {
        await open('metre', css);
        const rest = await stepAndTime(tab);
        await hover(STEP); const step = await stepAndTime(tab);
        await hover('.chat-bubble[data-message-id="msg:assistant:0:0"]'); const time = await stepAndTime(tab);
        return {rest, step, time};
      };
      const fixed = await run([cards, skin, chat]);
      assert.equal(fixed.rest.tab, 'none', '静止时步骤气泡下沿不该画东西');
      assert.equal(fixed.rest.tsOp, 0.7, '静止时时间戳不归这条规则管');
      assert.equal(fixed.step.stepOp, '1', '悬停步骤气泡时键要显示出来');
      assert.equal(fixed.step.stepType, '11px/13.2px', '步骤键的字号 / 行高要和页脚行键、时间一样');
      assert.equal(fixed.step.stepH, 26, '步骤键要和页脚行键一样 26px 高');
      assert.ok(Math.abs(fixed.step.dRight - 6) <= 0.5, `步骤键右沿要离气泡右沿 6px（和工作过程块、页脚键对齐），实际 ${fixed.step.dRight}`);
      assert.ok(Math.abs(fixed.step.dTop) <= 0.5, `步骤键要贴着气泡下沿挂下来，实际差 ${fixed.step.dTop}`);
      assert.equal((fixed.step.tab.match(/linear-gradient/g) || []).length, 5, `悬停时要画下沿细线、键两侧和下沿的边、键底下那一片：${fixed.step.tab}`);
      assert.equal(fixed.time.tsOp, 1, '悬停时时间戳要满不透明');
      assert.ok(fixed.time.tsContrast >= 4.5, `悬停时时间戳对页面底只有 ${fixed.time.tsContrast}:1`);
      // 反例：步骤键回到 ui2 的写法（只有 top: 100%）、去掉归属底片和时间戳规则，就是 12px、右沿差 2px、看不出归属、时间戳不到 4.5:1。
      const broken = await run([cards, skin.replace(STEP_NEW, 'z-index: 1; }').replace(STEP_TAB, ''), chat.replace(TS_RULE, '')]);
      assert.notEqual(broken.step.stepType, '11px/13.2px', '反例没抓到步骤键字号不对');
      assert.ok(Math.abs(broken.step.dRight - 6) > 0.5, `反例没抓到步骤键右沿不齐：${broken.step.dRight}`);
      assert.equal(broken.step.tab, 'none', '反例里不该有归属底片');
      assert.ok(broken.time.tsContrast < 4.5, `反例没抓到时间戳对比度不够：${broken.time.tsContrast}`);
      // 其他模式不变：唠嗑模式悬停时时间戳仍是原生的 .7。
      await open('laolao', [cards, skin, chat]);
      await hover('.chat-bubble[data-message-id="msg:assistant:0:0"]');
      assert.equal((await stepAndTime(tab)).tsOp, 0.7, '唠嗑模式下时间戳不该被 Metre 规则改掉');
    } finally { await browser.close(); }
  });
}
