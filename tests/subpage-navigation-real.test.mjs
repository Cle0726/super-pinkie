import assert from 'node:assert/strict';
import {after, before, describe, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {controlStyles} from '../tools/study-desk/control-assets.mjs';
import {
  installRealControlUi, launchRealBrowser, openRealScenePage, REPO_ROOT, startRealUiServer,
} from './visual/lib/real-harness.mjs';

const injection = name => fileURLToPath(new URL(`../ui/injections/${name}`, import.meta.url));

// Keep the isolated legacy-script fixtures and their original geometry.
// Use only the eight actual page-tools rules from the compiled Core sheet,
// preserving media conditions and CSSOM declarations (not global UI styles).
async function mountPageToolsStyles(page) {
  const selectors = [
    '.pinkie-page-mark', 'button.pinkie-page-back', '.pinkie-page-back .pinkie-page-mark',
    'button.pinkie-page-back:hover', 'button.pinkie-page-back:focus-visible',
    'main.content .content-header:has(> .pinkie-page-back--route)',
    '.pinkie-page-back--route + div', 'button.pinkie-page-back:active',
  ];
  const css = await controlStyles(...selectors.slice(0, 5));
  const result = await page.evaluate(({css, selectors}) => {
    const key = selector => selector.replace(/\s*([>+])\s*/g, '$1');
    const wanted = new Set(selectors.map(key));
    const found = [];
    const select = rules => [...rules].flatMap(rule => {
      if (rule.selectorText && wanted.has(key(rule.selectorText))) {
        found.push(key(rule.selectorText));
        return [rule.cssText];
      }
      if (!rule.cssRules) return [];
      const nested = select(rule.cssRules);
      return nested.length ? [rule.cssText.slice(0, rule.cssText.indexOf('{')) + '{' + nested.join('\n') + '}'] : [];
    });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return {text: select(sheet.cssRules).join('\n'), found, wanted: [...wanted]};
  }, {css, selectors});
  assert.deepEqual(result.found.sort(),result.wanted.sort(),'all eight native page-tools rules exactly once');
  await page.addStyleTag({content:result.text});
}

const CORE_SETTINGS_ICON_SELECTOR = [
  '#laolao-user-settings .pinkie-user-settings__card',
  ':not(#pinkie-model-setup):not(#pinkie-schedules):not(#pinkie-connectors):not(#pinkie-feedback-card)',
  ':not(.pk-cap):not(.pk-metre-allow):not(.pk-metre-prefs):not(.pk-metre-skills)',
  ':not(.laolao-recap-settings):not(.pk-shell-card):not(.pk-apps-card)',
  ' .pinkie-user-settings__icon',
].join('');
const SUBCARD_ICON_NAMES = ['key', 'alarm', 'plug', 'terminal', 'apps', 'feedback', 'shield', 'history', 'effects', 'recap', 'render', 'warmup', 'ink'];

describe('子页面返回与演示工具设置（隔离真实 UI）', () => {
  let installed, server, browser;
  async function cleanup() {
    try { await browser?.close(); }
    finally {
      try { await server?.close(); }
      finally { installed?.cleanup(); }
    }
    installed = server = browser = null;
  }
  after(cleanup);
  before(async () => {
    try {
      installed = installRealControlUi();
      server = await startRealUiServer({
        controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir, ports: [0],
      });
      browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
    } catch (error) {
      await cleanup();
      throw error;
    }
  }, {timeout: 180000});

  for (const theme of ['day', 'night']) {
    test(theme + '：设置、用量、作品返回同一会话，SVG 随主题显示', {timeout: 90000}, async t => {
      const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'metre-board', theme);
      t.after(() => context.close());
      page.setDefaultTimeout(25000);
      await page.evaluate(() => window.__pinkieMetreBoard.close());
      const session = new URL(page.url()).searchParams.get('session');
      assert.ok(session);
      if (theme === 'night') await page.setViewportSize({width: 620, height: 550});
      const back = page.getByRole('button', {name: '返回聊天', exact: true});
      const checkReturn = async () => {
        await page.waitForURL(url => url.pathname === '/chat' && url.searchParams.get('session') === session);
        await page.locator('openclaw-chat-pane:visible').first().waitFor();
        await page.locator('.pinkie-page-back--route').waitFor({state: 'detached'});
      };
      await page.evaluate(() => document.querySelector('a[href*="/settings/"]').click());
      await back.waitFor();
      const icons = page.locator(CORE_SETTINGS_ICON_SELECTOR);
      await icons.first().waitFor();
      assert.ok(await icons.count() >= 8);
      assert.ok(await icons.evaluateAll(nodes => nodes.every(n =>
        !n.textContent.trim() && n.querySelector('svg path')?.getTotalLength() > 0 && (n.closest('[hidden]') || n.getBoundingClientRect().width > 0))));
      await back.click();
      await checkReturn();

      await page.evaluate(() => window.Pinkie.metreUsage.openUsage());
      await back.waitFor();
      await page.evaluate(() => window.Pinkie.pageTools.sync());
      assert.equal(await back.count(), 1);
      if (theme === 'night') {
        const filter = page.locator('openclaw-usage-page input:visible').first();
        await filter.focus();
        await page.keyboard.press('Escape');
        assert.equal(new URL(page.url()).pathname, '/usage');
        await back.focus();
        await page.keyboard.press('Escape');
      } else await back.click();
      await checkReturn();

      await page.evaluate(() => window.PinkieArtifacts.open());
      const library = page.locator('.pinkie-art-page');
      await library.getByRole('button', {name: '返回上一页'}).click();
      await library.waitFor({state: 'detached'});
      await checkReturn();
      assert.deepEqual(pageErrors, []);
    });
  }

  test('设置副卡共用 pageTools.putIcon 渲染非空主题 SVG', {timeout: 60000}, async t => {
    const context = await browser.newContext({viewport: {width: 820, height: 600}});
    t.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route('**/*', route => route.abort());
    await page.setContent('<!doctype html><html data-theme-mode="light"><body><div id="laolao-user-settings"></div></body></html>');
    await mountPageToolsStyles(page);
    await page.addScriptTag({path: injection('laolao-page-tools.js')});
    await page.evaluate(names => {
      const root = document.getElementById('laolao-user-settings');
      for (const name of names) {
        const span = document.createElement('span');
        span.className = 'pinkie-user-settings__icon';
        window.Pinkie.pageTools.putIcon(span, name);
        root.append(span);
      }
    }, SUBCARD_ICON_NAMES);
    const icons = page.locator('#laolao-user-settings .pinkie-user-settings__icon');
    assert.equal(await icons.count(), SUBCARD_ICON_NAMES.length);
    assert.ok(await icons.evaluateAll(nodes => nodes.every(n =>
      !n.textContent.trim() && n.querySelector('svg path')?.getTotalLength() > 0 && n.getBoundingClientRect().width > 0)));
    assert.deepEqual(pageErrors, []);
  });

  test('激光笔：靠边打开、缩窗、滚到底部后仍可选色和关闭', {timeout: 60000}, async t => {
    // Isolate production page-tools + laser-pointer injections from cle-core native laser boot.
    const context = await browser.newContext({viewport: {width: 1280, height: 800}});
    t.after(() => context.close());
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    const url = 'https://laser-fixture.invalid/settings';
    await page.route('**/*', route => route.request().isNavigationRequest() && route.request().url() === url
      ? route.fulfill({contentType: 'text/html', body: '<!doctype html>'})
      : route.abort());
    await page.goto(url);
    await page.setContent('<!doctype html><html data-theme-mode="light"><body></body></html>');
    await mountPageToolsStyles(page);
    await page.addScriptTag({path: injection('laolao-page-tools.js')});
    await page.addScriptTag({path: injection('laolao-laser-pointer.js')});
    await page.waitForFunction(() => !!window.__laolaoLaser);
    await page.evaluate(() => {
      const anchor = document.createElement('button');
      anchor.style.cssText = 'position:fixed;right:0;top:45%;width:20px;height:20px';
      document.body.append(anchor);
      window.__laolaoLaser.openSettings(anchor);
    });
    const dialog = page.locator('#pinkie-laser-settings');
    await dialog.waitFor();
    for (const width of [760, 270]) {
      await page.setViewportSize({width, height: 360});
      await page.waitForFunction(() => {
        const rect = document.querySelector('#pinkie-laser-settings').getBoundingClientRect();
        return rect.left >= 7 && rect.top >= 47 && rect.right <= innerWidth - 7 && rect.bottom <= innerHeight - 7;
      });
      const last = dialog.locator('.laser-swatch').last();
      await last.click();
      assert.equal(await last.getAttribute('aria-pressed'), 'true');
      assert.ok(await dialog.locator('.laser-fields').evaluate(e =>
        e.scrollTop > 0 && e.scrollWidth <= e.clientWidth && e.querySelector('input').labels.length === 1));
      const close = dialog.getByRole('button', {name: '关闭设置'});
      assert.ok((await close.boundingBox()).y < 90);
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'detached'});
    assert.deepEqual(pageErrors, []);
  });
});
