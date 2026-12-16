#!/usr/bin/env node
// 用真实页面视觉测试的同一固定环境采集本次文案变更的两张总谱图。
import '../../tests/visual/lib/empty-upstream-env.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {installRealCaptureFontFreeze} from '../../tests/visual/lib/real-capture-freeze.mjs';
import {REPO_ROOT, captureRealScenePng, installRealControlUi, launchRealBrowser, startRealUiServer} from '../../tests/visual/lib/real-harness.mjs';
import {comparePng} from '../../tests/visual/lib/png-diff.mjs';

const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const installed = installRealControlUi({repoRoot: REPO_ROOT});
let server, browser;
try {
  server = await startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: REPO_ROOT, runDir: installed.runDir});
  browser = await launchRealBrowser();
  installRealCaptureFontFreeze(browser);
  const lines = [];
  for (const theme of ['day', 'night']) {
    const first = await captureRealScenePng(browser, server.origin, 'metre-board', theme);
    const second = await captureRealScenePng(browser, server.origin, 'metre-board', theme);
    if (first.pageErrors.length || first.failedRequests.length || second.pageErrors.length || second.failedRequests.length) throw new Error('真实页面出现错误或请求失败');
    if (comparePng(first.png, second.png, {channelTolerance: 0}).diffPixels) throw new Error(`总谱 ${theme} 截图不稳定`);
    const name = `metre-board-${theme}`, file = name + '.png';
    fs.writeFileSync(path.join(out, file), first.png);
    lines.push({name, file, os: process.platform, browser: 'chromium', width: 1280, height: 800, bytes: first.png.length, sha256: crypto.createHash('sha256').update(first.png).digest('hex')});
  }
  fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map(line => JSON.stringify(line) + '\n').join(''));
} finally {
  try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
}
