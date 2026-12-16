#!/usr/bin/env node
// #769（对话页加用量）PR 截图脚本，约定同 tools/pr-shots/minimal.mjs：
// node tools/pr-shots/769-chat-usage.mjs --out <目录>，写 PNG + 追加 <目录>/shots.jsonl，另写 report.json。
// 真页面（tests/visual/lib/real-harness.mjs）：
//   - 碧琪模式（project）long-conversation 场景：聊天历史用 __fakeSeedHistory 种三条助手回复
//     （两条带 usage 字段、一条不带，验证缺字段不显示/不补占位的约定在真页面上成立），拍每条
//     回复底部的用量小字和 composer 上方的本会话合计胶囊。
//   - Metre 模式 metre-board 场景（关掉总谱浮层后拍对话区）：同一份历史，验证不重复插手——
//     Metre 自己的用量展示在 laolao-metre-perm.js / laolao-metre-usage.js，本次改动不碰它。
// 每格（1440 / 820 宽 × 日 / 夜）各拍一张，不碰用户会话。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

const t = (text) => [{type: 'text', text}];
const FROZEN = Date.now();
// 三条助手回复：前两条带 usage（一条含缓存字段、一条只有 input/output），第三条不带 usage——
// 验证「缺字段就跳过，不显示占位」的约定在真页面上成立。
const HISTORY = [
  {role: 'user', content: t('帮我核对一下今天要改的三个界面文件，顺便跑一下测试。'), timestamp: FROZEN - 600_000},
  {role: 'assistant', content: t('三个文件都已经核对完毕，棘轮测试 3/3 通过，可以进入下一步。'), stopReason: 'stop', timestamp: FROZEN - 540_000,
    usage: {input: 12300, output: 845, cacheRead: 9100, cacheWrite: 0}},
  {role: 'user', content: t('好，继续检查输入框浮层和夜间模式对比度。'), timestamp: FROZEN - 480_000},
  {role: 'assistant', content: t('输入框和夜间模式的布局与对比度均已验证正常，没有遮挡。'), stopReason: 'stop', timestamp: FROZEN - 420_000,
    usage: {input: 4200, output: 980}},
  {role: 'user', content: t('最后清一下沙盘，把临时文件删掉。'), timestamp: FROZEN - 360_000},
  {role: 'assistant', content: t('临时目录已清空，没有残留文件。'), stopReason: 'stop', timestamp: FROZEN - 300_000},
];

const initScript = new Function(`window.__fakeSeedHistory = ${JSON.stringify(HISTORY)};`);

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser();
const engine = H.resolveRealEngine();
const report = [];
const lines = [];

const rec = (name, file, buf, width, height, extra) => {
  lines.push({name, file, os: process.platform, browser: engine || 'chromium', width, height,
    bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), ...extra});
};

const measure = () => {
  const lineEls = [...document.querySelectorAll('.pk-chat-usage-line')];
  const chip = document.querySelector('.pk-chat-usage-total');
  return {
    lines: lineEls.map((n) => n.textContent),
    total: chip ? chip.textContent : null,
    navEntry: Boolean(document.querySelector('.pk-chat-usage-nav')),
    mode: document.documentElement.getAttribute('data-laolao-mode'),
  };
};

async function chatCell(theme, width) {
  const HEIGHT = 900;
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'long-conversation', theme, {initScript});
  try {
    await page.setViewportSize({width, height: HEIGHT});
    await page.waitForFunction(() => document.querySelectorAll('.pk-chat-usage-line').length >= 2, null, {timeout: 10_000}).catch(() => {});
    await page.waitForTimeout(200);
    const info = await page.evaluate(measure);
    const name = `769-chat-usage-${theme}-${width}`;
    const buf = await page.screenshot({path: path.join(out, `${name}.png`), animations: 'disabled', caret: 'hide'});
    rec(name, `${name}.png`, buf, width, HEIGHT, {theme, scene: 'long-conversation', ...info});
    report.push({scene: 'chat', theme, width, ...info, pageErrors});
  } catch (error) {
    report.push({scene: 'chat', theme, width, error: error.message, pageErrors});
  } finally {
    await context.close();
  }
}

async function metreCell(theme, width) {
  const HEIGHT = 900;
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript});
  try {
    await page.setViewportSize({width, height: HEIGHT});
    await page.evaluate(() => window.__pinkieMetreBoard?.close?.());
    await page.waitForFunction(() => !document.querySelector('.pk-metre-board:not([hidden])'), null, {timeout: 5_000}).catch(() => {});
    await page.waitForTimeout(300);
    const info = await page.evaluate(measure);
    const name = `769-metre-usage-${theme}-${width}`;
    const buf = await page.screenshot({path: path.join(out, `${name}.png`), animations: 'disabled', caret: 'hide'});
    rec(name, `${name}.png`, buf, width, HEIGHT, {theme, scene: 'metre-board', ...info});
    report.push({scene: 'metre', theme, width, ...info, pageErrors});
  } catch (error) {
    report.push({scene: 'metre', theme, width, error: error.message, pageErrors});
  } finally {
    await context.close();
  }
}

try {
  for (const theme of ['day', 'night']) {
    for (const width of [1440, 820]) {
      await chatCell(theme, width);
      await metreCell(theme, width);
    }
  }
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
}

fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
for (const r of report) {
  if (r.error) console.log(`pr-shots: ${r.scene} ${r.theme} ${r.width} 出错：${r.error}`);
  else console.log(`pr-shots: ${r.scene} ${r.theme} ${r.width} usage行=${(r.lines || []).length} 合计=${r.total} 侧栏入口=${r.navEntry} mode=${r.mode}`);
}
