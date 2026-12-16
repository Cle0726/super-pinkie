// K8-4：总谱不再用版式示例（SAMPLE）充数——没会话时显示真的空状态，数据没到时显示「正在读取」；
// 「此刻」只说一个状态词，不重复「等你」卡标题上已经出的那个数字（METRE-BOARD-SPEC.md 第一节 ①、第四节）。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const file = (name) => fileURLToPath(new URL('../ui/injections/' + name, import.meta.url));
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'webkit';
const PORT = 30124;

async function newTab(browser) {
  const tab = await browser.newPage({viewport: {width: 1440, height: 900}});
  await tab.route(`http://127.0.0.1:${PORT}/**`, (route) => route.fulfill({contentType: 'text/html', body: `<!doctype html><html data-laolao-mode="metre"><body style="margin:0">
<div class="shell" style="display:flex;height:100vh"><aside class="sidebar shell-nav" style="width:260px;flex:none"></aside>
<main style="flex:1;display:flex;flex-direction:column"><div class="chat-thread" style="flex:1"></div><div class="agent-chat__input" style="height:90px"></div></main></div></body></html>`}));
  await tab.goto(`http://127.0.0.1:${PORT}/chat`);
  for (const css of ['laolao-metre-board.css', 'laolao-metre-skin.css']) await tab.addStyleTag({path: file(css)});
  return tab;
}
const loadScripts = (tab) => Promise.all(['laolao-metre-board.js', 'laolao-metre-board-data.js'].map((js) => tab.addScriptTag({path: file(js)})));
// 骨架和整页文案里旧版式示例留下的痕迹：示例标签、「待接入」说明、SAMPLE 专用类名。
const sampleTraces = () => document.body.innerHTML.match(/示例\s*·\s*待接入|版式示例|pk-metre-board__sample/g) || [];

// 清单独立于骨架的 slots，防止漏掉整张卡时测试也跟着少验一项。
// 这里只加载总谱脚本，不加载单独负责「全部会话」的脚本，所以 all 始终是骨架占位。
const cardSlots = ['plan', 'sessions', 'pending', 'timeline', 'changes', 'runtime', 'memory', 'raw', 'all'];
async function assertStaticCards(tab, phase) {
  const cards = await tab.evaluate(() => Array.from(document.querySelectorAll('#pk-metre-board .pk-metre-board__card'), (card) => ({
    id: card.id,
    slot: card.dataset.metreSlot,
    state: card.dataset.metreState,
    bodies: Array.from(card.querySelectorAll(':scope > .pk-metre-board__body'), (body) => body.textContent.trim()),
  })));
  assert.deepEqual(cards.map((card) => card.slot).sort(), [...cardSlots].sort(), '九张卡各出现一次');
  for (const {id, slot, state, bodies} of cards) {
    const placeholder = phase === 'skeleton' || slot === 'all';
    const text = phase === 'empty' && slot !== 'all'
      ? (slot === 'memory' ? '先打开 Metre 会话' : '先在首页发一句话')
      : '正在读取…';
    assert.equal(id, `pk-metre-board-${slot}`, `${phase} / ${slot}：卡片 ID 与槽位不符`);
    assert.equal(state, placeholder ? 'placeholder' : 'live', `${phase} / ${slot}：卡片来源不对`);
    assert.deepEqual(bodies, [text], `${phase} / ${slot}：应只有一份正文，且只显示「${text}」`);
  }
}

test(`只加载总谱骨架时：九张卡都只显示「正在读取」（${engine}）`, {timeout: 30_000}, async () => {
  const browser = await playwright()[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: 'chrome'} : {})});
  try {
    const tab = await newTab(browser);
    await tab.addScriptTag({path: file('laolao-metre-board.js')});
    await tab.evaluate(() => window.__pinkieMetreBoard.open());
    assert.deepEqual(await tab.evaluate(sampleTraces), [], '骨架不该再有版式示例的痕迹');
    await assertStaticCards(tab, 'skeleton');
  } finally { await browser.close(); }
});

