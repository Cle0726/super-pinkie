#!/usr/bin/env node
// #751（test/k8-4-board-button-contract，总谱读取中状态夜间对比度）PR 截图，走 .github/workflows/pr-shots.yml 在 CI 上拍，本机不开浏览器。
// 约定同 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + 追加 <目录>/shots.jsonl，另写 report.json。
// 真正的已安装原生骨架/数据层，接到一个合成页面上，
// 只换 window.__laolaoSidebar.gwRequest 这一处——同 tests/metre-board-placeholder-e2e.test.mjs 的手法。
// 夜间 × 1440 / 820 × 两种没数据的状态：正在读取（gwRequest 挂起不回）、读失败且还没有数据（gwRequest 直接 reject，顶上有「没读到」提示条）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';
import {launchRealBrowser} from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});

const file = (name) => fileURLToPath(new URL('../../ui/injections/' + name, import.meta.url));
const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const HEIGHT = 900;
const PORT = 30125;

const lines = [], report = [];

async function newTab(browser, width, night) {
  const tab = await browser.newPage({viewport: {width, height: HEIGHT}, colorScheme: night ? 'dark' : 'light'});
  await tab.route(`http://127.0.0.1:${PORT}/**`, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''}><body style="margin:0">
<div class="shell" style="display:flex;height:100vh"><aside class="sidebar shell-nav" style="width:260px;flex:none"></aside>
<main style="flex:1;display:flex;flex-direction:column"><div class="chat-thread" style="flex:1"></div><div class="agent-chat__input" style="height:90px"></div></main></div></body></html>`,
  }));
  return tab;
}
const loadAssets = async (tab) => {
  const {bootNativeBoard}=await import('../../tests/helpers/native-metre-board.mjs');
  await bootNativeBoard(tab);
  await tab.addStyleTag({path:file('laolao-metre-skin.css')});
};
const openBoard = (tab) => tab.evaluate(() => window.__pinkieMetreBoard.open());


async function shoot(tab, name) {
  const fileName = `${name}.png`;
  const buf = await tab.screenshot({path: path.join(out, fileName)});
  lines.push({name, file: fileName, os: process.platform, browser: engine, width: tab.viewportSize().width, height: HEIGHT,
    bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
}

// 量一下页面里几处字的对比度（文字颜色按祖先透明度叠到背景上），一起写进 report.json，方便不看图也能核对。
const contrastOf = (tab) => tab.evaluate(() => {
  // Native color-mix() can serialize as normalized color(srgb ...) in Chromium.
  // Preserve the original contrast/opacity measurement in 0–255 channels.
  const parse = (c) => {
    if (!/^(?:rgba?\(|color\(srgb )/.test(c)) throw Error('Unexpected computed color '+c);
    const m = c.match(/[\d.]+/g).map(Number);
    const scale = c.startsWith('color(srgb ') ? 255 : 1;
    return {r: m[0]*scale, g: m[1]*scale, b: m[2]*scale, a: m.length > 3 ? m[3] : 1};
  };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = ({r, g, b}) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const over = (fg, bg) => ({r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1});
  const one = (sel) => {
    const el = document.querySelector(sel); if (!el) return null;
    const stack = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0) stack.push(c); if (c.a === 1) break; }
    let bg = {r: 255, g: 255, b: 255, a: 1}; for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg);
    let o = 1; for (let e = el; e; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity);
    const fg = parse(getComputedStyle(el).color); const eff = over({...fg, a: fg.a * o}, bg);
    const [hi, lo] = [lum(eff), lum(bg)].sort((x, y) => y - x);
    return +((hi + 0.05) / (lo + 0.05)).toFixed(2);
  };
  return {cardText: one('#pk-metre-board-plan .pk-mb-empty span'), statValue: one('[data-metre-stat="elapsed"]'), statHint: one('.pk-metre-board__stat-hint'), statLabel: one('.pk-metre-board__stat-label')};
});

const browser = await launchRealBrowser(engine,playwright());
try {
  for (const width of [1440, 820]) {
    for (const [state, request, ready] of [
      ['loading', () => new Promise(() => {}), () => document.querySelector('[data-metre-stat="state"]')?.textContent === '正在读取'],
      ['no-data-failed', () => Promise.reject(new Error('boom')), () => Boolean(document.querySelector('.pk-metre-board.is-stale')) && /没读到/.test(document.querySelector('.pk-metre-board__notice')?.textContent || '')],
    ]) {
      const tab = await newTab(browser, width, true);
      const name = `751-${state}-${width}-night`;
      try {
        await tab.goto(`http://127.0.0.1:${PORT}/chat?session=agent:metre:751shots`);
        // 注意：必须在 goto 之后再装假网关，否则页面一跳转就丢了，数据层拿到的是「没有网关」。
        await tab.evaluate((reject) => { window.__laolaoSidebar = {gwRequest: reject ? () => Promise.reject(new Error('boom')) : () => new Promise(() => {})}; }, state === 'no-data-failed');
        await loadAssets(tab);
        await openBoard(tab);
        await tab.waitForFunction(ready, null, {timeout: 15_000});
        await tab.waitForTimeout(500);
        await shoot(tab, name);
        report.push({state, theme: 'night', width, contrast: await contrastOf(tab),
          gridOpacity: await tab.evaluate(() => getComputedStyle(document.querySelector('.pk-metre-board__grid')).opacity)});
      } catch (error) {
        try { await shoot(tab, `${name}-error`); } catch {}
        report.push({state, theme: 'night', width, error: error.message});
      } finally {
        await tab.close();
      }
    }
  }
} finally {
  await browser.close();
}
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
console.log(JSON.stringify(report, null, 2));
process.exit(report.some((r) => r.error) ? 1 : 0);
