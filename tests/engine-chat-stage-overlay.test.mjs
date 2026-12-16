// fix/engine-chat-stage-overlay (用户 11-30 走查，开发版「外部引擎对话页布局」三个问题)：
// 1) 输入框和底栏按钮直接压在像素舞台图上，字和舞台图混在一起看不清，消息流也叠在舞台上；
// 2) 页面中间孤零零漂着一个「• 3」（项目记忆按钮），位置跟输入框走，不该飘在中间；
// 3) 顶栏标题显示「新会话」，但会话里已经有内容，应显示会话名。
// 三处都是纯源码层面的回归点：没有浏览器也能钉住，钉住以后即便有人改了措辞或顺序，这条测试仍然会发现回归。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

const read = name => fs.readFileSync(fileURLToPath(new URL('../ui/injections/' + name, import.meta.url)), 'utf8');

test('问题 1：文字区（.pk-eng-reply）和底栏（.pk-eng-dock）各自垫不透明底，像素舞台图不会从 .chat-main 透上来盖住输入框和消息字', () => {
  const css = read('laolao-metre-engine.css');
  const replyRule = css.match(/\.pk-eng-reply\s*\{[^}]*\}/);
  const dockRule = css.match(/\.pk-eng-dock\s*\{[^}]*\}/);
  assert.ok(replyRule, '.pk-eng-reply 规则块应该存在');
  assert.ok(dockRule, '.pk-eng-dock 规则块应该存在');
  assert.match(replyRule[0], /background:\s*var\(--metre-bg/, '.pk-eng-reply 必须自带不透明底色，不能让父级（.chat-main）的像素背景透过来盖住消息字');
  assert.match(dockRule[0], /background:/, '.pk-eng-dock 必须自带不透明底，不能让像素舞台图透上来盖住输入框和底栏按钮');
});

test('问题 2：引擎台开着时，运行条（和里面挂的记忆芯片）跟引擎台自己的输入框走，不跟已经隐形的原生输入框走', () => {
  const js = read('laolao-run-status.js');
  const composerLine = js.match(/const composer = \(\) => [^;]+;/);
  assert.ok(composerLine, 'composer() 的锚点选择器应该存在');
  assert.match(composerLine[0], /data-pk-engine="on"\]\s*\.pk-eng-input/,
    '引擎台打开（data-pk-engine="on"）时必须优先锚定 .pk-eng-input，否则记忆芯片会跟着被 visibility:hidden 的原生输入框漂到旧位置');
});

test('问题 3：顶栏标题优先用引擎线自己的真实标题（state.view.summary.thread.title），不是外层会话那个常常还没起名的「新会话」', () => {
  const engineJs = read('laolao-metre-engine.js');
  // summarizeProjection() 返回的 {thread, status, items, ...} 整份挂在 state.view.summary 上（见
  // engines-bridge.mjs 的 thread()/send() 和 metre-engine-ui.test.mjs 的 scene() 夹具：
  // summary: {thread: {...}, status, items}），不是 state.view.thread —— 这里曾经写错过一次，
  // 用精确路径钉住，不只测「有没有用 engineTitle 这个变量名」。
  assert.match(engineJs, /const engineTitle = state\.view\?\.summary\?\.thread\?\.title;/,
    'paint() 必须从 state.view.summary.thread.title 读引擎线的真实标题（summarizeProjection 的返回形状），不是 state.view.thread.title');
  assert.match(engineJs, /root\.dataset\.pkEngineTitle\s*=\s*engineTitle/,
    'paint() 应该把读到的真实标题写进 root.dataset.pkEngineTitle');
  assert.match(engineJs, /delete root\.dataset\.pkEngineTitle/,
    'unmountStage() 退出引擎台时应该清掉 pkEngineTitle，不留旧标题');

  const homeJs = read('laolao-metre-home.js');
  const syncTitle = homeJs.match(/function syncTitle\(\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(syncTitle, 'syncTitle() 函数体应该存在');
  assert.match(syncTitle[0], /root\.dataset\.pkEngineTitle/,
    'syncTitle() 必须读 pkEngineTitle，引擎台开着时优先用它而不是侧栏那一行的名字');
  assert.match(syncTitle[0], /engineTitle \|\| sideName/,
    '引擎线标题应该排在侧栏名字前面优先使用');
});
