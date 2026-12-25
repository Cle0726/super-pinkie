import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';
import {aliasNativeSessionPanes, bootNativeSessionTools} from './helpers/native-session-tools-fixture.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {waitFirstFrame} from './helpers/browser-first-frame.mjs';

const skin = fileURLToPath(new URL('../ui/injections/laolao-metre-skin.css', import.meta.url));
const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';

// Launch and the first paint happen outside the test budget, as in
// metre-sidebar-e2e / tool-images-e2e (see tests/helpers/browser-first-frame.mjs).
let browser;
before(async () => {
  browser = await launchRealBrowser(engine, playwright());
  await waitFirstFrame(browser, `metre-switch-e2e (${engine})`);
}, {timeout: 120_000});
after(async () => { await browser?.close(); });

test(`Metre saves the active composer’s strategy before a message can send (${engine})`, {timeout: 30_000}, async () => {
  const page = await browser.newPage();
  try {
    page.setDefaultTimeout(12_000);
    await page.route('http://127.0.0.1:30114/**', route => route.fulfill({
      contentType: 'text/html; charset=utf-8', body: '<html data-laolao-mode="metre"><body><div data-test-pane active><div class="agent-chat__composer-combobox"><textarea></textarea></div><div class="agent-chat__composer-controls"><button class="chat-send-btn">发送</button></div></div></body></html>',
    }));
    const composerKey = 'agent:metre:dashboard:active';
    await page.goto('http://127.0.0.1:30114/chat?session=agent:metre:dashboard:old');
    await aliasNativeSessionPanes(page);
    await page.evaluate(key => {
      localStorage.setItem('laolao:active-mode','metre');
      localStorage.setItem('laolao.workspaceMode.v1','metre');
      document.querySelector('openclaw-chat-pane').state = {sessionKey: key};
      const qa = window.qa = {saved: 'dispatch', sends: [], requests: [], confirm: null};
      window.__laolaoSidebar = {gwRequest: async (method, params) => {
        if (!method.startsWith('pinkie.session.prefs.')) return {};
        qa.requests.push([method, params.key]);
        if (method.endsWith('.set')) {
          await new Promise(resolve => { qa.confirm = resolve; });
          qa.saved = params.dispatch;
        }
        return {ok: true, web: true, dispatch: qa.saved};
      }};
      const send = () => qa.sends.push(qa.saved);
      document.querySelector('.chat-send-btn').onclick = send;
      document.querySelector('textarea').onkeydown = event => { if (event.key === 'Enter') send(); };
    }, composerKey);
    await bootNativeSessionTools(page);
    await page.evaluate(() => window.PinkieSessionTools.paintChips(true));
    await page.addStyleTag({path: skin});
    const solo = page.getByRole('radio', {name: 'Virtuoso'});
    await page.setViewportSize({width: 1440, height: 800});
    assert.match(await solo.getAttribute('title'), /一个人奏完/);
    assert.equal(await solo.getAttribute('data-short'), '独');
    assert.notEqual(await solo.evaluate(el => getComputedStyle(el).fontSize), '0px');
    await page.setViewportSize({width: 820, height: 800});
    assert.equal(await solo.evaluate(el => getComputedStyle(el).fontSize), '0px');
    assert.equal(await solo.evaluate(el => getComputedStyle(el, '::after').content), '"独"');
    await solo.click();
    await page.waitForFunction(() => typeof window.qa.confirm === 'function');
    await page.getByRole('textbox').fill('这是还没发送的草稿');
    await page.getByRole('textbox').press('Enter');
    await page.locator('.chat-send-btn').click();
    assert.deepEqual(await page.evaluate(() => window.qa.sends), []);
    assert.equal(await page.getByRole('textbox').inputValue(), '这是还没发送的草稿');
    assert.equal(await solo.getAttribute('aria-checked'), 'false', 'only the saved state is selected');
    await page.evaluate(() => window.qa.confirm());
    await page.locator('.pinkie-baton__seg[aria-label="Virtuoso"][aria-checked="true"]').waitFor();
    await page.locator('.chat-send-btn').click();
    assert.deepEqual(await page.evaluate(() => window.qa.sends), ['solo']);
    assert.deepEqual(await page.evaluate(() => [...new Set(window.qa.requests.map(([,key]) => key))]), [composerKey]);
  } finally { await page.close(); }
});
