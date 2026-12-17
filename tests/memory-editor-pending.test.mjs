import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {setImmediate as settle} from 'node:timers/promises';
import vm from 'node:vm';
import {createDocument} from './fixtures/mini-dom.cjs';

const script = readFileSync(new URL('../ui/injections/laolao-memory.js', import.meta.url), 'utf8');

async function mount() {
  const document = createDocument();
  const requests = [];
  const window = {
    addEventListener() {},
    __laolaoSidebar: {gwRequest(method, params) {
      if (method === 'pinkie.memory.list') return {records: [{id: 'r1', text: '原文'}]};
      assert.equal(method, 'pinkie.memory.remember');
      return new Promise((resolve, reject) => requests.push({params, resolve, reject}));
    }},
  };
  vm.runInNewContext(script, {window, document, location: {search: ''}, URLSearchParams});
  const open = async () => {
    window.__clekkMemoryUI.open();
    await settle();
    const find = selector => document.querySelector(selector);
    const editor = find('.laolao-memory-editor');
    const text = find('[name="text"]');
    return {
      editor, text,
      add: find('.laolao-memory-toolbar button'),
      edit: find('[aria-label="编辑这条记忆"]'),
      cancel: find('.laolao-memory-editor__actions button'),
      save: find('.laolao-memory-editor__actions .laolao-memory-button--primary'),
      status: find('.laolao-memory-status'),
      type(value) { text.value = value; text.dispatch('input'); },
    };
  };
  return {requests, open, close: window.__clekkMemoryUI.close, ui: await open()};
}

test('记忆匣：保存连点只发一次，失败保留草稿并允许重试', async () => {
  const {ui, requests} = await mount();
  ui.add.click();
  ui.type('保留的草稿');
  ui.save.click();
  ui.save.click();
  assert.equal(requests.length, 1);
  assert.equal(ui.save.disabled, true);
  assert.equal(ui.save.textContent, '保存中…');
  requests[0].reject(new Error('离线'));
  await settle();
  assert.equal(ui.status.textContent, '离线');
  assert.equal(ui.editor.hidden, false);
  assert.equal(ui.text.value, '保留的草稿');
  assert.equal(ui.save.disabled, false);
  ui.save.click();
  requests[1].resolve({});
  await settle();
  assert.equal(ui.editor.hidden, true);
  assert.equal(ui.save.textContent, '保存记忆');
});

for (const action of ['继续输入', '再新增', '重开同一条']) {
  test('记忆匣：旧保存成功不收起新草稿 / ' + action, async () => {
    const {ui, requests} = await mount();
    const opener = action === '重开同一条' ? ui.edit : ui.add;
    opener.click();
    ui.type('已提交');
    ui.save.click();
    if (action === '继续输入') ui.type('已提交后补充');
    else opener.click();
    const draft = ui.text.value;
    requests[0].resolve({});
    await settle();
    assert.equal(requests[0].params.text, '已提交');
    assert.equal(ui.editor.hidden, false);
    assert.equal(ui.text.value, draft);
    assert.equal(ui.save.disabled, false);
  });
}

for (const reopen of [false, true]) {
  test('记忆匣：旧保存失败指明上一份，不回滚当前文字 / ' + (reopen ? '取消再新增' : '继续输入'), async () => {
    const {ui, requests} = await mount();
    ui.add.click();
    ui.type('原稿');
    ui.save.click();
    if (reopen) {
      ui.cancel.click();
      assert.equal(ui.editor.hidden, true);
      ui.add.click();
    }
    ui.type('新文字');
    requests[0].reject(new Error('离线'));
    await settle();
    assert.equal(ui.status.textContent, '上一份记忆未保存：离线');
    assert.equal(ui.editor.hidden, false);
    assert.equal(ui.text.value, '新文字');
    assert.equal(ui.save.disabled, false);
  });
}

for (const outcome of ['resolve', 'reject']) {
  test('记忆匣：关后重开，旧响应不影响新保存 / ' + outcome, async () => {
    const {ui, requests, close, open} = await mount();
    ui.add.click();
    ui.type('旧草稿');
    ui.save.click();
    close();
    const next = await open();
    next.add.click();
    next.type('另一份');
    next.save.click();
    const status = next.status.textContent;
    requests[0][outcome](new Error('旧请求失败'));
    await settle();
    assert.equal(next.status.textContent, status);
    assert.equal(next.editor.hidden, false);
    assert.equal(next.save.disabled, true);
    assert.equal(next.text.value, '另一份');
    requests[1].resolve({});
    await settle();
    assert.equal(next.editor.hidden, true);
  });
}
