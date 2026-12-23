// 「以后」S 级 M3（ui2，11-25）：Metre 置顶消息。
// 原生有「N pinned」折叠条但没有置顶入口，存储按消息序号、在模块里缓存，外面写不进去；所以 Metre 自己按消息 id 存一份。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {bootControlUi} from './helpers/control-ui-native.mjs';
import {metrePage} from './helpers/metre-page.mjs';
import {fileURLToPath} from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const CSS = read('ui/injections/laolao-metre-chat.css');

// 没有可观察的 transitionend 落点时，等两帧（双 rAF）让当次点击/重画触发的同步、微任务刷完，
// 代替固定的小额死等；写法和 tests/metre-pr-real.test.mjs 的 settle() 一致。
const settle = (tab) => tab.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// 等 selector 对应节点连续两帧（rAF）都没有新的 mutation 记录，才算重绘画完；
// 写法参考 tests/session-board-idle-real.test.mjs 的 waitForPillQuiet，这里把目标节点换成参数。
async function waitForDomQuiet(tab, selector, timeoutMs = 5000) {
  const ok = await tab.evaluate(({sel, timeout}) => new Promise((resolve) => {
    const el = document.querySelector(sel);
    if (!el) return resolve(false);
    const started = Date.now();
    let dirty = true;
    const obs = new MutationObserver(() => { dirty = true; });
    obs.observe(el, {attributes: true, childList: true, characterData: true, subtree: true});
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
  }), {sel: selector, timeout: timeoutMs});
  if (!ok) throw new Error(`${selector} mutations never settled`);
}

// 滚动写 scrollTop 后不是瞬间定格，等目标元素的 scrollTop 连续两帧（rAF）不再变化，
// 代替原来「每 100ms 查一次、最多 30 次」的轮询写法。
async function waitForScrollSettled(tab, selector, timeoutMs = 3000) {
  await tab.waitForFunction((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const s = window.__pkScrollSettle || (window.__pkScrollSettle = {});
    const now = el.scrollTop;
    if (s.v === now) s.n = (s.n || 0) + 1; else { s.v = now; s.n = 0; }
    if (s.n >= 2) { delete window.__pkScrollSettle; return true; }
    return false;
  }, selector, {polling: 'raf', timeout: timeoutMs});
}

const pinsReady = () => !!window.Pinkie?.metre?.pins;
async function bootPins(tab) {
  await tab.evaluate(() => {
    // Pins belong to an existing conversation, after the first-run welcome view.
    sessionStorage.setItem('laolao:startup-home-seen', '1');
    localStorage.setItem('laolao:active-mode', document.documentElement.dataset.laolaoMode);
  });
  await bootControlUi(tab, pinsReady);
}

test('M3 消息 id 在分页、空白变化后保持稳定，同时间的不同内容分开', async t => {
  const tab = await metrePage(t, pinsReady);
  const [a, b, trimmed, other, user, direct, empty, blank, tool] = await tab.evaluate(() => {
    const {stableId} = window.Pinkie.metre.pins;
    return [
      stableId('msg:assistant:1764050000000:3', '好，我先改按钮颜色'),
      stableId('msg:assistant:1764050000000:17', '好，我先改按钮颜色'),
      stableId('msg:assistant:1764050000000:17', '  好，我先改按钮颜色 \n'),
      stableId('msg:assistant:1764050000000:4', '注册页用的是同一个'),
      stableId('msg:user:1764050000000:0', 'x'), stableId('msg:abc-123', 'whatever'),
      stableId(''), stableId('msg:'), stableId('tool:1'),
    ];
  });
  assert.match(a, /^assistant:1764050000000:[0-9a-z]+$/);
  assert.equal(b, a);
  assert.equal(trimmed, a);
  assert.notEqual(other, a);
  assert.match(user, /^user:1764050000000:/);
  assert.deepEqual([direct, empty, blank, tool], ['abc-123', '', '', '']);
});

test('M3 消息置顶由内核加载', () => {
  for (const file of ['laolao-head.fragment.html', 'regions.json']) {
    assert.doesNotMatch(read('ui/injections/' + file), /laolao-metre-pins\.js/);
  }
});

