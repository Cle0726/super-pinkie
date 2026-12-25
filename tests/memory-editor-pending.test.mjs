import assert from 'node:assert/strict';
import test from 'node:test';
import {memoryFixture} from './helpers/native-memory-fixture.mjs';

async function mount(t) {
  const page = await memoryFixture(t);
  const find = selector => page.locator(selector);
  const ui = {
    editor: find('.laolao-memory-editor'), text: find('[name="text"]'),
    add: find('.laolao-memory-toolbar button'), edit: find('[aria-label="编辑这条记忆"]'),
    cancel: find('.laolao-memory-editor__actions button').first(),
    save: find('.laolao-memory-editor__actions .laolao-memory-button--primary'),
    status: find('.laolao-memory-status'),
  };
  const requests = () => page.evaluate(() => window.testMemoryRequests.map(({method,params})=>({method,params})));
  const settle = (index, outcome, reason) => page.evaluate(async ({index,outcome,reason}) => {
    window.testMemoryRequests[index][outcome](outcome === 'resolve' ? {} : new Error(reason));
    // Drain the request, load and Lit render microtasks, including a stale drawer response.
    for(let i=0;i<6;i++) await Promise.resolve();
    const drawer = document.querySelector('openclaw-memory-drawer');
    await drawer?.updateComplete;
  }, {index,outcome,reason});
  const open = async () => {await page.evaluate(()=>window.testMemoryOpen()); await ui.add.waitFor(); await ui.edit.waitFor();};
  const close = () => find('.laolao-memory-close').click();
  return {ui, requests, settle, open, close};
}

test('记忆匣：保存连点只发一次，失败保留草稿并允许重试', async t => {
  const {ui, requests, settle} = await mount(t);
  await ui.add.click();
  await ui.text.fill('保留的草稿');
  await ui.save.evaluate(el=>{el.click();el.click();});
  assert.equal((await requests()).length,1);
  assert.equal(await ui.save.isDisabled(),true);
  assert.equal((await ui.save.textContent()).trim(),'保存中…');
  await settle(0,'reject','离线');
  assert.equal(await ui.status.textContent(),'离线');
  assert.equal(await ui.editor.isVisible(),true);
  assert.equal(await ui.text.inputValue(),'保留的草稿');
  assert.equal(await ui.save.isDisabled(),false);
  await ui.save.click();
  await settle(1,'resolve');
  assert.equal(await ui.editor.isVisible(),false);
  // Reopening the editor exposes the same enabled save label, rather than a stale pending label.
  await ui.add.click();
  assert.equal((await ui.save.textContent()).trim(),'保存记忆');
});

for (const action of ['继续输入','再新增','重开同一条']) {
  test('记忆匣：旧保存成功不收起新草稿 / '+action, async t => {
    const {ui,requests,settle}=await mount(t);
    const opener=action==='重开同一条'?ui.edit:ui.add;
    await opener.click(); await ui.text.fill('已提交'); await ui.save.click();
    if(action==='继续输入') await ui.text.fill('已提交后补充'); else await opener.click();
    const draft=await ui.text.inputValue();
    await settle(0,'resolve');
    assert.equal((await requests())[0].params.text,'已提交');
    assert.equal(await ui.editor.isVisible(),true);
    assert.equal(await ui.text.inputValue(),draft);
    assert.equal(await ui.save.isDisabled(),false);
  });
}

for(const reopen of [false,true]) {
  test('记忆匣：旧保存失败指明上一份，不回滚当前文字 / '+(reopen?'取消再新增':'继续输入'),async t=>{
    const {ui,settle}=await mount(t);
    await ui.add.click(); await ui.text.fill('原稿'); await ui.save.click();
    if(reopen){await ui.cancel.click();assert.equal(await ui.editor.isVisible(),false);await ui.add.click();}
    await ui.text.fill('新文字'); await settle(0,'reject','离线');
    assert.equal(await ui.status.textContent(),'上一份记忆未保存：离线');
    assert.equal(await ui.editor.isVisible(),true);
    assert.equal(await ui.text.inputValue(),'新文字');
    assert.equal(await ui.save.isDisabled(),false);
  });
}

for(const outcome of ['resolve','reject']) {
  test('记忆匣：关后重开，旧响应不影响新保存 / '+outcome,async t=>{
    const {ui,settle,close,open}=await mount(t);
    await ui.add.click(); await ui.text.fill('旧草稿'); await ui.save.click();
    await close(); await open(); await ui.add.click(); await ui.text.fill('另一份'); await ui.save.click();
    const status=await ui.status.textContent();
    await settle(0,outcome,'旧请求失败');
    assert.equal(await ui.status.textContent(),status);
    assert.equal(await ui.editor.isVisible(),true);
    assert.equal(await ui.save.isDisabled(),true);
    await settle(1,'resolve');
    assert.equal(await ui.editor.isVisible(),false);
  });
}
