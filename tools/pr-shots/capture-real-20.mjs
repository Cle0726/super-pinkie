#!/usr/bin/env node
// Capture the 20 changed real-page visual baselines for cle-core-v2027.1.13 on CI.
import '../../tests/visual/lib/empty-upstream-env.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fetchCleCoreTarball} from '../core/manifest.mjs';
import * as H from '../../tests/visual/lib/real-harness.mjs';
import {installRealCaptureFontFreeze} from '../../tests/visual/lib/real-capture-freeze.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});

const fetched = await fetchCleCoreTarball({repoRoot: H.REPO_ROOT, cacheDir: path.join(os.tmpdir(), 'pinkie-core-cache')});
process.env.PINKIE_CLE_CORE_TARBALL = fetched.tarballPath;

const SCENES = [
  'home-chat', 'home-learning', 'home-project', 'home-thinking', 'home-unrestricted',
  'long-conversation', 'metre-board', 'model-picker', 'sidebar-collapsed', 'sidebar-expanded',
];

const installed = H.installRealControlUi({repoRoot: H.REPO_ROOT});
let server;
let browser;
const rows = [];
try {
  server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: H.REPO_ROOT, runDir: installed.runDir});
  browser = await H.launchRealBrowser();
  installRealCaptureFontFreeze(browser);
  for (const scene of SCENES) {
    for (const theme of ['day', 'night']) {
      const {png, pageErrors, failedRequests} = await H.captureRealScenePng(browser, server.origin, scene, theme);
      if (pageErrors.length || failedRequests.length) {
        throw new Error(`${scene}-${theme}: ${JSON.stringify({pageErrors, failedRequests})}`);
      }
      const name = `${scene}-${theme}`;
      const file = `${name}.png`;
      fs.writeFileSync(path.join(out, file), png);
      rows.push({
        name, file, os: process.platform, browser: H.resolveRealEngine(),
        width: H.VIEWPORT.width, height: H.VIEWPORT.height,
        bytes: png.length, sha256: crypto.createHash('sha256').update(png).digest('hex'),
      });
    }
  }
} finally {
  try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
}
fs.writeFileSync(path.join(out, 'shots.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
