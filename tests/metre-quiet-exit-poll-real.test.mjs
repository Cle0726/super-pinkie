import assert from 'node:assert/strict';
import {test} from 'node:test';
import {playwright} from '../tools/study-desk/harness.mjs';

import {bootControlUi} from './helpers/control-ui-native.mjs';

test('离开深度空闲的 Metre 后，工作区轮询按正常节拍恢复', {timeout:60000}, async t => {
  const browser = await playwright().chromium.launch({headless: true});
  t.after(() => browser.close());

  for (const {width, mode} of [
    {width:390, mode:'exit'}, {width:820, mode:'exit'},
    {width:390, mode:'pointer'}, {width:820, mode:'active'},
  ]) {
    await t.test(`${width}px / ${mode}`, async () => {
      const context = await browser.newContext({viewport: {width, height:720}});
      try {
        const page = await context.newPage();
        const fixtureUrl = 'http://quiet-poll-native.test/';
        await page.route('**/*', route => route.abort());
        await page.route(fixtureUrl, route => route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme-mode="light"><body><main><aside data-quiet-poll-host></aside></main></body></html>'}));
        // Close every intercepted socket without ever connecting to a server.
        await context.routeWebSocket('**/*', socket => socket.close());
        await page.goto(fixtureUrl);
        // Install the clock before the real boot wraps browser timers. The
        // native browser launcher is now declarative Lit markup, not a 1.5s
        // poll. Keep the original timing regression on the *same shipped*
        // quiet scheduler and normal patched setInterval API, using an inert
        // marker on a neutral remounted host instead of simulating a launcher.
        // Its visibility must not depend on the production rail's mode-specific
        // CSS; actual launcher visibility is checked separately below.
        await page.clock.install({time:new Date('2026-12-20T00:00:00Z')});
        await bootControlUi(page, () => !!window.__pinkieQuiet && window.Pinkie?.quiet === window.__pinkieQuiet);
        await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
        await page.evaluate(() => {
          document.documentElement.dataset.laolaoMode = 'metre';
          window.dispatchEvent(new CustomEvent('laolao:modechange', {detail:{mode:'metre'}}));
          const mount = () => {
            const rail = document.querySelector('[data-quiet-poll-host]');
            if (rail && !rail.querySelector('[data-quiet-poll-probe]')) {
              const probe = document.createElement('span');
              probe.setAttribute('data-quiet-poll-probe','');
              probe.textContent = 'poll';
              rail.append(probe);
            }
          };
          mount();
          window.setInterval(mount,1500);
        });
        assert.equal(await page.locator('html').getAttribute('data-pinkie-quiet'), '');
        assert.equal(await page.locator('script[src*="laolao-quiet.js"],script[src*="laolao-link-viewer.js"]').count(), 0);
        const rail = page.locator('[data-quiet-poll-host]');
        const entry = rail.locator('[data-quiet-poll-probe]');
        assert.equal(await entry.isVisible(), true);

        await page.clock.runFor(mode === 'active' ? 500 : 68_000);
        await rail.evaluate(old => {
          // The router/Lit owns the rail and replaces it when changing session.
          old.replaceWith(old.cloneNode(false));
        });
        assert.equal(await entry.count(), 0);
        if (mode !== 'active') {
          await page.clock.runFor(1500);
          assert.equal(await entry.count(), 0, 'the poll must stay throttled before a wake or exit');
        }
        if (mode === 'pointer') {
          await page.mouse.move(8, 8);
          await page.clock.runFor(50);
          assert.equal(await entry.isVisible(), true, 'pointer input still wakes Metre');
          assert.equal(await page.locator('html').getAttribute('data-pinkie-quiet'), '');
        } else {
          await page.evaluate(() => {
            document.documentElement.dataset.laolaoMode = 'chat';
            window.dispatchEvent(new CustomEvent('laolao:modechange', {detail:{mode:'chat'}}));
          });
          await page.clock.runFor(50);
          assert.equal(await page.locator('html').getAttribute('data-pinkie-quiet'), null);
          if (mode === 'active') {
            assert.equal(await entry.count(), 0, 'do not run an already normally scheduled poll early');
            await page.clock.runFor(1000);
          }
          assert.equal(await entry.isVisible(), true, 'the restored host must not wait for the old idle deadline');
        }
        assert.equal(await entry.count(), 1);
      } finally {
        await context.close();
      }
    });
  }
});

// The retired link viewer no longer owns a timer: the real native rail must
// still render precisely one accessible browser entry without the legacy JS.
test('原生工作区入口由真实 Control UI 渲染，不再依赖旧 Link Viewer 轮询', {timeout:180000}, async () => {
  const {installRealControlUi, startRealUiServer, launchRealBrowser, openRealScenePage} = await import('./visual/lib/real-harness.mjs');
  const installed = installRealControlUi();
  let server, browser, scene;
  try {
    server = await startRealUiServer({...installed, ports:[0]});
    browser = await launchRealBrowser();
    scene = await openRealScenePage(browser, server.origin, 'sidebar-expanded', 'day');
    const {page, pageErrors, failedRequests} = scene;
    const entry = page.locator('.chat-workspace-rail').getByRole('button',{name:'打开浏览器',exact:true});
    await entry.waitFor();
    assert.equal(await entry.count(),1);
    assert.equal(await entry.getAttribute('id'),'laolao-browser-workspace-entry');
    assert.equal(await entry.getAttribute('type'),'button');
    assert.equal(await entry.locator('svg').count(),1);
    assert.equal(await page.locator('script[src*="laolao-link-viewer.js"]').count(),0);
    assert.deepEqual(pageErrors,[]);
    assert.deepEqual(failedRequests,[]);
  } finally {
    try { await scene?.context.close(); } finally {
      try { await browser?.close(); } finally {
        try { await server?.close(); } finally { installed.cleanup(); }
      }
    }
  }
});
