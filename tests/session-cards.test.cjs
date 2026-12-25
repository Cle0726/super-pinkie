const assert = require('node:assert/strict');
const {before, test} = require('node:test');

// Run the actual published Core compatibility API. No source extraction or
// reimplementation: the legacy card script is deliberately not executed, even
// in an installation that still carries it for other consumers.
let installed, server, browser, context, page, pageErrors, failedRequests;
before(async (t) => {
  t.after(async () => {
    try { await context?.close(); }
    finally {
      try { await browser?.close(); }
      finally { try { await server?.close(); } finally { installed?.cleanup(); } }
    }
    if (pageErrors) assert.deepEqual(pageErrors, []);
    if (failedRequests) assert.deepEqual(failedRequests, []);
  });
  const {assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} = await import('./visual/lib/real-harness.mjs');
  installed = installRealControlUi();
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  assert.notEqual(server.port, 18789);
  browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  const nativeOnly = {
    async newContext(options) {
      const ctx = await browser.newContext(options);
      await ctx.routeWebSocket('**/*', socket => socket.close());
      await ctx.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== server.origin) return route.abort();
        if (url.pathname.endsWith('/laolao-session-cards.js')) {
          return route.fulfill({contentType: 'text/javascript', body: '/* deliberately excluded: native compatibility contract */'});
        }
        return route.continue();
      });
      return ctx;
    },
  };
  ({context, page, pageErrors, failedRequests} = await openRealScenePage(nativeOnly, server.origin, 'home-chat', 'day'));
  await assertRealPageLoaded(page);
  await page.waitForFunction(() => typeof window.PinkieSessionCards?.forkEntryId === 'function');
  assert.equal(await page.evaluate(() => typeof window.__pinkieStartSessionCards), 'function', 'compiled native runtime is present');
}, {timeout: 240_000});

const call = (method, ...args) => page.evaluate(({method, args}) => window.PinkieSessionCards[method](...args), {method, args});
const proposal = {kind: 'proposal', state: 'pending', expiresAt: 2000};

test('offer and initiative cards expose exactly their intended actions', async () => {
  assert.deepEqual(await call('cardActions', {...proposal, initiation: 'offer'}, 1000), [['start', '开新会话'], ['here', '就在这里做']]);
  assert.deepEqual(await call('cardActions', {...proposal, initiation: 'own_initiative'}, 1000), [['start', '开始'], ['dismiss', '不用了']]);
});

test('reports, expired cards and previously handled cards offer no action', async () => {
  assert.equal(await call('proposalState', proposal, 2000), 'expired');
  assert.equal(await call('proposalState', {...proposal, state: 'started'}, 2000), 'started');
  for (const card of [proposal, {...proposal, state: 'dismissed'}, {...proposal, state: 'here'}, {kind: 'report'}]) {
    assert.deepEqual(await call('cardActions', card, 2000), []);
  }
});

test('cards use exact entry anchors and fall back to the nearest dated message', async () => {
  const messages = [{ids:['msg:old'],at:1000},{ids:['msg:new'],at:5000}];
  assert.equal(await call('chooseAnchor', {anchor:{entryId:'old'},createdAt:4900}, messages), 0);
  assert.equal(await call('chooseAnchor', {createdAt:4900}, messages), 1);
  assert.equal(await call('chooseAnchor', {createdAt:4900}, [{ids:[],at:NaN}]), -1);
});

test('fork uses real message identifiers, not generated timestamp placeholders', async () => {
  const history=[{role:'assistant',id:'ui-id',timestamp:123,__openclaw:{id:'entry-id'}},
    {role:'assistant',timestamp:456,__openclaw:{id:'other-entry'}}];
  assert.equal(await call('forkEntryId', 'msg:ui-id', history), 'entry-id');
  assert.equal(await call('forkEntryId', 'msg:assistant:456:1', history), 'other-entry');
  assert.equal(await call('forkEntryId', 'msg:assistant:456:0', history), 'other-entry');
  assert.equal(await call('forkEntryId', 'msg:assistant:123:2', history), '');
  assert.equal(await call('forkEntryId', 'msg:assistant:456:0', [...history,history[1]]), '');
  assert.equal(await call('forkEntryId', 'msg:a1b2c3', []), '');
  assert.equal(await call('forkEntryId', 'stream:live', history), '');
});

test('card alignment follows assistant text while staying inside the composer', async () => {
  const input = {left: 100, right: 900, width: 800};
  assert.deepEqual(await call('cardMeasure', input, {left: 140, right: 920, width: 780}), {left: 140, width: 760});
  assert.deepEqual(await call('cardMeasure', input, {left: 0, right: 0, width: 0}), {left: 100, width: 800});
  assert.equal(await call('cardMeasure', {left: 0, right: 0, width: 0}, null), null);
});

test('pinkie_sessions confirmation cards: confirm / skip while pending, nothing once handled or expired', async () => {
  const card = {kind: 'manage', action: 'archive', actionName: '归档', targetTitle: '做网站', state: 'pending', expiresAt: 2000};
  assert.deepEqual(await call('cardActions', card, 1000), [['run', '确认归档'], ['dismiss', '不用了']]);
  assert.deepEqual(await call('cardActions', card, 2000), []);
  for (const state of ['done', 'failed', 'dismissed']) assert.deepEqual(await call('cardActions', {...card, state}, 1000), []);
  assert.equal(await call('manageSummary', card), '归档「做网站」');
  assert.equal(await call('manageSummary', {...card, action: 'rename', actionName: '改名', title: '新名'}), '改名「做网站」 → 「新名」');
});
