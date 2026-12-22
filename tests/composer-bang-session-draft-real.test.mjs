import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';

const injection = name => fileURLToPath(new URL(`../ui/injections/${name}`, import.meta.url));

const a = 'agent:project:dashboard:harness0001', b = 'agent:project:dashboard:prev01';

test('a refused command restores only the originating empty draft, not a newer draft', {timeout: 120_000}, async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({viewport: {width: 820, height: 700}});
  t.after(() => context.close());
  const url = 'https://composer-bang-fixture.invalid/?session=' + encodeURIComponent(a);
  const page = await context.newPage();
  await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
    ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
    : route.abort());
  await page.goto(url);
  await page.setContent(`<!doctype html><html data-laolao-mode="project" data-theme-mode="light"><body>
    <openclaw-chat-pane active><form class="agent-chat__composer-combobox"><textarea aria-label="聊天输入"></textarea></form></openclaw-chat-pane>
  </body></html>`);
  await page.addStyleTag({path: injection('laolao-composer-bang.css')});
  page.setDefaultTimeout(7000);
  // The fixture supplies the host's draft/submit boundary, not the injection's refusal logic.
  await page.evaluate(initial => {
    const pane = document.querySelector('openclaw-chat-pane');
    const input = pane.querySelector('textarea');
    const trace = window.__bangFixture = {runs: [], forwarded: 0, replies: []};
    pane.state = {sessionKey: initial, chatMessage: ''};
    const select = key => { pane.state.sessionKey = key; pane.state.chatMessage = input.value = ''; };
    window.__laolaoSidebar = {
      navigateSession: select,
      gwRequest(method, params) {
        if (method === 'pinkie.shell.config.get') return Promise.resolve({enabled: true});
        if (method !== 'pinkie.shell.run') throw new Error('Unexpected fixture RPC: ' + method);
        trace.runs.push(params);
        return new Promise((resolve, reject) => trace.replies.push(() => reject(new Error('合成拒绝'))));
      },
    };
    input.addEventListener('input', () => { pane.state.chatMessage = input.value; });
    input.addEventListener('keydown', async event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const key = pane.state.sessionKey, message = input.value;
      pane.state.chatMessage = input.value = '';
      if (await window.Pinkie.composerBang.intercept(key, {params: {message}}, () => {}) !== true) trace.forwarded++;
    });
  }, a);
  await page.addScriptTag({path: injection('laolao-composer-bang.js')});
  const draft = page.locator('openclaw-chat-pane .agent-chat__composer-combobox textarea').first();
  const command = '!synthetic-never-executes';
  const run = async n => {
    await draft.fill(command);
    await draft.press("Enter");
    await page.waitForFunction(n => window.__bangFixture.replies.length === n, n, {timeout: 7000});
  };
  const reject = n => page.evaluate(async n => {
    window.__bangFixture.replies[n - 1]();
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
    await new Promise(resolve => requestAnimationFrame(resolve));
  }, n);
  const go = async key => {
    await page.evaluate(key => window.__laolaoSidebar.navigateSession(key), key);
    await page.waitForFunction(key => document.querySelector('openclaw-chat-pane')?.state?.sessionKey === key, key, {timeout:7000});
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
