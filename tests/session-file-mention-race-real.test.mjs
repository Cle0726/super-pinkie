import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {aliasNativeSessionPanes, bootNativeSessionTools} from './helpers/native-session-tools-fixture.mjs';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {mountControlStyles} from './helpers/control-ui-native.mjs';

const asset = name => fileURLToPath(new URL('../ui/injections/' + name, import.meta.url));
const alpha = '.pinkie-mention [data-path="notes/alpha.txt"]';
const beta = '.pinkie-mention [data-path="notes/beta.txt"]';

async function open(browser, home) {
  const page = await browser.newPage({serviceWorkers:'block'});
  await page.route('**/*', route => route.fulfill({contentType: 'text/html', body: `
    <!doctype html><html data-laolao-mode="project"><body style="padding-top:300px">
    <div data-test-pane active><div class="agent-chat__input">
      <div class="agent-chat__composer-combobox"><textarea></textarea><button>next</button></div>
    </div></div></body></html>`}));
  await page.goto('http://127.0.0.1:30136/chat?session=agent:project:dashboard:a');
  await aliasNativeSessionPanes(page);
  await page.evaluate(() => {
    const qa = window.qa = {requests: [], sends: []};
    localStorage.setItem('laolao:active-mode','project');
    localStorage.setItem('laolao.workspaceMode.v1','project');
    const pane = document.querySelector('openclaw-chat-pane');
    pane.state = {sessionKey: new URL(location.href).searchParams.get('session'),
      handleSendChat: () => qa.sends.push('mentions')};
    window.__laolaoSidebar = {mode: 'project', gwRequest: async (method, params) => {
      if (method === 'pinkie.fs.status') return {bound: true};
      if (method === 'pinkie.fs.find') return {files: ['notes/alpha.txt', 'notes/beta.txt']};
      if (method === 'pinkie.session.search') return new Promise(resolve => {
        qa.requests.push({query: params.query, resolve: () => resolve({ok: true, results: []})});
      });
      return {};
    }};
  });
  await mountControlStyles(page, await controlStyles('.pinkie-mention__item', '.pinkie-mention-tag'));
  // The home script is synchronous, preceding the deferred mention handler.
  if (home) await page.addScriptTag({path: asset('laolao-startup-home.js')});
  await bootNativeSessionTools(page);
  await page.evaluate(() => {
    // Like the later side-by-side handler, this sees Enter before document capture.
    window.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      window.qa.sends.push('window');
    }, true);
    document.querySelector('[data-test-pane] textarea').onkeydown = e => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      window.qa.sends.push('native');
    };
  });
  return page;
}

const release = (page, index) => page.evaluate(async i => {
  window.qa.requests[i].resolve();
  await new Promise(resolve => requestAnimationFrame(() => resolve()));
}, index);

