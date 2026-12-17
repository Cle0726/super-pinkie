// Docked score: keep the full effort label inside its own hit area when the composer wraps.
import assert from 'node:assert/strict';
import test from 'node:test';
import {installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from './visual/lib/real-harness.mjs';

const COMPOSER = '.agent-chat__input';
const MODEL = '.chat-controls__inline-select-trigger';
const EFFORT = 'button.pinkie-effort-trigger';
const TARGETS = [COMPOSER, MODEL, EFFORT];
const WIDTHS = [1100, 1024, 1200, 1280];
const LONG_MODEL_NAME = 'Long Synthetic Model Name '.repeat(5).trim();

function geometry([root, modelSelector, effortSelector, longName]) {
  const composer = document.querySelector(root);
  const model = composer.querySelector(modelSelector), effort = composer.querySelector(effortSelector);
  const tier = effort.querySelector('.pinkie-external-tier');
  const label = model.querySelector('.pinkie-external-model-name') || model.querySelector('.chat-controls__inline-select-label');
  const originalName = label?.textContent;
  if (longName) label.textContent = longName;
  try {
    const cr = composer.getBoundingClientRect();
    const mr = model.getBoundingClientRect(), er = effort.getBoundingClientRect(), tr = tier.getBoundingClientRect();
    const group = model.closest('.chat-composer-model-control').getBoundingClientRect();
    const modelEdge = {x: mr.right - 2, y: (mr.top + mr.bottom) / 2};
    const effortCenter = {x: (er.left + er.right) / 2, y: (er.top + er.bottom) / 2};
    const contains = (owner, {x, y}) => owner.contains(document.elementFromPoint(x, y));
    const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5
      && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const describe = el => el.getAttribute('aria-label') || el.className;
    const neighbors = [...composer.querySelectorAll('button, summary')].filter(el => {
      if (el === model || el === effort || el.closest('.chat-controls__inline-select-menu, .chat-controls__model-menu')) return false;
      return el.checkVisibility({checkOpacity: true, checkVisibilityCSS: true});
    });
    const collisions = neighbors.filter(el => {
      const r = el.getBoundingClientRect();
      return overlap(r, mr) || overlap(r, er);
    }).map(describe);
    const outside = [model, effort, ...neighbors].filter(el => {
      const r = el.getBoundingClientRect();
      return r.left < Math.max(0, cr.left) - 1 || r.right > Math.min(innerWidth, cr.right) + 1;
    }).map(describe);
    return {
      modelEdge, effortCenter, collisions, outside, modelAndEffortOverlap: overlap(mr, er),
      effortInsideGroup: er.left >= group.left - 0.5 && er.right <= group.right + 0.5,
      tierInside: tr.width > 0 && tr.left >= er.left - 0.5 && tr.right <= er.right + 0.5,
      modelEdgeInside: contains(model, modelEdge),
      effortCenterInside: contains(effort, effortCenter),
      tierClickable: getComputedStyle(tier).pointerEvents !== 'none',
      effortClipped: /^(hidden|clip)$/.test(getComputedStyle(effort).overflowX),
      modelWidth: mr.width, effortWidth: er.width, tierWidth: tr.width,
      modelNameOverflows: Boolean(label && label.scrollWidth > label.clientWidth),
    };
  } finally {
    if (longName) label.textContent = originalName;
  }
}

function pickerState([root, modelSelector, effortSelector]) {
  const composer = document.querySelector(root);
  const model = composer.querySelector(modelSelector), effort = composer.querySelector(effortSelector);
  return {
    model: model.getAttribute('aria-expanded') === 'true',
    effort: effort.getAttribute('aria-expanded') === 'true',
    focus: document.activeElement === model ? 'model' : document.activeElement === effort ? 'effort' : null,
  };
}

async function clickAndEscape(page, point) {
  await page.mouse.click(point.x, point.y);
  await page.waitForFunction(([root, ...selectors]) => selectors.some(selector =>
    document.querySelector(`${root} ${selector}`)?.getAttribute('aria-expanded') === 'true'), TARGETS, {timeout: 5_000});
  const open = await page.evaluate(pickerState, TARGETS);
  await page.keyboard.press('Escape');
  await page.waitForFunction(([root, ...selectors]) => selectors.every(selector =>
    document.querySelector(`${root} ${selector}`)?.getAttribute('aria-expanded') === 'false'), TARGETS, {timeout: 5_000});
  return {open, closed: await page.evaluate(pickerState, TARGETS)};
}

test('Metre docked score keeps model/effort hit areas separate and Escape restores focus', async t => {
  const installed = installRealControlUi();
  let server, browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      try { await server?.close(); }
      finally { installed.cleanup(); }
    }
  });
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, runDir: installed.runDir});
  browser = await launchRealBrowser();
  for (const theme of ['day', 'night']) for (const scale of [1, 1.25]) {
    await t.test(`${theme} @${scale}`, async tt => {
      const {context, page, pageErrors} = await openRealScenePage(browser, server.origin, 'metre-board', theme, {deviceScaleFactor: scale});
      try {
        assert.equal(await page.evaluate(() => devicePixelRatio), scale);
        for (const width of WIDTHS) await tt.test(`${width}px`, async st => {
          await page.mouse.move(5, 5);
          await page.setViewportSize({width, height: 800});
          await page.waitForFunction(([root, model, effort]) => {
            if (document.documentElement.dataset.metreBoard !== 'dock') return false;
            return [model, `${effort} .pinkie-external-tier`].every(selector =>
              document.querySelector(`${root} ${selector}`)?.getBoundingClientRect().width > 0);
          }, TARGETS, {timeout: 5_000});
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          });
          const before = await page.evaluate(geometry, TARGETS);
          assert.equal(before.effortInsideGroup, true, 'effort stays inside the model group before clicking');
          const model = await clickAndEscape(page, before.modelEdge);
          const afterModel = await page.evaluate(geometry, TARGETS);
          const effort = await clickAndEscape(page, afterModel.effortCenter);
          st.diagnostic(`model=${before.modelWidth} effort=${before.effortWidth} label=${before.tierWidth} x=${before.modelEdge.x}`);
          assert.equal(before.tierInside, true, 'full effort label fits inside the trigger');
          assert.equal(before.effortClipped, false, 'do not hide spill by clipping the effort button');
          assert.equal(before.tierClickable, true, 'do not hide spill by suppressing pointer events on the label');
          assert.deepEqual(before.collisions, [], 'model and effort must not cover neighboring controls');
          assert.deepEqual(before.outside, [], 'visible controls stay inside the composer');
          assert.equal(before.modelAndEffortOverlap, false, 'model and effort do not overlap');
          assert.equal(before.modelEdgeInside, true, 'model right edge belongs to model');
          assert.equal(afterModel.effortCenterInside, true, 'effort center belongs to effort');
          assert.deepEqual(model, {open: {model: true, effort: false, focus: 'model'}, closed: {model: false, effort: false, focus: 'model'}});
          assert.deepEqual(effort, {open: {model: false, effort: true, focus: 'effort'}, closed: {model: false, effort: false, focus: 'effort'}});
          // Stress the existing model label element without changing the selected model or sending requests.
          const long = await page.evaluate(geometry, [...TARGETS, LONG_MODEL_NAME]);
          assert.equal(long.modelNameOverflows, true, 'stress sample exceeds the model label width');
          assert.equal(long.effortInsideGroup, true, 'long model text cannot push effort outside its group');
          assert.equal(long.tierInside, true, 'long model name still leaves room for the entire effort label');
          assert.equal(long.modelAndEffortOverlap, false, 'long model name cannot overlap the effort button');
          assert.equal(long.effortCenterInside, true, 'long model text cannot steal the effort click');
          assert.deepEqual(long.collisions, [], 'long model label does not make either button overlap adjacent controls');
          assert.deepEqual(long.outside, [], 'long model label cannot push controls past the composer edges');
          assert.equal(await page.locator('html').getAttribute('data-metre-board'), 'dock', 'score stays docked');
          assert.deepEqual(pageErrors, []);
        });
      } finally {
        await context.close();
      }
    });
  }
  await t.test('viewport resize updates dock width and chat reserve in the same event', async () => {
    const {context, page} = await openRealScenePage(browser, server.origin, 'metre-board', 'night');
    try {
      const board = page.locator('.pk-metre-board');
      const start = await board.evaluate(el => parseFloat(el.style.width));
      const width = 1360;
      await page.evaluate(targetWidth => {
        const measure = () => {
          if (innerWidth !== targetWidth) return;
          window.removeEventListener('resize', measure);
          const panel = document.querySelector('.pk-metre-board');
          const content = document.querySelector('main.content');
          window.pinkieDockResizeSample = [parseFloat(panel.style.width), parseFloat(getComputedStyle(content).marginRight)];
        };
        window.addEventListener('resize', measure);
      }, width);
      await page.setViewportSize({width, height: 800});
      const sample = await page.waitForFunction(() => window.pinkieDockResizeSample, null, {timeout: 5000});
      const [panel, reserve] = await sample.jsonValue();
      assert.ok(panel > start, 'the resized viewport gave the dock more room');
      assert.equal(reserve, panel, 'the conversation reserves the full dock width immediately');
    } finally {
      await context.close();
    }
  });
});
