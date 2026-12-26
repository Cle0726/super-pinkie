// K4（ui3）：快捷键一览（原生 shortcutGroups / openShortcuts，⌘/ · Ctrl+/）
// 1) 列出工作台开关 ⌥⌘B，按平台写法和工作台自己的提示一致（Windows Alt+Ctrl+B）；
// 2) 设置「通知与快捷」卡里有看得见的入口「全部快捷键」，点了打开同一张一览。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dir = path.join(__dirname, '../ui/injections');
const settings = fs.readFileSync(path.join(dir, 'laolao-settings-user.js'), 'utf8');
const {workbenchEntry,workbenchCore}=require('./helpers/native-workbench-theme.cjs');

async function nativePage(t, isMac) {
  const {metrePage} = await import('./helpers/metre-page.mjs');
  return metrePage(t, () => !!window.PinkieArtifacts?.shortcutGroups, mac => {
    Object.defineProperty(navigator, 'platform', {value:mac?'MacIntel':'Win32'});
    document.documentElement.dataset.laolaoMode = 'project';
    localStorage.setItem('laolao:active-mode','project');
  }, isMac);
}
const groupsFor = page => page.evaluate(() => window.PinkieArtifacts.shortcutGroups().map(({title,items})=>[title,items]));
async function renderedNegative(page) {
  return page.evaluate(async () => {
    const saved = Object.getOwnPropertyDescriptor(window.Pinkie,'metreKeymap');
    try {
      Object.defineProperty(window.Pinkie,'metreKeymap',{configurable:true,value:{groups:list=>list.map(([title,rows])=>[title,rows.filter(([label])=>label!=='打开 / 收起工作台')])}});
      const result = await window.PinkieArtifacts.openShortcuts();
      const rows = [...document.querySelectorAll('.pinkie-shortcuts__row')].map(row=>[row.querySelector('dt').textContent,row.querySelector('dd').textContent]);
      result.close();
      return rows;
    } finally {if (saved) Object.defineProperty(window.Pinkie,'metreKeymap',saved); else delete window.Pinkie.metreKeymap;}
  });
}
const rowsOf = groups => JSON.parse(JSON.stringify(groups)).flatMap(([, rows]) => rows);   // 沙箱里的数组换回本上下文，deepEqual 才不比原型
const find = (groups, label) => rowsOf(groups).find(([name]) => name === label);

test('一览列出工作台开关：Mac ⌥⌘B，其他系统 Alt+Ctrl+B', async t => {
  const mac = find(await groupsFor(await nativePage(t,true)), '打开 / 收起工作台');
  const winPage = await nativePage(t,false);
  const win = find(await groupsFor(winPage), '打开 / 收起工作台');
  assert.ok(mac && win, '一览里要有「打开 / 收起工作台」');
  assert.equal(mac[1], '⌥⌘B');
  assert.equal(win[1], 'Alt+Ctrl+B');
  // 和工作台自己的判定 / 提示是同一个键：benchKey 认 KeyB + Alt + (Mac ⌘ / 其他 Ctrl)，keyLabel 把 ⌥⌘ 换成 Alt+Ctrl+
  const native=workbenchCore(await workbenchEntry());
  const key={code:'KeyB',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false};
  assert.equal(native.benchKey({isMac:false},{...key,ctrlKey:true}),true);
  assert.equal(native.benchKey({isMac:false},{...key,metaKey:true}),false);
  assert.equal(native.benchKey({isMac:true},{...key,metaKey:true}),true);
  assert.equal(native.benchKey({isMac:true},{...key,ctrlKey:true}),false);
  assert.equal(native.keyLabel({isMac:false},'⌥⌘B'),win[1]);
  assert.equal(native.keyLabel({isMac:true},'⌥⌘B'),mac[1]);
  // 反例：拿掉这一项，断言必须失败
  const without = await renderedNegative(winPage);
  assert.equal(without.find(([name])=>name==='打开 / 收起工作台'), undefined);
});

test('一览别的行没变（只多了一行）', async t => {
  const page = await nativePage(t,false);
  const now = rowsOf(await groupsFor(page)).map(([n]) => n);
  const before = (await renderedNegative(page)).map(([n])=>n);
  assert.equal(now.length, before.length + 1);
  assert.deepEqual(now.filter(n => n !== '打开 / 收起工作台'), before);
});

test('设置「通知与快捷」卡里有「全部快捷键」入口，打开的是同一张一览', async t => {
  const line = settings.split('\n').find(l => l.includes('"全部快捷键"'));
  assert.ok(line, '设置页里要有「全部快捷键」按钮');
  assert.match(line, /hotkeyRow\.control/, '放在快速提问快捷键那一行里');
  assert.match(line, /window\.PinkieArtifacts\?\.openShortcuts\?\.\(\)/, '点了调用一览的 openShortcuts');
  // 一览确实把 openShortcuts 导出到 window.PinkieArtifacts
  const page = await nativePage(t,false);
  assert.deepEqual(await page.evaluate(()=>[Object.isFrozen(window.PinkieArtifacts),typeof window.PinkieArtifacts.openShortcuts]),[true,'function']);
  await page.evaluate(()=>window.PinkieArtifacts.openShortcuts().then(()=>undefined));
  assert.equal(await page.locator('.pinkie-shortcuts').count(),1);
  // 点按钮会真的走到 openShortcuts
  let called = 0;
  const onClick = new vm.Script('(' + line.match(/\(\) => void window\.PinkieArtifacts\?\.openShortcuts\?\.\(\)/)[0] + ')');
  const fn = onClick.runInNewContext({window: {PinkieArtifacts: {openShortcuts: () => { called++; }}}});
  fn();
  assert.equal(called, 1);
  // 一览没加载时点了不报错
  assert.doesNotThrow(() => onClick.runInNewContext({window: {}})());
});
