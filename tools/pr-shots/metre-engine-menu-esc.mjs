#!/usr/bin/env node
// W17 PR 截图脚本：Metre 底栏引擎菜单的 Esc 关闭。
// 约定同 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + shots.jsonl + report.json。
// 真页面（tests/visual/lib/real-harness.mjs）的 metre-board 场景，日/夜 × 1440/820。
// 每格两态：menu（打开菜单，能看到 Engine 菜单）/ esc（按过 Esc 后菜单消失、焦点回到引擎芯片）。
// 网关方法用夹具答，不连正式网关、不碰用户会话。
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

const initScript = () => {
  const catalog = {enabled: true, running: true, source: 'live', levels: [], engines: [
    {id: 'codex', name: 'Codex · 本机网关', state: 'ready', text: '', plan: '', version: '0.172.0',
      enabled: true, installed: true, signedIn: true, quota: {state: 'ok'}, setup: {canInstall: false, canAuthenticate: false},
      guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false},
      models: [{slug: 'm1', name: 'Model One', isDefault: true}]},
  ]};
  const answers = {
    'pinkie.engines.catalog': () => catalog,
    'pinkie.engines.session': () => ({sessionKey: 'agent:metre:esc', pref: {engine: 'codex', model: 'm1', level: 'auto', threadId: 't1'},
      summary: {thread: {id: 't1', engine: 'codex', engineName: 'Codex · 本机网关', model: 'm1', level: 'auto'},
        status: 'done', changes: [], items: [{id: 'u', kind: 'you', status: 'completed', text: '看看引擎菜单'},
          {id: 'r', kind: 'reply', status: 'completed', text: 'C.le. 完成 12秒'}], turnCount: 1}, error: '', service: {running: true}}),
  };
  const patch = (Cls) => {
    if (!Cls?.prototype || Cls.prototype.__w17Fixture) return;
    const orig = Cls.prototype.send;
    Cls.prototype.send = function w17Send(data) {
      let f = null; try { f = JSON.parse(data); } catch {}
      if (f && f.type === 'req' && Object.prototype.hasOwnProperty.call(answers, f.method)) {
        let ok = true, payload, error;
        try { payload = answers[f.method](f.params || {}); }
        catch (e) { ok = false; error = {code: 'INVALID_REQUEST', message: e.message}; }
        Promise.resolve().then(() => this._raw?.({type: 'res', id: f.id, ok, payload, error}));
        return;
      }
      return orig.call(this, data);
    };
    Cls.prototype.__w17Fixture = true;
  };
  let cur = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, enumerable: false, get: () => cur, set: (v) => { patch(v); cur = v; }});
};

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser();
const engine = String(H.resolveRealEngine() || 'chromium');
const report = [];
const lines = [];
const rec = (name, buf, width, height, extra) => lines.push({
  name, file: `${name}.png`, os: process.platform, browser: engine, width, height,
  bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), ...extra,
});

async function cell(theme, width, height) {
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript, lockPerfClock: true});
  try {
    await page.setViewportSize({width, height});
    await page.waitForFunction(() => document.documentElement.getAttribute('data-laolao-mode') === 'metre', null, {timeout: 30_000});
    // 820 宽时总谱默认是盖住对话的浮层，会截住对底栏的点击；先像用户那样收起它（只影响截图夹具，不改产品）。
    await page.evaluate(() => window.__pinkieMetreBoard?.close?.());
    // 引擎开着时原生底栏被 stage 盖住（visibility:hidden），真正的 chip 在 stage 里的 .pk-eng-controls__left。
    const chip = page.locator('.pk-eng-stage .pk-eng-controls__left > .pk-eng-chip').first();
    await chip.waitFor({timeout: 20_000});
    await chip.click();
    await page.locator('.pk-eng-menu .pk-eng-menu__item').first().waitFor({timeout: 15_000});
    await page.waitForTimeout(250);
    const before = await page.evaluate(() => ({
      menuOpen: !!document.querySelector('.pk-eng-menu'),
      focusInMenu: !!document.activeElement?.closest?.('.pk-eng-menu'),
    }));
    const nameA = `metre-engine-menu-esc-menu-${theme}-${width}`;
    let buf = await page.screenshot({path: path.join(out, `${nameA}.png`), animations: 'disabled', caret: 'hide'});
    rec(nameA, buf, width, height, {theme, width, kind: 'menu', ...before});

    // 焦点先落进菜单，再按 Esc：验证焦点回到芯片、菜单消失。
    await page.locator('.pk-eng-menu__item').first().focus();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.pk-eng-menu'), null, {timeout: 5000});
    const after = await page.evaluate(() => ({
      menuOpen: !!document.querySelector('.pk-eng-menu'),
      focusOnChip: !!document.activeElement?.classList?.contains('pk-eng-chip'),
    }));
    const nameB = `metre-engine-menu-esc-closed-${theme}-${width}`;
    buf = await page.screenshot({path: path.join(out, `${nameB}.png`), animations: 'disabled', caret: 'hide'});
    rec(nameB, buf, width, height, {theme, width, kind: 'closed', ...after});
    report.push({theme, width, before, after, pageErrors});
  } catch (error) {
    report.push({theme, width, error: String(error?.message || error), pageErrors});
  } finally {
    await context.close();
  }
}

try {
  for (const theme of ['day', 'night']) for (const [width, height] of [[1440, 900], [820, 1180]]) await cell(theme, width, height);
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
}

fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
for (const r of report) {
  if (r.error) console.log(`pr-shots: ${r.theme} ${r.width} 出错：${r.error}`);
  else console.log(`pr-shots: ${r.theme} ${r.width} menu=${r.before.menuOpen} → esc=${r.after.menuOpen} focusOnChip=${r.after.focusOnChip}`);
}
if (lines.length !== 8) throw new Error(`expected 8 shots, got ${lines.length}`);
for (const r of report) {
  if (r.error) throw new Error(r.error);
  if (!r.before.menuOpen || r.after.menuOpen || !r.after.focusOnChip) throw new Error(`Esc contract failed at ${r.theme} ${r.width}: ${JSON.stringify(r)}`);
  if (r.pageErrors?.length) throw new Error(`page errors at ${r.theme} ${r.width}: ${r.pageErrors.join(' | ')}`);
}
