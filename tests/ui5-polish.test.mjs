import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const board = require('../ui/injections/laolao-session-board-data.js');

test('侧栏时间统一排在模式标签之后', () => {
  const src = fs.readFileSync('ui/injections/laolao-metre-list.js', 'utf8');
  const create = (tag) => ({tag, className:'', dataset:{}, setAttribute() {}});
  const document = {createElement:create, addEventListener() {}, documentElement:{getAttribute:() => ''}};
  const window = {addEventListener() {}, PinkieSessionList:{sessionStatus:() => ''}};
  vm.runInNewContext(src, {window, document, Date, Map, Boolean, String, Number});
  for (const alreadyHasTime of [true, false]) {
    const mode = create('span'); mode.className = 'pinkie-session-part__mode';
    const time = create('time'); time.className = 'pinkie-session-time';
    const actions = create('span'); actions.className = 'laolao-row-actions';
    const aside = {children:alreadyHasTime ? [mode, time, actions] : [mode, actions],
      querySelector(selector) { return this.children.find(x => selector.endsWith('.' + x.className)) || null; },
      insertBefore(item, before) { this.children = this.children.filter(x => x !== item); this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, item); },
      prepend(item) { this.children.unshift(item); }};
    const row = {dataset:{sessionKey:'x'}, classList:{toggle() {}, contains:() => true}, prepend() {},
      querySelector(selector) { return selector.includes('sidebar-recent-session__link') ? {} : selector.includes('session-row-aside') ? aside : null; }};
    const groups = {querySelectorAll(selector) { return selector.includes('session-row-host') ? [row] : []; }};
    window.PinkieMetreList.decorate(groups, [{key:'x', updatedAt:Date.now()}], {});
    assert.deepEqual(aside.children.map(x => x.className), ['pinkie-session-part__mode', 'pinkie-session-time', 'laolao-row-actions']);
  }
});
test('总谱隐藏内部提示并翻译失败消息', () => {
  assert.equal(board.describeRow({lastMessagePreview:'[System] Your previous turn was interrupted'}), '');
  assert.equal(board.describeRow({lastMessagePreview:'Agent failed before reply: All models failed'}), '模型回复失败，请稍后重试');
  assert.equal(board.describeRow({lastMessagePreview:'普通消息'}), '普通消息');
  assert.equal(board.formatElapsed(120000, true), '至少 2 分钟');
});
test('用量页标题不是当前会话名称', () => {
  const src = fs.readFileSync('ui/injections/laolao-metre-home.js', 'utf8');
  assert.match(src, /onUsage\s*\?\s*'用量'/);
});
// 刷新调度的定时器和卸载反例随实现迁到内核 pages/usage/cache-panel.test.ts。
test('用量重建由内核处理，不再加载旧的定时刷新脚本', () => {
  assert.equal(fs.existsSync('ui/injections/laolao-usage-cache.js'), false);
  assert.doesNotMatch(fs.readFileSync('ui/injections/laolao-head.fragment.html', 'utf8'), /laolao-usage-cache\.js/);
});
