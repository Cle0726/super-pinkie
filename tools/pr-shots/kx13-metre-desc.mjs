#!/usr/bin/env node
// kx13（协调者 12-08 01:18：Metre 设置页不许有解释性灰字）的 PR 截图脚本，约定照 tools/pr-shots/minimal.mjs：
// node <脚本> --out <目录>，写 PNG + 追加 <目录>/shots.jsonl，另写 report.json。
// 真页面（tests/visual/lib/real-harness.mjs）：metre-board 场景进 /settings/general（Metre），1440×900 / 820×1180 × 日 / 夜，
// 每格拍设置页顶部、「聊天里用 ! 直接跑命令」卡、「帮…变好」卡；碧琪 settings 场景 1440 日间拍一张对照。
// 硬断言（不满足就非 0 退出）：Metre 下 .pinkie-user-settings__desc 一个都看不见、但节点在（标记生效）；
// 状态行（反馈开关「已开启 / 已关闭 / 默认关闭」）照常看得见；碧琪下 __desc 全部看得见。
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

const SHEET = '#laolao-user-settings';
const CARDS = {top: null, bang: SHEET + ' .pk-shell-card', feedback: SHEET + ' #pinkie-feedback-card'};
const COUNT = () => {
  const seen = (n) => getComputedStyle(n).display !== 'none' && n.getClientRects().length > 0;
  const desc = [...document.querySelectorAll('#laolao-user-settings .pinkie-user-settings__desc')];
  const status = [...document.querySelectorAll('#pinkie-feedback-card .pinkie-user-settings__row-copy .pinkie-user-settings__hint:not(.pinkie-user-settings__desc)')];
  return {
    mode: document.documentElement.getAttribute('data-laolao-mode'),
    descTotal: desc.length,
    descVisible: desc.filter(seen).map((n) => n.textContent.trim().slice(0, 16)),
    // 自己被 display:none（= 本 PR 的规则）才算藏；祖先本来就收起的不算。
    descSelfHidden: desc.filter((n) => getComputedStyle(n).display === 'none').map((n) => n.textContent.trim().slice(0, 16)),
    descHidden: desc.filter((n) => !seen(n)).map((n) => {
      let a = n.parentElement;
      while (a && a.nodeType === 1 && getComputedStyle(a).display !== 'none') a = a.parentElement;
      return {text: n.textContent.trim().slice(0, 16), self: getComputedStyle(n).display,
        ancestor: a && a.nodeType === 1 ? `${a.tagName.toLowerCase()}${a.id ? '#' + a.id : ''}.${String(a.className).split(' ').join('.')}` : null};
    }),
    statusTotal: status.length,
    statusVisible: status.filter(seen).length,
    bang: Boolean(document.querySelector('#laolao-user-settings .pk-shell-card')),
    feedback: Boolean(document.querySelector('#laolao-user-settings #pinkie-feedback-card')),
  };
};

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const engine = String(H.resolveRealEngine() || 'chromium');
const browser = await H.launchRealBrowser(engine);
const report = [];
const lines = [];
const problems = [];

async function shoot(page, name) {
  const file = name + '.png';
  await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
  const buf = fs.readFileSync(path.join(out, file));
  lines.push({name, file, os: process.platform, browser: engine, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex')});
}

async function cell(mode, theme, width, height) {
  const scene = mode === 'metre' ? 'metre-board' : 'settings';
  const {context, page, pageErrors, meta} = await H.openRealScenePage(browser, server.origin, scene, theme, {lockPerfClock: true});
  const tag = `${mode} ${theme} ${width}`;
  try {
    await page.setViewportSize({width, height});
    if (mode === 'metre') {
      await page.goto(`${server.origin}/settings/general?harnessSession=active&session=${encodeURIComponent(meta.sessionKey)}`, {waitUntil: 'load', timeout: 60_000});
      await page.waitForFunction(() => document.documentElement.getAttribute('data-laolao-mode') === 'metre', null, {timeout: 30_000});
    }
    await page.waitForSelector(SHEET + ':not([hidden])', {timeout: 30_000});
    await page.waitForSelector(CARDS.bang, {timeout: 15_000}).catch(() => {});
    await page.waitForTimeout(400);
    const counts = await page.evaluate(COUNT);
    const entry = {mode, theme, width, counts, pageErrors, shots: []};
    report.push(entry);
    if (counts.descTotal === 0) problems.push(`${tag}：页面上没有 __desc 节点（标记没生效）`);
    if (mode === 'metre') {
      if (counts.mode !== 'metre') problems.push(`${tag}：没进 Metre（data-laolao-mode=${counts.mode}）`);
      if (counts.descVisible.length) problems.push(`${tag}：Metre 下还看得见说明 ${JSON.stringify(counts.descVisible)}`);
      if (counts.statusTotal && counts.statusVisible !== counts.statusTotal) problems.push(`${tag}：状态行被一起藏了`);
    } else if (counts.descSelfHidden.length) {
      problems.push(`${tag}：碧琪下说明被藏了 ${JSON.stringify(counts.descSelfHidden)}`);
    }
    const which = mode === 'metre' ? Object.keys(CARDS) : ['bang'];
    for (const key of which) {
      const sel = CARDS[key];
      if (sel) {
        if (!(await page.$(sel))) { entry.shots.push({key, missing: true}); continue; }
        await page.locator(sel).scrollIntoViewIfNeeded();
      }
      await page.waitForTimeout(250);
      const name = `kx13-metre-desc-${mode}-${key}-${theme}-${width}`;
      await shoot(page, name);
      entry.shots.push({key, name});
    }
  } catch (error) {
    report.push({mode, theme, width, error: error.message, pageErrors});
  } finally {
    await context.close();
  }
}

try {
  for (const theme of ['day', 'night']) {
    for (const [width, height] of [[1440, 900], [820, 1180]]) {
      await cell('metre', theme, width, height);
      if (report.at(-1)?.error) { report.at(-1).retried = true; await cell('metre', theme, width, height); }
    }
  }
  await cell('pinkie', 'day', 1440, 900);
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
}
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({report, problems}, null, 2));
const unique = [...new Map(lines.map((l) => [l.name, l])).values()];
fs.appendFileSync(path.join(out, 'shots.jsonl'), unique.map((l) => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${unique.length} 张 → ${out}`);
for (const r of report) if (r.error) { console.log(`pr-shots: ${r.mode} ${r.theme} ${r.width} 出错：${r.error}`); problems.push(r.error); }
for (const p of problems) console.log(`pr-shots: 不对：${p}`);
if (problems.length) process.exitCode = 1;
