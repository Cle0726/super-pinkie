#!/usr/bin/env node
// W13（K5-2 真机走查：Metre 外部引擎模型名 + 底栏留白）PR 截图脚本。
// 约定同 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + shots.jsonl + report.json。
// 真页面（tests/visual/lib/real-harness.mjs）的 metre-board 场景，日/夜 × 1440/820。
// 网关方法用夹具答：external engine 选中一个原始配置 ID 作模型，验证底栏 chip 与下拉列表
// 显示美化后的名字、不发原始 ID；另一格演示底栏最后一条消息与悬浮带之间的留白。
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

const RAW_MODEL = 'mm/aws-quick/claude-opus-4-6-20260514';
const initScript = () => {
  const RAW = 'mm/aws-quick/claude-opus-4-6-20260514';
  const catalog = {enabled: true, running: true, source: 'live', levels: [], engines: [
    {id: 'codex', name: 'Codex · 本机网关', state: 'ready', text: '', plan: '', version: '0.172.0',
      enabled: true, installed: true, signedIn: true, quota: {state: 'ok'}, setup: {canInstall: false, canAuthenticate: false},
      guide: {install: '', login: '', loginHint: '', link: '', note: '', managedInstall: false, managedSignin: false},
      models: [{slug: RAW, name: RAW, isDefault: true}]},
  ]};
  const answers = {
    'pinkie.engines.catalog': () => catalog,
    'pinkie.engines.session': () => ({sessionKey: 'agent:metre:label', pref: {engine: 'codex', model: RAW, level: 'auto', threadId: 't1'},
      summary: {thread: {id: 't1', engine: 'codex', engineName: 'Codex · 本机网关', model: RAW, level: 'auto'},
        status: 'done', items: [{id: 'u', kind: 'you', status: 'completed', text: '看看模型名'},
          {id: 'r', kind: 'reply', status: 'completed', text: 'C.le. 完成 12秒'}], turnCount: 1}, error: '', service: {running: true}}),
  };
  const patch = (Cls) => {
    if (!Cls?.prototype || Cls.prototype.__w13Fixture) return;
    const orig = Cls.prototype.send;
    Cls.prototype.send = function w13Send(data) {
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
    Cls.prototype.__w13Fixture = true;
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

async function cell(theme, width, height, kind) {
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'metre-board', theme, {initScript, lockPerfClock: true});
  try {
    await page.setViewportSize({width, height});
    await page.waitForFunction(() => document.documentElement.getAttribute('data-laolao-mode') === 'metre', null, {timeout: 30_000});
    if (kind === 'menu') {
      // 引擎开着时原生底栏被 stage 盖住（visibility:hidden），真正的 chip 在 stage 里的 .pk-eng-controls__left。
      const chip = page.locator('.pk-eng-stage .pk-eng-controls__left > .pk-eng-chip').first();
      await chip.waitFor({timeout: 20_000});
      await chip.click();
      await page.locator('.pk-eng-menu .pk-eng-menu__item').first().waitFor({timeout: 15_000});
    }
    await page.waitForTimeout(300);
    const info = await page.evaluate((raw) => {
      const chip = document.querySelector('.pk-eng-chip__model');
      const menu = [...document.querySelectorAll('.pk-eng-menu__item')].slice(0, 3).map((n) => ({
        name: n.querySelector('.pk-eng-menu__name')?.textContent || '',
        note: n.querySelector('.pk-eng-menu__note')?.textContent || '',
      }));
      const thread = document.querySelector('.chat-thread');
      return {
        chip: chip?.textContent || null,
        menu,
        leakRaw: (document.body?.textContent || '').includes(raw),
        threadPadding: thread ? getComputedStyle(thread).paddingBottom : null,
        night: document.documentElement.hasAttribute('data-pinkie-night'),
      };
    }, RAW_MODEL);
    const name = `metre-engine-label-${kind}-${theme}-${width}`;
    const buf = await page.screenshot({path: path.join(out, `${name}.png`), animations: 'disabled', caret: 'hide'});
    rec(name, buf, width, height, {theme, width, kind, ...info});
    report.push({kind, theme, width, ...info, pageErrors});
  } catch (error) {
    report.push({kind, theme, width, error: String(error?.message || error), pageErrors});
  } finally {
    await context.close();
  }
}

try {
  for (const theme of ['day', 'night']) {
    for (const [width, height] of [[1440, 900], [820, 1180]]) await cell(theme, width, height, 'chip');
    // 引擎菜单在 820 宽下被抽屉收起（和 #822 的窄屏布局一致），菜单格只拍 1440。
    await cell(theme, 1440, 900, 'menu');
  }
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
}

fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
for (const r of report) {
  if (r.error) console.log(`pr-shots: ${r.kind} ${r.theme} ${r.width} 出错：${r.error}`);
  else console.log(`pr-shots: ${r.kind} ${r.theme} ${r.width} chip=${r.chip} rawLeak=${r.leakRaw} padding=${r.threadPadding}`);
}
if (lines.length !== 6) throw new Error(`expected 6 shots, got ${lines.length}`);
