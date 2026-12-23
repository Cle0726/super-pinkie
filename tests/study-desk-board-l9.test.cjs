const test = require('node:test');
const assert = require('node:assert/strict');
const {mount, warnings, RAW_JS_ERROR, getPage} = require('./helpers/native-study-desk.cjs');
const FULL = {
  range: '7d', learning: {total: 10, learned: 2, practiced: 1, mastered: 0, learnedNotPracticed: 0},
  minutes: {total: 12, series: [0, 0, 0, 0, 0, 2, 10], delta: null},
  answered: {total: 3, independentRate: 1, series: [0, 0, 0, 0, 0, 1, 2], assessed: 3},
  reviews: {done: 4, backlog: 2, series: [0, 0, 0, 0, 0, 0, 4]},
  streak: {current: 2, best: 5, series: [0, 0, 0, 0, 0, 1, 1]},
  pace: null,
};
const withoutAnswered = () => { const copy = structuredClone(FULL); delete copy.answered; return copy; };

async function mountBoard(respond) {
  await mount('board',method=>respond(method.split('.').at(-1)));
  const page = getPage();
  const board = page.locator('.pinkie-desk-board');
  await page.waitForFunction(()=>document.querySelector('.pinkie-desk-board')?.getAttribute('aria-busy')==='false');
  assert.equal(await board.locator('.b-refresh').isEnabled(),true);
  assert.equal(await board.locator('.b-skeleton').count(),0);
  const root = await board.evaluate(n=>({
    textContent:n.textContent,
    cards:[...n.querySelectorAll('.b-metric')].map(card=>({
      label:card.querySelector('small')?.textContent,
      value:card.querySelector('.b-counter')?.textContent,
      note:card.querySelector('.b-delta')?.textContent,
    })),
    learning:!!n.querySelector('.b-learning-row'),
    metricsError:n.querySelector('.b-metrics .b-failure')?.textContent,
    insightError:n.querySelector('.b-findings .b-failure')?.textContent,
  }));
  return {root,warnings};
}
test('L9：metrics 应答是 {}（假网关默认应答）时按 0 画四张卡，不卡住 load、不露 JS 异常原文', async () => {
  const m = await mountBoard(() => ({}));
  const cards = m.root.cards;
  assert.deepEqual(cards.map(c => c.label), ['专注', '作答', '复习', '连续']);
  assert.deepEqual(cards.map(c => c.value), ['0', '0', '0', '0']);
  assert.equal(cards[1].note, '暂无可判断的作答');
  assert.doesNotMatch(m.root.textContent, RAW_JS_ERROR);
  assert.equal(m.warnings.length, 0);
});

test('L9：只缺 answered 时其他三张卡照常显示真实数字', async () => {
  const m = await mountBoard(name => (name === 'metrics' ? withoutAnswered() : {}));
  const cards = m.root.cards;
  assert.deepEqual(cards.map(c => c.value), ['12', '0', '4', '2']);
  assert.equal(cards[1].note, '暂无可判断的作答');
  assert.equal(cards[2].note, '积压 2 张');
  assert.equal(cards[3].note, '历史最佳 5 天');
  assert.ok(m.root.learning, '学习进度照常画');
  assert.doesNotMatch(m.root.textContent, RAW_JS_ERROR);
  assert.equal(m.warnings.length, 0);
});

test('L9：metrics 应答是 null 时也不抛，按空统计显示', async () => {
  const m = await mountBoard(name => (name === 'metrics' ? null : {}));
  assert.deepEqual(m.root.cards.map(c => c.value), ['0', '0', '0', '0']);
  assert.doesNotMatch(m.root.textContent, RAW_JS_ERROR);
  assert.equal(m.warnings.length, 0);
});

test('L9：渲染时脚本自己抛异常，只显示中文兜底，原文只进控制台', async () => {
  const broken = {...FULL, pace: {total: 10, lit: 1, history: 5, startDate: '2026-11-01', examDate: '2027-03-01'}};
  const m = await mountBoard(name => (name === 'metrics' ? broken : {}));
  assert.equal(m.root.metricsError, '统计暂时读不到，稍后重试。');
  assert.doesNotMatch(m.root.textContent, RAW_JS_ERROR);
  assert.equal(m.warnings.length, 1);
  assert.match(String(m.warnings[0]), /看板渲染失败/);
});

test('L9：网关报的业务错误（不在学习模式会话）照样显示给用户', async () => {
  const m = await mountBoard(name => {
    if (name === 'metrics' || name === 'insight') throw new Error('互动学习只在学习模式会话中可用');
    return {};
  });
  assert.equal(m.root.metricsError, '统计暂时没有读到：互动学习只在学习模式会话中可用');
  assert.equal(m.root.insightError, '互动学习只在学习模式会话中可用');
  assert.equal(m.warnings.length, 0);
});
