import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('整理上下文只用一个内核画布，开始和完成时均无需加载旧脚本', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const {context, page} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day');
  try {
    const result = await page.evaluate(() => {
      const slot = document.querySelector('[data-pinkie-compaction]');
      const sessionKey = slot.dataset.pinkieCompaction;
      const glyph = window.Pinkie.compactionGlyph;
      const dispatch = phase => {
        window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {
          detail: {event: 'session.operation', payload: {
            sessionKey, operation: 'compact', operationId: 'synthetic-1', phase, completed: phase === 'end',
          }},
        }));
        return [glyph.status().phase, slot.querySelectorAll('.laolao-compaction-notice__icon canvas').length];
      };
      const start = dispatch('start');
      const canvas = slot.querySelector('canvas');
      const end = dispatch('end');
      return {start, end, same: canvas === slot.querySelector('canvas'),
        legacy: document.querySelectorAll('script[src*="laolao-compaction-glyph"]').length};
    });
    assert.deepEqual(result, {start: ['active', 1], end: ['complete', 1], same: true, legacy: 0});
  } finally {
    await context.close();
  }
});
