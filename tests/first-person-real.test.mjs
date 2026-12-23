import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('内核只改助手正文，保留代码、工具和用户原文，切到 Metre 恢复原节点', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const {context, page} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day');
  try {
    const {renderFirstPerson} = await import('../services/mode-architecture/first-person.mjs');
    const examples = ['我来帮你', '我们一起看看，我先打开', '我改了 `print("我")`', '见 https://a.cn/我/b 我'];
    const result = await page.evaluate(inputs => {
      const api = window.Pinkie.firstPerson;
      const root = document.createElement('div');
      root.innerHTML = '<div class="chat-group assistant"><span>我来帮你</span><code>我</code><pre>我</pre><span class="chat-tool-card">我</span></div><div class="chat-group user">我来帮你</div>';
      document.body.append(root);
      const text = root.querySelector('span').firstChild;
      api.renderTree(root);
      const shown = [...root.querySelectorAll('span, code, pre, .user')].map(node => node.textContent);
      document.documentElement.setAttribute('data-laolao-mode', 'metre');
      window.dispatchEvent(new CustomEvent('laolao:modechange'));
      api.renderTree(root);
      return {shown, same: text === root.querySelector('span').firstChild, restored: text.nodeValue,
        rules: inputs.map(input => api.render(input))};
    }, examples);
    assert.deepEqual(result.rules, examples.map(input => renderFirstPerson(input)));
    assert.deepEqual(result.shown, ['碧琪来帮你', '我', '我', '我', '我来帮你']);
    assert.equal(result.same, true);
    assert.equal(result.restored, '我来帮你');
  } finally {
    await context.close();
  }
});
