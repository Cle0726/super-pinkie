#!/usr/bin/env node
// #794 临时脚本（W2-baseline）：用真实 Control UI 重采 model-picker 场景的 day / night 两张真页面基线。
//
// 完全复刻 tests/visual-real-baseline.test.mjs 的抓图流程：
//   installRealControlUi → startRealUiServer → launchRealBrowser → installRealCaptureFontFreeze
//   → captureRealScenePng('model-picker', theme)（1280×800 视口、冻结字体、lockPerfClock）
// 每张连续抓 2 次，用 png-diff 的 comparePng 断言 0 px 抖动后才落盘。
//
// 输出：<out>/model-picker-day.png、<out>/model-picker-night.png、<out>/shots.jsonl。
// 本机不上传，只用来核对；真正落进仓库的 4 张 PNG 由 pr-shots.yml 的 linux / windows 产物提供。
//
// 用法：node tools/pr-shots/794-recapture-model-picker.mjs --out <目录>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';
import {installRealCaptureFontFreeze} from '../../tests/visual/lib/real-capture-freeze.mjs';
import {comparePng, decodePng} from '../../tests/visual/lib/png-diff.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

const installed = H.installRealControlUi({repoRoot});
let server = null;
let browser = null;
const lines = [];
const report = [];
try {
  server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
  browser = await H.launchRealBrowser();
  installRealCaptureFontFreeze(browser);
  for (const theme of ['day', 'night']) {
    const name = `model-picker-${theme}`;
    const captures = [];
    for (let i = 0; i < 2; i += 1) {
      const {png, pageErrors, failedRequests} = await H.captureRealScenePng(browser, server.origin, 'model-picker', theme);
      if (pageErrors.length) throw new Error(`${name} run ${i + 1} pageerror: ${pageErrors.join('; ')}`);
      if (failedRequests.length) throw new Error(`${name} run ${i + 1} failed requests: ${failedRequests.join('; ')}`);
      const decoded = decodePng(png);
      if (decoded.width !== H.VIEWPORT.width || decoded.height !== H.VIEWPORT.height) {
        throw new Error(`${name} size ${decoded.width}x${decoded.height}, expected ${H.VIEWPORT.width}x${H.VIEWPORT.height}`);
      }
      captures.push(png);
    }
    const jitter = comparePng(captures[0], captures[1], {channelTolerance: 0});
    if (jitter.diffPixels) throw new Error(`${name} non-deterministic: ${jitter.diffPixels} px (${jitter.diffPercent.toFixed(4)}%)`);
    const file = `${name}.png`;
    fs.writeFileSync(path.join(out, file), captures[0]);
    lines.push({
      name, file, os: process.platform, browser: H.resolveRealEngine(), width: H.VIEWPORT.width, height: H.VIEWPORT.height,
      bytes: captures[0].length, sha256: crypto.createHash('sha256').update(captures[0]).digest('hex'),
      scene: 'model-picker', theme, repeatJitterPx: jitter.diffPixels,
    });
    report.push({scene: 'model-picker', theme, repeatJitterPx: jitter.diffPixels, bytes: captures[0].length});
    console.log(`pr-shots: ${name} ok, 2 次 0 px 抖动`);
  }
} finally {
  try { await browser?.close(); } finally {
    try { await server?.close(); } finally {
      installed.cleanup();
      fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
      fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((line) => JSON.stringify(line) + '\n').join(''));
    }
  }
}
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
if (lines.length !== 2) throw new Error(`expected 2 shots, got ${lines.length}`);
