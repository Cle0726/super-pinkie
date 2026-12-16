#!/usr/bin/env node
// PR #768：基于 #766 继续压缩总谱和其余 Metre 页面的空状态长句，采集总谱空状态 1440 / 820 × 日夜四张。
import '../../tests/visual/lib/empty-upstream-env.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {installRealCaptureFontFreeze} from '../../tests/visual/lib/real-capture-freeze.mjs';
import {REPO_ROOT, installRealControlUi, launchRealBrowser, openRealScenePage, startRealUiServer} from '../../tests/visual/lib/real-harness.mjs';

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
    const opened = await openRealScenePage(browser, server.origin, 'metre-board', theme);
    const {context, page, pageErrors, failedRequests} = opened;
    try {
      for (const width of [1440, 820]) {
        await page.setViewportSize({width, height: 800});
        await page.waitForSelector('.pk-metre-board', {timeout: 5_000});
        // 换宽度后分栏重排会触发 board.js 的 is-moving 位移过渡，等它稳定下来再截图（和 is-moving 的动画时长留足余量）。
        await page.waitForFunction(() => {
          const cur = Math.round(document.querySelector('.pk-metre-board')?.getBoundingClientRect().width ?? -9999);
          if (window.__pkLastBoardWidth === cur) { delete window.__pkLastBoardWidth; return true; }
          window.__pkLastBoardWidth = cur;
          return false;
        }, null, {polling: 'raf', timeout: 3_000}).catch(() => {});
        await page.waitForTimeout(400);
        if (pageErrors.length || failedRequests.length) throw new Error('真实页面出现错误或请求失败');
        const png = await page.screenshot({animations: 'disabled', caret: 'hide', type: 'png'});
        const name = `metre-board-${width}-${theme}`, file = name + '.png';
        fs.writeFileSync(path.join(out, file), png);
        lines.push({name, file, os: process.platform, browser: 'chromium', width, height: 800, bytes: png.length, sha256: crypto.createHash('sha256').update(png).digest('hex')});
      }
    } finally { await context.close(); }
  }
  fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map(line => JSON.stringify(line) + '\n').join(''));
  console.log(`pr-shots #768: ${lines.length} 张 → ${out}`);
  if (lines.length !== 4) throw new Error('expected 4 shots');
} finally {
  try { await browser?.close(); } finally { try { await server?.close(); } finally { installed.cleanup(); } }
}
