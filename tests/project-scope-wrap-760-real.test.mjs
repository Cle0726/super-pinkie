// A real narrow project home. The project operation is answered by a fake
// socket with an inert status payload; it never reaches a project service.
import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRealPageLoaded,
  installRealControlUi,
  launchRealBrowser,
  openRealScenePage,
  startRealUiServer,
} from './visual/lib/real-harness.mjs';

const roots = {
  bound: '/synthetic/项目演示/界面文档',
  long: '/synthetic/项目演示文档目录甲/项目演示文档目录乙/项目演示文档目录丙/项目演示文档目录丁/面板屏幕宽度和键盘可达性验证报告',
};
const fakeScope = `
(() => {
  const fixture = {state: 'unbound', denied: []};
  window.projectScopeWrapFixture = fixture;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    const {type, id, method, params} = JSON.parse(data);
    if (type !== 'req' || method !== 'pinkie.project.bind') return send.call(this, data);
    const unexpected = Boolean(params?.path || params?.name);
    if (unexpected) fixture.denied.push(method);
    const root = ${JSON.stringify(roots)}[fixture.state];
    const refuse = unexpected || fixture.state === 'blocked';
    queueMicrotask(() => this._raw(refuse
      ? {type: 'res', id, ok: false, error: {message: 'isolated scope unavailable'}}
      : {type: 'res', id, ok: true, payload: {binding: root ? {root} : null}}));
  };
})();
`;

function fixtureBrowser(browser, origin, blocked) {
  return {
    async newContext(options) {
      const context = await browser.newContext({...options, viewport: {width: 760, height: 500}});
      await context.routeWebSocket('**/*', (socket) => {
        blocked.push('real websocket');
        socket.close();
      });
      await context.route('**/*', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === origin) {
          if (req.method() === 'GET' && url.pathname === '/__fake-gateway-ext.js') {
            const original = await route.fetch();
            return route.fulfill({contentType: 'text/javascript', body: await original.text() + '\n' + fakeScope});
          }
          if (req.method() === 'GET' || req.method() === 'HEAD') return route.continue();
          if (req.method() === 'POST' && url.pathname === '/__pinkie-rpc') {
            const {method} = req.postDataJSON();
            if (method === 'pinkie.prefs.get' || method === 'pinkie.session.prefs.get') return route.continue();
            if (method === 'pinkie.session.prefs.set') return route.fulfill({json: {ok: true}});
          }
        }
        blocked.push(`${req.method()} ${url.pathname}`);
        return route.abort();
      });
      return context;
    },
  };
}

