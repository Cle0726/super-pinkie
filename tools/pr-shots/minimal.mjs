#!/usr/bin/env node
// PR 截图工作流（.github/workflows/pr-shots.yml）的最小截图脚本，也是它的验收脚本。
// 约定（所有截图脚本都照这个来）：
//   node <脚本> --out <目录>
//   往 <目录> 写 PNG，并往 <目录>/shots.jsonl 每张图追加一行 JSON：
//   {name, file, os, browser, width, height, bytes, sha256}
// 真浏览器起一个只含 Metre 日夜变量和按键外形的页面，日 / 夜各拍一张。不连网关、不碰用户会话。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {playwright} from '../study-desk/harness.mjs';

import {metreEngineCss} from '../../tests/helpers/native-metre-engine.mjs';
import {loadCoreManifest,resolveCoreSelection} from '../core/manifest.mjs';
import {launchRealBrowser} from '../../tests/visual/lib/real-harness.mjs';
process.env.PINKIE_IMAGE_UI_ENGINE ||= process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});

// The PR-shots smoke workflow intentionally installs only browsers, not Core.
// These four chip rules are the relevant subset of the official v2027.1.8
// compiled Engine stylesheet (index-DabM5hOa.css). This isolated fallback is not
// a replacement for the real native stylesheet in the other shot/test scripts.
const CHIP_CSS = `
  html[data-laolao-mode=metre] .pk-eng-chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 8px;margin-left:10px;border:0;border-radius:7px;background:transparent;color:var(--metre-text, #1f1e1d);cursor:pointer;font:italic 400 14.5px/1 var(--metre-serif, Georgia, serif);letter-spacing:.01em}
  html[data-laolao-mode=metre] .pk-eng-chip:hover,html[data-laolao-mode=metre] .pk-eng-chip[aria-pressed=true]{background:var(--metre-hover, #f0eee6)}
  html[data-laolao-mode=metre] .agent-chat__composer-controls>.pk-eng-chip{position:relative;padding-left:8px;margin-left:0;font:400 13px/1 var(--metre-sans, sans-serif);letter-spacing:0}
  html[data-laolao-mode=metre] .agent-chat__composer-controls>.pk-eng-chip:before{content:none}`;

async function minimalCss() {
  // An explicitly selected local UI or tarball must work; never hide a broken
  // override, a corrupt cache, or a verification/stylesheet error.
  if (process.env.PINKIE_CONTROL_UI_ROOT || process.env.PINKIE_CLE_CORE_TARBALL) {
    return metreEngineCss();
  }
  const {spec} = resolveCoreSelection(loadCoreManifest());
  const cacheDir = process.env.PINKIE_CORE_CACHE_DIR || path.join(os.tmpdir(), 'pinkie-core-cache');
  const cachePath = path.join(cacheDir, spec.asset || `cle-core-v${spec.version}.tgz`);
  try {
    fs.lstatSync(cachePath);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return CHIP_CSS;
    }
    throw error;
  }
  // The existing helper verifies the manifest SHA-256 before using the cache.
  return metreEngineCss();
}
const css = await minimalCss();
const VARS = `
  html[data-laolao-mode=metre]{--metre-bg:#F7F6F3;--metre-surface:#FFFFFF;--metre-text:#1B1A18;--metre-muted:#77736B;--metre-line:#E4E2DC;--metre-line-strong:#D3D0C8;--metre-hover:#EFEDE8;--metre-cobalt:#2F4BB0;--metre-sans:sans-serif;--metre-serif:serif;--metre-mono:monospace}
  html[data-laolao-mode=metre][data-pinkie-night]{--metre-bg:#151514;--metre-surface:#232321;--metre-text:#ECEAE4;--metre-muted:#918D84;--metre-line:#272725;--metre-line-strong:#393835;--metre-hover:#1F1F1D;--metre-cobalt:#8496E6}
  body{margin:0;padding:24px;background:var(--metre-bg);color:var(--metre-text);font-family:var(--metre-sans)}`;
const page = (night) => `<!doctype html><html data-laolao-mode="metre"${night ? ' data-pinkie-night' : ''}><head><style>${VARS}</style><style>${css}</style></head><body>
<p>PR 截图工作流 · 最小脚本</p>
<div class="agent-chat__composer-controls" style="display:flex;gap:4px"><button class="pk-eng-chip"><span class="pk-eng-chip__name">Metre</span></button></div>
</body></html>`;

const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const browser = await launchRealBrowser(engine,playwright());
const lines = [];
try {
  for (const [name, night] of [['minimal-day', false], ['minimal-night', true]]) {
    const width = 640, height = 240;
    const p = await browser.newPage({viewport: {width, height}});
    await p.setContent(page(night));
    const file = name + '.png';
    const buf = await p.screenshot({path: path.join(out, file)});
    await p.close();
    lines.push({name, file, os: process.platform, browser: engine, width, height, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
  }
} finally {
  await browser.close();
}
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map((l) => JSON.stringify(l) + '\n').join(''));
console.log(`pr-shots: ${lines.length} 张 → ${out}`);
