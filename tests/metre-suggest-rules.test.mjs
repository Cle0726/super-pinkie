import {test, before} from 'node:test';
import assert from 'node:assert/strict';
import {metrePage} from './helpers/metre-page.mjs';

let page;
before(async t => {
  page = await metrePage(t, () => !!window.Pinkie?.metreSuggest);
});
const pick = text => page.evaluate(value => window.Pinkie.metreSuggest.pick(value), text);

test('规则：quick_replies 优先、问句编号选项、A 还是 B、代码块、长回答、兜底，2–3 条、去重', async () => {
  assert.deepEqual(await pick('好的，改完了。'), ['继续', '换个说法']);
  assert.deepEqual(await pick('选一个 [[quick_replies: 是, 否，再想想, 是]]'), ['是', '否', '再想想']);
  assert.deepEqual(await pick('你想要哪种？\n1. 深色主题\n2. 浅色主题\n3. 跟随系统\n4. 其他\n要哪个？'), ['选 1：深色主题', '选 2：浅色主题', '选 3：跟随系统']);
  assert.deepEqual(await pick('用 React 还是 Vue？'), ['React', 'Vue']);
  assert.deepEqual(await pick('写好了：\n```js\nconst a = 1\n```'), ['解释一下这段代码', '给它写个测试']);
  assert.deepEqual(await pick('长'.repeat(700)), ['总结成三点', '继续']);
  assert.deepEqual(await pick('1. 只是列表\n2. 不是问句'), ['继续', '换个说法'], '不是问句结尾的编号列表不拆成选项');
  for (const t of ['', '?', '```\nx?\n```', '[[quick_replies: ]]']) { const out = await pick(t); assert.ok(out.length >= 2 && out.length <= 3, t + ' → ' + out); }
});
test('问句：编号压过「还是」；左右刚好 16 字能拆，右边再长或英文 or 不拆', async () => {
  assert.deepEqual(await pick('用 React 还是 Vue？'), ['React', 'Vue']);
  assert.deepEqual(await pick('用React还是Vue？'), ['用React', 'Vue']);
  assert.deepEqual(await pick('React Vue 还是 Svelte？'), ['Vue', 'Svelte'], '空格左边只取紧挨着「还是」的那一个词');
  assert.deepEqual(await pick('甲'.repeat(16) + '还是' + '乙'.repeat(16) + '？'), ['甲'.repeat(16), '乙'.repeat(16)]);
  assert.deepEqual(await pick('甲'.repeat(17) + '还是乙？'), ['甲'.repeat(16), '乙'], '左边没有行首锚点，更长时只收紧挨着「还是」的 16 字');
  assert.deepEqual(await pick('甲还是' + '乙'.repeat(17) + '？'), ['继续', '换个说法'], '右边超过 16 字，问号对不上行尾，整句不拆');
  assert.deepEqual(await pick('还是乙？'), ['继续', '换个说法']);
  assert.deepEqual(await pick('甲还是？'), ['继续', '换个说法']);
  assert.deepEqual(await pick('用 React 还是 Vue？先别答'), ['继续', '换个说法'], '问号不在末尾就不算在问');
  assert.deepEqual(await pick('React or Vue?'), ['继续', '换个说法']);
  assert.deepEqual(await pick('用 React 还是 Vue？\n1. 保持现状\n2. 重写？'), ['选 1：保持现状', '选 2：重写？'], '有编号时不再拆「还是」');
  assert.deepEqual(await pick('1、甲\n2)乙\n3）丙\n1.丁\n哪个？'), ['选 1：甲', '选 2：乙', '选 3：丙'], '四种编号都认，第四条丢掉');
  assert.deepEqual(await pick('1.只是列表\n2.不是问句'), ['继续', '换个说法']);
  assert.deepEqual(await pick('1. *深色*  主题\n2. 浅色\n要哪个？'), ['选 1：深色 主题', '选 2：浅色']);
});

