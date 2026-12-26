// Test the original ToolStream compatibility contract against the actual
// packaged Control UI. No retired script is loaded, and no test-side tool
// stream writer is provided.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import * as H from '../visual/lib/real-harness.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

const activity = (id, open) => `
  <div class="chat-group tool chat-group--activity" id="${id}">
    <div class="chat-group-messages">
      <div class="chat-activity-group${open ? ' is-open' : ''}">
        <button class="chat-activity-group__summary" aria-expanded="${open}">活动 · 2 项工具</button>
        <div class="chat-activity-group__body" ${open ? '' : 'hidden'}>
          <button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">搜索网页</span></button>
          <button class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">读取文件</span></button>
        </div>
      </div>
    </div>
  </div>`;

async function nativeToolStreamPage(t, {folded = false, history = false, liveRun = false} = {}) {
  let installed, server, browser, scene;
  t.after(async () => {
    try { await scene?.context.close(); } finally {
      try { await browser?.close(); } finally {
        try { await server?.close(); } finally { installed?.cleanup(); }
      }
    }
  });
  installed = H.installRealControlUi({repoRoot: root});
  server = await H.startRealUiServer({...installed, repoRoot: root, ports: [0]});
  browser = await H.launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  // Resume reconciles the native registry against sessions.list. Seed its
  // authoritative fake gateway before any startup RPC, rather than writing
  // a transient client flag that the first persisted-final probe can undo.
  const initScript = liveRun ? () => {
    const runId = 'tool-stream-fixture-run';
    let gateway;
    Object.defineProperty(window, '__fake', {configurable: true, get: () => gateway, set: value => {
      gateway = value;
      gateway.state.activeRuns.add(runId);
      window.__fakeRunStatus = {active: true, runId, phase: 'working', review: {phase: 'idle'},
        continuations: {tier: 0, integrity: 0}, missing: []};
    }});
  } : null;
  scene = await H.openRealScenePage(browser, server.origin, 'long-conversation', 'day',
    {lockPerfClock: true, timezoneId: 'UTC', initScript});
  const {page} = scene;
  await H.assertRealPageLoaded(page);
  await page.waitForFunction(() => typeof window.__laolaoToolStream?.refresh === 'function');
  if (liveRun) {
    // Wait for actual native/legacy gateway reconciliation to publish the
    // run for this scene. The historical assistant remains the previous turn.
    await page.waitForFunction(() => document.querySelector('openclaw-chat-pane')?.state?.connected
      && typeof window.__laolaoStaleBusy?.backendHasActiveRun === 'function');
    await page.evaluate(() => window.__laolaoStaleBusy.backendHasActiveRun(window.__fake.SK));
    await page.waitForFunction(() => window.__fake.state.activeRuns.has('tool-stream-fixture-run')
      && window.__pinkieActiveChatRuns?.get(window.__fake.SK) === true);
  }
  await page.evaluate(({markup, liveRun}) => {
    const wrapper = document.createElement('section');
    wrapper.style.cssText = 'position:fixed;top:80px;left:300px;width:640px;z-index:10000';
    wrapper.innerHTML = markup;
    document.body.append(wrapper);
    const sessionKey = new URLSearchParams(location.search).get('session');
    if (!liveRun) window.__pinkieActiveChatRuns = new Map([[sessionKey, true]]);
  }, {liveRun, markup: '<button class="chat-send-btn--stop" data-tool-stream-fixture-stop>Stop</button>' +
    (history ? activity('history-fixture', true) : '') + activity('current-fixture', !folded)});
  assert.equal(await page.locator('script[src*="laolao-tool-stream.js"]').count(), 0);
  return page;
}

