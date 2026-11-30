#!/usr/bin/env node
// #754：总谱「等你」卡片读线程待办后的样子。真装的 Control UI，metre-board 场景，夹具网关的 pinkie.metre.board 换成三条待办：
// Metre 自己的一条提问、一个子会话上浮的命令审批（带过期时间）、一个子会话上浮的提问。每格 1440 / 820 × 日 / 夜。
// 约定同 tools/pr-shots/742-engine-stop.mjs：node tools/pr-shots/754-cues.mjs --out <目录>。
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

const initScript = () => {
  const view = () => {
    const now = Date.now(), min = 60_000;
    return {ok: true, at: now, overview: {parentRunning: true, running: 0, limit: 6, returned: 1, failed: 0, startedAt: now - 8 * min, state: '等你（3）'},
      plan: {items: []}, sessions: [], changes: [], runtime: {}, raw: [], timeline: [],
      pending: [
        {id: 'c', kind: 'ask_user', sessionKey: 'agent:learning:pinkie-child:kid2', title: '资料摘要', fromChild: true, text: 'Baton 要不要中文名？', askedAt: now - 2 * min},
        {id: 'b', kind: 'confirm', sessionKey: 'agent:project:pinkie-child:kid1', title: '页面骨架', fromChild: true, text: '想执行：npm run build', askedAt: now - 5 * min, expiresAt: now + 9 * min},
        {id: 'a', kind: 'ask_user', sessionKey: 'agent:metre:dashboard:harness0001', title: 'Metre', fromChild: false, text: '先排节目单还是直接开做？', askedAt: now - 9 * min},
      ]};
  };
  const patch = (Cls) => {
    if (!Cls?.prototype || Cls.prototype.__shots754) return;
    const send = Cls.prototype.send;
    Cls.prototype.send = function(data) {
      let frame; try { frame = JSON.parse(data); } catch {}
      if (frame?.type === 'req' && frame.method === 'pinkie.metre.board') {
        Promise.resolve().then(() => this._raw({type: 'res', id: frame.id, ok: true, payload: view()}));
        return;
      }
      return send.call(this, data);
    };
    Cls.prototype.__shots754 = true;
  };
  let current = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => current, set: (value) => { patch(value); current = value; }});
};

async function shot(page, theme, width) {
  const name = `754-cues-${theme}-${width}`, file = `${name}.png`;
  await page.evaluate(() => document.getElementById('pk-metre-board-pending')?.scrollIntoView({block: 'center'}));
  await page.waitForTimeout(500);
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
      await page.waitForSelector('#pk-metre-board-pending .pk-mb-cue', {timeout: 15_000});
      const cues = await page.$$eval('#pk-metre-board-pending .pk-mb-cue small', (ns) => ns.map((n) => n.textContent));
      if (cues.length !== 3 || !cues[0].includes('来自子会话') || !cues[1].includes('后过期') || cues[2].includes('来自子会话')) throw new Error('「等你」文字不符：' + JSON.stringify(cues));
      await shot(page, theme, width);
      report.push({theme, width, cues, pageErrors});
    } catch (error) {
      failed = true;
      try { await shot(page, theme, width + '-error'); } catch {}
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
if (failed || lines.length !== 4) process.exitCode = 1;
