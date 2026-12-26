#!/usr/bin/env node
// PR #760（模型名乱码「Â·」和版本号丢点「5 5」）的截图脚本。
// 约定照 tools/pr-shots/minimal.mjs：node <脚本> --out <目录>，写 PNG + <目录>/shots.jsonl。
// 直接拿修好的 modelName / joinVersionDigits / repairModelName（model-sync.mjs / model-setup.mjs）
// 跑真实输入，渲染成一张对照表（坏 id/坏名字 → 修好后的显示），不连网关、不碰用户会话。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';
import {newModelEntries} from '../../services/mode-architecture/model-sync.mjs';
import {repairModelName} from '../../services/mode-architecture/model-setup.mjs';

import {bootNativeMetreEngine,metreEngineCss,metreEngineEntry,mutateEngineLevels} from '../../tests/helpers/native-metre-engine.mjs';
import {launchRealBrowser} from '../../tests/visual/lib/real-harness.mjs';
process.env.PINKIE_IMAGE_UI_ENGINE ||= process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});

// 1) 版本号丢点：外部引擎「用哪个模型」列表把 id 直接转成名字。
const versionIds = ['claude-opus-5-5', 'claude-opus-5-5-high', 'claude-opus-4-7', 'claude-sonnet-4-6-thinking'];
const versionRows = versionIds.map((id) => ({id, name: newModelEntries([], [id])[0]?.name || '(识别失败)'}));

// 2) 模型名乱码：已经存坏的名字在读出显示时修回。
const mojibakeRows = [
  {id: 'workbuddy/deepseek-v4.1-flash', before: 'DeepSeek V4.1 Flash Â· WB', after: repairModelName('DeepSeek V4.1 Flash Â· WB')},
  {id: 'anthropic/claude-sonnet-4-6', before: 'Claude Sonnet 4.6', after: repairModelName('Claude Sonnet 4.6')},
];

const css = await metreEngineCss();
const VARS = `
  html[data-laolao-mode=metre]{--metre-bg:#F7F6F3;--metre-surface:#FFFFFF;--metre-text:#1B1A18;--metre-muted:#77736B;--metre-line:#E4E2DC;--metre-line-strong:#D3D0C8;--metre-hover:#EFEDE8;--metre-cobalt:#2F4BB0;--metre-sans:sans-serif;--metre-serif:serif;--metre-mono:monospace}
  html[data-laolao-mode=metre][data-pinkie-night]{--metre-bg:#151514;--metre-surface:#232321;--metre-text:#ECEAE4;--metre-muted:#918D84;--metre-line:#272725;--metre-line-strong:#393835;--metre-hover:#1F1F1D;--metre-cobalt:#8496E6}
  body{margin:0;padding:32px;background:var(--metre-bg);color:var(--metre-text);font-family:var(--metre-sans);font-size:15px}
  h2{font-size:16px;margin:0 0 12px}
  table{border-collapse:collapse;width:100%;margin-bottom:28px}
  td,th{border-bottom:1px solid var(--metre-line);padding:6px 10px;text-align:left;font-family:var(--metre-mono)}
  th{color:var(--metre-muted);font-weight:normal}
  .ok{color:#2F7A3C}
  html[data-laolao-mode=metre][data-pinkie-night] .ok{color:#6FD482}`;

const rows = (list, cols) => list.map((r) => `<tr>${cols.map((c) => `<td>${c(r)}</td>`).join('')}</tr>`).join('');
const page = (night) => `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''}><head><style>${VARS}</style><style>${css}</style></head><body>
<h2>外部引擎「用哪个模型」· 版本号不再丢点</h2>
<table><tr><th>id</th><th>显示名</th></tr>${rows(versionRows, [
  (r) => r.id,
  (r) => `<span class="ok">${r.name}</span>`,
])}</table>
<h2>模型名乱码「Â·」· 读出来顺手修回</h2>
<table><tr><th>id</th><th>修前（存坏的）</th><th>修后（显示）</th></tr>${rows(mojibakeRows, [
  (r) => r.id,
  (r) => r.before,
  (r) => `<span class="ok">${r.after}</span>`,
])}</table>
</body></html>`;

const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const browser = await launchRealBrowser(engine,playwright());
const lines = [];
try {
  for (const [width, height] of [[1440, 900], [820, 900]]) {
    for (const [label, night] of [['day', false], ['night', true]]) {
      const p = await browser.newPage({viewport: {width, height}});
      await p.setContent(page(night));
      const name = `760-model-name-fix-${width}-${label}`;
      const file = name + '.png';
      const buf = await p.screenshot({path: path.join(out, file)});
      await p.close();
      lines.push({name, file, os: process.platform, browser: engine, width, height, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
    }
  }
} finally {
  await browser.close();
}
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
console.log('version rows:', JSON.stringify(versionRows));
console.log('mojibake rows:', JSON.stringify(mojibakeRows));
