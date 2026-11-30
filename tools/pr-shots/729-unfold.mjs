#!/usr/bin/env node
// #729：真实页面夹具，CI 拍 Metre 全部会话的展开、收起、断线及数量边界。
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

// 只替换会话及审批数据，其他请求仍走真实页面夹具网关。
function initScript() {
  window.PinkieShot729 = {count: 15};
  let sidebar;
  Object.defineProperty(window, '__laolaoSidebar', {configurable: true, get: () => sidebar, set(value) {
    sidebar = value;
    if (!value || typeof value.gwRequest !== 'function') return;
    const real = value.gwRequest.bind(value);
    value.gwRequest = (method, params, timeout) => {
      if (method === 'sessions.list') {
        const now = Date.now();
        return Promise.resolve({sessions: Array.from({length: window.PinkieShot729.count}, (_, i) => ({
          key: `agent:project:shot729-${i}`, label: `项目任务 ${String(i + 1).padStart(2, '0')}`,
          status: i === 0 ? 'error' : 'running', hasActiveRun: i !== 0,
          lastRunError: i === 0 ? '网络请求失败' : undefined,
          startedAt: now - (i + 2) * 60_000, updatedAt: now - i * 1000,
        }))});
      }
      if (method === 'exec.approval.list' || method === 'plugin.approval.list') return Promise.resolve({approvals: []});
      return real(method, params, timeout);
    };
  }});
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
    const base = `729-${theme}-${width}`;
    const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript});
    try {
      await page.setViewportSize({width, height});
      await page.evaluate(() => window.__pinkieMetreBoard.open('all'));
      const rows = '.pk-sb-metre .pk-sb-row';
      const fold = '.pk-sb-metre [data-sb-fold]';
      const waitRows = async (count) => page.waitForFunction(({selector, count}) => document.querySelectorAll(selector).length === count, {selector: rows, count}, {timeout: 15_000});
      await waitRows(12);
      await page.waitForSelector(`${fold}[aria-expanded="false"]`);
      await shoot(page, `${base}-collapsed`, fold);
      await page.click(fold);
      await waitRows(15);
      await page.waitForSelector(`${fold}[aria-expanded="true"]`);
      await shoot(page, `${base}-expanded-top`, '.pk-sb-metre .pk-sb-sum');
      await shoot(page, `${base}-expanded-bottom`, fold);
      await page.evaluate(() => window.dispatchEvent(new Event('pinkie:sidebar-gateway-lost')));
      await page.waitForSelector('.pk-sb-metre .pk-sb-offline');
      await waitRows(15);
      await shoot(page, `${base}-offline`, '.pk-sb-metre .pk-sb-offline');
      await page.click(fold);
      await waitRows(12);
      await page.waitForSelector(`${fold}[aria-expanded="false"]`);
      await shoot(page, `${base}-refolded`, fold);
      // 用真实数据层重读 12、13 和 0 条，验证阈值两侧和空列表。
      for (const count of [12, 13, 0]) {
        await page.evaluate(async (n) => { window.PinkieShot729.count = n; await window.Pinkie.sessionBoard.start(); }, count);
        await waitRows(Math.min(count, 12));
        if (count === 13) await page.waitForSelector(`${fold}[aria-expanded="false"]`);
        else if (await page.locator(fold).count()) throw new Error(`${count} 条不应出现展开按钮`);
        if (count === 0) await page.waitForSelector('.pk-sb-metre .pk-sb-empty');
        await shoot(page, `${base}-boundary-${count}`, count === 13 ? fold : '.pk-sb-metre');
      }
      report.push({theme, width, pageErrors});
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
if (failure) throw failure;
