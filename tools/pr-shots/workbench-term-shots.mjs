#!/usr/bin/env node
// R2 每个聊天会话一个终端（briefs/program-1120/设计-R2.md）的 PR 截图，给 PR 截图工作流（.github/workflows/pr-shots.yml）用。
// 约定照 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl，另写 report.json。
// 页面：真实已编译的内核 workbench 原生模块，网关打桩，终端组件换成不画字的假组件（不连网关、不碰用户会话）。
// 1440 / 820 × 日 / 夜，每格两张：
//   title   会话 A 的终端面板：「本会话终端 · <文件夹名>」+「打开终端」
//   switch  A 开过终端后切到同文件夹的会话 B：B 没有自己的终端，面板又回到「打开终端」
// report.json / shots.jsonl 另记标题、按钮文字对所在底的对比度，按钮是否出卡片 / 面板（重叠），文字是否被截断。
import {openWorkbenchTerminalFixture} from '../../tests/helpers/native-workbench-term.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {playwright} from '../study-desk/harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const ROOT = '/work/my proj';
const A = 'agent:project:a', B = 'agent:project:b';
const HEIGHT = 800;
const measure = p => p.evaluate(() => {
  const P = c => { const m = c.match(/[\d.]+/g)?.map(Number) || [0, 0, 0, 0]; return {r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1}; };
  const L = ({r, g, b}) => [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const over = (top, under) => ({r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1});
  const bgOf = e => {
    const stack = [];
    for (let x = e; x; x = x.parentElement) { const c = P(getComputedStyle(x).backgroundColor); if (c.a > 0) stack.push(c); if (c.a >= 1) break; }
    let base = {r: 255, g: 255, b: 255, a: 1};
    for (const c of stack.reverse()) base = over(c, base);
    return base;
  };
  const box = e => { const r = e.getBoundingClientRect(); return {x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom)}; };
  const one = sel => {
    const e = document.querySelector(sel);
    if (!e) return {sel, missing: true};
    const s = getComputedStyle(e), bg = bgOf(e), fg = over(P(s.color), bg), a = L(fg), b = L(bg);
    return {sel, text: (e.textContent || '').trim().slice(0, 40), color: s.color, fontSize: s.fontSize,
      bg: `rgb(${[bg.r, bg.g, bg.b].map(Math.round).join(',')})`, ratio: +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2),
      truncated: e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1, ...box(e)};
  };
  const inside = (inner, outer) => { const i = document.querySelector(inner), o = document.querySelector(outer); if (!i || !o) return null; const a = i.getBoundingClientRect(), b = o.getBoundingClientRect(); return a.left >= b.left - 0.5 && a.top >= b.top - 0.5 && a.right <= b.right + 0.5 && a.bottom <= b.bottom + 0.5; };
  return {
    title: one('.pk-wb-empty--terminal > p'),
    button: one('.pk-wb-empty--terminal .pk-wb-btn'),
    tab: one('.pk-wb-panel__tab.is-active'),
    buttonInCard: inside('.pk-wb-empty--terminal .pk-wb-btn', '.pk-wb-empty--terminal'),
    cardInPanel: inside('.pk-wb-empty--terminal', '.pk-wb-panel__body'),
  };
});

async function open(browser, theme, width) {
  const p=await openWorkbenchTerminalFixture(browser,{theme,width,height:HEIGHT,A,root:ROOT});
  await p.waitForTimeout(300);
  return p;
}

const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const browser = await playwright()[engine].launch({headless: true});
const lines = [], report = [];
const record = async (p, name, extra) => {
  const panel = await p.locator('.pk-wb-panel').first().boundingBox().catch(() => null);
  const file = `${name}.png`;
  const buf = await p.screenshot({path: path.join(out, file)});
  const metrics = await measure(p);
  const {width} = p.viewportSize();
  lines.push({name, file, os: process.platform, browser: engine, width, height: HEIGHT, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), panel, metrics, ...extra});
  report.push({name, width, ...extra, metrics});
};
try {
  for (const width of [1440, 820]) for (const theme of ['day', 'night']) {
    const p = await open(browser, theme, width);
    try {
      await record(p, `term-title-${width}-${theme}`, {theme, session: 'A'});
      // A 开终端（假组件新开 t1），再切到同文件夹的 B
      await p.locator('.pk-wb-empty--terminal .pk-wb-btn:not([disabled])').click();
      await p.waitForFunction(() => document.querySelector('openclaw-terminal-panel')?.booting === false);
      await p.evaluate(key => { history.pushState(null, '', '/chat?session=' + encodeURIComponent(key)); window.dispatchEvent(new CustomEvent('pinkie:session-selected', {detail: {sessionKey: key}})); }, B);
      await p.waitForFunction(key => window.__pinkieWorkbench.state.key === key && !document.querySelector('openclaw-terminal-panel'), B);
      await p.locator('.pk-wb-empty--terminal .pk-wb-btn:not([disabled])').waitFor();
      await p.waitForTimeout(300);
      await record(p, `term-switch-${width}-${theme}`, {theme, session: 'B'});
    } finally { await p.close(); }
  }
} finally {
  await browser.close();
}
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map(l => JSON.stringify(l) + '\n').join(''));
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
