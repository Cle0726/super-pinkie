import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('原生会话工作区保留交付物和资料，过程文件可展开再收起', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const {context, page} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day');
  try {
    // Supply a session list to the real Lit renderer without reading any host workspace.
    await page.evaluate(() => {
      const pane = document.querySelector('openclaw-chat-pane');
      const state = pane.state;
      const files = [
        {path: 'outputs/done.pdf', kind: 'modified'},
        {path: 'logs/debug.txt', kind: 'modified'},
        {path: 'uploads/demo.txt', kind: 'read'},
        {path: 'AGENTS.md', kind: 'read', size: 122},
      ];
      Object.assign(state.sessionWorkspaceState, {
        collapsed: false, loading: false, list: {sessionKey: state.sessionKey, artifacts: [], files},
      });
      pane.requestUpdate();
    });
    const rail = page.locator('.chat-workspace-rail[data-laolao-workspace-focus="1"]');
    const toggle = rail.locator('.laolao-workspace-focus__toggle');
    await toggle.waitFor({state: 'attached', timeout: 5000});
    const rows = () => rail.locator('.chat-workspace-rail__file').evaluateAll(items =>
      items.map(row => [row.dataset.laolaoFocusKind, getComputedStyle(row).display !== 'none']));
    const folded = [['delivery', true], ['internal', false], ['material', true], ['internal', false]];
    assert.deepEqual(await rows(), folded);
    assert.equal(await toggle.textContent(), '显示过程 / 系统文件（2）');
    await toggle.evaluate(button => button.click());
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await rows(), folded.map(([kind]) => [kind, true]));
    await toggle.evaluate(button => button.click());
    assert.deepEqual(await rows(), folded);
  } finally {
    await context.close();
  }
});
