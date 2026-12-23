import assert from 'node:assert/strict';
import test from 'node:test';
import {
  installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

const a = 'agent:project:dashboard:harness0001', b = 'agent:project:dashboard:prev01';

// Intercept at the synthetic gateway, below the real sidebar send queue and native interceptor.
// Shell commands never leave the browser; a fallthrough to the model is counted and refused.
function stubShell() {
  let socket = window.WebSocket;
  const trace = window.__bangFixture = {runs: [], forwarded: 0, replies: []};
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => socket, set(type) {
    socket = type;
    if (!Object.hasOwn(type.prototype, '_raw')) return;
    Object.defineProperty(window, 'WebSocket', {configurable: true, writable: true, value: type});
    const send = type.prototype.send;
    type.prototype.send = function (data) {
      let q;
      try { q = JSON.parse(data); } catch { return send.call(this, data); }
      const reply = (ok, body) => this._raw({type: 'res', id: q.id, ok,
        ...(ok ? {payload: body} : {error: {message: body}})});
      if (q.method === 'pinkie.shell.config.get') {
        queueMicrotask(() => reply(true, {enabled: true}));
      } else if (q.method === 'pinkie.shell.run') {
        trace.runs.push(q.params);
        trace.replies.push(() => reply(false, '合成拒绝'));
      } else if (q.method === 'chat.send' || q.method === 'sessions.send') {
        trace.forwarded++;
        queueMicrotask(() => reply(false, 'fixture forbids forwarding'));
      } else {
        return send.call(this, data);
      }
    };
  }});
}

test('a refused command restores only the originating empty draft, not a newer draft', {timeout: 120_000}, async t => {
  const ui = installRealControlUi();
  t.after(() => ui.cleanup());
  const server = await startRealUiServer({controlUiDir: ui.controlUiDir, runDir: ui.runDir, ports: [0]});
  t.after(() => server.close());
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const {context, page} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', 'day', {initScript: stubShell});
  t.after(() => context.close());
  await page.setViewportSize({width: 820, height: 700});
  page.setDefaultTimeout(7000);
  assert.equal(await page.evaluate(() =>
    typeof Object.getOwnPropertyDescriptor(window.Pinkie ?? {}, 'composerBang')?.get),
    'function', 'the shipped native boot owns the bridge, not a legacy injection');
  const draft = page.locator('openclaw-chat-pane .agent-chat__composer-combobox textarea').first();
  const command = '!synthetic-never-executes';
  const run = async n => {
    await draft.fill(command);
    await draft.press('Enter');
    await page.waitForFunction(n => window.__bangFixture.replies.length === n, n, {timeout: 7000});
  };
  const reject = n => page.evaluate(async n => {
    window.__bangFixture.replies[n - 1]();
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
    await new Promise(resolve => requestAnimationFrame(resolve));
  }, n);
  const go = async key => {
    await page.evaluate(key => window.__laolaoSidebar.navigateSession(key), key);
    await page.waitForFunction(key => document.querySelector('openclaw-chat-pane')?.state?.sessionKey === key, key, {timeout: 7000});
  };

  await run(1);
  await go(b);
  await draft.fill('合成 B 的草稿');
  await reject(1);
  assert.equal(await draft.inputValue(), '合成 B 的草稿', 'A refusal must not overwrite B');
  assert.equal(await page.locator('.laolao-composer-bang__hint').count(), 0, 'A refusal does not appear in B');

  await go(a);
  await run(2);
  await draft.fill('合成 A 的新草稿');
  await reject(2);
  assert.equal(await draft.inputValue(), '合成 A 的新草稿', 'a newer draft in the same session also wins');

  await run(3);
  await reject(3);
  assert.equal(await draft.inputValue(), command, 'a retry is convenient when the original draft is still empty');
  assert.deepEqual(await page.evaluate(() => ({keys: window.__bangFixture.runs.map(x => x.sessionKey),
    forwarded: window.__bangFixture.forwarded})), {keys: [a, a, a], forwarded: 0});
});
