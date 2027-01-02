#!/usr/bin/env node
// 碧琪挑自己毛病时，输入框上方的状态条、「就用这版」按钮和输入框里的提示，给 PR 截图工作流（.github/workflows/pr-shots.yml）用。
// 约定照 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl，另写 report.json。
// 真页面（tests/visual/lib/real-harness.mjs）；网关只替 pinkie.run.status 和 pinkie.polish.finish 两个答复，不碰用户会话。
// 每格都真的点一下按钮：出来 → 点「就用这版」→ 只剩收尾那句 → 挑完收起，输入框回到原来的位置和原来的字。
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
const HINT = '哪里不满意直接说，碧琪马上改', HEIGHT = 800;

const initScript = () => {
  const shot = window.__polishShot = {phase: 'none', calls: []};
  const answer = () => ({active: shot.phase !== 'none', runId: 'polish', phase: 'running', missing: [], continuations: {tier: 0}, review: {phase: 'idle'},
    polish: shot.phase === 'none' ? null : {phase: shot.phase, round: 2, max: 3}});
  const timer = setInterval(() => {
    const sidebar = window.__laolaoSidebar;
    if (typeof sidebar?.gwRequest !== 'function') return;
    clearInterval(timer);
    const real = sidebar.gwRequest.bind(sidebar);
    sidebar.gwRequest = (method, params, timeout) => {
      if (method === 'pinkie.run.status') return Promise.resolve(answer());
      if (method !== 'pinkie.polish.finish') return real(method, params, timeout);
      shot.calls.push(params.sessionKey); shot.phase = 'closing';
      return Promise.resolve({ok: true});
    };
    shot.ready = true;
  }, 50);
};

const measure = () => {
  const rect = (node) => { if (!node) return null; const r = node.getBoundingClientRect(); return Object.fromEntries(['left', 'top', 'right', 'bottom', 'width', 'height'].map((k) => [k, Math.round(r[k] * 10) / 10])); };
  const bar = document.querySelector('.pk-run:not(.pinkie-run-native)'), input = document.querySelector('.agent-chat__input');
  const button = bar?.querySelector('[data-act="finish"]'), text = bar?.querySelector('.pk-run__text'), b = rect(button);
  const hit = b && document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
  return {shown: Boolean(bar && !bar.hidden && Number(getComputedStyle(bar).opacity) > 0.99), layout: bar?.dataset.layout || '', text: text?.textContent || '',
    bar: rect(bar?.querySelector('.pk-run__body')), label: rect(text), button: b, clickable: Boolean(hit && button.contains(hit)),
    input: rect(input), hint: input?.querySelector('textarea')?.placeholder || '', innerWidth, calls: window.__polishShot.calls.length};
};

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser();
const report = [], lines = [], errors = [];

async function cell(scene, theme, width) {
  const where = `${scene}-${width}-${theme}`, wrong = [];
  const need = (ok, what) => { if (!ok) wrong.push(what); };
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, scene, theme, {initScript, withHistory: true});
  const go = async (phase) => {
    await page.evaluate((next) => { if (next) window.__polishShot.phase = next; return window.__pinkieRunStatus.refresh(); }, phase);
    await page.waitForTimeout(500);
    return page.evaluate(measure);
  };
  const shoot = async (step) => {
    const file = `polish-${where}-${step}.png`, png = await page.screenshot({path: path.join(out, file)});
    lines.push({name: `${where}-${step}`, file, os: process.platform, browser: 'chromium', width, height: HEIGHT, bytes: png.length, sha256: crypto.createHash('sha256').update(png).digest('hex')});
  };
  try {
    await page.setViewportSize({width, height: HEIGHT});
    await page.waitForFunction(() => window.__polishShot?.ready && window.__pinkieRunStatus, null, {timeout: 15_000});
    await page.evaluate(() => window.__pinkieMetreBoard?.close?.());
    await page.waitForTimeout(600);
    const before = await page.evaluate(measure);

    const on = await go('polishing');
    await shoot('on');
    need(on.shown, '状态条没出来');
    need(on.layout === 'bar', `状态条收成了 ${on.layout}`);
    need(/第 2 轮/.test(on.text) && on.label?.width > 40, `字没露出来：${on.text}`);
    need(on.button?.width >= 60 && on.clickable, '「就用这版」点不到');
    need(on.button && on.label && on.label.right <= on.button.left + 0.5, '字压到按钮');
    need(on.bar && on.input && on.bar.bottom <= on.input.top + 0.5, '状态条压住输入框');
    need(on.bar && on.bar.left >= -0.5 && on.bar.right <= on.innerWidth + 0.5, '状态条出了窗口');
    need(scene === 'metre-board' ? /哪里不满意直接说/.test(on.hint) : on.hint === HINT, `输入框提示是「${on.hint}」`);

    if (on.button) await page.locator('.pk-run [data-act="finish"]').click({timeout: 5000}).catch((error) => wrong.push(`点不动：${error.message.split('\n')[0]}`));
    await page.waitForTimeout(600);
    const closing = await page.evaluate(measure);
    await shoot('closing');
    need(closing.calls === 1, `网关收到 ${closing.calls} 次`);
    need(closing.shown && !closing.button && /就用这版/.test(closing.text), `点完显示的是「${closing.text}」`);
    need(closing.hint === before.hint, `提示没还原：「${closing.hint}」`);

    const off = await go('none');
    if (scene !== 'metre-board') {
      need(!off.shown, '挑完了状态条还在');
      need(off.input && before.input && Math.abs(off.input.top - before.input.top) < 1, '输入框没回到原位');
    }
    report.push({where, wrong, before, on, closing, off, pageErrors});
  } catch (error) { wrong.push(error.message.split('\n')[0]); } finally { await context.close(); }
  errors.push(...wrong.map((what) => `${where}: ${what}`));
}

try {
  for (const theme of ['day', 'night']) {
    for (const width of [1440, 820, 420]) await cell('home-chat', theme, width);
    for (const scene of ['home-project', 'home-learning', 'metre-board']) await cell(scene, theme, 1440);
  }
} finally {
  fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close(); await server.close(); installed.cleanup();
}
for (const error of errors) console.log(`::error::${error}`);
if (errors.length) process.exitCode = 1;
else console.log(`::notice::${report.length} 格都对，${lines.length} 张图`);