test('截断按字不算 UTF-16，quick_replies 只取第一处，去重后再补到两条', async () => {
  assert.deepEqual(await pick(`[[quick_replies: ${'答'.repeat(41)}, 好, 行]]`), ['答'.repeat(40) + '…', '好', '行']);
  assert.deepEqual(await pick(`[[quick_replies: ${'😀'.repeat(41)}, 好]]`), ['😀'.repeat(40) + '…', '好'], '表情算一个字，不能从中间切开');
  assert.deepEqual(await pick('1. ' + '项'.repeat(25) + '\n2. 乙\n选哪个？'), ['选 1：' + '项'.repeat(24) + '…', '选 2：乙']);
  assert.deepEqual(await pick('[[QUICK_REPLIES: Yes, No]] 以及 [[quick_replies: 三, 四]]'), ['Yes', 'No'], '大小写不限，第二处 quick_replies 不再读');
  assert.deepEqual(await pick('[[quick_replies: , ，是, ]]'), ['是', '继续']);
  assert.deepEqual(await pick('[[quick_replies: 继续, *继续*, 换个说法]]'), ['继续', '换个说法'], '去掉记号以后相同的只留一条');
  assert.deepEqual(await pick('[[quick_replies: 一, 二, 三, 四]]'), ['一', '二', '三']);
  assert.deepEqual(await pick('[[quick_replies: 就这]]\n```js\n1\n```'), ['就这', '解释一下这段代码', '给它写个测试']);
});

test('600 字才总结；闭合代码块里的问句不算选项，没闭合的仍算', async () => {
  assert.deepEqual(await pick('长'.repeat(600)), ['继续', '换个说法'], '刚好 600 字不总结');
  assert.deepEqual(await pick('长'.repeat(601)), ['总结成三点', '继续']);
  assert.deepEqual(await pick('```js\nx\n```\n' + '长'.repeat(601)), ['解释一下这段代码', '给它写个测试', '总结成三点']);
  assert.deepEqual(await pick('看\n```\n用 A 还是 B？\n1. 甲\n```\n以上'), ['解释一下这段代码', '给它写个测试'], '闭合代码块里的问句和编号都不拆');
  assert.deepEqual(await pick('```\n1. 甲\n2. 乙\n选？'), ['选 1：甲', '选 2：乙', '解释一下这段代码'], '没闭合的代码块挡不住编号，同时仍给出代码建议');
  assert.deepEqual(await pick(null), ['继续', '换个说法']);
  assert.deepEqual(await pick(undefined), ['继续', '换个说法']);
});

test('规则吃的是回答正文：字符串、文本块、text 字段；图片块不退回 text', async () => {
  const show = message => page.evaluate(message => {
    const pane = document.createElement('openclaw-chat-pane');
    pane.innerHTML = '<div class="agent-chat__composer-shell"><div class="agent-chat__composer-combobox"><textarea></textarea></div></div>';
    document.body.append(pane);
    pane.state = {sessionKey:'s', chatRunId:'r', chatMessages:[]};
    const fire = () => window.dispatchEvent(new CustomEvent('pinkie:run-view', {detail:{}}));
    fire();
    pane.state.chatMessages = [message];
    pane.state.chatRunId = null;
    fire();
    const labels = Array.from(pane.querySelector('.pk-metre-suggest').children, n => n.textContent);
    pane.remove();
    return labels;
  }, message);
  assert.deepEqual(await show({role: 'assistant', content: '用 React 还是 Vue？', text: '继续'}), ['React', 'Vue']);
  assert.deepEqual(await show({role: 'assistant', text: '用 React 还是 Vue？'}), ['React', 'Vue']);
  assert.deepEqual(await show({role: 'assistant', content: null, text: '用 React 还是 Vue？'}), ['React', 'Vue']);
  assert.deepEqual(await show({role: 'assistant', content: [{type: 'text', text: '看代码'}, {type: 'text', text: '用 React 还是 Vue？'}]}), ['React', 'Vue']);
  assert.deepEqual(await show({role: 'assistant', content: [{type: 'image', text: '用 React 还是 Vue？'}], text: '用 React 还是 Vue？'}), ['继续', '换个说法'], '只有图片时不用旁边的 text 字段');
  assert.deepEqual(await show({role: 'assistant', content: [{type: 'text', text: '用 React 还是 Vue？'}, {type: 'text', text: '补充'}]}), ['继续', '换个说法'], '问号不在拼完的正文末尾，就不拆');
});
