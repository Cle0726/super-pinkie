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
    const captures = [];
    for (let run = 0; run < 3; run++) {
      const result = await H.captureRealScenePng(browser, server.origin, 'metre-board', theme);
      assert.deepEqual(result.pageErrors, []);
      assert.deepEqual(result.failedRequests, []);
      captures.push(result.png);
    }
    const repeatDiffs = captures.slice(1).map(next => comparePng(captures[0], next, {channelTolerance: 0}).diffPixels);
    captures.slice(1).forEach((png, n) => fs.writeFileSync(path.join(out, `${name}.run${n + 2}.png`), png));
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
    rows.push({file, platform, repeat: 3, repeatDiffs, diffPixels: diff.diffPixels, diffPercent: diff.diffPercent, box: {minX, minY, maxX, maxY}});
  }
  fs.writeFileSync(path.join(out, 'shots.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  console.log(JSON.stringify(rows));
} finally {
  try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
}
