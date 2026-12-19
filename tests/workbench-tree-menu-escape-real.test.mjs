import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';

const leafPath = 'src/deep/nested/report.md';
const otherPath = 'docs/report.md';

function treeFixture() {
  // These are in-memory directory replies for the shipped workbench, not a fake tree DOM.
  window.__wbTreeFixture = {leafKind: 'file'};
  const entry = (path, kind = 'dir') => ({path, name: path.split('/').at(-1), kind});
  const answers = {
    'pinkie.fs.status': () => ({root: '/esc-fixture', agentId: 'project', name: 'esc-fixture', bound: true}),
    'pinkie.fs.list': ({path}) => ({entries: ({
      '': [entry('docs'), entry('src')],
      docs: [entry('docs/report.md', 'file')],
      src: [entry('src/deep')],
      'src/deep': [entry('src/deep/nested')],
      'src/deep/nested': window.__wbTreeFixture.leafKind ? [entry('src/deep/nested/report.md', window.__wbTreeFixture.leafKind)] : [],
    })[path] || []}),
    'pinkie.fs.git': () => ({repo: false, branch: '', changes: []}),
  };
  let current = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => current, set: Cls => {
    const send = Cls.prototype.send;
    Cls.prototype.send = function (data) {
      let frame;
      try { frame = JSON.parse(data); } catch {}
      if (frame?.type === 'req' && Object.hasOwn(answers, frame.method)) {
        queueMicrotask(() => this._raw({type: 'res', id: frame.id, ok: true, payload: answers[frame.method](frame.params || {})}));
        return;
      }
      return send.call(this, data);
    };
    current = Cls;
  }});
}

test('深树 Esc 回到活的同路径同类型行；退路只选可见树', {timeout: 120_000}, async t => {
  const installed = installRealControlUi({repoRoot: REPO_ROOT});
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser();

  for (const theme of ['day', 'night']) {
    const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme, {initScript: treeFixture});
    try {
      await page.setViewportSize({width: 820, height: 820});
      const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
      await page.keyboard.press(mac ? 'Alt+Meta+b' : 'Alt+Control+b');
      const tree = page.locator('.pk-wb-tree');
      const row = path => tree.locator('[role="treeitem"][data-path="' + path + '"]');
      for (const path of ['docs', 'src', 'src/deep', 'src/deep/nested']) await row(path).click();
      const leaf = row(leafPath), other = row(otherPath);
      const menu = page.locator('.pk-wb-menu');
      const focused = loc => loc.evaluate(el => el === document.activeElement);
      const open = async loc => { await loc.click({button: 'right'}); await menu.waitFor({state: 'visible'}); };
      const close = async () => { await page.keyboard.press('Escape'); await menu.waitFor({state: 'hidden'}); };
      const refresh = () => page.evaluate(() => window.__pinkieWorkbench.refresh());
      const changeKind = kind => page.evaluate(kind => { window.__wbTreeFixture.leafKind = kind; }, kind);

      await open(leaf);
      await page.keyboard.press('ArrowDown');
      assert.ok(await menu.getByRole('menuitem').nth(1).evaluate(el => el === document.activeElement), theme + ': keyboard menu is active');
      const previous = await leaf.elementHandle();
      await refresh();
      assert.equal(await previous.evaluate(el => el.isConnected), false, theme + ': old leaf really detached');
      await previous.dispose();
      await close();
      assert.ok(await focused(leaf), theme + ': Esc restores the fresh deep leaf');
      assert.equal(await focused(other), false, theme + ': never the other report.md');

      await open(leaf);
      await open(other);
      await close();
      assert.ok(await focused(other), theme + ': only the latest menu restores');

      for (const kind of ['dir', null]) {
        await changeKind('file');
        await refresh();
        await open(leaf);
        await changeKind(kind);
        await refresh();
        await close();
        assert.ok(await focused(tree), theme + ': changed or missing entry falls back to visible tree');
      }

      await open(other);
      const outside = page.getByRole('tab', {name: '对话', exact: true});
      await outside.focus();
      await page.keyboard.press('Escape');
      assert.ok(await focused(outside), theme + ': externally moved focus stays put');
      await open(other);
      await page.evaluate(() => {
        const url = new URL(location.href);
        url.searchParams.set('session', 'agent:project:dashboard:esc-other-session');
        history.replaceState(history.state, '', url);
      });
      await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.pk-wb-tree')), false,
        theme + ': a menu from the previous session does not restore its tree focus');
      await outside.click();
      await page.waitForFunction(() => document.documentElement.dataset.pkWbView === 'chat');
      assert.equal(await tree.isVisible(), false, theme + ': tree is hidden in chat mode');
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  }
});
