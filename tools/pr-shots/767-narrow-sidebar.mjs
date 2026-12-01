#!/usr/bin/env node
// Metre 窄窗口汉堡按钮点击延迟修复截图。约定照 tools/pr-shots/minimal.mjs：
// node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl，另写 report.json。
// 真页面 metre-board 场景 × 日 / 夜 × 820 宽：总谱开成浮层，点 ☰ 前后各拍一张，
// 点击后 100ms 抽屉应已打开（过去浮层盖住按钮，点击落空，常常要等好几百毫秒到几秒才碰巧开）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const out = path.resolve(opt('--out', process.env.PINKIE_SHOTS_OUT || 'shots'));
const repoRoot = path.resolve(opt('--repo', fileURLToPath(new URL('../../', import.meta.url))));
fs.mkdirSync(out, {recursive: true});

const git = (...a) => { try { return execFileSync('git', ['-C', repoRoot, ...a], {encoding: 'utf8'}).trim(); } catch { return null; } };
const head = {repo: repoRoot, head: git('rev-parse', 'HEAD'), dirty: Boolean(git('status', '--porcelain'))};
console.log(`pr-shots: 被测头 ${JSON.stringify(head)}`);

const WIDTH = 820, HEIGHT = 900;
const engine = H.resolveRealEngine();
const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser(engine);

const report = [];
const lines = [];
const rec = (name, width, height, buf, extra) => lines.push({name, file: `${name}.png`, os: process.platform, browser: engine, width, height,
  bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), ...head, ...extra});

async function openOverlay(page) {
  const opened = await page.evaluate(() => {
    const api = window.__pinkieMetreBoard;
    if (!api) return 'window.__pinkieMetreBoard';
    api.open();
    return null;
  });
  if (opened) throw new Error(`打开总谱失败：缺 ${opened}`);
  await page.waitForSelector('#pk-metre-board.is-overlay', {timeout: 5_000});
}

function hamburgerHitTest() {
  const btn = document.querySelector('.topbar-nav-toggle');
  if (!btn) return {error: '.topbar-nav-toggle'};
  const r = btn.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const top = document.elementFromPoint(cx, cy);
  return {hitsButton: Boolean(top && btn.contains(top)), topTag: top ? `${top.tagName.toLowerCase()}.${top.className}` : null};
}

try {
  for (const theme of ['day', 'night']) {
    const {context, page} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme);
    try {
      await page.setViewportSize({width: WIDTH, height: HEIGHT});
      await page.waitForTimeout(300);
      await openOverlay(page);

      const beforeName = `metre-narrow-sidebar-${theme}-before-click`;
      const beforeBuf = await page.screenshot({path: path.join(out, `${beforeName}.png`)});
      const hit = await page.evaluate(hamburgerHitTest);
      rec(beforeName, WIDTH, HEIGHT, beforeBuf, {theme, step: 'overlay-open', ...hit});
      console.log(`${beforeName}: hitsButton=${hit.hitsButton} topTag=${hit.topTag}`);

      await page.click('.topbar-nav-toggle');
      const drawerAt = await page.evaluate(async () => {
        const start = performance.now();
        for (let i = 0; i < 40; i++) {
          if (document.querySelector('.shell.shell--nav-drawer-open')) return performance.now() - start;
          await new Promise((r) => requestAnimationFrame(r));
        }
        return -1;
      });
      await page.waitForTimeout(100);
      const afterName = `metre-narrow-sidebar-${theme}-after-click`;
      const afterBuf = await page.screenshot({path: path.join(out, `${afterName}.png`)});
      rec(afterName, WIDTH, HEIGHT, afterBuf, {theme, step: 'after-click', drawerOpenAfterMs: Math.round(drawerAt)});
      console.log(`${afterName}: drawerOpenAfterMs=${Math.round(drawerAt)}`);
      report.push({theme, hitsButtonBeforeClick: hit.hitsButton, drawerOpenAfterMs: Math.round(drawerAt)});
    } finally {
      await context.close();
    }
  }
} finally {
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({head, engine, report}, null, 1));
  fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
  await browser.close();
  await server.close();
  installed.cleanup();
}
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
