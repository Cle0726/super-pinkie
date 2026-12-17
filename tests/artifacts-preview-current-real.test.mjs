import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

test('作品预览：迟到的正文或错误不能覆盖用户当前选中的版本', async (t) => {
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
      const item = {
        id: 'paper-fixture', kind: 'doc', title: '测试文档.txt', path: '/fixture/paper.txt', mode: 'project',
        sessionKey: '', exists: true, total: 4, size: 70,
        versions: [1, 2, 3, 4].map(v => ({v, snapshot: true, size: 70})),
      };
      const sidebar = window.__laolaoSidebar;
      const original = sidebar.gwRequest.bind(sidebar);
      const held = new Map();
      window.artifactVersionFixture = {
        ready: v => held.has(v),
        finish: (v, ok) => held.get(v)(ok
          ? {ok: true, encoding: 'utf8', mime: 'text/plain', data: `正文 v${v}\nA < B & C`}
          : {ok: false, error: '测试读取失败'}),
      };
      sidebar.gwRequest = async (method, params, ...args) => {
        if (method === 'pinkie.artifacts.list') return {ok: true, items: [item], cursor: null};
        if (method === 'pinkie.artifacts.get') return {ok: true, item};
        if (method === 'pinkie.artifacts.read') return new Promise(resolve => held.set(params.v, resolve));
        if (method.startsWith('pinkie.artifacts.')) throw new Error(`意外的作品操作：${method}`);
        return original(method, params, ...args);
      };
    });
    const finish = async (v, ok) => {
      await page.waitForFunction(n => window.artifactVersionFixture.ready(n), v);
      await page.evaluate(([n, success]) => window.artifactVersionFixture.finish(n, success), [v, ok]);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    await page.getByRole('button', {name: '打开作品库', exact: true}).click();
    await page.locator('.pinkie-art-card[data-artifact-id="paper-fixture"]').click();
    const viewer = page.getByRole('dialog', {name: '测试文档.txt 预览', exact: true});
    const selected = viewer.locator('.pinkie-art-versions__label');
    const body = viewer.locator('.pinkie-art-view__body');
    const previous = viewer.getByRole('button', {name: '上一个版本', exact: true});
    const next = viewer.getByRole('button', {name: '下一个版本', exact: true});
    await body.evaluate(host => {
      // 3 → 2 → 1 → 2 → 1 共用未完成的读取，只有最后一次选择能写入。
      window.artifactVersionFixture.body = host;
      window.artifactVersionFixture.rendered = 0;
      const observer = new MutationObserver(events => {
        for (const event of events) for (const node of event.addedNodes) {
          if (node.matches?.('.pinkie-art-view__text')) window.artifactVersionFixture.rendered++;
        }
      });
      observer.observe(host, {childList: true});
      window.artifactVersionFixture.stop = () => observer.disconnect();
    });
    for (const control of [previous, previous, previous, next, previous]) await control.click();

    await finish(1, true);
    assert.equal(await selected.textContent(), '版本 1 / 4');
    assert.equal(await body.textContent(), '正文 v1\nA < B & C');
    await finish(2, true);
    assert.equal(await body.textContent(), '正文 v1\nA < B & C', '迟到的成功响应不能显示另一个版本');
    await finish(3, false);
    assert.equal(await body.textContent(), '正文 v1\nA < B & C', '迟到的错误不能挡住当前正文');
    assert.equal(await page.evaluate(() => window.artifactVersionFixture.rendered), 1, '不是只比较版本号；复选同版也只写最后一次');

    await next.click();
    assert.equal(await selected.textContent(), '版本 2 / 4');
    assert.equal(await body.textContent(), '正文 v2\nA < B & C', '再次选择可正常显示已返回的版本');
    await next.click();
    assert.equal(await selected.textContent(), '版本 3 / 4');
    assert.match(await body.textContent(), /测试读取失败/, '确实选中失败版本时应该显示错误');
    await next.click();
    assert.equal(await selected.textContent(), '版本 4 / 4');
    assert.equal(await body.textContent(), '正在打开…');
    await viewer.getByRole('button', {name: '关闭预览', exact: true}).click();
    await viewer.waitFor({state: 'detached'});
    await finish(4, true);
    const detached = await page.evaluate(() => {
      const {body, stop} = window.artifactVersionFixture;
      stop();
      return {connected: body.isConnected, content: body.textContent};
    });
    assert.deepEqual(detached, {connected: false, content: '正在打开…'});
    await page.getByRole('button', {name: '关闭作品库', exact: true}).click();
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
  } finally { await context.close(); }
});
