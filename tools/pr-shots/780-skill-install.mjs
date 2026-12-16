#!/usr/bin/env node
// #780（K7-1d 技能页「从 GitHub 安装」）PR 截图脚本，约定同 tools/pr-shots/minimal.mjs：
// node tools/pr-shots/780-skill-install.mjs --out <目录>，写 PNG + 追加 <目录>/shots.jsonl，另写 report.json。
//
// 真页面（tests/visual/lib/real-harness.mjs）直接进 /skills（openclaw-skills-page）：
// pinkie.skills.installPreview / installConfirm / installCancel 由页面里的 WebSocket 夹具直接答
// （写法照 tools/pr-shots/778-mcp-custom.mjs），不联网、不克隆仓库、不碰用户会话。
//
// 每格（1440 / 820 宽 × 日 / 夜）拍三张：
//   1. 刚进技能页：仓库地址输入框 + 「预览」/「安装」/「取消」
//   2. 预览之后：文件清单（脚本行高亮）+ 要装的技能列表 + 「安装」「取消」
//   3. 地址填错：中文报错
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

// 三个安装方法的假回包：形状和 services/mode-architecture/rich-runtime.mjs 里 K7-1c 一致。
// 地址不是 github 形式时照网关同一条规则抛中文错，「报错」那张图走的是真实报错链路。
const skillInstallInit = () => {
  const GITHUB = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+/;
  const files = [
    {path: 'SKILL.md', size: 812, isScript: false},
    {path: 'README.md', size: 240, isScript: false},
    {path: 'scripts/install.sh', size: 120, isScript: true},
    {path: 'scripts/setup.ps1', size: 96, isScript: true},
    {path: 'lib/run.py', size: 512, isScript: true},
    {path: 'assets/logo.png', size: 4096, isScript: false},
  ];
  const skills = [
    {name: 'demo-skill', description: '演示技能', dir: '.', skillMdPath: 'SKILL.md'},
    {name: 'extra-skill', description: '附加技能', dir: 'extra', skillMdPath: 'extra/SKILL.md'},
  ];
  const answers = {
    'pinkie.skills.installPreview': (params) => {
      if (!GITHUB.test(String(params?.url || '').trim())) throw new Error('技能仓库地址请用 https://github.com/<所有者>/<仓库> 格式。');
      return {token: 'tok-shots', files, skills, warnings: []};
    },
    'pinkie.skills.installConfirm': (params) => ({ok: true, installed: params?.skills || []}),
    'pinkie.skills.installCancel': () => ({ok: true}),
  };
  const patch = (Cls) => {
    if (!Cls?.prototype || Cls.prototype.__skillInstallFixture) return;
    const orig = Cls.prototype.send;
    Cls.prototype.send = function skillInstallFixtureSend(data) {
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
    Cls.prototype.__skillInstallFixture = true;
  };
  let cur = window.WebSocket;
  Object.defineProperty(window, 'WebSocket', {configurable: true, enumerable: false, get: () => cur, set: (v) => { patch(v); cur = v; }});
};

const initScript = new Function(`(${skillInstallInit.toString()})();`);

const installed = H.installRealControlUi({repoRoot});
const server = await H.startRealUiServer({controlUiDir: installed.controlUiDir, repoRoot, runDir: installed.runDir});
const browser = await H.launchRealBrowser();
const engine = H.resolveRealEngine();
const report = [];
const lines = [];

const rec = (name, file, buf, width, height, extra) => {
  lines.push({name, file, os: process.platform, browser: engine || 'chromium', width, height,
    bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), ...extra});
};

const CARD = 'openclaw-skills-page .pk-skill-install';

async function openSkills(page) {
  await page.waitForSelector(CARD, {timeout: 30_000});
  await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({block: 'start'}), CARD);
}

async function setUrl(page, value) {
  await page.fill(`${CARD} .pk-skill-install__url`, value);
}

async function clickPreview(page) {
  await page.click(`${CARD} .pk-skill-install__preview`);
}

async function readCard(page) {
  return page.evaluate((sel) => {
    const card = document.querySelector(sel);
    if (!card) return null;
    const status = card.querySelector('.pk-skill-install__status');
    return {
      files: card.querySelectorAll('.pk-skill-install__file').length,
      scripts: card.querySelectorAll('.pk-skill-install__file--script').length,
      picks: card.querySelectorAll('.pk-skill-install__pick').length,
      labels: [...card.querySelectorAll('button, .pk-skill-install__label, .pk-skill-install__path, .pk-skill-install__pick-name')]
        .map((n) => n.textContent.trim()).filter(Boolean),
      status: status ? status.textContent : null,
      statusState: status?.dataset?.state || null,
    };
  }, CARD);
}

async function cell(theme, width, kind) {
  const HEIGHT = 900;
  const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, 'settings', theme, {initScript});
  try {
    await page.setViewportSize({width, height: HEIGHT});
    await page.goto(`${server.origin}/skills`, {waitUntil: 'load', timeout: 60_000});
    await openSkills(page);
    if (kind === 'empty') {
      await setUrl(page, 'https://github.com/owner/demo-skill');
    } else if (kind === 'preview') {
      await setUrl(page, 'https://github.com/owner/demo-skill');
      await clickPreview(page);
      await page.waitForSelector(`${CARD} .pk-skill-install__file`, {timeout: 15_000});
    } else {
      await setUrl(page, 'not a github url');
      await clickPreview(page);
      await page.waitForFunction((sel) => {
        const st = document.querySelector(`${sel} .pk-skill-install__status`);
        return st && st.dataset.state === 'error' && st.textContent.trim();
      }, CARD, {timeout: 15_000});
    }
    await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({block: 'start'}), CARD);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    const info = await readCard(page);
    const name = `780-skill-install-${kind}-${theme}-${width}`;
    const buf = await page.screenshot({path: path.join(out, `${name}.png`), animations: 'disabled', caret: 'hide'});
    rec(name, `${name}.png`, buf, width, HEIGHT, {theme, width, scene: 'skills', kind, ...info});
    report.push({scene: 'skills', kind, theme, width, ...info, pageErrors});
  } catch (error) {
    report.push({scene: 'skills', kind, theme, width, error: error.message, pageErrors});
  } finally {
    await context.close();
  }
}

try {
  for (const theme of ['day', 'night']) {
    for (const width of [1440, 820]) {
      for (const kind of ['empty', 'preview', 'invalid']) await cell(theme, width, kind);
    }
  }
} finally {
  await browser.close();
  await server.close();
  installed.cleanup();
}

fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
for (const r of report) {
  if (r.error) console.log(`pr-shots: ${r.kind} ${r.theme} ${r.width} 出错：${r.error}`);
  else console.log(`pr-shots: ${r.kind} ${r.theme} ${r.width} 文件=${r.files} 脚本=${r.scripts} 技能=${r.picks} 状态=${r.status} (${r.statusState})`);
}
if (lines.length !== 12) throw new Error(`expected 12 shots, got ${lines.length}`);
