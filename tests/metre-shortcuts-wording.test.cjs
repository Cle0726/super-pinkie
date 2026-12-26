// K4（ui3）：快捷键一览（⌘/ · Ctrl+/，原生 openShortcuts）在 Metre 里不出现「碧琪」。
// 一览的面板根是 .pinkie-shortcuts，要在原生措辞替换的作用域里，
// 「问碧琪（带上选中的代码）」才会换成 Metre 的说法；离开 Metre 由同一套 detach 还原。
const test = require('node:test');
const assert = require('node:assert/strict');
test('快捷键一览的面板根 .pinkie-shortcuts 在 Metre 措辞替换范围里', async t => {
  // Native compiled viewer actually creates the matching panel root.
  const {metrePage} = await import('./helpers/metre-page.mjs');
  const page = await metrePage(t, () => !!window.PinkieArtifacts?.openShortcuts && window.__pinkieMetreSkin?.native);
  await page.evaluate(() => window.PinkieArtifacts.openShortcuts().then(()=>undefined));
  assert.equal(await page.locator('.laolao-modal.pinkie-tools-modal.pinkie-shortcuts').count(),1);
  await page.evaluate(()=>{const positive=document.querySelector('.pinkie-shortcuts');const p=document.createElement('span');p.id='word-positive';p.textContent='碧琪工作台';positive.append(p);const n=document.createElement('span');n.className='agent-chat';n.id='word-negative';n.textContent='碧琪工作台';document.body.append(n)});
  await page.waitForFunction(()=>document.querySelector('#word-positive').textContent==='工作台');
  assert.equal(await page.locator('#word-positive').textContent(),'工作台');
  assert.equal(await page.locator('#word-negative').textContent(),'碧琪工作台');
  await page.evaluate(()=>document.documentElement.setAttribute('data-laolao-mode','chat'));
  await page.waitForFunction(()=>document.querySelector('#word-positive')?.textContent==='碧琪工作台');
  assert.equal(await page.locator('#word-positive').textContent(),'碧琪工作台');
});

test('一览里每一行在 Metre 里都不带碧琪', async t => {
  const {metrePage} = await import('./helpers/metre-page.mjs');
  const page = await metrePage(t, () => !!window.PinkieArtifacts?.shortcutGroups && window.__pinkieMetreSkin?.native);
  const labels = await page.evaluate(() => window.PinkieArtifacts.shortcutGroups().flatMap(g=>g.items.map(row=>row[0])));
  const inSheet = labels.filter(l => l.includes('碧琪'));
  assert.ok(inSheet.length >= 1, '一览里至少有一行原文带碧琪（否则这条测试没在测东西）');
  const words=await page.evaluate(labels=>labels.map(s=>window.__pinkieMetreWords.word(s)),[...inSheet,'问碧琪（带上选中的代码）']);
  for (const [i,label] of inSheet.entries()) assert.doesNotMatch(words[i],/碧琪/,label);
  assert.equal(words.at(-1),'问Metre（带上选中的代码）');
});
