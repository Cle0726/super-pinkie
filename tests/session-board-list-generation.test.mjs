import {before, test} from 'node:test';
import assert from 'node:assert/strict';
import {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

let installed, server, browser;
before(async (t) => {
  t.after(async () => {
    try { await browser?.close(); }
    finally { try { await server?.close(); } finally { installed?.cleanup(); } }
  });
  installed = installRealControlUi();
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  assert.notEqual(server.port, 18789);
  browser = await launchRealBrowser();
}, {timeout: 240_000});

async function fixture(t) {
  // Keep the real app and its synthetic gateway, but do not execute the old
  // data layer. Exercise the same singleton contract the Metre board reads.
  const nativeOnly = {
    async newContext(options) {
      const ctx = await browser.newContext(options);
      await ctx.routeWebSocket('**/*', socket => socket.close());
      await ctx.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.origin) return route.abort();
        if (url.pathname.endsWith('/laolao-session-board-data.js')) {
          return route.fulfill({contentType: 'text/javascript', body: '/* deliberately excluded: native session board data */'});
        }
        return route.continue();
      });
      return ctx;
    },
  };
  const {context, page, pageErrors, failedRequests} = await openRealScenePage(nativeOnly, server.origin, 'home-chat', 'day');
  t.after(async () => {
    try { assert.deepEqual(pageErrors, []); assert.deepEqual(failedRequests, []); }
    finally { await context.close(); }
  });
  await assertRealPageLoaded(page);
  await page.waitForFunction(() => typeof window.Pinkie?.sessionBoard?.handleReady === 'function' && typeof window.__laolaoSidebar?.gwRequest === 'function');
  return page;
}

async function run(page, kind) {
  return page.evaluate(async action => {
    const board = window.Pinkie.sessionBoard;
    const host = window.__laolaoSidebar;
    const original = host.gwRequest;
    const reads = [];
    const seen = [];
    const unsubscribe = board.subscribe(view => seen.push(view.rows[0]?.title));
    board.stop();
    host.gwRequest = function (method, params, timeout) {
      if (method === 'sessions.list' && params?.limit === 200 && params.includeLastMessage === true) {
        return new Promise(resolve => reads.push(label => resolve({
          sessions: [{key: 'agent:main:synthetic-board', label, hasActiveRun: true}],
        })));
      }
      return original.call(this, method, params, timeout);
    };
    try {
      const opening = board.start();
      if (action === 'reopen') board.stop();
      const second = action === 'reopen' ? board.start() : board.handleReady();
      const count = reads.length;
      if (count !== 2) throw new Error('expected exactly two controlled session list requests, got ' + count);
      if (action === 'reopen') {
        reads[0]('stale');
        await opening;
        const whilePending = board.view().rows.length;
        reads[1]('current');
        await second;
        return {count, whilePending, seen, final: board.view().rows[0]?.title};
      }
      reads[1]('current');
      await second;
      const afterReconnect = board.view().rows[0]?.title;
      reads[0]('stale');
      await opening;
      return {count, afterReconnect, final: board.view().rows[0]?.title};
    } finally {
      unsubscribe();
      board.stop();
      host.gwRequest = original;
      // Settle any pending mock reads when an assertion stopped the probe.
      for (const resolve of reads) resolve('cleanup');
    }
  }, kind);
}

test('a slow initial list cannot replace the list obtained on reconnect', {timeout: 60_000}, async t => {
  const result = await run(await fixture(t), 'reconnect');
  assert.equal(result.count, 2);
  assert.equal(result.afterReconnect, 'current');
  assert.equal(result.final, 'current');
});

test('reopening the board must not briefly paint the prior opening’s pending list', {timeout: 60_000}, async t => {
  const result = await run(await fixture(t), 'reopen');
  assert.equal(result.count, 2);
  assert.equal(result.whilePending, 0);
  assert.ok(!result.seen.includes('stale'));
  assert.equal(result.final, 'current');
});
