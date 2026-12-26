// K8-4 N5：总谱「正在读取」和占位「—」的字，夜间 / 日间都要看得清：正文 ≥ 4.5:1，占位「—」≥ 3:1（WCAG AA）。
// 一份数据都没读到过时（正在读取、或读失败还没有数据），不再把整个面板叠灰；读到过数据后断线，才整体变灰。
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {bootNativeBoard} from './helpers/native-metre-board.mjs';

const file = (name) => fileURLToPath(new URL('../ui/injections/' + name, import.meta.url));
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'webkit';
const PORT = 30127;

let browser;
before(async () => { browser = await launchRealBrowser(engine,playwright()); });
after(async () => { await browser?.close(); });

// 页面里量：文字颜色按祖先透明度叠到背景上，再算对比度。
const measure = (tab, selector) => tab.evaluate((sel) => {
  // The compiled native panel uses color-mix(), serialized as color(srgb ...)
  // by Chromium. Convert its normalized channels to 0–255, keeping the same
  // alpha compositing and contrast thresholds as the legacy rgb() fixture.
  const parse = (c) => {
    const m = c.match(/[\d.]+/g).map(Number);
    const scale = c.startsWith('color(srgb ') ? 255 : 1;
    assertColorSyntax(c);
    return {r: m[0]*scale, g: m[1]*scale, b: m[2]*scale, a: m.length > 3 ? m[3] : 1};
  };
  const assertColorSyntax = c => { if (!/^(?:rgba?\(|color\(srgb )/.test(c)) throw Error('Unexpected computed color '+c); };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = ({r, g, b}) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const over = (fg, bg) => ({r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1});
  const el = document.querySelector(sel);
  if (!el) return null;
  const stack = [];
  for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0) stack.push(c); if (c.a === 1) break; }
  let bg = {r: 255, g: 255, b: 255, a: 1};
  for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg);
  let opacity = 1;
  for (let e = el; e; e = e.parentElement) opacity *= parseFloat(getComputedStyle(e).opacity);
  const fg = parse(getComputedStyle(el).color);
  const eff = over({...fg, a: fg.a * opacity}, bg);
  const [hi, lo] = [lum(eff), lum(bg)].sort((x, y) => y - x);
  return +((hi + 0.05) / (lo + 0.05)).toFixed(2);
}, selector);

async function assertOverviewContrast(tab) {
  const check = async (name, selector, min) => {
    const texts = await tab.locator(selector).allTextContents();
    assert.equal(texts.length, 1, `总览「${name}」应有且仅有一处`);
    assert.ok(texts[0].trim(), `总览「${name}」没有文字`);
    const ratio = await measure(tab, selector);
    assert.ok(ratio >= min, `总览「${name}」对比度 ${ratio} < ${min}`);
  };
  for (const id of ['state', 'elapsed', 'running', 'returned']) {
    const value = `[data-metre-stat="${id}"]`;
    await check(`${id} 小字`, `.pk-metre-board__stat:has(> ${value}) > .pk-metre-board__stat-label`, 4.5);
    if (id === 'running') {
      // 在奏 / 上限各自着色，量父元素会漏掉浅色的分母。
      assert.equal(await tab.locator(`${value} > b`).count(), 2, '在奏 / 上限应有两个值');
      await check('running', `${value} > b:first-of-type`, 3);
      await check('limit', `${value} > b:last-of-type`, 3);
    } else {
      await check(id, value, 3);
    }
  }
}

