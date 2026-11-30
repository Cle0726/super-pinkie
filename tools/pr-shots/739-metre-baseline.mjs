#!/usr/bin/env node
// Capture only the two Metre visual baselines on the CI runner.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {REPO_ROOT, THEMES, VIEWPORT, startVisualServer, launchVisualBrowser, captureScenePng} from '../../tests/visual/lib/harness.mjs';
import {comparePng} from '../../tests/visual/lib/png-diff.mjs';
const at = process.argv.indexOf('--out');
const out = path.resolve(at >= 0 ? process.argv[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const server = await startVisualServer(), browser = await launchVisualBrowser();
const rows = [], report = [];
try {
  for (const theme of THEMES) {
    const name = `metre-board-${theme}`, pngs = [];
    for (let n = 0; n < 3; n++) {
      const capture = await captureScenePng(browser, server.origin, 'metre-board', theme);
      if (capture.pageErrors.length) throw new Error(capture.pageErrors.join('; '));
      pngs.push(capture.png);
    }
    for (let n = 1; n < pngs.length; n++) if (comparePng(pngs[0], pngs[n], {channelTolerance: 0}).diffPixels) throw new Error(`${name} is not deterministic`);
    const baseline = fs.readFileSync(path.join(REPO_ROOT, 'tests/visual/baseline', name + '.png'));
    const diff = comparePng(pngs[0], baseline), file = name + '.png';
    fs.writeFileSync(path.join(out, file), pngs[0]);
    report.push({name, diffPercent: diff.diffPercent, diffPixels: diff.diffPixels});
    rows.push({name, file, os: process.platform, browser: 'chromium', width: VIEWPORT.width, height: VIEWPORT.height, bytes: pngs[0].length, sha256: crypto.createHash('sha256').update(pngs[0]).digest('hex')});
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'shots.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
} finally { await browser.close(); await server.close(); }
