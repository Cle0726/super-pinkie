import {test} from 'node:test';
import assert from 'node:assert/strict';
import {metrePage} from './helpers/metre-page.mjs';

test('内核独立处理文件签，切换会话和退出 Metre 时清理旧签', async t => {
  const page = await metrePage(t, () => !!window.Pinkie?.metreFileRows, () => {
    const pane = document.createElement('openclaw-chat-pane');
    pane.setAttribute('active', '');
    pane.innerHTML = '<div class="chat-group assistant"><div class="chat-group-messages"><div class="chat-bubble" data-message-id="a"></div></div></div>';
    pane.state = {sessionKey: 'agent:metre:s1', chatMessages: [{role: 'assistant', content:
      ['read', 'edit'].map((name, id) => ({type: 'toolCall', id: String(id), name, arguments: {path: '/p/' + name + '.txt'}}))}]};
    document.body.append(pane);
    window.__pinkieMessageActions = {historyItem: (id, history) => id === 'a' && history[0]};
    window.opened = [];
    window.__pinkieWorkbench = {
      state: {root: '/p'}, show: async () => true, rel: path => path.slice(3),
      open: path => window.opened.push(['open', path]), diff: path => window.opened.push(['diff', path]),
    };
  });
  const rows = page.locator('.pk-mfile-row');
  await rows.first().waitFor({state: 'attached', timeout: 3000});
  assert.equal(await rows.count(), 1);
  await rows.locator('.pk-mfile-chip__text').evaluateAll(nodes => nodes.forEach(node => node.click()));
  assert.deepEqual(await page.evaluate(() => window.opened), [['open', 'read.txt'], ['diff', 'edit.txt']]);
  await page.evaluate(() => {
    const pane = document.querySelector('openclaw-chat-pane');
    pane.state = {sessionKey: 'agent:metre:s2', chatMessages: []};
    window.dispatchEvent(new Event('pinkie:session-selected'));
    document.querySelector('.pk-mfile-chip').click();
  });
  await rows.waitFor({state: 'detached', timeout: 3000});
  assert.equal(await page.evaluate(() => window.opened.length), 2);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<div class="pk-mfile-row"></div>');
    document.documentElement.dataset.laolaoMode = 'project';
    window.dispatchEvent(new Event('laolao:modechange'));
  });
  await rows.waitFor({state: 'detached', timeout: 3000});
});
