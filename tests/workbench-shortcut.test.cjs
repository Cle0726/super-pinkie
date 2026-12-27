// R5a 复发防护：工作台开关键的标签和判定要一致。
// 11-25 真页面核实：Windows 上提示写「Alt+Ctrl+B」（keyLabel 把 ⌘ 换成 Ctrl+），判定却是 altKey && metaKey，
// 真按 Alt+Ctrl+B 没反应，只有 Alt+Win+B 能开。学习台拦截同一个键时也只认 metaKey。
// 学习台拦截在 study-desk-ui.test.cjs 内用真实键盘事件验证。
// 反例写在测试里：把判定换回旧的 metaKey 写法，Windows 那几条必须失败。
const test = require('node:test');
const assert = require('node:assert/strict');
const {workbenchEntry,workbenchCore}=require('./helpers/native-workbench-theme.cjs');
let WB;
test.before(async()=>{WB=await workbenchEntry()});

const key = (mods) => ({code: 'KeyB', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods});
const ALT_CTRL = key({altKey: true, ctrlKey: true});
const ALT_META = key({altKey: true, metaKey: true});
const ALT_CTRL_SHIFT = key({altKey: true, ctrlKey: true, shiftKey: true});
const CTRL_B = key({ctrlKey: true});

// 工作台：抠出 isMac / benchKey 那一行，在给定平台下求值
function workbenchKey(src, platform) {
  const native=workbenchCore(src);
  return event=>native.benchKey({isMac:/Mac/.test(platform)},event);
}

function checkWindows(wbKey) {
  assert.equal(wbKey(ALT_CTRL), true, 'Windows：Alt+Ctrl+B 应该开关工作台（标签就是这么写的）');
  assert.equal(wbKey(ALT_META), false, 'Windows：Alt+Win+B 不该是开法');
  assert.equal(wbKey(ALT_CTRL_SHIFT), false);
  assert.equal(wbKey(CTRL_B), false, 'Ctrl+B 是工作台里收侧栏，不能被当成开关');
}

test('R5a: on Windows the workbench toggles on Alt+Ctrl+B, as its label says', () => {
  checkWindows(workbenchKey(WB, 'Win32'));
});

test('R5a: on Mac it stays Option+Command+B', () => {
  const wb = workbenchKey(WB, 'MacIntel');
  assert.equal(wb(ALT_META), true);
  assert.equal(wb(ALT_CTRL), false);
});

test('R5a: both workbench handlers use the shared check, and the label still comes from keyLabel', () => {
  const start=WB.lastIndexOf('function ',WB.indexOf('.benchKey('));
  const end=WB.indexOf('function ', start+10);
  assert.ok(start>0&&end>start);
  const handler=WB.slice(start,end);
  assert.equal((handler.match(/\.benchKey\([\w$]+\)/g)||[]).length,2,'打开和收起两处都要用 benchKey');
  assert.doesNotMatch(handler,/\.altKey&&[\w$]+\.metaKey/,'快捷键里不该再有只认 metaKey 的判定');
  assert.match(WB,/benchKey:[\w$]+,wanted:/,'host wires shared native key predicate');
  assert.match(WB,/打开工作台（`\+[\w$]+\(`⌥⌘B`\)/,'button label uses compiled keyLabel');
  assert.equal(workbenchCore(WB).keyLabel({isMac:false},'⌥⌘B'),'Alt+Ctrl+B');
});

test('R5a counter-example: the old metaKey-only checks fail the Windows assertions', () => {
  const oldWb = (e) => e.altKey && e.metaKey && e.code === 'KeyB';
  assert.throws(() => checkWindows(oldWb), /Alt\+Ctrl\+B/);
});

test('R5a: the welcome line does not print "undefined" when the gateway gives no root', () => {
  const native=workbenchCore(WB);
  const node=()=>({children:[],append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[]},addEventListener(){}});
  const sub=info=>{
    const welcome=node();
    native.renderWelcomePane({doc:{createElement:node},state:{info,root:''},elements:{welcome,monacoHost:node(),diffHost:node(),preview:node()},store:{get:()=>[]},findTab:()=>null});
    return welcome.children.find(n=>n.className==='pk-wb-welcome__sub')?.textContent;
  };
  assert.equal(sub({bound: false}), '工作区');
  assert.equal(sub({bound: true, root: 'C:/proj'}), '项目文件夹 · C:/proj');
  assert.equal(sub({bound: false, root: '/home/u/ws'}), '工作区 · /home/u/ws');
  assert.equal(sub({error: '连不上'}), '连不上');
  assert.equal(sub(null), '正在连接…');
});
