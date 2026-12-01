// Engine menu "放手程度" buttons clipped (L75, uireview 7221589715 on #134, same on main d97042bc): with four levels the
// list is a few px taller than the menu, the .pk-eng-menu__levels section sat at the end of the scrolling list, and the
// bottom border of the four .pk-eng-seg buttons was cut off by the menu's bottom edge (1440 / 820 × day / night).
// 用户 11-30 (ui4 dev-build bug 2): sticking the section to the bottom of the SAME scrolling list also made it overlap
// the list's own last row at short window heights (B91/#99 territory) — the two sections fought over one scroll box.
// Now "放手程度" is its own fixed-height section OUTSIDE the scrolling list (a flex:none sibling of .pk-eng-menu__body,
// not a child appended into it), so it can never be clipped by, or overlap, the list — there is nothing to stick.
// The counter-example puts the section back inside the scrolling body (main's structure) and shows the clipping again.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {playwright} from '../tools/study-desk/harness.mjs';

const read = name => fs.readFileSync(fileURLToPath(new URL('../ui/injections/' + name, import.meta.url)), 'utf8');
const skin = read('laolao-metre-skin.css');
const css = read('laolao-metre-engine.css');
const js = read('laolao-metre-engine.js');
// Same four levels as services/mode-architecture/engines-bridge.mjs LEVELS.
const FOUR = [
  {id: 'full-access', name: '全放手', hint: 'a'}, {id: 'auto', name: '自己判断', hint: 'b'},
  {id: 'auto-accept-edits', name: '改文件不问', hint: 'c'}, {id: 'approval-required', name: '每步都问', hint: 'd'},
];

test('the levels section is a fixed sibling outside the scrolling list, not appended into it', () => {
  assert.match(js, /if \(\(catalog\.levels \|\| \[\]\)\.length\) node\.append\(levels\)/,
    'laolao-metre-engine.js: levels is appended to node (the menu), not into body (the scrolling list)');
  const rule = css.split('\n').find(line => line.startsWith('.pk-eng-menu__levels {')) || '';
  assert.match(rule, /flex:\s*none/, 'laolao-metre-engine.css: .pk-eng-menu__levels is a flex: none section, not absorbed into the scrolling list');
  assert.doesNotMatch(rule, /position:\s*sticky/, 'laolao-metre-engine.css: no longer needs to stick inside a scroll container it is not part of');
});

const page = (style, night) => `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''} lang="zh-CN"><head>
<style>${skin}</style><style>${style}</style>
<style>body{margin:0}.chat-main{position:relative;width:100vw;height:100vh;display:flex;flex-direction:column;justify-content:flex-end}</style></head><body>
<div class="chat-main"><div class="chat-thread" style="flex:1"></div>
<div class="agent-chat__composer-controls" style="display:flex;gap:4px;padding:12px"><div class="pinkie-chip pinkie-baton"></div></div></div></body></html>`;