test('项目输入框 @ 文件：候选只属于发起查询的输入、光标和会话', {timeout: 120_000}, async t => {
  const browser = await launchRealBrowser();
  t.after(() => browser.close());
  const check = (name, run, home = false) => t.test(name, async () => {
    const page = await open(browser, home);
    try {
      const input = page.locator('[data-test-pane] textarea');
      await run(page, input);
      assert.deepEqual(await page.evaluate(() => window.qa.sends), []);
    } finally { await page.close(); }
  });

  await check('新查询立即撤旧；等待和就绪时 Enter 均不透传，旧指针不能选新项', async (page, input) => {
    await input.fill('read @alpha');
    await release(page, 0);
    const stale = await page.locator(alpha).elementHandle();
    await input.fill('read @beta');
    assert.equal(await page.locator('[role=option]').count(), 0);
    await input.press('Enter');
    assert.equal(await input.inputValue(), 'read @beta');
    await release(page, 1);
    await page.locator(beta).waitFor();
    await stale.dispatchEvent('pointerdown');
    assert.equal(await input.inputValue(), 'read @beta');
    await input.press('Enter');
    assert.equal(await input.inputValue(), 'read @notes/beta.txt ');
    assert.equal(await page.locator('.pinkie-mention-tag--file').count(), 1);
  });
  await check('首次挂起不误发；Tab 正常离开，迟到结果不复开', async (page, input) => {
    await input.fill('@bet');
    await input.press('Enter');
    assert.deepEqual(await page.evaluate(() => window.qa.sends), []);
    await input.press('Tab');
    assert.ok(await page.locator('[data-test-pane] button').evaluate(b => b === document.activeElement));
    await release(page, 0);
    assert.equal(await page.locator('.pinkie-mention').count(), 0);
    assert.equal(await input.inputValue(), '@bet');
  });
  await check('已有 alpha 时输入 beta 后立即 Tab 不误选旧文件', async (page, input) => {
    await input.fill('@alpha');
    await release(page, 0);
    await page.locator(alpha).waitFor();
    await input.fill('@beta');
    await input.press('Tab');
    assert.equal(await input.inputValue(), '@beta');
    assert.equal(await page.locator('.pinkie-mention-tag--file').count(), 0);
    await release(page, 1);
    assert.equal(await page.locator('.pinkie-mention').count(), 0);
  });
  await check('乱序回包不覆盖新项；保留 Tab、鼠标和 Esc', async (page, input) => {
    await input.fill('@alpha');
    await input.fill('@beta');
    await release(page, 1);
    await release(page, 0);
    await input.press('Tab');
    assert.equal(await input.inputValue(), '@notes/beta.txt ');
    await input.fill('@alpha');
    await release(page, 2);
    await page.locator(alpha).click();
    assert.equal(await input.inputValue(), '@notes/alpha.txt ');
    await input.fill('@bet');
    await input.press('Escape');
    await release(page, 3);
    assert.equal(await page.locator('.pinkie-mention').count(), 0);
  });
  await check('回包前移光标、选择瞬间换查询或换会话，均不粘错项', async (page, input) => {
    await input.fill('@alpha');
    await input.press('ArrowLeft');
    await release(page, 0);
    assert.equal(await page.locator('.pinkie-mention').count(), 0);
    await input.fill('@beta');
    await release(page, 1);
    await page.locator(beta).evaluate(option => {
      document.querySelector('[data-test-pane] textarea').value = '@alph';
      option.dispatchEvent(new PointerEvent('pointerdown'));
    });
    assert.equal(await input.inputValue(), '@alph');
    await input.fill('@alpha');
    await release(page, 2);
    await page.locator(alpha).evaluate(option => {
      document.querySelector('openclaw-chat-pane').state.sessionKey = 'agent:project:dashboard:b';
      option.dispatchEvent(new PointerEvent('pointerdown'));
    });
    assert.equal(await input.inputValue(), '@alpha');
    assert.equal(await page.locator('.pinkie-mention-tag--file').count(), 0);
  });
  await check('首页更早的 Enter 拦截不抢挂起查询，也不另建会话', async (page, input) => {
    assert.equal(await page.evaluate(() => window.__laolaoStartupHome.active), true);
    await page.evaluate(() => {
      window.__laolaoSidebar.createSession = () => window.qa.sends.push('home');
    });
    await input.fill('@beta');
    await input.press('Enter');
    assert.deepEqual(await page.evaluate(() => window.qa.sends), []);
    assert.equal(await page.locator('.pinkie-mention:visible').count(), 0);
    await release(page, 0);
    await input.press('Enter');
    assert.equal(await input.inputValue(), '@notes/beta.txt ');
  }, true);
  await check('分屏 A 的发送回执清空旧输入框，不能撤掉 B 的新查询', async (page, first) => {
    await page.evaluate(() => {
      const a = document.querySelector('openclaw-chat-pane');
      a.state.handleSendChat = () => new Promise(resolve => { window.qa.finish = resolve; });
      const send = document.createElement('button');
      send.className = 'chat-send-btn';
      send.textContent = 'send A';
      a.append(send);
      const b = a.cloneNode(true);
      b.removeAttribute('active');
      b.state = {sessionKey: 'agent:project:dashboard:b'};
      a.after(b);
    });
    const a = first.first(), b = first.last();
    await a.fill('@alpha');
    await release(page, 0);
    await a.press('Tab');
    await page.locator('.chat-send-btn').first().click();
    await page.waitForFunction(() => !!window.qa.finish);
    await page.evaluate(() => {
      const [a, b] = document.querySelectorAll('openclaw-chat-pane');
      a.removeAttribute('active');
      b.setAttribute('active', '');
      const {sessionKey} = b.state;
      history.replaceState(null, '', '?session=' + encodeURIComponent(sessionKey));
      window.dispatchEvent(new CustomEvent('pinkie:session-selected', {detail: {sessionKey}}));
    });
    await b.fill('@beta');
    // A's actual sendWithMentions continuation dispatches its own input event.
    await page.evaluate(() => window.qa.finish());
    await page.waitForFunction(() => document.querySelector('[data-test-pane] textarea').value === '');
    await b.press('Enter');
    assert.deepEqual(await page.evaluate(() => window.qa.sends), []);
    assert.equal(await b.inputValue(), '@beta');
    await release(page, 1);
    await b.press('Enter');
    assert.equal(await b.inputValue(), '@notes/beta.txt ');
  });
  await check('A → B → A 共用输入框，旧的同名查询失效', async (page, input) => {
    await input.fill('@alpha');
    await page.evaluate(() => {
      const pane = document.querySelector('openclaw-chat-pane');
      for (const id of ['b', 'a']) {
        const sessionKey = pane.state.sessionKey = 'agent:project:dashboard:' + id;
        history.replaceState(null, '', '?session=' + encodeURIComponent(sessionKey));
        window.dispatchEvent(new CustomEvent('pinkie:session-selected', {detail: {sessionKey}}));
      }
    });
    await release(page, 0);
    assert.equal(await page.locator('.pinkie-mention').count(), 0);
  });
});
