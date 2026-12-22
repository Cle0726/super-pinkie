// Exercises the installed works library, not reconstructed buttons. The repository
// harness supplies an isolated browser bridge and fake gateway for the companion URL.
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

function dockBrowser(browser, origin, blocked) {
  return {
    async newContext(options) {
      const context = await browser.newContext({...options, viewport: {width: 420, height: 420}});
      // openRealScenePage supplies the fixture data; load the companion URL
      // through normal navigation so bridge and splash see the same query.
      const newPage = context.newPage.bind(context);
      context.newPage = async () => {
        const page = await newPage();
        const goto = page.goto.bind(page);
        page.goto = (target, options) => {
          const url = new URL(target);
          if (url.origin === origin && url.pathname === '/chat') url.searchParams.set('laolao-dock', '1');
          return goto(url.href, options);
        };
        return page;
      };
      await context.routeWebSocket('**/*', (socket) => {
        blocked.push('websocket');
        socket.close();
      });
      await context.route('**/*', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === origin) {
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

async function openFromSidebar(page) {
  const menu = page.locator('button.topbar-nav-toggle');
  await menu.waitFor({state: 'visible', timeout: 10_000});
  // A native window caption can overlap it at the smallest width. Use the
  // genuine keyboard entry, without forcing a click or altering the page.
  for (let tabs = 0; tabs < 30 && !(await menu.evaluate((el) => el === document.activeElement)); tabs++) {
    await page.keyboard.press('Tab');
  }
  assert.equal(await menu.evaluate((el) => el === document.activeElement), true, 'Tab reaches the navigation button');
  await page.keyboard.press('Enter');
  const entry = page.locator('button.pinkie-sidebar-entry--artifacts');
  assert.equal(await entry.getAttribute('aria-label'), '打开作品库');
  await entry.click({timeout: 10_000});
  const dialog = page.locator('.pinkie-art-page[role="dialog"][aria-label="作品库"]');
  await dialog.locator('.pinkie-art-empty').waitFor();
  await page.evaluate(() => document.fonts.ready);
  return dialog;
}

async function measure(dialog) {
  return dialog.locator('.pinkie-art-filters').evaluate((filters) => {
    const toolbar = filters.getBoundingClientRect();
    const range = document.createRange();
    return [...filters.querySelectorAll('button')].map((button) => {
      const box = button.getBoundingClientRect();
      range.selectNodeContents(button);
      const glyphs = [...range.getClientRects()];
      return {
        text: button.textContent,
        top: Math.round(box.top),
        labelFits: glyphs.length > 0 && glyphs.every(({left, right, top, bottom}) =>
          left >= box.left - 1 && right <= box.right + 1 && top >= box.top - 1 && bottom <= box.bottom + 1
        ) && button.scrollHeight <= button.clientHeight + 1 && button.scrollWidth <= button.clientWidth + 1,
        fitsToolbar: box.left >= Math.max(0, toolbar.left) && box.right <= Math.min(innerWidth, toolbar.right)
          && box.top >= 0 && box.bottom <= Math.min(innerHeight, toolbar.bottom),
        hittable: button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
        scroll: [button.scrollWidth, button.scrollHeight],
        client: [button.clientWidth, button.clientHeight],
      };
    });
  });
}

test('作品库：停靠窄窗日夜保留完整筛选文字，宽窗仍一行', {timeout: 180_000}, async (t) => {
  const installed = installRealControlUi();
  let server, browser;
  const problems = [];
  const blocked = [];
  try {
    server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
    assert.notEqual(server.port, 18789);
    browser = await launchRealBrowser();
    const {context, page, pageErrors, failedRequests} = await openRealScenePage(
      dockBrowser(browser, server.origin, blocked), server.origin, 'sidebar-expanded', 'day', {deviceScaleFactor: 2},
    );
    try {
      await assertRealPageLoaded(page);
      assert.deepEqual(await page.evaluate(() => [
        document.documentElement.getAttribute('data-laolao-workspace-dock'),
        document.documentElement.hasAttribute('data-pinkie-night'),
        devicePixelRatio,
      ]), ['1', false, 2]);
      await page.evaluate(() => {
        const sidebar = window.__laolaoSidebar;
        const original = sidebar.gwRequest;
        const reads = [];
        const fixture = async function (method, params, ...rest) {
          if (method !== 'pinkie.artifacts.list') return original.call(this, method, params, ...rest);
          reads.push(params);
          return {ok: true, items: []};
        };
        fixture.filterFixtureReads = reads;
        sidebar.gwRequest = fixture;
      });
      const dialog = await openFromSidebar(page);
      const all = dialog.locator('button[data-kind="all"]');
      const kind = dialog.locator('button[data-kind="video"]');
      const scope = dialog.locator('button.pinkie-art-chip--scope');
      for (const theme of ['day', 'night']) {
        if (theme === 'night') {
          await scope.press('Enter');
          await all.click();
          assert.equal(await page.evaluate(() => window.__pinkieNight.setMode('dark')), true);
          await page.waitForFunction(() => document.documentElement.hasAttribute('data-pinkie-night')
            && document.documentElement.getAttribute('data-theme-mode') === 'dark');
        }
        for (const width of [420, 480, 550, 1280]) {
          await page.setViewportSize({width, height: 420});
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          const buttons = await measure(dialog);
          assert.deepEqual(buttons.map(({text}) => text), ['全部', '网页', '图片', '文档', '幻灯片', '表格', '视频', '音频', '全部模式']);
          for (const b of buttons) {
            if (!b.labelFits || !b.fitsToolbar || !b.hittable) problems.push({theme, width, ...b});
          }
          if (width === 420) {
            assert.ok(new Set(buttons.slice(0, -1).map(({top}) => top)).size > 1, 'type buttons wrap when space is tight');
            const body = await dialog.locator('.pinkie-art-page__body').boundingBox();
            assert.ok(body && body.height >= 28, 'the toolbar leaves room for results');
            await kind.click();
            await scope.press('Enter');
            assert.equal(await kind.getAttribute('aria-pressed'), 'true');
            assert.equal(await scope.getAttribute('aria-pressed'), 'true');
            const reads = await page.evaluate(() => window.__laolaoSidebar.gwRequest.filterFixtureReads.slice(-3));
            assert.deepEqual(reads.map(({mode, kind}) => [mode ?? null, kind ?? null]), [
              ['project', null], ['project', 'video'], [null, 'video'],
            ]);
            const selected = await measure(dialog);
            if (!selected.at(-1).labelFits) problems.push({theme, width, state: 'pressed', ...selected.at(-1)});
          }
          if (width === 1280) {
            assert.equal(new Set(buttons.map(({top}) => top)).size, 1, 'wide toolbar remains a single row');
          }
          t.diagnostic(`${theme}/${width}: ${buttons.at(-1).scroll.join('×')} text area / ${buttons.at(-1).client.join('×')} available`);
        }
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({state: 'detached'});
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(failedRequests, []);
    } finally {
      await context.close();
    }
    assert.deepEqual(blocked, [], 'no non-fixture traffic');
    assert.deepEqual(problems, [], 'each filter must show its full label over a reachable target');
  } finally {
    try { await browser?.close(); }
    finally {
      try { await server?.close(); }
      finally { installed.cleanup(); }
    }
  }
});