// Opens the menu in the "four levels, many engines" state and returns, for the top and the scrolled-to-bottom list,
// how far the lowest .pk-eng-seg bottom edge sticks out past the visible MENU area (> 0 means cut off), and whether
// the levels section overlaps the scrolling list's own box at all (it must not, now that it lives outside it).
async function measure(browser, style, script, width, night) {
  const ctx = await browser.newContext({viewport: {width, height: 900}, colorScheme: night ? 'dark' : 'light', locale: 'zh-CN'});
  try {
    const tab = await ctx.newPage();
    await tab.route('http://127.0.0.1:30176/**', route => route.fulfill({contentType: 'text/html', body: page(style, night)}));
    await tab.goto('http://127.0.0.1:30176/chat?session=agent%3Ametre%3Al75');
    await tab.evaluate(levels => {
      const row = (id, name) => ({id, name, state: 'ready', text: '', enabled: true, installed: true, signedIn: true, quota: {state: 'unknown'},
        setup: {canInstall: false, canAuthenticate: false}, guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false},
        models: [{slug: 'm1', name: 'Model One', isDefault: true}]});
      const engines = ['Claude Code', 'Codex', 'Antigravity', 'Cursor', 'OpenCode', 'Grok Build', 'Kiro', 'Pi', 'fx', 'Muse Code'].map((n, i) => row('e' + i, n));
      window.__laolaoToast = () => {};
      window.__laolaoSidebar = {gwRequest: async (method, params) => {
        if (method === 'pinkie.engines.session') return {sessionKey: params.sessionKey, pref: {engine: 'metre', level: 'auto-accept-edits'}, summary: null, error: '', service: {running: true}};
        if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, source: 'live', levels, engines};
        return {};
      }};
    }, FOUR);
    await tab.addScriptTag({content: script});
    const chip = tab.locator('.agent-chat__composer-controls > .pk-eng-chip').first();
    await chip.waitFor({timeout: 10_000});
    await chip.click();
    await tab.locator('.pk-eng-menu .pk-eng-seg').first().waitFor({timeout: 10_000});
    const over = () => tab.evaluate(() => {
      const menu = document.querySelector('.pk-eng-menu'), body = menu.querySelector('.pk-eng-menu__body'), levels = menu.querySelector('.pk-eng-menu__levels');
      const segs = [...menu.querySelectorAll('.pk-eng-menu__levels .pk-eng-seg')];
      const menuBox = menu.getBoundingClientRect(), bodyBox = body.getBoundingClientRect(), levelsBox = levels ? levels.getBoundingClientRect() : null;
      const visible = Math.min(menuBox.bottom - parseFloat(getComputedStyle(menu).borderBottomWidth), innerHeight);
      return {count: segs.length, over: Math.max(...segs.map(seg => seg.getBoundingClientRect().bottom)) - visible, listOver: body.scrollHeight - body.clientHeight,
        overlapsList: levelsBox ? levelsBox.top < bodyBox.bottom - 0.5 : null};
    });
    const top = await over();
    await tab.evaluate(() => { const body = document.querySelector('.pk-eng-menu .pk-eng-menu__body'); body.scrollTop = body.scrollHeight; });
    const bottom = await over();
    return {top, bottom};
  } finally { await ctx.close(); }
}

test('in a browser: all four level buttons end inside the visible menu and never overlap the list (1440 / 820 × day / night)', {timeout: 120_000}, async t => {
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await lib[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})}); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  try {
    const sizes = [[1440, false], [1440, true], [820, false], [820, true]];
    for (const [width, night] of sizes) {
      const at = `${width}-${night ? 'night' : 'day'}`;
      const fixed = await measure(browser, css, js, width, night);
      assert.equal(fixed.top.count, 4, `${at}: four level buttons`);
      assert.ok(fixed.top.over <= 0.5, `${at}: list at the top, the button bottoms are inside the menu (over by ${fixed.top.over}px)`);
      assert.ok(fixed.bottom.over <= 0.5, `${at}: list scrolled down, the button bottoms are inside the menu (over by ${fixed.bottom.over}px)`);
      assert.equal(fixed.top.overlapsList, false, `${at}: the levels section never overlaps the list, at the top`);
      assert.equal(fixed.bottom.overlapsList, false, `${at}: the levels section never overlaps the list, scrolled down`);
    }
    // Counter-example: put the section back into the scrolling list in normal flow (pre-L75 main structure) —
    // the case really overflows and the unscrolled list clips the button bottoms.
    const unfixedCss = css.replace(
      '.pk-eng-menu__levels { flex: none; display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 6px 4px; margin-top: 4px; border-top: 1px solid var(--pk-menu-rule, var(--metre-line, #E8E6DC)); }',
      '.pk-eng-menu__levels { display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 6px 4px; margin-top: 4px; border-top: 1px solid var(--pk-menu-rule, var(--metre-line, #E8E6DC)); }');
    const unfixedJs = js.replace("if ((catalog.levels || []).length) node.append(levels);", "if ((catalog.levels || []).length) body.append(levels);");
    assert.notEqual(unfixedCss, css, 'counter-example: the flex:none rule was found and replaced');
    assert.notEqual(unfixedJs, js, 'counter-example: the node.append(levels) call was found and replaced');
    for (const [width, night] of [[1440, false], [820, false]]) {
      const at = `${width}-${night ? 'night' : 'day'}`;
      const bug = await measure(browser, unfixedCss, unfixedJs, width, night);
      assert.ok(bug.top.listOver > 0, `${at}: counter-example: the list really overflows the menu (${bug.top.listOver}px)`);
      assert.ok(bug.top.over > 0.5, `${at}: counter-example: putting the section back inside the list clips the button bottoms again (over by ${bug.top.over}px)`);
    }
  } finally { await browser.close(); }
});
