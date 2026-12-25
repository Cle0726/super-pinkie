import {bootControlUi} from './helpers/control-ui-native.mjs';
// Metre archive undo regression on the built Control UI + Product overlay.
// Archive/undo requests are handled by the isolated fake gateway; no real data.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {
  REPO_ROOT, assertRealPageLoaded, installRealControlUi, launchRealBrowser,
  openRealScenePage, startRealUiServer,
} from './visual/lib/real-harness.mjs';
import {archiveOneRow, measureUndo, openDrawer} from './visual/lib/archive-undo-probe.mjs';

const settled = async (page) => {
  await page.waitForFunction(() => !document.querySelector('.pinkie-archive-undo button').getAnimations().some(a => a instanceof CSSTransition && a.playState === 'running'));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
};

const snapshot = (page) => page.evaluate(() => {
  const bar = document.querySelector('.pinkie-archive-undo');
  const btn = bar.querySelector('button');
  const get = (n, keys) => Object.fromEntries(keys.map(k => [k, getComputedStyle(n).getPropertyValue(k)]));
  const theme = document.documentElement;
  // Resolve CSS variables through actual computed colors (not source text).
  const expected = document.createElement('div');
  expected.style.cssText = 'background:var(--metre-surface);color:var(--metre-text);border:1px solid var(--metre-line);box-shadow:var(--metre-pop-shadow);outline:2px solid var(--metre-cobalt)';
  document.body.append(expected);
  const wanted = get(expected, ['background-color','color','border-top-color','box-shadow','outline-color']);
  expected.remove();
  const allRules = (rules, out = []) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes('.pinkie-archive-undo') && /data-laolao-mode=.?metre/.test(rule.selectorText)) out.push(rule);
      else if (rule.cssRules) allRules(rule.cssRules, out);
    }
    return out;
  };
  const native = [...document.styleSheets].filter(s => !/laolao-metre-undo\.css/.test(s.href || '')).flatMap(s => allRules(s.cssRules));
  return {
    mode: theme.dataset.laolaoMode,
    bar: get(bar, ['background-color','color','border-top-color','border-top-width','border-radius','box-shadow','font-size']),
    button: get(btn, ['color','border-radius','outline-color','outline-style','outline-width']),
    wanted,
    native: native.map(rule => ({selector: rule.selectorText, css: rule.style.cssText})),
  };
});

