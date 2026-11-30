#!/usr/bin/env node
// #742：总谱外部引擎声部点「停止」真走引擎的停止接口。真装的 Control UI，metre-board 场景，
// 夹具网关的 pinkie.metre.board 换成两个声部（一个网关声部、一个外部引擎声部带 threadId），pinkie.engines.stop 记下参数并让外部声部变成「已停」。
// 每格 1440 × 日 / 夜 × 停止前 / 停止后。约定同 tools/pr-shots/229-s6-board.mjs：node tools/pr-shots/742-engine-stop.mjs --out <目录>。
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
  window.__k84Calls = [];
  let stopped = false;
  const view = () => {
    const now = Date.now(), min = 60_000;
    const mk = (key, title, extra) => ({key, title, mode: 'project', modeName: '', model: '', startedAt: now - 6 * min, lastActiveAt: now - 5_000, usage: {input: 0, output: 0, total: 0}, reports: 0, error: '', ...extra});
    const running = {status: 'running', statusText: '在跑', state: 'run', endedAt: 0, doing: '写', spans: [{from: now - 6 * min, to: now, kind: 'run'}]};
    const halted = {status: 'stopped', statusText: '已停', state: 'wait', endedAt: now, doing: '', spans: [{from: now - 6 * min, to: now, kind: 'done'}]};
    return {ok: true, at: now, overview: {parentRunning: true, running: stopped ? 1 : 2, limit: 6, returned: 1, failed: 0, startedAt: now - 8 * min, state: 'Metre 在做'},
      plan: {items: []}, pending: [], changes: [], runtime: {}, raw: [], timeline: [],
      sessions: [
        mk('agent:project:pinkie-child:own1', '页面骨架（网关声部）', {...running, model: 'mm/glm-5', modeName: '碧琪项目'}),
        mk('agent:metre:pinkie-child:ext1', '重构登录页（外部引擎声部）', {...(stopped ? halted : running), engine: 'codex', external: true, threadId: 'thr-42', modeName: 'Codex', model: 'gpt-6'}),
      ]};
  };
  const patch = (Cls) => {
    if (!Cls?.prototype || Cls.prototype.__shots742) return;
    const send = Cls.prototype.send;
    Cls.prototype.send = function(data) {
      let frame; try { frame = JSON.parse(data); } catch {}
      if (frame?.type === 'req') {
        let payload;
        if (frame.method === 'pinkie.metre.board') payload = view();
        else if (frame.method === 'pinkie.engines.stop') { window.__k84Calls.push({method: frame.method, params: frame.params}); stopped = true; payload = {ok: true}; }
        else if (frame.method === 'chat.abort') { window.__k84Calls.push({method: frame.method, params: frame.params}); payload = {ok: true}; }
        if (payload) { Promise.resolve().then(() => this._raw({type: 'res', id: frame.id, ok: true, payload})); return; }
      }
      return send.call(this, data);
    };
    Cls.prototype.__shots742 = true;
  };
  let current = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, get: () => current, set: (value) => { patch(value); current = value; }});
};

async function shot(page, theme, state) {
  const name = `742-engine-stop-${theme}-${state}`, file = `${name}.png`;
  await page.evaluate(() => document.querySelector('.pk-mb-score')?.scrollIntoView({block: 'center'}));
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
  for (const theme of ['day', 'night']) {
    const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript});
    try {
      await page.setViewportSize({width: 1440, height: 900});
      await page.waitForSelector('.pk-mb-score__row', {timeout: 15_000});
      const ext = page.locator('.pk-mb-score__row', {hasText: '外部引擎声部'});
      await ext.waitFor({state: 'visible', timeout: 15_000});
      await shot(page, theme, 'before');
      await ext.getByRole('button', {name: '停止'}).click();
      await page.waitForFunction(() => window.__k84Calls.length > 0, null, {timeout: 10_000});
      await ext.locator('.pk-mb-chip', {hasText: '已停'}).waitFor({state: 'visible', timeout: 15_000});
      const calls = await page.evaluate(() => window.__k84Calls);
      if (calls.length !== 1 || calls[0].method !== 'pinkie.engines.stop' || calls[0].params?.threadId !== 'thr-42') throw new Error('停止没走引擎接口：' + JSON.stringify(calls));
      await shot(page, theme, 'after');
      report.push({theme, calls, pageErrors});
    } catch (error) {
      failed = true;
      try { await shot(page, theme, 'error'); } catch {}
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
if (failed || lines.length !== 4) process.exitCode = 1;