test(`没有会话时：显示真的空状态，不是版式示例（${engine}）`, {timeout: 30_000}, async () => {
  const browser = await playwright()[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: 'chrome'} : {})});
  try {
    const tab = await newTab(browser);
    await tab.evaluate(() => {
      window.__laolaoSidebar = {gwRequest: async () => ({ok: true, items: []})};
    });
    await loadScripts(tab);
    await tab.evaluate(() => window.__pinkieMetreBoard.open());
    await tab.waitForFunction(() => document.querySelector('[data-metre-stat="state"]')?.textContent === '还没起拍');
    assert.deepEqual(await tab.evaluate(sampleTraces), [], '页面上不该再有版式示例的痕迹');
    await assertStaticCards(tab, 'empty');
  } finally { await browser.close(); }
});

test(`数据还没读到时：显示「正在读取」，不是版式示例（${engine}）`, {timeout: 30_000}, async () => {
  const browser = await playwright()[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: 'chrome'} : {})});
  try {
    const tab = await newTab(browser);
    await tab.evaluate(() => {
      // gwRequest 挂起不回：模拟「数据层已接上、但这次请求还没回来」的瞬间。
      window.__laolaoSidebar = {gwRequest: () => new Promise(() => {})};
    });
    await tab.goto(`http://127.0.0.1:${PORT}/chat?session=agent:metre:x`);
    for (const css of ['laolao-metre-board.css', 'laolao-metre-skin.css']) await tab.addStyleTag({path: file(css)});
    await tab.evaluate(() => {
      window.__laolaoSidebar = {gwRequest: () => new Promise(() => {})};
    });
    await loadScripts(tab);
    await tab.evaluate(() => window.__pinkieMetreBoard.open());
    await tab.waitForFunction(() => document.querySelector('[data-metre-stat="state"]')?.textContent === '正在读取');
    assert.deepEqual(await tab.evaluate(sampleTraces), [], '页面上不该再有版式示例的痕迹');
    await assertStaticCards(tab, 'loading');
  } finally { await browser.close(); }
});

test(`「此刻」不重复「等你」卡标题上的数字（${engine}）`, {timeout: 30_000}, async () => {
  const browser = await playwright()[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: 'chrome'} : {})});
  try {
    const tab = await newTab(browser);
    await tab.goto(`http://127.0.0.1:${PORT}/chat?session=agent:metre:x`);
    for (const css of ['laolao-metre-board.css', 'laolao-metre-skin.css']) await tab.addStyleTag({path: file(css)});
    await tab.evaluate(() => {
      window.__laolaoSidebar = {gwRequest: async (method) => {
        if (method === 'pinkie.metre.memory') return {ok: true, items: []};
        return {ok: true, at: Date.now(), overview: {state: '等你（3）', running: 0, limit: 8, returned: 0, failed: 0},
          plan: {items: []}, sessions: [], pending: [{id: 'p1', title: 'Metre', kind: 'ask_user', text: 'x', askedAt: Date.now()},
            {id: 'p2', title: 'Metre', kind: 'ask_user', text: 'y', askedAt: Date.now()}, {id: 'p3', title: 'Metre', kind: 'confirm', text: 'z', askedAt: Date.now()}],
          changes: [], runtime: {}, raw: [], timeline: []};
      }};
    });
    await loadScripts(tab);
    await tab.evaluate(() => window.__pinkieMetreBoard.open());
    await tab.waitForFunction(() => document.getElementById('pk-metre-board-pending')?.dataset.metreState === 'live' && document.querySelector('[data-metre-stat=state]')?.textContent === '\u7b49\u4f60');
    const stateText = await tab.evaluate(() => document.querySelector('[data-metre-stat="state"]').textContent);
    assert.equal(stateText, '等你', '此刻只说状态词，数字留给等你卡');
    const badgeText = await tab.evaluate(() => document.querySelector('#pk-metre-board-pending .pk-mb-count')?.textContent);
    assert.equal(badgeText, '3', '数字只在等你卡标题上出现一次');
  } finally { await browser.close(); }
});