test('Metre undo toast has native day/night colors and keyboard focus after removing the legacy sheet; untouched in non-Metre', {timeout: 180_000}, async t => {
  let installed, server, browser;
  t.after(async () => { await browser?.close(); await server?.close(); installed?.cleanup(); });
  installed = installRealControlUi({repoRoot: REPO_ROOT});
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  for (const scene of ['metre-board', 'sidebar-expanded']) {
    for (const theme of ['day','night']) {
      const {context, page} = await openRealScenePage(browser, server.origin, scene, theme);
      try {
        await assertRealPageLoaded(page);
        await openDrawer(page);
        await page.evaluate(() => window.__pinkieMetreBoard?.close?.());
        await archiveOneRow(page);
        const undo = page.locator('.pinkie-archive-undo button');
        // Real keyboard modality and focus-visible state, as opposed to mouse focus.
        await page.keyboard.press('Tab');
        await undo.focus();
        await settled(page);
        assert.equal(await page.locator('link[href*="laolao-metre-undo.css"]').count(), 0, 'the legacy sheet is retired');
        const actual = await snapshot(page);
        if (scene === 'metre-board') {
          assert.equal(actual.mode, 'metre');
          assert.equal(actual.bar['background-color'], actual.wanted['background-color']);
          assert.equal(actual.bar.color, actual.wanted.color);
          assert.equal(actual.bar['border-top-color'], actual.wanted['border-top-color']);
          assert.equal(actual.bar['border-top-width'], '1px');
          assert.equal(actual.bar['border-radius'], '6px');
          assert.equal(actual.bar['box-shadow'], actual.wanted['box-shadow']);
          assert.equal(actual.button.color, actual.wanted['outline-color']);
          assert.equal(actual.button['border-radius'], '4px');
          assert.equal(actual.button['outline-color'], actual.wanted['outline-color']);
          assert.equal(actual.button['outline-width'], '2px');
          assert.equal(actual.button['outline-style'], 'solid');
          assert.ok(actual.native.length >= 5, 'native CSS retains bar, button, hover, disabled and keyboard focus rules');
          for (const r of actual.native) {
            assert.match(r.selector, /^html\[data-laolao-mode=["']?metre["']?\]/);
            assert.doesNotMatch(r.css, /!important|#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
            for (const [,v] of r.css.matchAll(/var\((--[\w-]+)/g)) assert.match(v, /^--metre-/);
          }
          const m = await measureUndo(page);
          assert.ok(m.onScreen && m.ratio >= 4.5, `${theme}: visible and contrast compliant`);

        } else {
          assert.notEqual(actual.mode, 'metre');
          assert.notEqual(actual.bar['background-color'], actual.wanted['background-color']);
        }
      } finally { await context.close(); }
    }
  }
});

// Native hover and retained Delete entry points must both reach the archive toast.
const read = f => fs.readFileSync(fileURLToPath(new URL('../ui/injections/' + f, import.meta.url)), 'utf8');
test('the undo bar this skins is still the one archiveWithUndo shows (hover 归档 and Delete in the Metre sidebar)', {timeout:60_000}, async t => {
  const sidebar = read('laolao-sidebar.js');
  assert.match(sidebar, /bar\.className='pinkie-archive-undo'/);
  assert.match(sidebar, /async function archiveWithUndo\(key\)\{try\{await archiveSession\(key,\{undo:true\}\);/);
  const browser = await launchRealBrowser(process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium');
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<html data-laolao-mode="metre"><body><div id="groups"><div class="session-row-host" data-session-key="agent:metre:a"><a class="sidebar-recent-session__link"><span class="sidebar-recent-session__name">甲</span></a><span class="session-row-aside"><span class="laolao-row-actions"></span></span></div></div></body></html>');
  await bootControlUi(page, () => typeof window.PinkieMetreList?.decorate === 'function', {inlineStyles: true});
  // Avoid the stylesheet link-load event failure seen on CI.
  // Verify that the real native stylesheet was still applied, not skipped.
  assert.equal(await page.evaluate(() => {
    const hasUndoRule = rules => [...rules].some(rule => {
      if (rule instanceof CSSStyleRule) {
        return rule.selectorText.includes('.pinkie-archive-undo')
          && rule.style.getPropertyValue('background').trim() === 'var(--metre-surface)';
      }
      return rule.cssRules && hasUndoRule(rule.cssRules);
    });
    return [...document.styleSheets].some(sheet =>
      sheet.ownerNode instanceof HTMLStyleElement && hasUndoRule(sheet.cssRules));
  }), true, 'the compiled Metre undo stylesheet is mounted inline');
  assert.deepEqual(await page.evaluate(() => {
    const calls = [];
    const groups = document.querySelector('#groups');
    window.PinkieMetreList.decorate(groups, [{key:'agent:metre:a', updatedAt: Date.now()}], {archiveWithUndo:key=>calls.push(key)});
    const archive = groups.querySelector('[data-pinkie-tooltip="归档"]');
    archive.click();
    return {calls, glyph: archive.textContent, accessibleName: archive.getAttribute('aria-label')};
  }), {calls:['agent:metre:a'], glyph:'⌫', accessibleName:'归档会话：甲'});
  assert.match(read('laolao-session-list.js'), /event\.key==='Delete'[^\n]*\n\s*event\.preventDefault\(\);void current\.api\.archiveWithUndo\(row\.dataset\.sessionKey\);/);
});
