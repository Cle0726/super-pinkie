import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('原生预取只缓存同源静态路由，聚焦和悬停去重且不超过上限', async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => installed.cleanup());
  const server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  t.after(() => server.close());
  const {context, page} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day');
  try {
    const result = await page.evaluate(() => {
      const hints = () => [...document.querySelectorAll('link[data-laolao-route-warmup]')];
      const before = hints().length;
      const a = document.createElement('a');
      document.body.append(a);
      const hover = href => {
        a.href = href;
        a.dispatchEvent(new Event('pointerover', {bubbles: true}));
      };
      for (const href of ['/chat/test', '/settings?session=demo', '/__openclaw__/config',
        'https://outside.invalid/check', '/settings#skip']) hover(href);
      const blocked = hints().length;
      a.href = '/settings?warmup=focus';
      a.focus();
      hover(a.href);
      const focus = hints().filter(link => link.href === a.href).length;
      for (let i = 0; i < 10; i++) hover('/usage?warmup=' + i);
      a.remove();
      return {before, blocked, focus, total: hints().length,
        low: hints().every(link => link.rel === 'prefetch' && link.fetchPriority === 'low')};
    });
    assert.equal(result.blocked, result.before);
    assert.equal(result.focus, 1);
    assert.equal(result.total, 8);
    assert.ok(result.low);
  } finally {
    await context.close();
  }
});
