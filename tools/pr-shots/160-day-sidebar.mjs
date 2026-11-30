import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as H from '../../tests/visual/lib/real-harness.mjs';
import {addNightSidebarFixture} from '../../tests/visual/lib/night-sidebar-fixture.mjs';

const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const installed = H.installRealControlUi({repoRoot: H.REPO_ROOT});
let server, browser;
const lines = [];
try {
  server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: H.REPO_ROOT, runDir: installed.runDir});
  browser = await H.launchRealBrowser();
  for (const width of [1440, 820]) {
    const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', 'day');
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
      if (!await page.locator('#night-active').isVisible() || !await page.locator('#night-hover:hover').isVisible()) throw new Error('当前行或悬停行不可见');
      if (pageErrors.length) throw new Error(JSON.stringify(pageErrors));
      const name = `day-sidebar-${width}`, file = `${name}.png`;
      const buf = await page.screenshot({path: path.join(out, file)});
      lines.push({name, file, os: process.platform, browser: H.resolveRealEngine() || 'chromium', width, height: 800, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
    } finally { await context.close(); }
  }
} finally {
  fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map(x => JSON.stringify(x) + '\n').join(''));
  await browser?.close(); await server?.close(); installed.cleanup();
}
