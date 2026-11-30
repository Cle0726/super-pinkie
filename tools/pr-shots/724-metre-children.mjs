#!/usr/bin/env node
// #724：真实 Metre 侧栏，夹具网关返回一条父会话、两个子会话及一条父会话缺席的派发。
// 每格拍父会话展开 / 折叠：1440 / 820 × 日 / 夜；仅在 CI 运行浏览器。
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
const lines = [], report = [];

// 侧栏持有 gwRequest 的闭包，需在夹具 WebSocket 层替换响应，而非改公开对象上的同名方法。
const initScript = () => {
  const patch = (Cls) => {
    if (!Cls?.prototype || Cls.prototype.__shots724) return;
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
            'agent:ideas:pinkie-child:lost': {parentKey: 'agent:metre:gone', title: '起草标题方案', mode: 'ideas', updatedAt: now - 180_000},
          }};
        }
        if (payload) {
          Promise.resolve().then(() => this._raw({type: 'res', id: frame.id, ok: true, payload}));
          return;
        }
      }
      return send.call(this, data);
    };
    Cls.prototype.__shots724 = true;
  };
  let current = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => current, set: (value) => { patch(value); current = value; }});
};

async function shot(page, theme, width, state) {
  const name = `724-metre-children-${theme}-${width}-${state}`, file = `${name}.png`;
  const buf = await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
  lines.push({name, file, os: process.platform, browser: engine, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20),
    bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
}

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser(engine);
let failed = false;
try {
  for (const theme of ['day', 'night']) for (const width of [1440, 820]) {
    const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript});
    try {
      await page.setViewportSize({width, height: 900});
      await page.evaluate(() => { window.__pinkieMetreBoard?.close?.(); window.PinkieSessionList?.invalidate?.(); });
      if (await page.evaluate(() => (document.querySelector('aside.sidebar')?.getBoundingClientRect().left ?? -9999) < 0)) {
        await page.click('button[aria-label="展开侧边栏"]');
        await page.waitForFunction(() => document.querySelector('aside.sidebar')?.getBoundingClientRect().left >= 0, null, {timeout: 5000});
      }
      const parent = page.locator('aside.sidebar [data-session-key="agent:metre:parent"]');
      const branch = parent.locator('+ .pinkie-session-branch');
      const live = branch.locator('[data-session-key="agent:learning:pinkie-child:live"]');
      const done = branch.locator('[data-session-key="agent:project:pinkie-child:done"]');
      const lost = page.locator('aside.sidebar [data-laolao-group="__metre-dispatched"] [data-session-key="agent:ideas:pinkie-child:lost"]');
      await done.waitFor({state: 'visible', timeout: 15000});
      await live.waitFor({state: 'visible'});
      await lost.waitFor({state: 'visible'});
      if (await live.locator('.pk-ml-dot').getAttribute('data-state') !== 'running' ||
          await done.locator('.pk-ml-dot').getAttribute('data-state') !== 'idle' ||
          await parent.locator('.pinkie-session-fold__count').textContent() !== '2') throw new Error('子会话状态或数量不符');
      await page.waitForTimeout(400);
      await shot(page, theme, width, 'expanded');
      await parent.getByRole('button', {name: '收起收尾检查的子会话'}).click();
      await done.waitFor({state: 'detached'});
      await live.waitFor({state: 'visible'});
      await lost.waitFor({state: 'visible'});
      await page.waitForTimeout(300);
      await shot(page, theme, width, 'collapsed');
      report.push({theme, width, pageErrors});
    } catch (error) {
      failed = true;
      report.push({theme, width, error: error.message, pageErrors});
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
for (const item of report) if (item.error) console.error(`${item.theme} ${item.width}: ${item.error}`);
if (failed || lines.length !== 8) process.exitCode = 1;
