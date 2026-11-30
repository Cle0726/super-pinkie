#!/usr/bin/env node
// #740：总控台「全部会话」一栏的 mode/time 列宽修复截图。
// 用三行会话、已用时长分别卡在 1 位分钟 / 2 位分钟 / 时+分三个边界（同 tests/metre-board-ensemble-columns.test.mjs
// 的 ROWS），拦 sessions.list 换成假数据，走真实页面夹具的 metre-board 场景，开 'all' 区块，
// 1440 / 820 × 日 / 夜各拍一张整卡，量三行状态列（.pk-sb-doing）、时间列（.pk-sb-time）的左右边界是否一行一行对齐。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
fs.mkdirSync(out, {recursive: true});
const engine = String(H.resolveRealEngine() || 'chromium');
const lines = [], report = [];

// 三行标题、在做什么、模式标签文案长度统一，只有已用时长位数不同：5 分 / 45 分 / 2 时 5 分。
function initScript() {
  const now = Date.now();
  const SINCE_MIN = [5, 45, 7505];
  let sidebar;
  Object.defineProperty(window, '__laolaoSidebar', {configurable: true, get: () => sidebar, set(value) {
    sidebar = value;
    if (!value || typeof value.gwRequest !== 'function') return;
    const real = value.gwRequest.bind(value);
    value.gwRequest = (method, params, timeout) => {
      if (method === 'sessions.list') {
        return Promise.resolve({sessions: SINCE_MIN.map((min, i) => ({
          key: `agent:project:shot740-${i}`, mode: 'project',
          label: `会话 ${i + 1}：一个不短的标题用来占位`,
          status: 'running', hasActiveRun: true, doing: '在写一段比较长的说明文字',
          startedAt: now - min * 60_000, updatedAt: now - i * 1000,
        }))});
      }
      if (method === 'exec.approval.list' || method === 'plugin.approval.list') return Promise.resolve({approvals: []});
      return real(method, params, timeout);
    };
  }});
}

function measure() {
  return [...document.querySelectorAll('.pk-sb-metre .pk-sb-row')].map((r) => {
    const doing = r.querySelector('.pk-sb-doing')?.getBoundingClientRect();
    const time = r.querySelector('.pk-sb-time')?.getBoundingClientRect();
    return {
      doingLeft: doing ? doing.left : null,
      doingRight: doing ? doing.right : null,
      timeRight: time ? time.right : null,
      timeText: r.querySelector('.pk-sb-time')?.textContent ?? null,
    };
  });
}

async function shoot(page, name, target) {
  if (target) await page.locator(target).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  const file = `${name}.png`;
  await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
  const buf = fs.readFileSync(path.join(out, file));
  lines.push({name, file, os: process.platform, browser: engine, width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20), bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
}

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser(engine);
let failure;
try {
  for (const theme of ['day', 'night']) for (const [width, height] of [[1440, 900], [820, 1180]]) {
    const base = `740-${theme}-${width}`;
    const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript});
    try {
      await page.setViewportSize({width, height});
      await page.evaluate(() => window.__pinkieMetreBoard.open('all'));
      const rows = '.pk-sb-metre .pk-sb-row';
      await page.waitForFunction(({selector}) => document.querySelectorAll(selector).length === 3, {selector: rows}, {timeout: 15_000});
      await shoot(page, base, '.pk-sb-metre');
      const stats = await page.evaluate(measure);
      const lefts = stats.map((s) => s.doingLeft);
      const rights = stats.map((s) => s.doingRight);
      const timeRights = stats.map((s) => s.timeRight);
      const aligned = lefts.every((l) => l === lefts[0]) && rights.every((r) => r === rights[0]) && timeRights.every((r) => r === timeRights[0]);
      report.push({theme, width, stats, aligned, pageErrors});
      if (!aligned || !stats.some((s) => /125 ?/.test(s.timeText)) || !stats.some((s) => /45 ?/.test(s.timeText)) || !stats.some((s) => /5 ?/.test(s.timeText))) {
        throw new Error(`??????????????????${JSON.stringify(stats)}`);
      }
    } catch (error) {
      report.push({theme, width, error: error.message, pageErrors});
      failure ||= error;
      try { await shoot(page, `${base}-script-error`); } catch {}
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map((line) => JSON.stringify(line) + '\n').join(''));
}
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
for (const r of report) {
  if (r.error) console.log(`pr-shots: ${r.theme} ${r.width} 出错：${r.error}`);
  else console.log(`pr-shots: ${r.theme} ${r.width} 三行对齐 ${r.aligned} → ${r.stats.map((s) => s.timeText).join(' / ')}`);
}
if (failure) throw failure;
