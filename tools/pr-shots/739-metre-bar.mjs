#!/usr/bin/env node
// CI-only comparisons: actual main above the PR head, both with the same fake gateway.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const at = process.argv.indexOf('--out');
const out = path.resolve(at >= 0 ? process.argv[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pinkie-739-main-'));
const archive = path.join(temp, 'main.tar');
execFileSync('git', ['fetch', '--no-tags', '--depth=1', 'origin', 'main'], {cwd: root, stdio: 'inherit'});
const mainSha = execFileSync('git', ['rev-parse', 'FETCH_HEAD'], {cwd: root, encoding: 'utf8'}).trim();
execFileSync('git', ['archive', '--format=tar', '-o', archive, mainSha], {cwd: root});
const main = path.join(temp, 'main'); fs.mkdirSync(main);
execFileSync('tar', ['-xf', 'main.tar', '-C', 'main'], {cwd: temp});
const installs = [], servers = []; let browser;
const lines = [];
const cases = [
  ...['day', 'night'].flatMap((theme) => [
    {name: `1440-${theme}`, width: 1440, theme},
    {name: `1280-board-${theme}`, width: 1280, theme, board: true},
    {name: `820-${theme}`, width: 820, theme},
  ]),
  ...['offline', 'unsynced', 'queue', 'waiting', 'quota', 'more', 'status'].map((state) => ({name: state, width: 1280, theme: 'day', state})),
];
async function setupScene(page, spec, isHead) {
  await page.setViewportSize({width: spec.width, height: 800});
  if (!spec.board) await page.evaluate(() => window.__pinkieMetreBoard?.close());
  await page.waitForTimeout(500);
  if (spec.state) {
    await page.evaluate(async ({state}) => {
      const run = window.__pinkieRunStatus, original = run.state;
      const snapshot = {...original, conn: {online: true, attempt: 0}, status: {active: false}, live: {active: false}};
      Object.defineProperty(run, 'state', {configurable: true, get: () => snapshot});
      const pane = document.querySelector('openclaw-chat-pane');
      if (pane?.state) { pane.state.chatRunId = null; pane.state.chatSending = false; pane.state.chatStream = null; pane.state.chatQueue = []; }
      if (state === 'offline') snapshot.conn = {online: false, attempt: 0};
      if (state === 'queue' && pane?.state) pane.state.chatQueue = [{}, {}];
      if (state === 'waiting') Object.defineProperty(window.__pinkieMetreBoardData, 'data', {configurable: true, get: () => ({sessions: [{key: 'e1', external: true, engineName: 'Codex', state: 'wait'}]})});
      if (state === 'quota') {
        const side = window.__laolaoSidebar, real = side.gwRequest.bind(side);
        side.gwRequest = (method, ...args) => method === 'usage.status' ? Promise.resolve({providers: [{provider: 'example', windows: [{label: '5h', usedPercent: 95}]}]}) : real(method, ...args);
        await window.PinkieMetrePerm?.refresh();
      }
      window.dispatchEvent(new Event('pinkie:run-view'));
      if (state === 'unsynced') {
        snapshot.status = {active: true}; window.dispatchEvent(new Event('pinkie:run-view'));
        const now = Date.now(); Date.now = () => now + 4000; window.dispatchEvent(new Event('pinkie:run-view'));
      }
    }, spec);
    await page.waitForTimeout(250);
    if (spec.state === 'more' && isHead) await page.locator('.pk-perm-chip--stat').click();
    if (spec.state === 'status' && isHead) await page.locator('.pk-metre-backstage').click();
  }
  await page.waitForTimeout(300);
}
async function capture(server, spec, isHead) {
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', spec.theme);
  try {
    await setupScene(page, spec, isHead);
    const png = await page.screenshot();
    if (pageErrors.length) throw new Error(pageErrors.join('; '));
    return png;
  } finally { await context.close(); }
}
async function pair(top, bottom, spec) {
  const page = await browser.newPage({viewport: {width: spec.width, height: 1600}});
  try {
    await page.setContent('<canvas></canvas>');
    const result = await page.evaluate(async ({a, b, width}) => {
      const load = async (src) => { const image = new Image(); image.src = 'data:image/png;base64,' + src; await image.decode(); return image; };
      const [one, two] = await Promise.all([load(a), load(b)]), canvas = document.querySelector('canvas');
      canvas.width = width; canvas.height = one.height + two.height + 48;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#111'; ctx.font = 'bold 16px sans-serif'; ctx.fillText('MAIN', 10, 18); ctx.drawImage(one, 0, 24); ctx.fillText('PR #739', 10, one.height + 42); ctx.drawImage(two, 0, one.height + 48);
      return canvas.toDataURL('image/png').split(',')[1];
    }, {a: top.toString('base64'), b: bottom.toString('base64'), width: spec.width});
    const buf = Buffer.from(result, 'base64'), file = spec.name + '.png'; fs.writeFileSync(path.join(out, file), buf);
    lines.push({name: spec.name, file, os: process.platform, browser: 'chromium', width: spec.width, height: 1648, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), mainSha});
  } finally { await page.close(); }
}
try {
  for (const repoRoot of [main, root]) {
    const installed = H.installRealControlUi({repoRoot}); installs.push(installed);
    servers.push(await H.startRealUiServer({repoRoot, controlUiDir: installed.controlUiDir, runDir: installed.runDir, ports: [0]}));
  }
  browser = await H.launchRealBrowser();
  for (const spec of cases) { console.log('capture', spec.name); await pair(await capture(servers[0], spec, false), await capture(servers[1], spec, true), spec); }
  fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n') + '\n');
} finally {
  await browser?.close(); for (const s of servers) await s.close(); for (const i of installs) i.cleanup();
  fs.rmSync(temp, {recursive: true, force: true});
}