async function show(page, state, text) {
  await page.evaluate((value) => {
    window.projectScopeWrapFixture.state = value;
    window.dispatchEvent(new CustomEvent('pinkie:project-scope-changed', {detail: {}}));
  }, state);
  await page.waitForFunction((value) => document.getElementById('laolao-project-scope')?.textContent.includes(value), text);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

function probe() {
  const label = document.getElementById('laolao-project-scope');
  const style = getComputedStyle(label);
  const box = label.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(label);
  const glyphs = [...range.getClientRects()];
  const textFits = style.visibility === 'visible' && box.width > 0 && box.height > 0 && glyphs.length > 0
    && glyphs.every((r) => r.left >= Math.max(0, box.left) - 1 && r.right <= Math.min(innerWidth, box.right) + 1
      && r.top >= Math.max(0, box.top) - 1 && r.bottom <= Math.min(innerHeight, box.bottom) + 1);
  const neighboringControls = label.parentElement.querySelectorAll(
    '.chat-composer-model-control, .laolao-context-viewer, .agent-chat__attach-menu, .chat-settings-popover-wrapper, .agent-chat__composer-status-stack, .pk-chat-usage-total',
  );
  const neighborsClear = [...neighboringControls].every((control) => {
    const r = control.getBoundingClientRect();
    return r.width === 0 || r.height === 0 || r.right <= box.left + 1 || r.left >= box.right - 1
      || r.bottom <= box.top + 1 || r.top >= box.bottom - 1;
  });
  const scroller = document.querySelector('.laolao-startup-home__recent');
  const firstTitle = scroller?.querySelector('.laolao-startup-home__item-title');
  const list = scroller?.getBoundingClientRect();
  const first = firstTitle?.getBoundingClientRect();
  return {
    containerWidth: document.querySelector('.chat-main').clientWidth,
    width: label.clientWidth, height: label.clientHeight,
    scrollX: label.scrollWidth, scrollY: label.scrollHeight,
    lineHeight: parseFloat(style.lineHeight), whiteSpace: style.whiteSpace,
    row: style.gridRowStart, column: style.gridColumnStart,
    text: label.textContent, title: label.title, textFits, neighborsClear,
    firstVisible: !!first && !!list && first.width > 0 && first.top >= list.top && first.bottom <= Math.min(innerHeight, list.bottom),
  };
}

test('760px 项目首页读得完短项目状态，保留宽窗/工作台/分屏的原布局', {timeout: 180_000}, async (t) => {
  const installed = installRealControlUi();
  let server, browser;
  const blocked = [];
  try {
    server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
    assert.notEqual(server.port, 18789);
    browser = await launchRealBrowser();
    for (const theme of ['day', 'night']) {
      const {context, page, pageErrors, failedRequests} = await openRealScenePage(
        fixtureBrowser(browser, server.origin, blocked), server.origin, 'home-project', theme, {deviceScaleFactor: 1.5},
      );
      try {
        await assertRealPageLoaded(page);
        await show(page, 'unbound', '未绑定项目文件夹');
        const unbound = await page.evaluate(probe);
        assert.equal(unbound.whiteSpace, 'nowrap');
        assert.ok(unbound.firstVisible);
        for (const [state, text] of [['bound', roots.bound], ['blocked', '目录保护未连接，请重新打开 App']]) {
          await show(page, state, text);
          const narrow = await page.evaluate(probe);
          assert.equal(narrow.whiteSpace, 'normal', `${theme}/${state} at ${narrow.containerWidth}px chat width`);
          assert.equal(narrow.row, unbound.row);
          assert.equal(narrow.column, unbound.column);
          assert.equal(narrow.text, narrow.title);
          assert.ok(narrow.scrollX <= narrow.width + 1 && narrow.scrollY <= narrow.height + 1);
          assert.ok(narrow.textFits, 'short status text is visible inside the viewport');
          assert.ok(narrow.neighborsClear, 'wrapping does not overlap neighboring composer controls');
          assert.ok(narrow.firstVisible, 'first recent item remains visible');
          t.diagnostic(`${theme}/${state}: ${narrow.width}×${narrow.height}px, first recent item and neighboring controls clear`);
        }
        await show(page, 'long', roots.long);
        const long = await page.evaluate(probe);
        assert.equal(long.text, long.title);
        assert.ok(long.height <= 2 * long.lineHeight + 1);
        for (const attr of ['data-pinkie-wb', 'data-laolao-workspace-split', 'data-laolao-workspace-dock', 'data-laolao-browser-workspace', 'data-laolao-plain-composer']) {
          // Evaluate the CSS negative control without launching a workbench,
          // opening a real split pane, or changing a saved app setting.
          const fallback = await page.evaluate((name) => {
            const html = document.documentElement;
            const original = html.getAttribute(name);
            html.setAttribute(name, name === 'data-pinkie-wb' ? 'on' : '1');
            const whiteSpace = getComputedStyle(document.getElementById('laolao-project-scope')).whiteSpace;
            if (original === null) html.removeAttribute(name);
            else html.setAttribute(name, original);
            return whiteSpace;
          }, attr);
          assert.equal(fallback, 'nowrap', `${theme}/${attr}`);
        }
        await page.setViewportSize({width: 1280, height: 800});
        await show(page, 'bound', roots.bound);
        assert.equal((await page.evaluate(probe)).whiteSpace, 'nowrap', `${theme}/wide`);
        assert.deepEqual(await page.evaluate(() => window.projectScopeWrapFixture.denied), []);
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(failedRequests, []);
      } finally {
        await context.close();
      }
    }
    assert.deepEqual(blocked, []);
  } finally {
    try { await browser?.close(); }
    finally {
      try { await server?.close(); }
      finally { installed.cleanup(); }
    }
  }
});
