#!/usr/bin/env node
// PR 759: real Control UI with the fake gateway, home and board at both widths/themes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const at = process.argv.indexOf('--out');
const out = path.resolve(at >= 0 ? process.argv[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const installed = H.installRealControlUi();
let server, browser;
const rows = [];
try {
  server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot: H.REPO_ROOT, runDir: installed.runDir});
  browser = await H.launchRealBrowser();
  for (const theme of ['day', 'night']) for (const width of [1440, 820]) {
    const {page, context, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme);
    try {
      await page.setViewportSize({width, height: 800});
      await page.evaluate(() => {
        window.__pinkieMetreBoard.close();
        window.dispatchEvent(new CustomEvent('laolao:mode-session-handoff', {detail: {mode: 'metre'}}));
      });
      await page.waitForSelector('.pk-metre-prompt__text', {timeout: 10000});
      await page.waitForTimeout(500);
      if (width <= 1024) await page.locator('.topbar-nav-toggle').click();
      await page.waitForTimeout(350);
      for (const scene of ['home', 'board']) {
        if (scene === 'board') {
          await page.emulateMedia({reducedMotion: 'no-preference'});
          await page.evaluate(() => {
            document.documentElement.removeAttribute('data-pinkie-reduce-motion');
            window.PinkieMetreStage.melody(document.querySelector('.pk-metre-prompt__text'));
            window.__pinkieMetreBoard.open();
          });
          await page.waitForTimeout(350);
        }
        const name = `759-${scene}-${width}-${theme}`, file = `${name}.png`;
        const buf = await page.screenshot({path: path.join(out, file)});
        rows.push({name, file, os: process.platform, browser: H.resolveRealEngine(), width, height: 800,
          bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
      }
      if (pageErrors.length) throw new Error(pageErrors.join('; '));
    } finally { await context.close(); }
  }
} finally {
  await browser?.close(); await server?.close(); installed.cleanup();
}
fs.writeFileSync(path.join(out, 'shots.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
console.log(`Captured ${rows.length} screenshots`);
