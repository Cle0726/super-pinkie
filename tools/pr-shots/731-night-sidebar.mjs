import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as H from '../../tests/visual/lib/real-harness.mjs';
import {addNightSidebarFixture} from '../../tests/visual/lib/night-sidebar-fixture.mjs';
import {installRealCaptureFontFreeze} from '../../tests/visual/lib/real-capture-freeze.mjs';
import {comparePng} from '../../tests/visual/lib/png-diff.mjs';

const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const installed = H.installRealControlUi({repoRoot: H.REPO_ROOT});
let server, browser;
const lines = [];
try {
  server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: H.REPO_ROOT, runDir: installed.runDir});
  browser = await H.launchRealBrowser();
  installRealCaptureFontFreeze(browser);
  // CI 只采受影响场景；同平台重复三次并校验，不能使用视觉测试的更新模式绕过 CI。
  const captures = [];
  for (let i = 0; i < 3; i++) {
    const capture = await H.captureRealScenePng(browser, server.origin, 'metre-board', 'night');
    if (capture.pageErrors.length || capture.failedRequests.length) throw new Error(JSON.stringify(capture));
    captures.push(capture.png);
  }
  for (const png of captures.slice(1)) {
    const diff = comparePng(captures[0], png, {channelTolerance: 0});
    if (diff.diffPixels) throw new Error(`metre-board-night 重复截图差异：${diff.diffPixels} 像素`);
  }
  const baseline = 'metre-board-night.png';
  fs.writeFileSync(path.join(out, baseline), captures[0]);
  lines.push({name: 'metre-board-night-baseline', file: baseline, os: process.platform, browser: H.resolveRealEngine() || 'chromium', width: 1280, height: 800, bytes: captures[0].length, sha256: crypto.createHash('sha256').update(captures[0]).digest('hex')});
  for (const width of [1440, 820]) {
    const {context, page} = await H.openRealScenePage(browser, server.origin, 'metre-board', 'night');
    try {
      await page.setViewportSize({width, height: 800});
      await page.emulateMedia({contrast: 'no-preference'});
      await page.waitForTimeout(350);
      if (await page.locator('aside.sidebar').evaluate(el => el.getBoundingClientRect().left < 0)) {
        await page.evaluate(() => window.__pinkieMetreBoard.close());
        await page.click('button[aria-label="展开侧边栏"]');
        await page.waitForFunction(() => document.querySelector('aside.sidebar').getBoundingClientRect().left >= 0);
        await page.waitForTimeout(300);
      }
      await addNightSidebarFixture(page);
      await page.locator('#night-hover').hover();
      await page.waitForTimeout(300);
      const name = `night-sidebar-${width}`, file = `${name}.png`;
      const buf = await page.screenshot({path: path.join(out, file)});
      lines.push({name, file, os: process.platform, browser: H.resolveRealEngine() || 'chromium', width, height: 800, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
    } finally { await context.close(); }
  }
} finally {
  fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map(x => JSON.stringify(x) + '\n').join(''));
  await browser?.close(); await server?.close(); installed.cleanup();
}
