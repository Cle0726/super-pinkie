const test = require('node:test');
const assert = require('node:assert/strict');
const {mount, warnings, RAW_JS_ERROR, getPage} = require('./helpers/native-study-desk.cjs');

async function mountVocab(respond) {
  await mount('vocab',method=>method==='pinkie.learning.vocab.list'?respond('list'):{});
  const page = getPage();
  await page.waitForFunction(()=>{
    const count = document.querySelector('.pinkie-desk-vocab .v-count');
    return count && count.textContent !== '正在打开…';
  });
  return {warnings, count:await page.locator('.pinkie-desk-vocab .v-count').textContent()};
}
test('L10：生词本应答是 {}（假网关默认应答）时按空生词本显示，不露 JS 异常原文', async () => {
  const m = await mountVocab(name => (name === 'list' ? {} : undefined));
  assert.doesNotMatch(m.count, RAW_JS_ERROR);
  assert.equal(m.count, '还没有生词');
  assert.match(await getPage().locator('.v-empty').textContent(), /生词本还是空的/);
  assert.equal(m.warnings.length, 0);
});

test('L10：应答缺 counts 但带了 words 时，按 words 补出总数照常渲染', async () => {
  const word = {id: 'w1', word: 'ambulance', status: 'ready', meaning: '救护车', collocations: [], exams: []};
  const m = await mountVocab(name => (name === 'list' ? {words: [word]} : undefined));
  assert.equal(m.count, '1 个词');
  assert.ok(await getPage().locator('.v-card').count(), '缺 counts 也要把词卡画出来');
});

test('L10：渲染时脚本自己抛异常，只显示中文兜底，原文只进控制台', async () => {
  const m = await mountVocab(name => (name === 'list' ? {counts: {total: 1}, words: [], exams: 5} : undefined));
  assert.equal(m.count, '生词本暂时读不出来，稍后再试');
  assert.doesNotMatch(m.count, RAW_JS_ERROR);
  assert.equal(m.warnings.length, 1);
  assert.match(String(m.warnings[0]), /生词本渲染失败/);
});

test('L10：网关报的业务错误（不在学习模式会话）照样显示给用户', async () => {
  const m = await mountVocab(name => { if (name === 'list') throw new Error('互动学习只在学习模式会话中可用'); });
  assert.equal(m.count, '互动学习只在学习模式会话中可用');
  assert.equal(m.warnings.length, 0);
});
