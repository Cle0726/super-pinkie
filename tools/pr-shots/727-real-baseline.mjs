#!/usr/bin/env node
// #727: capture only the two affected real-page baselines on each CI platform.
// Uses the same frozen fonts, capture helper and repeat check as the visual suite.
import '../../tests/visual/lib/empty-upstream-env.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as H from '../../tests/visual/lib/real-harness.mjs';
import {installRealCaptureFontFreeze} from '../../tests/visual/lib/real-capture-freeze.mjs';
import {comparePng, decodePng} from '../../tests/visual/lib/png-diff.mjs';

const i = process.argv.indexOf('--out');
const out = path.resolve(i >= 0 ? process.argv[i + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const installed = H.installRealControlUi({repoRoot: H.REPO_ROOT});
let server, browser;
try {
  server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: H.REPO_ROOT, runDir: installed.runDir});
  browser = await H.launchRealBrowser();
  installRealCaptureFontFreeze(browser);
  const platform = H.realBaselinePlatform();
  assert.ok(['linux', 'win32'].includes(platform));
  const rows = [];
  for (const theme of ['day', 'night']) {
    const name = `metre-board-${theme}`;
    const captures = [], layouts = [];
    for (let run = 0; run < 3; run++) {
      const {context, page, pageErrors, failedRequests} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {lockPerfClock: true});
      try {
        await H.assertRealPageLoaded(page);
        layouts.push(await page.evaluate(() => {
          const box = document.querySelector('.pk-stash'), combo = document.querySelector('.agent-chat__composer-combobox');
          const rect = n => { const r = n.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
          return {fixed: box?.parentElement === combo && combo.firstElementChild === box, box: rect(box), combo: rect(combo), detail: document.querySelector('.pk-perm-chip--stat')?.textContent.trim(),
            footer: [...document.querySelectorAll('.agent-chat__composer-controls > *')].map(n => ({className:n.className, text:n.textContent.trim(), rect:rect(n)})).filter(n => n.rect[2] > 0 && n.rect[3] > 0).sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0])};
        }));
        assert.deepEqual(pageErrors, []); assert.deepEqual(failedRequests, []);
        captures.push(await page.screenshot({animations:'disabled', caret:'hide', type:'png'}));
        fs.writeFileSync(path.join(out, `${name}.run${run + 1}.png`), captures[run]);
      } finally { await context.close(); }
    }
    fs.writeFileSync(path.join(out, `${name}.layouts.json`), JSON.stringify(layouts, null, 2));
    assert.ok(layouts.every(layout => layout.fixed && layout.detail === '\u8be6\u60c5'), '1280 detail must not collapse');
    assert.deepEqual(layouts[1], layouts[0]); assert.deepEqual(layouts[2], layouts[0]);
    const repeatDiffs = captures.slice(1).map(next => comparePng(captures[0], next, {channelTolerance: 0}).diffPixels);
    const old = fs.readFileSync(path.join(H.REPO_ROOT, 'tests/visual/real-baseline', platform, `${name}.png`));
    const diff = comparePng(captures[0], old, {channelTolerance: 0});
    const a = decodePng(captures[0]), b = decodePng(old);
    assert.equal(a.width, b.width); assert.equal(a.height, b.height);
    let minX = a.width, minY = a.height, maxX = -1, maxY = -1;
    for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
      const k = (y * a.width + x) * 4;
      if ([0, 1, 2, 3].some(c => a.data[k + c] !== b.data[k + c])) {
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    }
    const file = `${name}.png`;
    fs.writeFileSync(path.join(out, file), captures[0]);
    fs.writeFileSync(path.join(out, `${name}.diff.png`), diff.diffPngBuffer);
    rows.push({file, platform, repeat: 3, repeatDiffs, layouts, diffPixels: diff.diffPixels, diffPercent: diff.diffPercent, box: {minX, minY, maxX, maxY}});
  }
  fs.writeFileSync(path.join(out, 'shots.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  console.log(JSON.stringify(rows));
} finally {
  try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
}