export async function assertNativeToolStreamRunRegistry(t) {
  const page = await nativeToolStreamPage(t);
  const current = page.locator('#current-fixture');
  await page.evaluate(() => {
    const key = 'agent:main:tool-stream-fixture';
    history.replaceState(history.state, '', '?session=' + encodeURIComponent(key));
    // A synthetic gateway run status is the input, never the implementation.
    window.__pinkieActiveChatRuns = new Map([[key, false]]);
    window.__laolaoToolStream.refresh();
  });
  await current.locator('.laolao-tool-stream-footer').waitFor({state: 'visible'});
  assert.equal(await current.locator('.laolao-tool-stream-footer').textContent(), '共 2 项工具调用 · 搜索 1 · 读取 1');
  assert.equal(await current.locator('.laolao-tool-live-badge').count(), 0, 'explicit false wins a stale Stop button');
  await page.evaluate(() => {
    const key = new URLSearchParams(location.search).get('session');
    document.querySelector('[data-tool-stream-fixture-stop]').remove();
    window.__pinkieActiveChatRuns.set(key, true);
    window.__laolaoToolStream.refresh();
  });
  await current.locator('.laolao-tool-stream-footer--live').waitFor({state: 'visible'});
  assert.equal(await current.locator('.laolao-tool-stream-footer--live').textContent(), '工具实时输出 · 已完成 2 项 · 搜索 1 · 读取 1');
  assert.equal(await current.locator('.chat-tool-msg-summary').first().locator('.laolao-tool-live-badge').count(), 0);
  assert.equal(await current.locator('.chat-tool-msg-summary').last().locator('.laolao-tool-live-badge').textContent(), '进行中');
  assert.equal(await current.locator('.laolao-tool-dot').count(), 2);
}

export async function assertNativeToolStreamSafety(t) {
  const page = await nativeToolStreamPage(t, {folded: true, history: true, liveRun: true});
  // Instrument the actual compatibility refresh's deferred callback, not
  // unrelated native modules that also observe other parts of the UI.
  await page.evaluate(() => {
    const history = document.getElementById('history-fixture');
    const current = document.getElementById('current-fixture');
    const group = current.querySelector('.chat-activity-group');
    const summary = group.querySelector('.chat-activity-group__summary');
    const old = history.innerHTML;
    let insideRefresh = false, historicalReads = 0, clicks = 0, callbacks = 0;
    history.addEventListener('click', () => clicks++);
    summary.addEventListener('click', () => {
      clicks++;
      const open = group.classList.toggle('is-open');
      summary.setAttribute('aria-expanded', String(open));
      group.querySelector('.chat-activity-group__body').hidden = !open;
    });
    for (const node of [history, ...history.querySelectorAll('*')]) {
      for (const method of ['querySelector', 'querySelectorAll', 'getAttribute']) {
        const original = node[method];
        node[method] = function(...args) {
          if (insideRefresh) historicalReads++;
          return original.apply(this, args);
        };
      }
    }
    current.probe = {
      refresh() {
        const real = window.setTimeout;
        window.setTimeout = function(fn, ms, ...args) {
          return real.call(window, function(...callArgs) {
            insideRefresh = true;
            try { return fn(...callArgs); }
            finally { insideRefresh = false; callbacks++; }
          }, ms, ...args);
        };
        try { window.__laolaoToolStream.refresh(); window.__laolaoToolStream.refresh(); }
        finally { window.setTimeout = real; }
      },
      snapshot() {
        return {historicalReads, clicks, callbacks, historyUnchanged: history.innerHTML === old,
          historicalDots: history.querySelectorAll('.laolao-tool-dot').length,
          expanded: summary.getAttribute('aria-expanded'), dots: current.querySelectorAll('.laolao-tool-dot').length,
          footer: current.querySelector('.laolao-tool-stream-footer')?.textContent ?? null};
      },
    };
    current.probe.refresh();
  });
  const snapshot = async expected => {
    await page.waitForFunction(count => document.getElementById('current-fixture').probe.snapshot().callbacks === count, expected.callbacks);
    assert.deepEqual(await page.evaluate(() => document.getElementById('current-fixture').probe.snapshot()), expected);
  };
  await snapshot({historicalReads: 0, clicks: 0, callbacks: 1, historyUnchanged: true, historicalDots: 0,
    expanded: 'false', dots: 0, footer: null});
  const summary = page.locator('#current-fixture .chat-activity-group__summary');
  await summary.click();
  await page.evaluate(() => document.getElementById('current-fixture').probe.refresh());
  await snapshot({historicalReads: 0, clicks: 1, callbacks: 2, historyUnchanged: true, historicalDots: 0,
    expanded: 'true', dots: 2, footer: '工具实时输出 · 已完成 2 项 · 搜索 1 · 读取 1'});
  await summary.click();
  await page.evaluate(() => document.getElementById('current-fixture').probe.refresh());
  await snapshot({historicalReads: 0, clicks: 2, callbacks: 3, historyUnchanged: true, historicalDots: 0,
    expanded: 'false', dots: 0, footer: null});
}
