import {nativeBoardPage,nativeBoardTest} from './helpers/native-session-board-data.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('侧栏时间统一排在模式标签之后', {timeout:60000}, async (t) => {
  const page = await nativeBoardPage(t);
  await page.waitForFunction(()=>typeof window.PinkieMetreList?.decorate==='function');
  await page.evaluate(()=>{
    document.documentElement.setAttribute('data-laolao-mode','metre');
    const groups=document.createElement('div');groups.id='groups';document.body.append(groups);
  });
  for (const alreadyHasTime of [true, false]) {
    const classes = await page.evaluate((hasTime) => {
      const groups = document.querySelector('#groups');
      groups.innerHTML = `<div class="session-row-host pinkie-session-part" data-session-key="x"><a class="sidebar-recent-session__link"></a><span class="session-row-aside"><span class="pinkie-session-part__mode"></span>${hasTime ? '<time class="pinkie-session-time"></time>' : ''}<span class="laolao-row-actions"></span></span></div>`;
      window.PinkieMetreList.decorate(groups, [{key:'x',updatedAt:Date.now()}], {});
      return [...groups.querySelector('.session-row-aside').children].map(x => x.className);
    }, alreadyHasTime);
    assert.deepEqual(classes, ['pinkie-session-part__mode', 'pinkie-session-time', 'laolao-row-actions']);
  }
});
nativeBoardTest('总谱隐藏内部提示并翻译失败消息', () => {
  const board = window.Pinkie.enginesSync.sessionBoard;
  assert.equal(board.describeRow({lastMessagePreview:'[System] Your previous turn was interrupted'}), '');
  assert.equal(board.describeRow({lastMessagePreview:'Agent failed before reply: All models failed'}), '模型回复失败，请稍后重试');
  assert.equal(board.describeRow({lastMessagePreview:'普通消息'}), '普通消息');
  assert.equal(board.formatElapsed(120000, true), '至少 2 分钟');
});
test('用量页标题不是当前会话名称', async t => {
  const {nativeHomePage}=await import('./helpers/native-metre-home.mjs');
  const page=await nativeHomePage(t,{usage:true});
  await page.evaluate(()=>{document.documentElement.removeAttribute('data-laolao-startup-home'); __pinkieMetreHome.syncTitle();});
  assert.equal(await page.locator('.pk-metre-title').textContent(),'用量');
});
// 刷新调度的定时器和卸载反例随实现迁到内核 pages/usage/cache-panel.test.ts。
test('用量重建由内核处理，不再加载旧的定时刷新脚本', () => {
  assert.equal(fs.existsSync('ui/injections/laolao-usage-cache.js'), false);
  assert.doesNotMatch(fs.readFileSync('ui/injections/laolao-head.fragment.html', 'utf8'), /laolao-usage-cache\.js/);
});
