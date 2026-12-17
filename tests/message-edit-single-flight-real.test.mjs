import assert from 'node:assert/strict';
import test, {after, before} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';
import {KEY, openFixturePage, until} from './helpers/side-by-side-fixture.mjs';

const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
let browser;
before(async () => { browser = await playwright()[engine].launch({headless: true}); });
after(async () => { await browser?.close(); });

async function withEditor(run) {
  const {page, close} = await openFixturePage(browser);
  try {
    await page.evaluate(() => {
      const rpc = window.__laolaoSidebar.gwRequest;
      const edits = [], replies = [];
      Object.assign(window.__test, {edits, replies});
      window.__laolaoSidebar.gwRequest = (method, params) => {
        if (method !== 'pinkie.chat.edit') return rpc(method, params);
        edits.push(params);
        return new Promise((resolve, reject) => replies.push({resolve, reject}));
      };
    });
    const bubble = page.locator('.chat-group.user .chat-bubble');
    const input = bubble.getByRole('textbox', {name: '修改这条消息'});
    const send = bubble.locator('.pinkie-msg-edit__send');
    const open = async text => {
      await bubble.hover();
      await bubble.getByRole('button', {name: '编辑'}).click();
      await input.fill(text);
    };
    const edits = () => page.evaluate(() => window.__test.edits);
    const reply = result => page.evaluate(result => {
      const next = window.__test.replies.shift();
      if (result === 'offline') next.reject(new Error('模拟断线'));
      else next.resolve({ok: result === 'ok', error: '模拟拒绝'});
    }, result);
    await open('稿件 A');
    await run({page, bubble, input, send, open, edits, reply});
    assert.equal(await page.evaluate(() => window.__test.calls.some(c => c.method === 'native-send')), false);
  } finally { await close(); }
}

const edit = text => ({key: KEY, entryId: 'E-u1', text});
for (const trigger of ['Control+Enter', 'Meta+Enter', 'click']) {
  test(`编辑：${trigger} 发送中再按快捷键不重复提交，拒绝后可重试（${engine}）`, {timeout: 30_000}, () =>
    withEditor(async ({page, input, send, edits, reply}) => {
      if (trigger === 'click') await send.click();
      else await input.press(trigger);
      assert.equal(await send.isDisabled(), true);
      assert.equal(await send.textContent(), '发送中…');
      await input.press('Control+Enter');
      await input.press('Meta+Enter');
      assert.deepEqual(await edits(), [edit('稿件 A')]);
      assert.equal(await input.isEditable(), false);
      const offline = trigger === 'click';
      await reply(offline ? 'offline' : 'fail');
      await until(page, () => !document.querySelector('.pinkie-msg-edit__send')?.disabled);
      assert.deepEqual(await page.evaluate(() => window.__test.toasts), [offline ? '模拟断线' : '模拟拒绝']);
      assert.equal(await input.inputValue(), '稿件 A');
      assert.equal(await input.isEditable(), true);
      await input.fill('稿件 B');
      await input.press('Control+Enter');
      assert.deepEqual(await edits(), [edit('稿件 A'), edit('稿件 B')]);
      await reply('ok');
      await input.waitFor({state: 'detached'});
      assert.equal(await page.evaluate(() => window.__test.calls.filter(c => c.method === 'chat.history').length), 1);
    }));
}

for (const late of ['ok', 'offline']) {
  test(`编辑：取消重开后，旧提交的 ${late} 回执不能覆盖新编辑（${engine}）`, {timeout: 30_000}, () =>
    withEditor(async ({page, bubble, input, send, open, edits, reply}) => {
      await input.press('Control+Enter');
      await input.press('Escape');
      await open('稿件 B');
      await reply(late);
      assert.equal(await bubble.getAttribute('data-pinkie-editing'), '1');
      assert.equal(await input.inputValue(), '稿件 B');
      assert.equal(await send.isEnabled(), true);
      assert.deepEqual(await page.evaluate(() => window.__test.toasts), []);
      assert.equal(await page.evaluate(() => window.__test.calls.some(c => c.method === 'chat.history')), false);
      await send.click();
      assert.deepEqual(await edits(), [edit('稿件 A'), edit('稿件 B')]);
      await reply('ok');
      await input.waitFor({state: 'detached'});
    }));
}

test(`编辑：等待旧版历史时重开，不能重复提交或被迟到的历史回刷（${engine}）`, {timeout: 30_000}, () =>
  withEditor(async ({page, bubble, input, open, edits, reply}) => {
    await page.evaluate(() => {
      const rpc = window.__laolaoSidebar.gwRequest;
      window.__laolaoSidebar.gwRequest = (method, params) => {
        if (method === 'chat.history' && !window.__test.finishHistory) {
          return new Promise(resolve => { window.__test.finishHistory = () => resolve({messages: []}); });
        }
        return rpc(method, params);
      };
    });
    await input.press('Meta+Enter');
    await reply('ok');
    await until(page, () => Boolean(window.__test.finishHistory));
    await bubble.getByRole('button', {name: '取消'}).click();
    await open('稿件 B');
    await input.press('Control+Enter');
    assert.deepEqual(await edits(), [edit('稿件 A')]);
    await page.evaluate(() => window.__test.finishHistory());
    assert.equal(await page.evaluate(() => document.getElementById('pane').state.chatMessages[0]?.id), 'u1');
    assert.equal(await bubble.getAttribute('data-pinkie-editing'), '1');
    assert.equal(await input.inputValue(), '稿件 B');
    await input.press('Meta+Enter');
    assert.deepEqual(await edits(), [edit('稿件 A'), edit('稿件 B')]);
    await reply('ok');
    await input.waitFor({state: 'detached'});
  }));