test('M3 样式只在 Metre：新规则都以 html[data-laolao-mode="metre"] 开头，不加 !important', () => {
  const block = CSS.slice(CSS.indexOf('/* M3 置顶消息'));
  assert.ok(block.length > 100, '找到 M3 段');
  assert.doesNotMatch(block, /!important/);
  const rules = block.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => /^[^\s@}]/.test(l) && !/^(from|to)\b/.test(l));
  assert.ok(rules.length >= 10, '数到了规则行');
  for (const line of rules) assert.match(line, /^html\[data-laolao-mode="metre"\]/, line);
});

test('M3 真浏览器：置顶 / 折叠条 / 展开列表 / 跳过去 / 取消置顶；分页后序号变了还对得上；安静时不反复重画；其他模式不出现', {timeout: 40_000}, async (t) => {
  const {playwright} = await import('../tools/study-desk/harness.mjs');
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  const group = (role, id, text) => `<div class="chat-group ${role}"><div class="chat-group-messages"><div class="chat-bubble" data-message-id="${id}"><div class="chat-text">${text}</div></div><div class="chat-group-footer"><div class="chat-group-footer__meta"><span class="chat-sender-name">${role}</span><time>10:00</time></div></div></div></div>`;
  // 两条助手消息时间戳相同（假网关种子记录就是这样）：只置顶最后一条，第一条不能跟着变「已置顶」。
  const thread = (offset) => group('user', `msg:user:1000:${offset}`, '把登录页的按钮改成蓝色') + group('assistant', `msg:assistant:2000:${offset + 1}`, '好，我先改按钮颜色')
    + group('assistant', `msg:assistant:2000:${offset + 2}`, '注册页用的是同一个');
  const page = (mode) => `<!doctype html><html data-theme-mode="light" data-laolao-mode="${mode}"><head><meta charset="utf-8"><style>html{--metre-cobalt:#2f4bb0;--metre-chat-small:#6f6c65} .chat-group-footer__meta{display:flex;align-items:center;gap:8px;min-width:0} .chat-group-footer__meta time{min-width:96px;opacity:0} .chat-group:hover .chat-group-footer__meta time{opacity:1}</style><style>${CSS}</style></head><body><div class="chat-main"><div class="chat-workbench"><div class="chat-thread" style="height:300px;overflow:auto">${thread(0)}</div></div></div></body></html>`;
  const KEY = 'pinkie.metre.pins:agent:metre:p1';
  try {
    const tab = await browser.newPage();
    let mode = 'metre';
    await tab.route('http://127.0.0.1:30119/**', (route) => route.fulfill({contentType: 'text/html; charset=utf-8', body: page(mode)}));
    await tab.goto('http://127.0.0.1:30119/chat?session=agent%3Ametre%3Ap1');
    await tab.evaluate(() => localStorage.clear());
    await bootPins(tab);
    const pin = tab.locator('.chat-group.assistant .pk-metre-pin').last();
    const firstPin = tab.locator('.chat-group.assistant .pk-metre-pin').first();
    await pin.waitFor({state: 'attached', timeout: 5000});
    assert.equal(await tab.locator('.pk-metre-pin').count(), 3, '每组消息页脚行一个');
    assert.equal(await tab.locator('.pk-metre-pins').count(), 0, '没置顶时没有折叠条');
    await tab.locator('.chat-group.assistant').last().hover();
    await pin.click();
    await tab.locator('.pk-metre-pins').waitFor({timeout: 5000});
    assert.equal(await pin.textContent(), '已置顶');
    assert.equal(await pin.getAttribute('aria-pressed'), 'true');
    // 协调者 03:27：已置顶的不悬停时贴页脚左缘（原生时间 opacity 0 但照占位），悬停时也不跳。
    const edge = () => tab.evaluate(() => { const b = [...document.querySelectorAll('.pk-metre-pin')].find((x) => x.getAttribute('aria-pressed') === 'true'); const r = document.createRange(); r.selectNodeContents(b); return {text: Math.round(r.getBoundingClientRect().left), row: Math.round(b.parentElement.getBoundingClientRect().left)}; });
    await tab.mouse.move(1, 1);
    const rest = await edge();
    await tab.locator('.chat-group.assistant').last().hover();
    const hover = await edge();
    t.diagnostic('已置顶左缘 ' + JSON.stringify({rest, hover}));
    assert.ok(Math.abs(rest.text - rest.row) <= 1, `不悬停时「已置顶」字贴页脚左缘（字 ${rest.text}，行 ${rest.row}）`);
    assert.equal(hover.text, rest.text, '悬停时不跳');
    // assist 03:17 预审：悬停这组时「已置顶」不能退成灰色「置顶」（截图里那张是置顶之前拍的）。
    await pin.evaluate(async button => {
      await Promise.all(button.getAnimations().filter(animation => animation.transitionProperty === 'color')
        .map(animation => animation.finished.catch(() => {})));
    });
    const look = await tab.evaluate(() => { const b = [...document.querySelectorAll('.pk-metre-pin')].find((x) => x.getAttribute('aria-pressed') === 'true'); return {text: b.textContent, color: getComputedStyle(b).color, cobalt: (() => { const i = document.createElement('i'); i.style.color = 'var(--metre-cobalt)'; b.parentElement.append(i); const c = getComputedStyle(i).color; i.remove(); return c; })()}; });
    assert.equal(look.text, '已置顶', '悬停这组时文字不变');
    assert.equal(look.cobalt, 'rgb(47, 75, 176)', '前提：钴蓝变量在页面里有值');
    assert.equal(look.color, look.cobalt, '悬停这组时还是钴蓝，不退成时间戳灰');
    assert.equal(await firstPin.textContent(), '置顶', '同一时间戳的另一条不跟着变');
    assert.equal(await tab.locator('.pk-metre-pins__toggle').textContent(), '已置顶 1 条');
    // 折叠条是对话流的第一个子元素，在流里占位：第一条消息在它下面，不被盖住
    const place = await tab.evaluate(() => { const bar = document.querySelector('.pk-metre-pins'), first = document.querySelector('.chat-thread .chat-group'); const a = bar.getBoundingClientRect(), b = first.getBoundingClientRect(); return {first: bar.parentElement.classList.contains('chat-thread') && bar.parentElement.firstElementChild === bar, gap: Math.round(b.top - a.bottom), position: getComputedStyle(bar).position}; });
    assert.equal(place.first, true, '在 .chat-thread 最前面');
    assert.ok(place.gap >= 0, `第一条消息不被盖住（间距 ${place.gap}px）`);
    assert.equal(place.position, 'static', '普通排在流里，不浮在消息上（look.py：sticky 贴顶读起来像压住了消息）');
    const stored = await tab.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
    assert.equal(stored.length, 1);
    assert.match(stored[0].id, /^assistant:2000:[0-9a-z]+$/);
    assert.deepEqual([stored[0].role, stored[0].text], ['assistant', '注册页用的是同一个']);
    assert.equal(await tab.evaluate(() => localStorage.getItem('openclaw:pinned:agent:metre:p1')), null, '不写原生存储');
    // 展开、看到摘要、点一条跳过去
    await tab.locator('.pk-metre-pins__toggle').click();
    assert.equal(await tab.locator('.pk-metre-pins__toggle').getAttribute('aria-expanded'), 'true');
    assert.equal(await tab.locator('.pk-metre-pins__text').textContent(), '注册页用的是同一个');
    assert.equal(await tab.locator('.pk-metre-pins__role').textContent(), 'Metre');
    await tab.locator('.pk-metre-pins__go').click();
    assert.equal(await tab.locator('.chat-group.assistant.pk-metre-pin-flash').count(), 1, '跳过去的那组亮一下');
    assert.equal(await tab.evaluate(() => [...document.querySelectorAll('.chat-group.assistant')].findIndex((g) => g.classList.contains('pk-metre-pin-flash'))), 1, '亮的是置顶的那条（第二条助手消息）');
    // 分页重画：序号变了（0/1/2 → 5/6/7），只有同一条还是「已置顶」；折叠条重新回到对话流最前面
    await tab.evaluate((html) => { document.querySelector('.chat-thread').innerHTML = html; }, thread(5));
    await tab.waitForFunction(() => [...document.querySelectorAll('.chat-group.assistant .pk-metre-pin')].map((b) => b.textContent).join('|') === '置顶|已置顶', null, {timeout: 5000});
    await tab.waitForFunction(() => document.querySelector('.chat-thread').firstElementChild?.classList.contains('pk-metre-pins'), null, {timeout: 5000});
    assert.equal(await tab.locator('.chat-group.user .pk-metre-pin').textContent(), '置顶');
    // 安静时不反复重画自己（domWatch 也看属性变化，原样再写一遍也算变化）：
    // 先等分页重画稳定（.chat-thread 连续两帧无 mutation），再量一个真实的 600ms 静默窗口——
    // 这 600ms 是断言「0 次改动」本身的测量窗口，不是抖动来源，写法参考 session-board-idle-real.test.mjs 的 countIdleMutations。
    await waitForDomQuiet(tab, '.chat-thread');
    await waitForDomQuiet(tab, 'body');
    assert.equal(await tab.evaluate(() => [...document.querySelectorAll('.pk-metre-pin, .pk-metre-pins')].every(node => document.querySelector('.chat-thread').contains(node))), true, '所有置顶按钮和折叠条都在静默测量范围');
    const pkMutations = await tab.evaluate((wait) => new Promise((resolve) => {
      let count = 0;
      const obs = new MutationObserver((records) => { count += records.length; });
      // The original standalone pin fixture measured its own chat DOM. The full
      // native registry now also paints an unrelated Web GPT status panel.
      obs.observe(document.querySelector('.chat-thread'), {subtree: true, childList: true, attributes: true, characterData: true});
      setTimeout(() => { obs.disconnect(); resolve(count); }, wait);
    }), 600);
    assert.equal(pkMutations, 0, '安静时 0 次改动');
    // 列表里取消
    await tab.locator('.pk-metre-pins__x').click();
    await tab.waitForFunction(() => !document.querySelector('.pk-metre-pins'), null, {timeout: 5000});
    assert.equal(await tab.evaluate((k) => localStorage.getItem(k), KEY), null);
    assert.equal(await pin.textContent(), '置顶');
    // 其他模式：存了置顶也不出现
    await tab.evaluate((k) => localStorage.setItem(k, JSON.stringify([{id: 'assistant:2000', role: 'assistant', text: 'x', at: 1}])), KEY);
    mode = 'classic';
    await tab.evaluate(k => localStorage.setItem(k.replace('agent:metre:', 'agent:main:'), localStorage.getItem(k)), KEY);
    await tab.goto('http://127.0.0.1:30119/chat?session=agent%3Amain%3Ap1');
    await bootPins(tab);
    await settle(tab);
    assert.equal(await tab.locator('.pk-metre-pin, .pk-metre-pins').count(), 0, '经典模式里什么都不加');
  } finally { await browser.close(); }
});

