#!/usr/bin/env node
// K6-2d：session-list-tree.ts 接入 app-sidebar.ts 的只读回归截图（W-K6-SL 任务項）。
// 碧琪模式，叠皮肤注入（laolao-session-list.js 仍是真正画侧栏树的那一个——本补丁
// 不切视觉），侧栏展开后有一条父会话带两个子会话，日 / 夜各拍一张，证明这个 PR
// 没有改动侧栏现有的树形渲染。约定照 tools/pr-shots/minimal.mjs：
// node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl，另写 report.json。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const engine = String(H.resolveRealEngine() || 'chromium');
const WIDTH = 1440, HEIGHT = 900;
const lines = [], report = [];

// 侧栏持有 gwRequest 的闭包，需在夹具 WebSocket 层替换响应，而非改公开对象上的同名方法。
const initScript = () => {
  const patch = (Cls) => {
    if (!Cls?.prototype || Cls.prototype.__k62dShots) return;
    const send = Cls.prototype.send;
    Cls.prototype.send = function(data) {
      let frame; try { frame = JSON.parse(data); } catch {}
      if (frame?.type === 'req') {
        const now = Date.now();
        let payload;
        if (frame.method === 'sessions.list' && frame.params?.agentId === 'metre') {
          payload = {sessions: frame.params.archived ? [] : [{key: 'agent:metre:parent', label: '收尾检查',
            lastMessagePreview: '正在检查交付内容', updatedAt: now - 60_000}]};
        } else if (frame.method === 'pinkie.session.lineage' && frame.params?.agentId === 'metre') {
          payload = {children: {}, away: {
            'agent:learning:pinkie-child:live': {parentKey: 'agent:metre:parent', title: '整理讲解稿', mode: 'learning', updatedAt: now - 60_000, hasActiveRun: true},
            'agent:project:pinkie-child:done': {parentKey: 'agent:metre:parent', title: '对比度修复', mode: 'project', updatedAt: now - 120_000},
          }};
        }
        if (payload) {
          Promise.resolve().then(() => this._raw({type: 'res', id: frame.id, ok: true, payload}));
          return;
        }
      }
      return send.call(this, data);
    };
    Cls.prototype.__k62dShots = true;
  };
  let current = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => current, set: (value) => { patch(value); current = value; }});
};

async function shot(page, theme) {
  const name = `k6-2d-session-list-${theme}`, file = `${name}.png`;
  const buf = await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
  lines.push({name, file, os: process.platform, browser: engine, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20),
    bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
}

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser(engine);
let failed = false;
try {
  for (const theme of ['day', 'night']) {
    const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript});
    try {
      await page.setViewportSize({width: WIDTH, height: HEIGHT});
      await page.evaluate(() => { window.__pinkieMetreBoard?.close?.(); window.PinkieSessionList?.invalidate?.(); });
      if (await page.evaluate(() => (document.querySelector('aside.sidebar')?.getBoundingClientRect().left ?? -9999) < 0)) {
        await page.click('button[aria-label="展开侧边栏"]');
        await page.waitForFunction(() => document.querySelector('aside.sidebar')?.getBoundingClientRect().left >= 0, null, {timeout: 5000});
      }
      const parent = page.locator('aside.sidebar [data-session-key="agent:metre:parent"]');
      const branch = parent.locator('+ .pinkie-session-branch');
      const live = branch.locator('[data-session-key="agent:learning:pinkie-child:live"]');
      const done = branch.locator('[data-session-key="agent:project:pinkie-child:done"]');
      await done.waitFor({state: 'visible', timeout: 15000});
      await live.waitFor({state: 'visible'});
      if (await live.locator('.pk-ml-dot').getAttribute('data-state') !== 'running' ||
          await parent.locator('.pinkie-session-fold__count').textContent() !== '2') throw new Error('子会话状态或数量不符');
      await page.waitForTimeout(400);
      await shot(page, theme);
      report.push({theme, pageErrors});
    } catch (error) {
      failed = true;
      report.push({theme, error: error.message, pageErrors});
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((line) => JSON.stringify(line) + '\n').join(''));
}
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
for (const item of report) if (item.error) console.error(`${item.theme}: ${item.error}`);
if (failed || lines.length !== 2) process.exitCode = 1;
