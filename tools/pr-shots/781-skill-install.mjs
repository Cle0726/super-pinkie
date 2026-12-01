#!/usr/bin/env node
// K7-1d「从 GitHub 安装」技能卡片的 PR 截图脚本，约定照 tools/pr-shots/minimal.mjs：
// node <脚本> --out <目录>，写 PNG + 追加 <目录>/shots.jsonl，另写 report.json（每格量到的文字、脚本行数、按钮）。
// 不连真网关：把三个 installPreview / installConfirm / installCancel 方法换成假回包，只验界面本身。
// 日夜 × 1440 / 820 各一张，共 4 张；预览后的状态（文件清单 + 脚本高亮 + 技能勾选 + 三个键）是主画面。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const read = (name) => fs.readFileSync(path.join(repoRoot, 'ui/injections', name), 'utf8');

const CARD_CSS = read('laolao-skill-install.css');
const SCRIPT = read('laolao-skill-install.js');

// 技能页本体是原生打包的，这里搭一个同样 tag 的壳（卡片就挂在它顶上），铺卡片自己的样式。
const VARS = `
  body { margin:0; padding:24px; background:#fdf6f9; font-family:system-ui, sans-serif; }
  html[data-pinkie-night] body { background:#241b21; }
  openclaw-skills-page { display:block; width:min(760px, 100%); margin:0 auto; }
  .pk-skills-stub { padding:12px 16px; border-radius:16px; background:#fff; color:#63364c; font-size:13px; }
  html[data-pinkie-night] .pk-skills-stub { background:#2a2027; color:#f6e5ee; }
`;

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>${VARS}</style>
<style>${CARD_CSS}</style></head>
<body><openclaw-skills-page><div class="pk-skills-stub">已装技能</div></openclaw-skills-page></body></html>`;

const FILES = [
  {path: 'SKILL.md', size: 812, isScript: false},
  {path: 'README.md', size: 240, isScript: false},
  {path: 'scripts/install.sh', size: 120, isScript: true},
  {path: 'scripts/setup.ps1', size: 96, isScript: true},
  {path: 'lib/run.py', size: 512, isScript: true},
  {path: 'assets/logo.png', size: 4096, isScript: false},
];
const SKILLS = [
  {name: 'demo-skill', description: '演示技能', dir: '.'},
  {name: 'extra-skill', description: '附加技能', dir: 'extra'},
];

const engine = process.env.PINKIE_SHOTS_ENGINE || process.env.PINKIE_IMAGE_UI_ENGINE || 'chromium';
const browser = await playwright()[engine].launch({headless: true, ...(engine === 'chromium' ? {channel: process.env.PINKIE_UI_CHANNEL || 'msedge'} : {})});
const lines = [], report = [];

async function cell(theme, width, height) {
  const page = await browser.newPage({viewport: {width, height}});
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error.message)));
  try {
    await page.setContent(PAGE);
    if (theme === 'night') await page.evaluate(() => document.documentElement.setAttribute('data-pinkie-night', ''));
    await page.evaluate(({files, skills}) => {
      window.__laolaoSidebar = {gwRequest: async (method) => {
        if (method === 'pinkie.skills.installPreview') return {token: 'tok-shot', files, skills, warnings: []};
        if (method === 'pinkie.skills.installConfirm') return {ok: true, installed: skills.map(s => s.name)};
        if (method === 'pinkie.skills.installCancel') return {ok: true};
        throw new Error('unexpected ' + method);
      }};
    }, {files: FILES, skills: SKILLS});
    await page.addScriptTag({content: SCRIPT});
    await page.waitForSelector('openclaw-skills-page .pk-skill-install', {timeout: 10_000});
    await page.fill('openclaw-skills-page .pk-skill-install__url', 'https://github.com/owner/demo-skill');
    await page.click('openclaw-skills-page .pk-skill-install__preview');
    await page.waitForSelector('openclaw-skills-page .pk-skill-install__file', {timeout: 10_000});
    await page.waitForTimeout(200);
    const seen = await page.evaluate(() => {
      const card = document.querySelector('openclaw-skills-page .pk-skill-install');
      return {
        files: card.querySelectorAll('.pk-skill-install__file').length,
        scripts: card.querySelectorAll('.pk-skill-install__file--script').length,
        picks: card.querySelectorAll('.pk-skill-install__pick').length,
        labels: [...card.querySelectorAll('button, .pk-skill-install__label, .pk-skill-install__path, .pk-skill-install__pick-name')]
          .map(n => n.textContent.trim()).filter(Boolean),
        text: card.innerText,
      };
    });
    const name = `781-skill-install-${theme}-${width}`;
    const file = name + '.png';
    const buf = await page.screenshot({path: path.join(out, file), animations: 'disabled', caret: 'hide'});
    lines.push({name, file, os: process.platform, browser: engine, width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'), files: seen.files, scripts: seen.scripts});
    report.push({theme, width, ...seen, pageErrors});
  } catch (error) {
    report.push({theme, width, error: error.message, pageErrors});
  } finally {
    await page.close();
  }
}

try {
  for (const theme of ['day', 'night']) for (const [width, height] of [[1440, 900], [820, 1180]]) await cell(theme, width, height);
} finally {
  await browser.close();
}
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
for (const r of report) if (r.error) console.log(`pr-shots: ${r.theme} ${r.width} 出错：${r.error}`);
