import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

const initScript = () => {
  window.__runNotifyAttempts = 0;
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: class {
      static permission = 'denied';
      constructor() { window.__runNotifyAttempts++; throw new Error('real notices prohibited'); }
      static requestPermission() { window.__runNotifyAttempts++; throw new Error('real permission requests prohibited'); }
    },
  });
};

test('real sidebar keeps a newer background run active after an older final arrives again', {timeout: 120_000}, async t => {
  const ui = installRealControlUi({repoRoot: REPO_ROOT});
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, repoRoot: REPO_ROOT, runDir: ui.runDir});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'long-conversation', 'day', {initScript});
  t.after(() => context.close());
  page.setDefaultTimeout(7000);
  await page.setViewportSize({width: 820, height: 480});
  const row = page.locator('.sidebar-recent-session[data-session-key$=":prev01"]').first();
  await row.waitFor({state: 'attached'});
  const key = await row.getAttribute('data-session-key');
  const originalUrl = page.url();

  const observed = await page.evaluate(key => {
    if (document.hidden || window.webkit?.messageHandlers?.pinkieNotify || window.pywebview?.api?.notify) {
      throw new Error('the browser-only visible fixture is required');
    }
    if (key === new URL(location.href).searchParams.get('session')) throw new Error('a background session is required');
    const sidebarRow = [...document.querySelectorAll('.sidebar-recent-session[data-session-key]')].find(node => node.dataset.sessionKey === key);
    const mark = () => sidebarRow.getAttribute('data-pinkie-run');
    const event = (name, payload) => window.dispatchEvent(new CustomEvent('pinkie:gateway-event', {
      detail: {event: name, payload: {...payload, sessionKey: key}},
    }));
    const phase = (runId, phase) => event('agent', {runId, stream: 'lifecycle', data: {phase}});
    const final = runId => event('chat', {
      runId, state: 'final', message: {role: 'assistant', content: [{type: 'text', text: '合成完成，不运行任务。'}]},
    });

    phase('synthetic-old', 'start');
    const firstRunning = mark();
    final('synthetic-old');
    const firstFinished = mark();
    phase('synthetic-new', 'start');
    const nextRunning = mark();
    phase('synthetic-new', 'end');
    final('synthetic-old');
    const afterStaleFinal = mark();
    phase('synthetic-old', 'end');
    return {firstRunning, firstFinished, nextRunning, afterStaleFinal, afterStaleEnd: mark()};
  }, key);

  // A lifecycle end without a chat final still uses its own delayed completion.
  await page.waitForFunction(key => [...document.querySelectorAll('.sidebar-recent-session[data-session-key]')]
    .some(node => node.dataset.sessionKey === key && node.getAttribute('data-pinkie-run') === 'unread'), key, {timeout: 5000});
  const settled = await row.getAttribute('data-pinkie-run');
  const attempts = await page.evaluate(() => window.__runNotifyAttempts);
  const result = {...observed, settled, attempts};
  t.diagnostic(JSON.stringify(result));
  assert.deepEqual(result, {
    firstRunning: 'running', firstFinished: 'unread', nextRunning: 'running',
    afterStaleFinal: 'running', afterStaleEnd: 'running', settled: 'unread', attempts: 0,
  });
  assert.equal(page.url(), originalUrl);
  assert.deepEqual(pageErrors, []);
});
