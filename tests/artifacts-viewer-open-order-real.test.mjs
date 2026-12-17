import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('作品预览：只接受最新一次打开，迟到回复不能多开窗口或报错', async (t) => {
  const installed = installRealControlUi();
  let server;
  let browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await server?.close(); } finally { installed.cleanup(); }
    }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  const {context, page, pageErrors, failedRequests} = await openRealScenePage(browser, server.origin, 'home-project');
  try {
    await assertRealPageLoaded(page);
    await page.evaluate(() => {
      const items = Object.fromEntries(['one', 'two'].map((id, index) => [
        id, {id, kind: 'doc', title: `合成作品 ${index + 1}`, path: `/fixture/${id}.txt`, mode: 'project',
          sessionKey: '', exists: true, total: 2, size: 40, versions: [1, 2].map(v => ({v, snapshot: true, size: 40}))},
      ]));
      const detail = [], opened = [], toasts = [], reads = [], unexpected = [];
      const sidebar = window.__laolaoSidebar;
      const original = sidebar.gwRequest.bind(sidebar);
      sidebar.gwRequest = async (method, params, ...args) => {
        if (method === 'pinkie.artifacts.list') return {ok: true, items: Object.values(items), cursor: null};
        if (method === 'pinkie.artifacts.get') {
          return new Promise((resolve, reject) => detail.push({id: params.id, resolve, reject}));
        }
        if (method === 'pinkie.artifacts.read') {
          reads.push(`${params.id}:${params.v}`);
          return {ok: true, mime: 'text/plain', encoding: 'utf8', data: `合成正文 ${params.id}/${params.v}`};
        }
        if (method.startsWith('pinkie.artifacts.')) {
          unexpected.push(method);
          throw new Error(`未允许的作品操作：${method}`);
        }
        return original(method, params, ...args);
      };
      window.__laolaoToast = text => toasts.push(text);
      window.addEventListener('pinkie:art-viewer', event => opened.push(event.detail.item.title));
      window.artViewerOrderFixture = {
        pending: index => detail[index]?.id,
        settle: (index, kind, title) => {
          const request = detail[index];
          if (kind === 'error') request.reject(new Error(title));
          else if (kind === 'invalid') request.resolve({ok: true, item: null});
          else request.resolve({ok: true, item: {...items[request.id], title}});
        },
        observed: () => ({opened: [...opened], toasts: [...toasts], reads: [...reads], unexpected: [...unexpected]}),
      };
    });
    await page.getByRole('button', {name: '打开作品库', exact: true}).click();
    const library = page.locator('.pinkie-art-page');
    const viewer = page.locator('.pinkie-art-viewer');
    const titles = () => viewer.locator('.pinkie-art-view__title').allTextContents();
    let index = 0;
    const requested = async id => {
      const i = index++;
      await page.waitForFunction(([n, value]) => window.artViewerOrderFixture.pending(n) === value, [i, id]);
      return i;
    };
    const pick = async id => {
      await library.locator(`[data-artifact-id="${id}"]`).click();
      return requested(id);
    };
    const settle = async (n, kind, name) => {
      await page.evaluate(args => window.artViewerOrderFixture.settle(...args), [n, kind, name]);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    const close = async () => {
      await viewer.getByRole('button', {name: '关闭预览', exact: true}).click();
      await viewer.waitFor({state: 'detached'});
    };
    const observed = () => page.evaluate(() => window.artViewerOrderFixture.observed());

    // 旧卡在新卡已打开后返回，不能追加第二层。
    let older = await pick('one');
    let newer = await pick('two');
    await settle(newer, 'ok', '乙：当前');
    await settle(older, 'ok', '甲：迟到的旧窗口');
    assert.deepEqual(await titles(), ['乙：当前'], '迟到的旧卡不应叠出第二个预览');
    assert.equal(await viewer.locator('pre').textContent(), '合成正文 two/2');
    await close();

    // 同一张卡也不是同一次点击；旧回复先返回，不应先闪出旧标题。
    older = await pick('one');
    newer = await pick('one');
    await settle(older, 'ok', '甲：旧请求先返回');
    assert.deepEqual(await titles(), []);
    await settle(newer, 'ok', '甲：重选后的当前标题');
    assert.deepEqual(await titles(), ['甲：重选后的当前标题']);
    await close();

    older = await pick('one');
    newer = await pick('two');
    await settle(newer, 'ok', '乙：不被旧空结果覆盖');
    await settle(older, 'invalid');
    assert.deepEqual(await titles(), ['乙：不被旧空结果覆盖']);
    assert.deepEqual(pageErrors, []);
    await close();

    older = await pick('one');
    newer = await pick('two');
    await settle(newer, 'ok', '乙：可在旧请求完成前关闭');
    await close();
    await settle(older, 'error', '这一迟到的旧错误不应提示');
    assert.deepEqual(await titles(), []);
    assert.deepEqual((await observed()).toasts, []);

    // 当前错误仍可见，而且不妨碍再次打开、操作可见预览的版本栏。
    await settle(await pick('one'), 'error', '当前请求失败');
    assert.deepEqual((await observed()).toasts, ['当前请求失败']);
    await settle(await pick('one'), 'invalid');
    assert.deepEqual((await observed()).toasts, ['当前请求失败', '这个作品打不开']);
    await settle(await pick('one'), 'ok', '甲：后来正常打开');
    assert.deepEqual(await titles(), ['甲：后来正常打开']);

    // 另一入口在已有预览时打开新作品：不应保留被替换预览的版本键监听。
    await page.evaluate(() => { void window.PinkieArtifacts.openViewer('two'); });
    await settle(await requested('two'), 'ok', '乙：替换已经打开的甲');
    assert.deepEqual(await titles(), ['乙：替换已经打开的甲']);
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => document.querySelector('.pinkie-art-view__text')?.textContent === '合成正文 two/1');
    const events = await observed();
    assert.ok(!events.reads.includes('one:1'), '已关闭的甲不能响应乙的版本方向键');
    assert.deepEqual(events.opened, [
      '乙：当前', '甲：重选后的当前标题', '乙：不被旧空结果覆盖',
      '乙：可在旧请求完成前关闭', '甲：后来正常打开', '乙：替换已经打开的甲',
    ]);
    assert.deepEqual(events.unexpected, []);
    await page.keyboard.press('Escape');
    await viewer.waitFor({state: 'detached'});
    await library.getByRole('button', {name: '关闭作品库', exact: true}).click();
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
  } finally { await context.close(); }
});
