import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT, REAL_LONG_HISTORY, FROZEN_TIME_MS, sceneMeta, installRealControlUi, launchRealBrowser, startRealUiServer,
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
  // Keep the existing long-conversation session/history and sidebar rows, but
  // boot only the actual app requirements of this behavioral test. The visual
  // fixture's font/layout/usage settling is unrelated to gateway delivery.
  const meta = sceneMeta('long-conversation');
  const context = await browser.newContext({
    viewport: {width: 820, height: 480}, locale: 'zh-CN',
    colorScheme: 'light', reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  t.after(() => context.close());
  await context.addInitScript(initScript);
  await context.addInitScript(({meta, history, now}) => {
    const gatewayUrl = location.origin.replace(/^http/, 'ws');
    const settings = JSON.stringify({
      gatewayUrl, token: 'notify-fixture', sessionKey: meta.sessionKey,
      lastActiveSessionKey: meta.sessionKey, themeMode: 'light', navCollapsed: false, navWidth: 238,
    });
    localStorage.setItem('openclaw.control.settings.v1', settings);
    localStorage.setItem('openclaw.control.settings.v1:' + gatewayUrl, settings);
    localStorage.setItem('openclaw.control.currentGateway.v1:' + gatewayUrl, gatewayUrl);
    localStorage.setItem('openclaw.i18n.locale', 'zh-CN');
    localStorage.setItem('laolao:active-mode', meta.mode);
    localStorage.setItem('laolao.workspaceMode.v1', meta.mode);
    localStorage.setItem('laolao:last-session:' + meta.mode, meta.sessionKey);
    localStorage.setItem('pinkie.motion.reduce.v1', '1');
    localStorage.setItem('laolao:motion-preference', 'reduce');
    localStorage.setItem('pinkie-buddy-prefs-v1', JSON.stringify({ambient: false, narrate: false, quotes: false}));
    sessionStorage.setItem('laolao:startup-home-seen', '1');
    window.__fakeSeedHistory = history;
    window.__fakeExtraSessions = [
      {key: 'agent:' + meta.agentId + ':dashboard:prev01', sessionId: 'harness-prev-01',
        label: '视觉基线与热点核对', displayName: '视觉基线与热点核对', updatedAt: now - 120_000, agentId: meta.agentId},
      {key: 'agent:' + meta.agentId + ':dashboard:prev02', sessionId: 'harness-prev-02',
        label: '工作台布局回归记录', displayName: '工作台布局回归记录', updatedAt: now - 3600_000, agentId: meta.agentId},
    ];
  }, {meta, history: REAL_LONG_HISTORY, now: FROZEN_TIME_MS});
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error)));
  await page.goto(server.origin + '/chat?harnessSession=active&session=' + encodeURIComponent(meta.sessionKey),
    {waitUntil: 'domcontentloaded', timeout: 60_000});
  await page.waitForFunction(() => !!document.querySelector('openclaw-chat-pane') &&
    !document.querySelector('#laolao-splash'), null, {timeout: 60_000});
  page.setDefaultTimeout(7000);
  const row = page.locator('.sidebar-recent-session[data-session-key$=":prev01"]').first();
  await row.waitFor({state: 'attached'});
  const key = await row.getAttribute('data-session-key');
  const originalUrl = page.url();
  await page.waitForFunction(() =>
    window.__pinkieRunNotify?.[Symbol.for('cle-core.run-notify.native')] === true &&
    document.querySelector('openclaw-app-shell')?.context?.gateway &&
    [...window.__fake.state.sockets].some(socket => socket.readyState === 1 && socket.subscribedSessions));

  // Freeze time only after the actual page and gateway have booted. A slow
  // host must not run the 2.5s completion timer while sampling the stale-event
  // sequence. Advance only two render frames per mark, then run the real
  // controller timer; the strict delayed-unread assertion below still applies.
  const clockStart = 1800000000000;
  await page.clock.install({time: new Date(clockStart)});
  await page.clock.pauseAt(new Date(clockStart + 60_000));
  const fixture = await page.evaluateHandle(key => {
    if (document.hidden || window.webkit?.messageHandlers?.pinkieNotify || window.pywebview?.api?.notify) {
      throw new Error('the browser-only visible fixture is required');
    }
    if (key === new URL(location.href).searchParams.get('session')) throw new Error('a background session is required');
    const mark = () => [...document.querySelectorAll('.sidebar-recent-session[data-session-key]')]
      .find(node => node.dataset.sessionKey === key)?.getAttribute('data-pinkie-run');
    // Deliver gateway frames through the connected ApplicationGateway, not the
    // retired Product's DOM event transport. No real network or task is used.
    const sockets = [...window.__fake.state.sockets].filter(socket => socket.readyState === 1 && socket.subscribedSessions);
    if (sockets.length === 0) throw new Error('a subscribed application gateway is required');
    const event = (name, payload) => {
      for (const socket of sockets) socket._event(name, {...payload, sessionKey: key});
    };
    const phase = (runId, phase) => event('agent', {runId, stream: 'lifecycle', data: {phase}});
    const final = runId => event('chat', {
      runId, state: 'final', message: {role: 'assistant', content: [{type: 'text', text: '合成完成，不运行任务。'}]},
    });

    return {phase, final, mark};
  }, key);

  let observed;
  try {
    const phase = (runId, phase) => fixture.evaluate((f, args) => f.phase(...args), [runId, phase]);
    const final = runId => fixture.evaluate((f, runId) => f.final(runId), runId);
    const mark = async () => {
      // Let native Lit render and its frame callbacks run, without consuming
      // the grace period for a delayed lifecycle completion.
      await page.clock.runFor(40);
      return fixture.evaluate(f => f.mark());
    };
    await phase('synthetic-old', 'start');
    const firstRunning = await mark();
    await final('synthetic-old');
    const firstFinished = await mark();
    await phase('synthetic-new', 'start');
    const nextRunning = await mark();
    await phase('synthetic-new', 'end');
    await final('synthetic-old');
    const afterStaleFinal = await mark();
    await phase('synthetic-old', 'end');
    observed = {firstRunning, firstFinished, nextRunning, afterStaleFinal, afterStaleEnd: await mark()};
    // A lifecycle end without chat final uses its own delayed completion.
    await page.clock.runFor(2500);
    assert.equal(await fixture.evaluate(f => f.mark()), 'unread', 'the newer lifecycle timer settles within its own grace period');
  } finally {
    await fixture.dispose();
    await page.clock.resume();
  }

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