async function openBoard({night, request}) {
  const tab = await browser.newPage({viewport: {width: 1440, height: 900}, colorScheme: night ? 'dark' : 'light'});
  await tab.route(`http://127.0.0.1:${PORT}/**`, (route) => route.fulfill({contentType: 'text/html', body: `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''}><body style="margin:0">
<div class="shell" style="display:flex;height:100vh"><aside class="sidebar shell-nav" style="width:260px;flex:none"></aside>
<main style="flex:1;display:flex;flex-direction:column"><div class="chat-thread" style="flex:1"></div><div class="agent-chat__input" style="height:90px"></div></main></div></body></html>`}));
  await tab.goto(`http://127.0.0.1:${PORT}/chat?session=agent:metre:contrast`);
  await tab.evaluate((mode) => {
    window.__laolaoSidebar = {gwRequest: (method) => {
      if (mode === 'pending') return new Promise(() => {});                  // 一直没回：正在读取
      if (mode === 'malformed') return Promise.resolve({});                 // 旧视觉夹具的无效成功响应，原生必须 fail closed
      if (mode === 'reject') return Promise.reject(new Error('boom'));       // 读失败、从没有过数据
      if (mode === 'once' && method === 'pinkie.metre.board' && !window.__ok) { window.__ok = true; return Promise.resolve({ok: true, at: Date.now(), overview: {state: '在跑', running: 1, limit: 8}, plan: {items: [{text: 'a', status: 'done'}]}, sessions: [], pending: [], timeline: [], changes: [], runtime: {}, raw: []}); }
      return mode === 'once' ? Promise.reject(new Error('boom')) : Promise.resolve({ok: true, items: []});
    }};
  }, request);
  await bootNativeBoard(tab);
  for (const css of ['laolao-metre-skin.css']) await tab.addStyleTag({path: file(css)});
  await tab.evaluate(() => window.__pinkieMetreBoard.open());
  return tab;
}

for (const night of [true, false]) {
  const theme = night ? '夜间' : '日间';
  for (const [request, label] of [['pending', '正在读取'], ['reject', '读失败且还没有数据'], ['malformed', '无效成功响应仍按读失败']]) {
    test(`${theme}「${label}」：正文 ≥ 4.5:1，占位「—」≥ 3:1，面板没有叠灰（${engine}）`, {timeout: 30_000}, async () => {
      const tab = await openBoard({night, request});
      try {
        // 与内容就绪共用原 15 秒预算；不以配色、透明度或测量结果为等待条件。
        await tab.waitForFunction((mode) => {
          const board = document.querySelector('.pk-metre-board:not([hidden])');
          if (!board) return false;
          const ready = mode === 'pending'
            ? board.querySelector('[data-metre-stat="state"]')?.textContent === '正在读取'
            : board.classList.contains('is-stale') && board.querySelector('.pk-metre-board__notice')?.textContent.includes('没读到');
          return ready && !board.getAnimations().some((a) =>
            ['pk-metre-board-in', 'pk-metre-board-drop'].includes(a.animationName) && a.playState !== 'finished');
        }, request, {timeout: 15_000});
        const body = await measure(tab, '#pk-metre-board-plan .pk-mb-empty span');
        assert.ok(body >= 4.5, `卡片里的「正在读取…」对比度 ${body} < 4.5`);
        await assertOverviewContrast(tab);
        if(request==='malformed'){
          assert.equal(await tab.evaluate(()=>window.__pinkieMetreBoardData.stale),true);
          assert.ok(await tab.evaluate(()=>[...document.querySelectorAll('[data-metre-action]')].every(b=>b.disabled)));
        }
        assert.equal(await tab.evaluate(() => getComputedStyle(document.querySelector('.pk-metre-board__grid')).opacity), '1', '一份数据都没读到过，不叠灰');
      } finally { await tab.close(); }
    });
  }
}

test(`反例：读到过数据以后断线，面板照旧整体变灰（${engine}）`, {timeout: 30_000}, async () => {
  const tab = await openBoard({night: true, request: 'once'});
  try {
    await tab.waitForFunction(() => document.querySelector('[data-metre-stat="state"]')?.textContent === '在跑', null, {timeout: 15_000});
    await tab.evaluate(() => window.__pinkieMetreBoardData.refresh());
    await tab.waitForFunction(() => document.querySelector('.pk-metre-board.is-stale'), null, {timeout: 15_000});
    await tab.waitForTimeout(500);
    assert.equal(await tab.evaluate(() => getComputedStyle(document.querySelector('.pk-metre-board__grid')).opacity), '0.55');
    assert.equal(await tab.evaluate(() => getComputedStyle(document.querySelector('.pk-metre-board__stats')).opacity), '0.55');
  } finally { await tab.close(); }
});
