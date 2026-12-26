// Engine menu "放手程度" section covering the list's own "more below" fade (B91 on #99, main 27aae83f): sticking the
// section to the bottom of the SAME scrolling list made it sit on top of .pk-eng-menu__body's own bottom-edge fade
// (the "more below" hint from the mac2 task 18 fix), so while the list still had more to scroll there was no hint.
// 用户 11-30 (ui4 dev-build bug 2): that same stuck section also overlapped the list's last row at short window
// heights — the fade problem and the clipping problem were two symptoms of one design (one section forced to share
// the scrolling list's box with everything else in it).
// Now "放手程度" is its own fixed-height section OUTSIDE the scrolling list (a flex:none sibling of .pk-eng-menu__body),
// so there is nothing on top of the list's own fade to cover it, and nothing for it to overlap: the existing fade
// (tested by metre-engine-menu-scroll.test.mjs) just works, unobstructed, and the levels section never touches the list.
// The counter-example puts the section back inside the scrolling body (main's structure) and shows the cover-up again.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {bootNativeMetreEngine,metreEngineCss,metreEngineEntry,mutateEngineLevels} from './helpers/native-metre-engine.mjs';
import {launchRealBrowser} from './visual/lib/real-harness.mjs';
import {playwright} from '../tools/study-desk/harness.mjs';

const read = name => fs.readFileSync(fileURLToPath(new URL('../ui/injections/' + name, import.meta.url)), 'utf8');
const js=await metreEngineEntry();
const css=await metreEngineCss();

test('the levels section no longer needs its own fade hint: it is not part of the scrolling list', () => {
  assert.doesNotMatch(css, /\.pk-eng-menu__levels\.is-below/, 'laolao-metre-engine.css: no is-below rule — the section is not inside the list it would need to hint about');
  assert.doesNotMatch(js.slice(js.indexOf('pk-eng-menu__levels')-400,js.indexOf('pk-eng-menu__levels')+800), /classList\.toggle\([`'"]is-below/, "laolao-metre-engine.js: no is-below bookkeeping — the section isn't in the list's scroll flow");
  assert.notEqual(mutateEngineLevels(js,'inside'),js,'compiled level guard appends to menu, not list body');
});

async function probe(browser, style, script, width, height, night) {
  const tab = await browser.newPage({viewport: {width, height}, colorScheme: night ? 'dark' : 'light'});
  try {
    const page = `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''}><head><style>${style}</style></head><body style="margin:0">
      <div class="chat-main" style="position:relative;height:100vh"><div class="chat-thread">native</div>
      <div class="agent-chat__composer-controls"><div class="pinkie-chip pinkie-baton"></div></div></div></body></html>`;
    await tab.route('http://127.0.0.1:30192/**', route => route.fulfill({contentType: 'text/html; charset=utf-8', body: page}));
    await tab.goto('http://127.0.0.1:30192/chat?session=agent%3Ametre%3Ab91');
    await tab.evaluate(() => {
      const row = (id, name) => ({id, name, state: 'ready', text: '', enabled: true, installed: true, signedIn: true, quota: {state: 'unknown'},
        setup: {canInstall: false, canAuthenticate: false}, guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false},
        models: [{slug: 'm1', name: 'Model One', isDefault: true}]});
      const engines = ['Claude Code', 'Codex', 'Antigravity', 'Cursor', 'OpenCode', 'Grok Build', 'Kiro', 'Pi', 'fx', 'Muse Code'].map((n, i) => row('e' + i, n));
      const levels = [{id: 'full-access', name: '全放手', hint: 'a'}, {id: 'auto', name: '自己判断', hint: 'b'},
        {id: 'auto-accept-edits', name: '改文件不问', hint: 'c'}, {id: 'approval-required', name: '每步都问', hint: 'd'}];
      window.__laolaoToast = () => {};
      window.__laolaoSidebar = {gwRequest: async method => {
        if (method === 'pinkie.engines.session') return {sessionKey: 'agent:metre:b91', pref: {engine: 'metre'}, summary: null, error: '', service: {running: true}};
        if (method === 'pinkie.engines.catalog') return {enabled: true, running: true, source: 'live', levels, engines};
        return {};
      }};
    });
    await bootNativeMetreEngine(tab,{mutate:script===js?undefined:()=>script});
    const chip = tab.locator('.agent-chat__composer-controls > .pk-eng-chip');
    await chip.waitFor({timeout: 10_000});
    await chip.click();
    await tab.locator('.pk-eng-menu__levels .pk-eng-seg').first().waitFor({timeout: 10_000});
    const read2 = () => tab.evaluate(() => {
      const body = document.querySelector('.pk-eng-menu .pk-eng-menu__body'), levels = document.querySelector('.pk-eng-menu .pk-eng-menu__levels');
      const bodyFade = getComputedStyle(body).backgroundImage;
      const lb = levels.getBoundingClientRect(), bb = body.getBoundingClientRect();
      return {left: Math.round(body.scrollHeight - body.scrollTop - body.clientHeight),
        hint: /gradient/.test(bodyFade), overlapsList: lb.top < bb.bottom - 0.5};
    });
    const top = await read2();
    await tab.locator('.pk-eng-menu__body').evaluate(body => { body.scrollTop = body.scrollHeight; });
    const end = await read2();
    return {top, end};
  } finally { await tab.close(); }
}

test('in a browser: the list keeps its own "more below" fade, unobstructed, and the levels section never overlaps it (1024×520 / 820×380 × day / night)', {timeout: 120_000}, async t => {
  let lib;
  try { lib = playwright(); } catch { t.skip('Playwright is not installed here'); return; }
  const engine = process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
  let browser;
  try { browser = await launchRealBrowser(engine,lib); }
  catch (error) { t.skip('no browser: ' + error.message.split('\n')[0]); return; }
  try {
    const sizes = [[1024, 520, false], [1024, 520, true], [820, 380, false], [820, 380, true]];
    for (const [w, h, night] of sizes) {
      const at = `${w}x${h}-${night ? 'night' : 'day'}`;
      const r = await probe(browser, css, js, w, h, night);
      assert.ok(r.top.left > 1, `${at}: the list really has more below at open (${r.top.left}px)`);
      assert.equal(r.top.overlapsList, false, `${at}: the levels section does not overlap the list`);
      assert.ok(r.top.hint, `${at}: with more below, the list's own fade shows, unobstructed`);
      assert.equal(r.end.overlapsList, false, `${at}: scrolled to the end, still no overlap`);
    }
    // Counter-example: put the section back into the scrolling list (main's structure) — it sits on top of the fade again.
    const unfixedCss = css.replace(/(\.pk-eng-menu__levels \{ )flex: (?:none|0 0 auto);/, '$1position: sticky; bottom: 0; background: var(--metre-surface, #fff);');
    const unfixedJs=mutateEngineLevels(js,'inside');
    assert.notEqual(unfixedCss, css, 'counter-example: the flex:none rule was found and replaced');
    assert.notEqual(unfixedJs, js, 'counter-example: the node.append(levels) call was found and replaced');
    const bug = await probe(browser, unfixedCss, unfixedJs, 1024, 520, false);
    assert.ok(bug.top.left > 1, `counter-example: the list really overflows (${bug.top.left}px)`);
    assert.equal(bug.top.overlapsList, true, 'counter-example: back inside the list, the section sits on top of it again');
  } finally { await browser.close(); }
});
