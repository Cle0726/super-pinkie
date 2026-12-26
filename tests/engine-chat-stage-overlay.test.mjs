import {metreEngineRules,metreEngineOwnerCode} from './helpers/native-metre-engine.mjs';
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

test('问题 1：文字区（.pk-eng-reply）和底栏（.pk-eng-dock）各自垫不透明底，像素舞台图不会从 .chat-main 透上来盖住输入框和消息字', async () => {
  const rules=await metreEngineRules();
  const reply=rules.find(rule=>rule.selector==='.pk-eng-reply'&&/background:/.test(rule.text));
  const dock=rules.find(rule=>rule.selector==='.pk-eng-dock'&&/background:/.test(rule.text));
  assert.ok(reply&&dock,'both native owner rules have background');
  assert.match(reply.text,/background:\s*var\(--metre-bg/,'reply opaque Metre backdrop');
  assert.match(dock.text,/background:/,'dock opaque background');
});

test('问题 2：引擎台开着时，运行条（和里面挂的记忆芯片）跟引擎台自己的输入框走，不跟已经隐形的原生输入框走', () => {
  const js = read('laolao-run-status.js');
  const composerLine = js.match(/const composer = \(\) => [^;]+;/);
  assert.ok(composerLine, 'composer() 的锚点选择器应该存在');
  assert.match(composerLine[0], /data-pk-engine="on"\]\s*\.pk-eng-input/,
    '引擎台打开（data-pk-engine="on"）时必须优先锚定 .pk-eng-input，否则记忆芯片会跟着被 visibility:hidden 的原生输入框漂到旧位置');
});

test('问题 3：顶栏标题优先用引擎线自己的真实标题（state.view.summary.thread.title），不是外层会话那个常常还没起名的「新会话」', async t => {
  const engineJs=await metreEngineOwnerCode();
  const title=/let ([\w$]+)=([\w$]+)\(\)\?\.thread\?\.title;\1&&[^;]{1,50}\.dataset\.pkEngineTitle=\1/.exec(engineJs);
  assert.ok(title,'compiled paint reads real thread title');
  assert.match(engineJs,new RegExp(title[2]+'=\\(\\)=>[\\w$]+\\.view\\?\\.summary'),'title helper reads the summary rather than the outer view');
  assert.match(engineJs,/delete [\w$]+\.dataset\.pkEngineTitle/,'unmount clears title');
  const {nativeHomePage}=await import('./helpers/native-metre-home.mjs');
  const page=await nativeHomePage(t);
  const observed=await page.evaluate(()=>{
    const root=document.documentElement,home=__pinkieMetreHome,title=()=>document.querySelector('.pk-metre-title')?.textContent;
    root.removeAttribute('data-laolao-startup-home');root.dataset.pkEngine='on';root.dataset.pkEngineTitle='engine thread';home.syncTitle();const engine=title();
    delete root.dataset.pkEngineTitle;home.syncTitle();return {engine,fallback:title()};
  });
  assert.deepEqual(observed,{engine:'engine thread',fallback:'sidebar title'});
});
