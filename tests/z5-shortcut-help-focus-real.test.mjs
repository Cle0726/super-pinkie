import './visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertRealPageLoaded, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

async function launch(t) {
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
  return {server, browser};
}

async function openSheet(page) {
  const key = await page.evaluate(() => /Mac|iPhone|iPad/i.test(navigator.platform || '') ? 'Meta+/' : 'Control+/');
  await page.keyboard.press(key);
  const dialog = page.getByRole('dialog', {name: '快捷键', exact: true});
  await dialog.waitFor({state: 'visible', timeout: 10_000});
  assert.equal(await dialog.count(), 1);
  return {dialog, close: dialog.getByRole('button', {name: '关闭快捷键一览'})};
}

async function focused(locator, detail) {
  assert.equal(await locator.evaluate(node => node.ownerDocument.activeElement === node), true, detail);
}

test('快捷键帮助打开即转焦；Tab 不落到输入区；Esc 归还输入焦点和草稿', async (t) => {
  const {server, browser} = await launch(t);
  const {context, page, pageErrors, failedRequests} = await openRealScenePage(browser, server.origin, 'home-chat');
  try {
    await assertRealPageLoaded(page);
    const composer = page.locator('.agent-chat__composer-shell textarea:visible').first();
    await composer.fill('隔离草稿，不发送');
    const {dialog, close} = await openSheet(page);
    await focused(close, '打开时焦点移入帮助，而不是继续留在输入框');
    assert.ok(await dialog.evaluate(node => node.scrollHeight <= node.clientHeight), '宽高足够时不需要滚动焦点');
    for (const key of ['Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      await focused(close, `${key} 留在单一关闭键，不跳到后台`);
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'detached', timeout: 10_000});
    await focused(composer, '关闭帮助后继续原草稿');
    assert.equal(await composer.inputValue(), '隔离草稿，不发送');
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
  } finally { await context.close(); }
});

test('矮窗帮助可用键盘滚动；第一次 Esc 只关帮助并归还作品库搜索焦点', async (t) => {
  const {server, browser} = await launch(t);
  const {context, page, pageErrors, failedRequests} = await openRealScenePage(browser, server.origin, 'home-thinking', 'night', {deviceScaleFactor: 1.25});
  try {
    await page.setViewportSize({width: 760, height: 500});
    await assertRealPageLoaded(page);
    // 只为此空作品库回答合成列表，不访问文件、作品或真实网关。
    await page.evaluate(() => {
      const sidebar = window.__laolaoSidebar;
      const original = sidebar.gwRequest;
      sidebar.gwRequest = (...args) => args[0] === 'pinkie.artifacts.list' ? Promise.resolve({items: []}) : original(...args);
      void window.PinkieArtifacts.open();
    });
    const library = page.getByRole('dialog', {name: '作品库'});
    const search = library.getByRole('searchbox', {name: '搜索作品'});
    await search.fill('合成检索');
    const {dialog, close} = await openSheet(page);
    await focused(close, '帮助打开后先聚焦关闭键');
    assert.ok(await dialog.evaluate(node => node.scrollHeight > node.clientHeight), '矮窗确实需要滚动');
    await page.keyboard.press('Tab');
    await focused(dialog, '有溢出时 Tab 提供滚动区焦点');
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.querySelector('.pinkie-shortcuts')?.scrollTop > 0, null, {timeout: 5_000});
    await page.keyboard.press('Shift+Tab');
    await focused(close, '从滚动区回到关闭键');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'detached', timeout: 10_000});
    await focused(search, '第一次 Escape 留住作品库并归还搜索焦点');
    assert.equal(await search.inputValue(), '合成检索');
    await page.keyboard.press('Escape');
    await library.waitFor({state: 'detached', timeout: 10_000});
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
  } finally { await context.close(); }
});

test('帮助还焦到实际触发点，重叠打开和旧关闭句柄不会破坏当前弹窗', async (t) => {
  const {server, browser} = await launch(t);
  const {context, page, pageErrors, failedRequests} = await openRealScenePage(browser, server.origin, 'home-chat');
  try {
    await assertRealPageLoaded(page);
    await page.locator('.agent-chat__composer-shell textarea:visible').first().focus();
    const observed = await page.evaluate(async () => {
      const open = window.PinkieArtifacts.openShortcuts;
      const count = () => document.querySelectorAll('.pinkie-shortcuts').length;
      const opener = document.activeElement;
      const other = document.createElement('button');
      document.body.append(other);
      const pending = open();
      other.focus();
      const stale = await pending;
      stale.close();
      const returnsToOpener = document.activeElement === opener;
      await open();
      stale.close();
      await open(); // 一次切换，应关闭当前帮助；旧句柄不能让它再开一张。
      const afterToggle = count();
      await Promise.all([open(), open()]);
      const overlapping = count();
      const helpFocused = Boolean(document.activeElement?.closest('.pinkie-shortcuts'));
      await open();
      other.remove();
      return {returnsToOpener, afterToggle, overlapping, helpFocused, final: count()};
    });
    assert.deepEqual(observed, {
      returnsToOpener: true, afterToggle: 0, overlapping: 1, helpFocused: true, final: 0,
    });
    const ordered = await page.evaluate(async () => {
      // 两次只读偏好返回顺序反转。仅替换本页的合成读取函数，不写设置。
      const bridge = window.__pinkieNativeBridge;
      const lastPrefs = window.__pinkieShortcutPrefs;
      const pending = [];
      window.__pinkieNativeBridge = {...bridge, loadPrefs: () => new Promise(resolve => pending.push(resolve))};
      try {
        const open = window.PinkieArtifacts.openShortcuts;
        const first = open(), latest = open();
        pending[1]({hotkey: null});
        const live = await latest;
        pending[0]({hotkey: 'Alt+Shift+A'});
        const stale = await first;
        const rows = [...document.querySelectorAll('.pinkie-shortcuts__row')];
        const label = rows.find(row => row.querySelector('dt')?.textContent === '快速提问（在任何地方）');
        const state = {latestKept: window.__pinkieShortcutPrefs?.hotkey === null,
          staleIgnored: stale === null, single: document.querySelectorAll('.pinkie-shortcuts').length === 1,
          label: label?.querySelector('dd')?.textContent};
        stale?.close(); live?.close();
        return state;
      } finally {
        window.__pinkieNativeBridge = bridge;
        window.__pinkieShortcutPrefs = lastPrefs;
      }
    });
    assert.deepEqual(ordered, {latestKept: true, staleIgnored: true, single: true, label: '已关闭'});
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(failedRequests, []);
  } finally { await context.close(); }
});
