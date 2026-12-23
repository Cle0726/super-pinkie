import assert from 'node:assert/strict';
import test from 'node:test';
import {normalizeDevice} from '../services/mode-architecture/learning-devices.mjs';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

const illustration = '/__fixture-learning-guide.svg';
const imageTitle = '实验示意图';
async function mountGuide(page) {
  const spec = normalizeDevice({kind: 'illustrated_guide', visual: {cards: [
    {title: '实验', body: '阅读图示。', image: {url: illustration, alt: imageTitle, caption: '实验图例'}},
  ]}});
  await page.route('**' + illustration, route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="96"><rect x="10" y="10" width="140" height="76" fill="steelblue"/></svg>',
  }));
  await page.evaluate(visual => {
    // Use the installed inline card/DOM and the real Zoom control; only its payload and image are fixtures.
    const ref = {v: 1, id: 'guide-lightbox-fixture', kind: visual.kind, title: visual.title, sessionKey: 'agent:learning:guide-fixture'};
    const sidebar = window.__laolaoSidebar, request = sidebar.gwRequest;
    sidebar.gwRequest = (method, params, ...args) => method === 'pinkie.learning.inline.get' && params.id === ref.id
      ? Promise.resolve({visual}) : request.call(sidebar, method, params, ...args);
    const slot = document.createElement('div');
    document.querySelector('.agent-chat__composer-shell').before(slot);
    window.__pinkieLearningInline.mount(ref, slot);
  }, {...spec, state: {}, revision: 1});
}

test('guide enlargement dismisses on a backdrop click or Escape, not on its own padding', {timeout: 120_000}, async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]});
  browser = await launchRealBrowser();
  for (const width of [390, 820]) for (const theme of ['day', 'night']) await t.test(width + ' ' + theme, async () => {
    const {page, context, pageErrors} = await openRealScenePage(browser, server.origin, 'sidebar-expanded', theme);
    try {
      await page.setViewportSize({width, height: 840});
      await mountGuide(page);
      const zoom = page.getByRole('button', {name: '放大：' + imageTitle, exact: true});
      const dialog = page.locator('dialog.pld-lightbox');
      const open = async key => {
        await zoom.scrollIntoViewIfNeeded();
        await zoom.press(key);
        await dialog.waitFor();
        await page.waitForFunction(() => document.querySelector('dialog.pld-lightbox img')?.naturalWidth > 0);
      };
      const coordinates = () => dialog.evaluate(el => {
        const {x, top, width} = el.getBoundingClientRect();
        return {x: Math.round(x + width / 2), insideY: Math.round(top + 8), outsideY: Math.round(top - 12)};
      });

      await open('Enter');
      const {x, insideY, outsideY} = await coordinates();
      assert.ok(outsideY >= 0, 'fixture leaves a real backdrop above the dialog');
      assert.ok(await dialog.evaluate((el, [x, y]) => document.elementFromPoint(x, y) === el, [x, insideY]), 'click is on the modal padding, not a child');
      await page.mouse.click(x, insideY);
      assert.ok(await dialog.isVisible(), 'clicking inside the dialog must not dismiss it');

      await page.mouse.move(x, insideY);
      await page.mouse.down();
      await page.mouse.move(x, outsideY, {steps: 4});
      await page.mouse.up();
      assert.ok(await dialog.isVisible(), 'a pointer gesture that starts inside is not a backdrop click');

      await page.keyboard.press('Escape');
      await dialog.waitFor({state: 'detached'});
      assert.ok(await zoom.evaluate(el => el === document.activeElement), 'Escape returns focus to the Zoom control');
      await open('Space');
      const backdrop = await coordinates();
      await page.mouse.click(backdrop.x, backdrop.outsideY);
      await dialog.waitFor({state: 'detached'});
      await open('Enter');
      await dialog.getByRole('button', {name: '关闭', exact: true}).press('Enter');
      await dialog.waitFor({state: 'detached'});
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
});
