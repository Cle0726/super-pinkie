import assert from 'node:assert/strict';
import test from 'node:test';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';
import {addNightSidebarFixture} from './visual/lib/night-sidebar-fixture.mjs';

// Composite translucent backgrounds and text opacity rather than ignoring the active-row tint.
function measure(selector) {
  const el = document.querySelector(selector);
  if (!el || !el.getBoundingClientRect().height) throw new Error(`missing or hidden: ${selector}`);
  const parse = s => {
    const n = (s.match(/-?[\d.]+(?:e-?\d+)?/g) || []).map(Number);
    if (s.startsWith('color(srgb ')) return [...n.slice(0, 3).map(v => v * 255), n[3] ?? 1];
    if (/^rgba?\(/.test(s)) return [...n.slice(0, 3), n[3] ?? 1];
    throw new Error(`unsupported color ${s}`);
  };
  const blend = (fg, bg) => fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3]));
  const chain = []; let opacity = 1;
  for (let n = el; n; n = n.parentElement) { const s = getComputedStyle(n); chain.push(parse(s.backgroundColor)); opacity *= Number(s.opacity); }
  const bg = chain.reverse().reduce((b, f) => blend(f, b), [255, 255, 255]);
  const color = parse(getComputedStyle(el).color); color[3] *= opacity;
  const ink = blend(color, bg);
  const lum = rgb => rgb.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const a = lum(ink), b = lum(bg);
  return {selector, ink, bg, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)};
}

async function settleRow(page, selector) {
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.waitForFunction(sel => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const chain = [];
    for (let n = el; n; n = n.parentElement) chain.push(n);
    return !chain.some(n => n.getAnimations().some(a => a instanceof CSSTransition && a.playState === 'running'));
  }, selector, {timeout: 5_000});
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
}

test('Metre normal night sidebar text contrast, including row states and a negative control', async t => {
  let installed, server, browser;
  t.after(async () => { await browser?.close(); await server?.close(); installed?.cleanup(); });
  installed = installRealControlUi({repoRoot: REPO_ROOT});
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser();
  const {page, context} = await openRealScenePage(browser, server.origin, 'metre-board', 'night');
  t.after(() => context.close());
  await page.emulateMedia({contrast: 'no-preference'});
  await addNightSidebarFixture(page);
  const selectors = ['#night-normal .sidebar-recent-session__name', '#night-active .sidebar-recent-session__name', '#night-parent .sidebar-recent-session__name', '#night-child .sidebar-recent-session__name', '#night-normal .pinkie-session-time', '#night-active .pinkie-session-time', '.laolao-group__label', '.laolao-group__count', '.pinkie-session-date'];
  for (const selector of selectors) {
    const result = await page.evaluate(measure, selector);
    console.log(JSON.stringify(result));
    assert.ok(result.ratio >= 4.5, JSON.stringify(result));
  }
  await page.locator('#night-hover').hover();
  await settleRow(page, '#night-hover .sidebar-recent-session__name');
  const hovered = await page.evaluate(measure, '#night-hover .sidebar-recent-session__name');
  console.log(JSON.stringify(hovered));
  assert.ok(hovered.ratio >= 4.5, JSON.stringify(hovered));
  for (const id of ['night-active', 'night-child']) {
    await page.locator(`#${id}`).hover();
    await settleRow(page, `#${id} .sidebar-recent-session__name`);
    const result = await page.evaluate(measure, `#${id} .sidebar-recent-session__name`);
    console.log(JSON.stringify(result));
    assert.ok(result.ratio >= 4.5, JSON.stringify(result));
  }
  // Removing just the ordinary-night rules must reproduce the original failure.
  const removed = await page.evaluate(() => {
    const sheet = [...document.styleSheets].find(s => /laolao-metre-contrast\.css/.test(s.href || ''));
    let count = 0;
    for (let i = sheet.cssRules.length - 1; i >= 0; i--) if (sheet.cssRules[i].selectorText?.includes('data-theme="dark"')) { sheet.deleteRule(i); count++; }
    return count;
  });
  assert.equal(removed, 2);
  await settleRow(page, '#night-normal .sidebar-recent-session__name');
  const bad = await page.evaluate(measure, '#night-normal .sidebar-recent-session__name');
  console.log('negative:', JSON.stringify(bad));
  assert.ok(bad.ratio < 4.5, JSON.stringify(bad));
});
