#!/usr/bin/env node
// #739 重采 metre-board 日 / 夜真页面基线（Linux + Windows 各采一份，复制到 tests/visual/real-baseline/<平台>/）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as H from '../../tests/visual/lib/real-harness.mjs';
import {installRealCaptureFontFreeze} from '../../tests/visual/lib/real-capture-freeze.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const installed = H.installRealControlUi({repoRoot: H.REPO_ROOT});
let server, browser;
const rows = [];
try {
  server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: H.REPO_ROOT, runDir: installed.runDir});
  browser = await H.launchRealBrowser();
  installRealCaptureFontFreeze(browser);
  for (const scene of ['metre-board']) {
    for (const theme of ['day', 'night']) {
      const {png, pageErrors, failedRequests} = await H.captureRealScenePng(browser, server.origin, scene, theme);
      if (pageErrors.length || failedRequests.length) throw new Error(`${scene}-${theme}: ${JSON.stringify({pageErrors, failedRequests})}`);
      const name = `${scene}-${theme}`, file = `${name}.png`;
      fs.writeFileSync(path.join(out, file), png);
      rows.push({name, file, os: process.platform, browser: H.resolveRealEngine(), width: H.VIEWPORT.width, height: H.VIEWPORT.height,
        bytes: png.length, sha256: crypto.createHash('sha256').update(png).digest('hex')});
    }
  }
} finally {
  await browser?.close();
  await server?.close();
  installed.cleanup();
}
fs.writeFileSync(path.join(out, 'shots.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
