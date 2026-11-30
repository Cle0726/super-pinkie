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

test('Metre day sidebar contrast including child rows and negative control', {timeout: 120_000}, async t => {
  let installed, server, browser;
  t.after(async () => { await browser?.close(); await server?.close(); installed?.cleanup(); });
  installed = installRealControlUi({repoRoot: REPO_ROOT});
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser();
  const {page, context} = await openRealScenePage(browser, server.origin, 'metre-board', 'day');
  t.after(() => context.close());
  await page.emulateMedia({contrast: 'no-preference'});
  await addNightSidebarFixture(page);
  await page.locator("#night-child .session-row-aside").evaluate(el => el.insertAdjacentHTML("beforeend", '<time class="pinkie-session-time">12:31</time>'));
  const selectors = ['.pinkie-session-date', '#night-normal .sidebar-recent-session__name', '#night-active .sidebar-recent-session__name', '#night-child .sidebar-recent-session__name', '#night-normal .pinkie-session-time', '#night-active .pinkie-session-time', '#night-child .pinkie-session-time'];
  for (const selector of selectors) {
    const result = await page.evaluate(measure, selector);
    console.log(JSON.stringify(result));
    assert.ok(result.ratio >= 4.5, JSON.stringify(result));
  }
  for (const id of ['night-hover', 'night-active', 'night-child']) {
    await page.locator(`#${id}`).hover();
    await page.waitForTimeout(300);
    for (const selector of [`#${id} .sidebar-recent-session__name`, `#${id} .pinkie-session-time`]) {
      if (!await page.locator(selector).isVisible()) continue;
      const result = await page.evaluate(measure, selector);
      console.log(JSON.stringify(result));
      assert.ok(result.ratio >= 4.5, JSON.stringify(result));
    }
  }
  // Restore the old color and check that both date and time regress.
  await page.evaluate(() => document.documentElement.style.setProperty('--metre-side-muted', '#77736B'));
  await page.mouse.move(1000, 700);
  await page.waitForTimeout(1000);
  for (const selector of ['.pinkie-session-date', '#night-active .pinkie-session-time']) {
    const bad = await page.evaluate(measure, selector);
    console.log('negative:', JSON.stringify(bad));
    assert.ok(bad.ratio < 4.5, JSON.stringify(bad));
  }
});
