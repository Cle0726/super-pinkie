#!/usr/bin/env node
// #794（走查修复第三轮）PR 截图脚本，约定同 tools/pr-shots/788-walk-names-usage.mjs：
// node tools/pr-shots/794-walk-round3.mjs --out <目录>，写 PNG + 追加 <目录>/shots.jsonl，另写 report.json。
//
// 真页面（tests/visual/lib/real-harness.mjs），1440 / 820 宽 × 日 / 夜，每格两张：
//   1. 模型选择弹层：向上弹出时底边必须停在聊天输入框外壳（.agent-chat__composer-shell）上沿之外，
//      选完模型菜单留着调档位也不压住 <textarea>（Mac P1 ①）。
//   2. 技能页：原生列表里没有 ClawHub 安全报告的技能显示「本地技能」，不再是黄色「不可用」（Mac P1 ②）。
// 隔离目录、假网关；不联网、不碰正式 App 与用户数据。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser();
const lines = [], report = [];

// 技能页 routeData 夹具：每个技能挂在 ClawHub 上（clawhub.status='linked'），但网关不给安全报告
// （skills.securityVerdicts 走假网关默认 {}，clawhubVerdicts 为空）→ 上游渲染成黄色「Unavailable」，
// 由 laolao-skill-install.js 翻成「本地技能」——这正是 P1 ② 要拍的那一屏。
const skillFixture = () => {
  const item = (name, description) => ({
    name, description, skillKey: name, source: 'openclaw-workspace',
    filePath: `/workspace/skills/${name}/SKILL.md`, baseDir: `/workspace/skills/${name}`, emoji: '',
    eligible: true, disabled: false, blockedByAllowlist: false,
    clawhub: {status: 'linked', valid: true, registry: 'clawhub', slug: name, installedVersion: '1.0.0'},
    requirements: {bins: [], anyBins: [], env: [], config: [], os: []},
    missing: {bins: [], anyBins: [], env: [], config: [], os: []}, install: [],
  });
  return {connected: true, agentsList: {agents: []}, selectedAgentId: null, error: null,
    report: {workspaceDir: '/workspace', managedSkillsDir: '/skills', skills: [
      item('document-review', 'Review documents'),
      item('code-review', 'Review code'),
      item('release-notes', 'Draft release notes'),
    ]}};
};

async function modelPickerCell(theme, width) {
  const height = 900;
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'home-chat', theme);
  try {
    await page.setViewportSize({width, height});
    await page.click('details.chat-controls__model > summary, details.chat-controls__model-picker > summary');
    await H.waitModelPickerReady(page);
    const all = page.locator('.pinkie-model-filters button').filter({hasText: /全部/}).first();
    if (await all.count()) await all.click();
    await page.waitForTimeout(400);
    const geo = await page.evaluate(() => {
      const menu = document.querySelector('.chat-controls__inline-select-menu--combined');
      const shell = document.querySelector('.agent-chat__composer-shell');
      if (!menu || !shell) return {error: 'missing menu or composer shell'};
      const m = menu.getBoundingClientRect(), s = shell.getBoundingClientRect();
      const open = menu.getClientRects().length > 0;
      return {open, menuTop: Math.round(m.top), menuBottom: Math.round(m.bottom), shellTop: Math.round(s.top),
        clearsComposer: Math.round(m.bottom) <= Math.round(s.top)};
    });
    if (geo.error || !geo.open) throw new Error(`模型弹层没打开：${JSON.stringify(geo)}`);
    if (!geo.clearsComposer) throw new Error(`模型弹层压住输入框：${JSON.stringify(geo)}`);
    const name = `794-model-picker-${theme}-${width}`, file = `${name}.png`;
    const buf = await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
    lines.push({name, file, os: process.platform, browser: H.resolveRealEngine() || 'chromium', width, height,
      bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), scene: 'model-picker', theme});
    report.push({scene: 'model-picker', theme, width, ...geo, pageErrors: pageErrors.map((e) => String(e.message || e))});
  } catch (error) {
    report.push({scene: 'model-picker', theme, width, error: error.message, pageErrors: pageErrors.map((e) => String(e.message || e))});
  } finally {
    await context.close();
  }
}

async function skillsCell(theme, width) {
  const height = 900;
  const {context, page, pageErrors, meta} = await H.openRealScenePage(browser, server.origin, 'home-project', theme);
  try {
    await page.setViewportSize({width, height});
    await page.goto(`${server.origin}/skills?harnessSession=active&session=${encodeURIComponent(meta.sessionKey)}`, {waitUntil: 'load', timeout: 60_000});
    await page.waitForSelector('openclaw-skills-page', {timeout: 30_000});
    await page.waitForSelector('.pk-skill-install', {timeout: 30_000});
    await page.evaluate((fixture) => { document.querySelector('openclaw-skills-page').routeData = fixture; }, skillFixture());
    await page.waitForFunction(() => {
      const page = document.querySelector('openclaw-skills-page');
      return page?.innerText.includes('document-review') && page.innerText.includes('本地技能');
    }, null, {timeout: 15_000});
    const info = await page.evaluate(() => {
      const page = document.querySelector('openclaw-skills-page');
      const text = page?.innerText || '';
      return {mode: document.documentElement.dataset.laolaoMode,
        localBadges: (text.match(/本地技能/g) || []).length,
        unavailableBadges: (text.match(/不可用/g) || []).length,
        subtitleVisible: !!document.querySelector('openclaw-skills-page .content-header .page-sub')?.getClientRects().length,
        text: text.slice(0, 600)};
    });
    if (info.localBadges < 3 || info.unavailableBadges) throw new Error(`技能状态没翻成「本地技能」：${JSON.stringify(info)}`);
    const name = `794-skill-status-${theme}-${width}`, file = `${name}.png`;
    const buf = await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
    lines.push({name, file, os: process.platform, browser: H.resolveRealEngine() || 'chromium', width, height,
      bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), scene: 'skills', theme});
    report.push({scene: 'skills', theme, width, ...info, pageErrors: pageErrors.map((e) => String(e.message || e))});
  } catch (error) {
    report.push({scene: 'skills', theme, width, error: error.message, pageErrors: pageErrors.map((e) => String(e.message || e))});
  } finally {
    await context.close();
  }
}

try {
  for (const theme of ['day', 'night']) for (const width of [1440, 820]) {
    await modelPickerCell(theme, width);
    await skillsCell(theme, width);
  }
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((x) => JSON.stringify(x) + '\n').join(''));
}

for (const r of report) {
  if (r.error) console.log(`pr-shots: ${r.scene} ${r.theme} ${r.width} 出错：${r.error}`);
  else console.log(`pr-shots: ${r.scene} ${r.theme} ${r.width} ${JSON.stringify(r).slice(0, 180)}`);
}
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
if (lines.length !== 8) throw new Error(`expected 8 shots, got ${lines.length}`);
