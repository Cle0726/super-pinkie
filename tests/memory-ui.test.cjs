const {test}=require('node:test');
const assert=require('node:assert/strict');

test('memory manager is current-mode scoped and uses themed in-app confirmation',async t=>{
  const {memoryFixture}=await import('./helpers/native-memory-fixture.mjs');
  const page=await memoryFixture(t);
  const close=()=>page.locator('.laolao-memory-close').click();
  for(const [mode,title] of [['chat','唠嗑模式'],['project','项目模式'],['thinking','想法模式'],['unrestricted','无限制模式']]){
    await close();
    await page.evaluate(mode=>window.testMemoryOpen(mode),mode);
    await page.locator('.laolao-memory-card').first().waitFor();
    assert.equal(await page.locator('.laolao-memory-title strong').textContent(),title+' · 记忆匣');
    assert.equal(await page.locator('.laolao-memory-title span').textContent(),'物理独立保存，不会串到其他模式');
    assert.equal(await page.evaluate(()=>window.testMemoryCalls.at(-1).params.sessionKey),`agent:${mode}:dashboard:fixture`);
  }
  await page.locator('.laolao-memory-toolbar button').click();
  await page.locator('[name="text"]').fill('新增合成记忆');
  await page.locator('.laolao-memory-button--primary').last().click();
  await page.evaluate(()=>window.testMemoryRequests[0].resolve({}));
  await page.locator('.laolao-memory-editor').waitFor({state:'hidden'});
  const del=page.getByRole('button',{name:'删除这条记忆'});
  await del.click();
  assert.equal((await del.textContent()).trim(),'确认');
  await del.click();
  await page.evaluate(()=>window.testMemoryRequests[1].resolve({}));
  // The in-app confirmation must not invoke the browser's native modal.
  await page.evaluate(()=>{window.confirm=()=>{throw Error('native confirm forbidden');};});
  await page.locator('.laolao-memory-clear').click();
  assert.match(await page.locator('.laolao-memory-confirm').textContent(),/不会影响其他模式/);
  await page.getByRole('button',{name:'确认清空'}).click();
  const calls=await page.evaluate(()=>window.testMemoryCalls);
  for(const method of ['pinkie.memory.list','pinkie.memory.remember','pinkie.memory.forget','pinkie.memory.clear'])assert.ok(calls.some(c=>c.method===method),method);
  assert.equal(calls.at(-1).params.confirm,'CLEAR_CURRENT_MEMORY');
  assert.equal(calls.at(-1).params.sessionKey,'agent:unrestricted:dashboard:fixture');
  const source=await page.evaluate(()=>Object.getOwnPropertyNames(customElements.get('openclaw-memory-drawer').prototype).map(key=>String(Object.getOwnPropertyDescriptor(customElements.get('openclaw-memory-drawer').prototype,key)?.value||'')).join('\n'));
  assert.doesNotMatch(source,/\bconfirm\s*\(/);
  assert.doesNotMatch(source,/new MutationObserver/);
  const {controlStyles}=await import('../tools/study-desk/control-assets.mjs');
  const css=await controlStyles('.laolao-memory-layer','.laolao-memory-panel');
  assert.match(css,/\.laolao-memory-(?:layer|panel)[^{]*\{[^}]*backdrop-filter:\s*blur/);
  const {findSkinRules}=await import('./helpers/native-skin-style.mjs');
  assert.ok((await findSkinRules('.laolao-memory-layer',{at:'prefers-reduced-motion'})).length,'memory reduced motion rule');
});

test('memory UI is shipped by both desktop installers',async()=>{
  const head=require('./fixtures/shared-ui.cjs').sharedUi();
  await (await import('./helpers/native-memory-fixture.mjs')).assertNativeMemoryRegistration(head);
});