// uireview 11-25 10:04Z 打回 #102：「取消置顶」只靠边框圈出来（底透明），原来 --metre-line-strong 对折叠条底日 1.54 / 夜 1.34。
// 真浏览器里装上皮肤和对话样式，日夜各量一次计算样式：边框色对它背后实际的底色 ≥ 3:1，悬停底上也 ≥ 3:1；
// 反例：把边框换回 --metre-line-strong，同一把尺子量出来要 < 3（尺子本身没坏）。顺带量三种键 Tab 到时的焦点环。
test('M3 真浏览器：「取消置顶」边框日夜对实际底色 ≥ 3:1（换回 --metre-line-strong 要低于 3）；三种键 Tab 焦点有环', {timeout: 40_000}, async (t) => {
  const {playwright} = await import('../tools/study-desk/harness.mjs');
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  const SKIN = read('ui/injections/laolao-metre-skin.css');
  const bar = '<section class="pk-metre-pins"><button type="button" class="pk-metre-pins__toggle" aria-expanded="true">已置顶 1 条</button>'
    + '<ul class="pk-metre-pins__list"><li class="pk-metre-pins__item"><button type="button" class="pk-metre-pins__go"><span class="pk-metre-pins__role">Metre</span><span class="pk-metre-pins__text">注册页用的是同一个</span></button>'
    + '<button type="button" class="pk-metre-pins__x">取消置顶</button></li></ul></section>';
  const footer = '<div class="chat-group assistant"><div class="chat-group-footer"><div class="chat-group-footer__meta"><span class="chat-sender-name">Metre</span>'
    + '<button type="button" class="pk-metre-pin" aria-pressed="true">已置顶</button></div></div></div>';
  const page = `<!doctype html><html data-theme-mode="light" data-laolao-mode="metre"><head><meta charset="utf-8"><style>${SKIN}</style><style>${CSS}</style></head><body><div class="chat-thread">${bar}${footer}</div></body></html>`;
  // 浏览器里量：边框色和往上第一个不透明的底色都按计算样式取（color-mix 的计算值可能是 color(srgb …)），算 WCAG 对比度。
  const measure = () => {
    const rgb = (s) => {
      let m = s.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/);
      if (m) return {c: [+m[1], +m[2], +m[3]], a: m[4] == null ? 1 : +m[4]};
      m = s.match(/^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)$/);
      if (m) return {c: [m[1], m[2], m[3]].map((v) => +v * 255), a: m[4] == null ? 1 : +m[4]};
      throw new Error('unparsed colour ' + s);
    };
    const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const x = document.querySelector('.pk-metre-pins__x');
    let host = x.parentElement, bg;
    while (host) { const b = rgb(getComputedStyle(host).backgroundColor); if (b.a === 1) { bg = b.c; break; } host = host.parentElement; }
    // 悬停时键底是 --metre-hover：拿一个探针元素把这个变量解析成颜色
    const probe = document.createElement('i'); probe.style.color = 'var(--metre-hover)'; x.parentElement.append(probe);
    const hover = rgb(getComputedStyle(probe).color); probe.remove();
    const cs = getComputedStyle(x), edge = rgb(cs.borderTopColor);
    return {edge: edge.c.map(Math.round), style: cs.borderTopStyle, width: cs.borderTopWidth, height: x.getBoundingClientRect().height, onBar: +ratio(edge.c, bg).toFixed(2), onHover: +ratio(edge.c, hover.c).toFixed(2)};
  };
  try {
    const tab = await browser.newPage();
    await tab.route('http://127.0.0.1:30121/**', (route) => route.fulfill({contentType: 'text/html; charset=utf-8', body: page}));
    await tab.goto('http://127.0.0.1:30121/chat');
    for (const night of [false, true]) {
      await tab.evaluate((n) => { const h = document.documentElement; h.setAttribute('data-theme-mode', n ? 'dark' : 'light'); if (n) h.setAttribute('data-pinkie-night', ''); else h.removeAttribute('data-pinkie-night'); document.getElementById('pk-revert')?.remove(); }, night);
      const theme = night ? '夜' : '日';
      const now = await tab.evaluate(measure);
      t.diagnostic(`${theme} 取消置顶 ${JSON.stringify(now)}`);
      assert.equal(now.style, 'solid'); assert.equal(now.width, '1px');
      assert.ok(now.onBar >= 3, `${theme}间边框对折叠条底 ${now.onBar}:1，要 ≥ 3:1`);
      assert.ok(now.onHover >= 3, `${theme}间边框对悬停底 ${now.onHover}:1，要 ≥ 3:1`);
      assert.ok(now.height >= 24, `点击区高 ${now.height}px，要 ≥ 24`);
      // 反例：换回皮肤原来的 --metre-line-strong，同一把尺子必须量出 < 3
      await tab.evaluate(() => { const s = document.createElement('style'); s.id = 'pk-revert'; s.textContent = 'html[data-laolao-mode="metre"] .pk-metre-pins .pk-metre-pins__x { border-color: var(--metre-line-strong); }'; document.head.append(s); });
      const old = await tab.evaluate(measure);
      assert.ok(old.onBar < 3, `${theme}间反例（--metre-line-strong）应低于 3:1，量到 ${old.onBar}:1`);
    }
    // 焦点：Tab 到三种键，看计算出来的 outline（Metre 规则没去掉浏览器默认焦点环）
    await tab.evaluate(() => document.getElementById('pk-revert')?.remove());
    await tab.locator('.pk-metre-pin').evaluate((b) => { b.closest('.chat-group').parentElement.prepend(b.closest('.chat-group')); });
    await tab.evaluate(() => document.activeElement?.blur());
    // macOS 的 WebKit（Safari）默认 Tab 只走表单控件，要 Option+Tab 才跳按钮（mac3 报 :219 只在 Mac 红；assist 07:54）。
    const tabKey = engine === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    const rings = {};
    for (let i = 0; i < 4; i++) {
      await tab.keyboard.press(tabKey);
      const f = await tab.evaluate(() => { const e = document.activeElement, s = getComputedStyle(e); return {cls: e.className, text: e.textContent, style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor}; });
      rings[f.cls] = f;
    }
    t.diagnostic('焦点环 ' + JSON.stringify(Object.values(rings)));
    for (const cls of ['pk-metre-pin', 'pk-metre-pins__toggle', 'pk-metre-pins__x']) {
      assert.ok(rings[cls], `Tab 能到 ${cls}`);
      assert.notEqual(rings[cls].style, 'none', `${cls} 键盘焦点有 outline`);
      assert.notEqual(rings[cls].width, '0px', `${cls} 焦点环有宽度`);
    }
  } finally { await browser.close(); }
});

