#!/usr/bin/env node
// Temporary capture script for the 14 whiteboard-rail real-page baselines on win32 (2.5.61 / cle-core-v2027.1.14).
// Removed before merging.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';
import {installRealCaptureFontFreeze} from '../../tests/visual/lib/real-capture-freeze.mjs';
import {comparePng, decodePng} from '../../tests/visual/lib/png-diff.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

const TARGETS = [
  ['home-learning', 'day'],
  ['home-learning', 'night'],
  ['home-project', 'day'],
  ['home-project', 'night'],
  ['home-thinking', 'day'],
  ['home-thinking', 'night'],
  ['long-conversation', 'day'],
  ['long-conversation', 'night'],
  ['model-picker', 'day'],
  ['model-picker', 'night'],
  ['sidebar-collapsed', 'day'],
  ['sidebar-collapsed', 'night'],
  ['sidebar-expanded', 'day'],
  ['sidebar-expanded', 'night'],
];

const installed = H.installRealControlUi({repoRoot});
let server = null;
let browser = null;
const lines = [];
try {
  server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
  browser = await H.launchRealBrowser();
  installRealCaptureFontFreeze(browser);
  for (const [sceneId, theme] of TARGETS) {
    const name = `${sceneId}-${theme}`;
    const captures = [];
    for (let i = 0; i < 2; i += 1) {
      const {png, pageErrors, failedRequests} = await H.captureRealScenePng(browser, server.origin, sceneId, theme);
      if (pageErrors.length) throw new Error(`${name} run ${i + 1} pageerror: ${pageErrors.join('; ')}`);
      if (failedRequests.length) throw new Error(`${name} run ${i + 1} failed requests: ${failedRequests.join('; ')}`);
      const decoded = decodePng(png);
      if (decoded.width !== H.VIEWPORT.width || decoded.height !== H.VIEWPORT.height) {
        throw new Error(`${name} size ${decoded.width}x${decoded.height}, expected ${H.VIEWPORT.width}x${H.VIEWPORT.height}`);
      }
      captures.push(png);
    }
    const jitter = comparePng(captures[0], captures[1], {channelTolerance: 0});
    if (jitter.diffPixels) {
      throw new Error(`${name} non-deterministic: ${jitter.diffPixels} px (${jitter.diffPercent.toFixed(4)}%)`);
    }
    const file = `${name}.png`;
    fs.writeFileSync(path.join(out, file), captures[0]);
    lines.push(JSON.stringify({file, scene: sceneId, theme}));
  }
  fs.writeFileSync(path.join(out, 'shots.jsonl'), `${lines.join('\n')}\n`);
} finally {
  try { await browser?.close(); }
  finally {
    try { await server?.close(); }
    finally { installed.cleanup(); }
  }
}
