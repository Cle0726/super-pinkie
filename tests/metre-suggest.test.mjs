import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {metrePage} from './helpers/metre-page.mjs';

test('下一句建议只由内核挂载', () => {
  for (const file of ['laolao-head.fragment.html', 'regions.json']) {
    assert.doesNotMatch(fs.readFileSync(new URL('../ui/injections/' + file, import.meta.url), 'utf8'), /laolao-metre-suggest\.js/);
  }
});

test('建议只在 Metre 回答结束后出现，点选只填草稿，切会话、打字或关闭偏好后收起', async t => {
  const page = await metrePage(t, () => !!window.Pinkie?.metreSuggest);
  const results = await page.evaluate(async () => {
    const pane = document.createElement('openclaw-chat-pane');
    pane.innerHTML = '<div class="agent-chat__composer-shell"><div class="agent-chat__composer-combobox"><textarea></textarea></div></div>';
    document.body.append(pane);
    const ta = pane.querySelector('textarea');
    const sent = [], drafts = [];
    const state = pane.state = {sessionKey: 's1', chatMessages: [], chatMessage: '',
      handleSendChat() {sent.push(this.chatMessage);}, requestUpdate() {}};
    const fire = (name = 'pinkie:run-view') => window.dispatchEvent(new CustomEvent(name, {detail:{}}));
    const row = () => pane.querySelector('.pk-metre-suggest');
    const answer = (role = 'assistant') => {
      state.chatRunId = 'r';
      fire();
      state.chatMessages = [{role, content: '用 React 还是 Vue？'}];
      state.chatRunId = null;
      fire();
    };
    fire();
    const visible = {beforeRun: !!row()};
    answer();
    fire();
    const info = [row().nextElementSibling.className, row().getAttribute('role'), row().getAttribute('aria-label'),
      ...Array.from(row().children, n => n.textContent)];
    const clicks = [];
    for (const api of [true, false]) {
      if (api) state.handleChatDraftChange = text => {drafts.push(text); state.chatMessage = ta.value = text;};
      else delete state.handleChatDraftChange;
      answer();
      row().children[1].click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      clicks.push([state.chatMessage, !!row(), document.activeElement === ta]);
      state.chatMessage = ta.value = '';
      ta.blur();
    }
    for (const action of ['sending', 'input', 'session', 'mode', 'off']) {
      answer();
      visible[action] = [!!row()];
      if (action === 'sending') {
        state.chatSending = true; fire(); visible[action].push(!!row());
        state.chatSending = false; state.chatMessage = '正在输入'; fire();
      } else if (action === 'input') {
        ta.value = 'x'; ta.dispatchEvent(new Event('input', {bubbles:true}));
      } else if (action === 'session') {
        state.sessionKey = 's2'; fire('pinkie:session-selected');
      } else if (action === 'mode') {
        document.documentElement.dataset.laolaoMode = 'baton'; fire('laolao:modechange');
      } else {
        localStorage.setItem(window.Pinkie.metreSuggest.KEY, 'off');
        window.Pinkie.metreSuggest.check();
      }
      visible[action].push(!!row());
      if (action === 'mode' || action === 'off') {answer(); visible[action].push(!!row());}
      state.chatMessage = ta.value = '';
      document.documentElement.dataset.laolaoMode = 'metre';
    }
    localStorage.removeItem(window.Pinkie.metreSuggest.KEY);
    answer('user'); visible.userOnly = !!row();
    return {visible, info, clicks, drafts, sent};
  });
  assert.deepEqual(results.info, ['agent-chat__composer-shell', 'group', '下一句建议', 'React', 'Vue']);
  assert.deepEqual(results.sent, []);
  assert.deepEqual(results.drafts, ['Vue']);
  assert.deepEqual(results.clicks.map(c => c.slice(0,2)), [['Vue',false],['Vue',false]]);
  assert.equal(results.clicks[0][2], true);
  assert.deepEqual(results.visible, {
    beforeRun: false, userOnly: false,
    sending: [true, false, false],
    input: [true, false],
    session: [true, false],
    mode: [true, false, false],
    off: [true, false, false],
  });
});
