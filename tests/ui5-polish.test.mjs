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
test('用量重建中会重新获取，完成后不再刷新', async () => {
  const source = fs.readFileSync('ui/injections/laolao-usage-cache.js', 'utf8');
  let timer, callback, delay;
  const ns = {};
  const window = {Pinkie: ns, setTimeout: (fn, ms) => { callback = fn; delay = ms; return timer = 1; }, clearTimeout: () => { timer = null; }, customElements: {whenDefined: () => new Promise(() => {})}};
  vm.runInNewContext(source, {window, document: {}, module: {exports: {}}, Number, Object, Array});
  let calls = 0;
  const page = {isConnected: true, usageResult: {cacheStatus: {status:'refreshing'}}, reloadUsage: () => calls++};
  ns.usageCache.scheduleRefresh(page);
  assert.ok(timer);
  timer = null; callback();
  assert.equal(calls, 1);
  page.usageResult.cacheStatus.status = 'fresh';
  ns.usageCache.scheduleRefresh(page);
  assert.equal(timer, null);
  page.usageResult.cacheStatus.status = 'partial';
  ns.usageCache.scheduleRefresh(page);
  assert.ok(timer, '部分数据也要重新检查');
  for (let i = 0; i < 12; i++) { timer = null; callback(); ns.usageCache.scheduleRefresh(page); }
  assert.equal(delay, 30000, '重建较久时降低重试频率，但继续等待结果');
  page.isConnected = false;
  ns.usageCache.scheduleRefresh(page);
  assert.equal(timer, null, '离开页面后取消刷新');
});