// mac2 任务 32（14:12Z，#102@6b389e4b）挡合并的两条：
// 1. 用户消息悬停时，皮肤把「复制 / 编辑」行（.pinkie-msg-row--user）绝对定位在气泡右下，正好盖住页脚行末尾的「置顶」，鼠标点不到；
// 2. 列表里点一条跳不到：smooth scrollIntoView 滚到一半，laolao-perf.js 的 IntersectionObserver 回调 restoreNow 把 scrollTop 写回锚点。
// 这里装上真皮肤、消息操作样式和 laolao-perf.js：鼠标（不 force）点用户消息的「置顶」；跳转后那条在对话视口里。
test('M3 真浏览器（mac2 任务 32）：用户消息的「置顶」不被复制 / 编辑行盖住；装着 laolao-perf.js 时列表跳转落在视口里', {timeout: 60_000}, async (t) => {
  const {playwright} = await import('../tools/study-desk/harness.mjs');
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  const SKIN = read('ui/injections/laolao-metre-skin.css'), ACTIONS = read('ui/injections/laolao-message-actions.css');
  const DOMWATCH = read('ui/injections/laolao-dom-watch.js'), PERF = read('ui/injections/laolao-perf.js');
  const filler = '这一段只是占位，让对话够长、要滚很远才到目标。'.repeat(6);
  const userRow = '<div class="pinkie-msg-row pinkie-msg-row--user"><button type="button" class="pinkie-msg-btn" style="width:26px;height:26px">复</button><button type="button" class="pinkie-msg-btn" style="width:26px;height:26px">编</button></div>';
  const group = (role, i, text) => `<div class="chat-group ${role}"><div class="chat-group-messages"><div class="chat-bubble" data-message-id="msg:${role}:${1000 + i}:${i}"><div class="chat-text">${text}</div>${role === 'user' ? userRow : ''}</div>`
    + `<div class="chat-group-footer"><div class="chat-group-footer__meta"><span class="chat-sender-name">${role === 'user' ? '你' : 'Metre'}</span><time>2026年11月25日 0:10</time></div></div></div></div>`;
  let body = '';
  for (let i = 0; i < 40; i++) body += group(i % 2 ? 'assistant' : 'user', i, i === 37 ? '注册页用的是同一个' : `第 ${i} 条。${filler}`);
  // 原生的几条布局：用户消息整组靠右、页脚行 flex。
  const native = '.chat-group-messages{display:flex;flex-direction:column}.chat-group.user .chat-group-messages{align-items:flex-end}'
    + '.chat-bubble{max-width:560px}.chat-group-footer{display:flex}.chat-group-footer__meta{display:flex;align-items:center;gap:8px}.chat-group{margin:0 0 24px}';
  const page = `<!doctype html><html data-theme-mode="light" data-laolao-mode="metre"><head><meta charset="utf-8"><style>${native}</style><style>${SKIN}</style><style>${ACTIONS}</style><style>${CSS}</style></head>`
    + `<body style="margin:0"><div class="chat-main" style="height:700px"><div class="chat-thread" style="height:600px;overflow-y:auto;width:900px"><div class="chat-thread-inner">${body}</div></div></div></body></html>`;
  const KEY = 'pinkie.metre.pins:agent:metre:p2';
  try {
    const tab = await browser.newPage({viewport: {width: 1000, height: 700}});
    await tab.route('http://127.0.0.1:30123/**', (route) => route.fulfill({contentType: 'text/html; charset=utf-8', body: page}));
    await tab.goto('http://127.0.0.1:30123/chat?session=agent%3Ametre%3Ap2');
    await tab.evaluate(() => localStorage.clear());
    await tab.addScriptTag({content: DOMWATCH});
    await tab.addScriptTag({content: PERF});
    await bootPins(tab);
    await tab.locator('.pk-metre-pin').first().waitFor({state: 'attached', timeout: 5000});
    assert.equal(await tab.evaluate(() => window.__laolaoPerf), true, '前提：laolao-perf.js 装上了');

    // 1. 用户消息：悬停后「置顶」中心点上最上面的元素是它自己，鼠标点得到（不 force）。
    const user = tab.locator('.chat-group.user').first();
    await user.hover();
    const hit = await user.evaluate((g) => { const b = g.querySelector('.pk-metre-pin'), r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return {own: b.contains(top), top: top?.className || top?.tagName, pin: [r.left, r.top, r.width, r.height].map(Math.round), row: [...g.querySelector('.pinkie-msg-row').getBoundingClientRect().toJSON ? Object.values(g.querySelector('.pinkie-msg-row').getBoundingClientRect().toJSON()).slice(0, 4) : []].map(Math.round)}; });
    t.diagnostic('用户消息置顶键 ' + JSON.stringify(hit));
    assert.ok(hit.own, `用户消息「置顶」中心点被 ${hit.top} 盖住`);
    await user.locator('.pk-metre-pin').click({timeout: 3000});
    assert.equal(await user.locator('.pk-metre-pin').getAttribute('aria-pressed'), 'true', '鼠标点到了用户消息的「置顶」');
    await user.locator('.pk-metre-pin').click({timeout: 3000});
    assert.equal(await user.locator('.pk-metre-pin').getAttribute('aria-pressed'), 'false');

    // 2. 置顶最后面那条，回到顶上，从列表跳过去：等滚动停下，目标在 .chat-thread 视口里。
    const far = tab.locator('.chat-group.assistant', {hasText: '注册页用的是同一个'});
    await far.scrollIntoViewIfNeeded();
    await far.hover();
    await far.locator('.pk-metre-pin').click();
    await tab.evaluate(() => { document.querySelector('.chat-thread').scrollTop = 0; });
    await waitForScrollSettled(tab, '.chat-thread');
    await tab.locator('.pk-metre-pins__toggle').click();
    await tab.locator('.pk-metre-pins__go').click();
    await waitForScrollSettled(tab, '.chat-thread');
    const seen = await far.evaluate((g) => { const v = g.closest('.chat-thread').getBoundingClientRect(), r = g.getBoundingClientRect(); return {top: Math.round(r.top - v.top), bottom: Math.round(r.bottom - v.top), view: Math.round(v.height), scroll: Math.round(g.closest('.chat-thread').scrollTop)}; });
    t.diagnostic('跳转后 ' + JSON.stringify(seen));
    assert.ok(seen.scroll > 0, `滚动了（scrollTop ${seen.scroll}）`);
    assert.ok(seen.top >= 0 && seen.top < seen.view, `跳过去的那条在视口里（相对视口 top ${seen.top}，视口高 ${seen.view}）`);
    assert.equal(await tab.evaluate((k) => JSON.parse(localStorage.getItem(k)).length, KEY), 1);
  } finally { await browser.close(); }
});

