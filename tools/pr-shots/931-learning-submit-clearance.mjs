#!/usr/bin/env node
// 学习卡操作区和输入框挂件的隔离截图；不连接网关。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {playwright} from '../study-desk/harness.mjs';

import {learningStageStyle} from '../study-desk/learning-stage-style.mjs';

const args = process.argv.slice(2), at = args.indexOf('--out');
const out = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
const read = (name) => fs.readFileSync(fileURLToPath(new URL(`../../ui/injections/${name}`, import.meta.url)), 'utf8');
const css = await learningStageStyle(), buddy = read('laolao-companion.css');
const html = `<!doctype html><meta charset="utf-8"><style>${css}\n${buddy}
body{margin:0;background:#f8f0f5;font-family:sans-serif}.fixture{position:relative;margin:80px auto;width:min(90%,900px)}
.laolao-learning-stage{position:relative}.agent-chat__composer-shell{position:relative;height:70px;background:white;border:1px solid #d8bdce;border-radius:16px}
.pinkie-buddy__figure{background:#eaa4c8;opacity:.65;border-radius:50%;animation:none}</style>
<div class="fixture"><section class="laolao-learning-stage has-no-art"><div class="laolao-learning-stage__body">
<h3 class="laolao-learning-stage__question">这道题的答案是什么？</h3><textarea class="laolao-learning-stage__answer" placeholder="把答案填在这里…"></textarea>
<div class="laolao-learning-stage__actions"><fieldset class="laolao-learning-stage__confidence-row"><legend>这题有多大把握？（可选）</legend><button>有点把握</button></fieldset><button class="laolao-learning-button laolao-learning-button--primary">提交答案</button></div>
</div></section><div class="agent-chat__composer-shell"><div class="pinkie-buddy"><div class="pinkie-buddy__figure" title="挂件占位"></div></div></div></div>`;
const engine = process.env.PINKIE_SHOTS_ENGINE || 'chromium';
const browser = await playwright()[engine].launch({headless: true}), lines = [];
try {
  for (const width of [1280, 820]) {
    const height = 700, name = `learning-submit-${width}`, file = `${name}.png`;
    const page = await browser.newPage({viewport: {width, height}});
    await page.setContent(html);
    const buf = await page.screenshot({path: path.join(out, file)});
    await page.close();
    lines.push({name, file, os: process.platform, browser: engine, width, height, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex')});
  }
} finally { await browser.close(); }
fs.appendFileSync(path.join(out, 'shots.jsonl'), lines.map(line => JSON.stringify(line) + '\n').join(''));