// mac1 任务 63（03:49Z，#102@c9389a20）：键盘按折叠键 / 列表里的「取消置顶」后焦点掉到 body，紧接着再按 Space 不起作用。
// 原因是 paintBar 一变就整条重建，按下的旧键被移除。这里只用键盘：Enter / Space 切折叠、Enter 取消两条，每一步焦点都要留在条里
// （取消一条后到下一条的「取消置顶」；最后一条取消、条没了时回到那条消息自己的「置顶」键），不能是 body。
test('M3 真浏览器（mac1 任务 63）：键盘按折叠键 / 取消置顶后焦点不掉到 body，再按 Space 还能切换', {timeout: 40_000}, async (t) => {
  const {playwright} = await import('../tools/study-desk/harness.mjs');
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  const group = (id, text) => `<div class="chat-group assistant"><div class="chat-group-messages"><div class="chat-bubble" data-message-id="msg:${id}"><div class="chat-text">${text}</div></div>`
    + `<div class="chat-group-footer"><div class="chat-group-footer__meta"><span class="chat-sender-name">Metre</span></div></div></div></div>`;
  const page = `<!doctype html><html data-theme-mode="light" data-laolao-mode="metre"><head><meta charset="utf-8"><style>${CSS}</style></head><body><textarea></textarea>`
    + `<div class="chat-thread">${group('a1', '第一条')}${group('a2', '第二条')}</div></body></html>`;
  const KEY = 'pinkie.metre.pins:agent:metre:p3';
  try {
    const tab = await browser.newPage();
    await tab.route('http://127.0.0.1:30125/**', (route) => route.fulfill({contentType: 'text/html; charset=utf-8', body: page}));
    await tab.goto('http://127.0.0.1:30125/chat?session=agent%3Ametre%3Ap3');
    await tab.evaluate((k) => { localStorage.clear(); localStorage.setItem(k, JSON.stringify([{id: 'a1', role: 'assistant', text: '第一条', at: 1}, {id: 'a2', role: 'assistant', text: '第二条', at: 2}])); }, KEY);
    await bootPins(tab);
    await tab.locator('.pk-metre-pins__toggle').waitFor({timeout: 5000});
    const focus = () => tab.evaluate(() => { const e = document.activeElement; return {tag: e.tagName, cls: e.className, text: e.textContent, inBar: Boolean(e.closest('.pk-metre-pins')), group: e.closest('.chat-group')?.querySelector('.chat-text')?.textContent || ''}; });
    const expanded = () => tab.locator('.pk-metre-pins__toggle').getAttribute('aria-expanded');
    await tab.locator('.pk-metre-pins__toggle').focus();
    for (const [key, want] of [['Enter', 'true'], ['Space', 'false'], ['Space', 'true']]) {
      await tab.keyboard.press(key);
      assert.equal(await expanded(), want, `${key} 后 aria-expanded=${want}（上一步焦点没丢才按得动）`);
      const f = await focus();
      assert.equal(f.cls, 'pk-metre-pins__toggle', `${key} 后焦点还在折叠键上，不是 ${f.tag}.${f.cls}`);
    }
    // 列表里取消第一条：焦点到剩下那条的「取消置顶」
    await tab.locator('.pk-metre-pins__x').first().focus();
    await tab.keyboard.press('Enter');
    await tab.waitForFunction(() => document.querySelectorAll('.pk-metre-pins__x').length === 1, null, {timeout: 5000});
    let f = await focus();
    t.diagnostic('取消一条后焦点 ' + JSON.stringify(f));
    assert.ok(f.inBar && f.cls === 'pk-metre-pins__x', `取消一条后焦点在剩下那条的「取消置顶」上，不是 ${f.tag}.${f.cls}`);
    // 取消最后一条：条没了，焦点回到那条消息的「置顶」键
    await tab.keyboard.press('Enter');
    await tab.waitForFunction(() => !document.querySelector('.pk-metre-pins'), null, {timeout: 5000});
    f = await focus();
    t.diagnostic('取消最后一条后焦点 ' + JSON.stringify(f));
    assert.equal(f.cls, 'pk-metre-pin', `条没了以后焦点回到消息的「置顶」键，不是 ${f.tag}.${f.cls}`);
    assert.equal(f.group, '第二条', '是刚取消的那条消息');
    assert.equal(f.text, '置顶');
    assert.equal(await tab.evaluate((k) => localStorage.getItem(k), KEY), null);
  } finally { await browser.close(); }
});
