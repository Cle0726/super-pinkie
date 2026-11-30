#!/usr/bin/env node
// 在真实控制台与隔离假网关里拍两种皮肤、日夜、两种宽度和三类缓存数据。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import * as H from '../../tests/visual/lib/real-harness.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const at = process.argv.indexOf('--out');
const out = path.resolve(at >= 0 ? process.argv[at + 1] : process.env.PINKIE_SHOTS_OUT || 'shots');
fs.mkdirSync(out, {recursive: true});
// 重用 B85 的完整 sessions.usage 假响应，保证原生用量页本身可正常渲染。
const source = fs.readFileSync(path.join(root, 'tools/pr-shots/b85-metre-hidpi.mjs'), 'utf8');
const start = source.indexOf('const initScript = new Function(`') + 'const initScript = new Function(`'.length;
const end = source.indexOf('`);\n\nconst installed', start);
if (start < 32 || end < 0) throw new Error('无法读取 B85 假网关');
const base = source.slice(start, end).replace('${JSON.stringify(NAMES)}', JSON.stringify(['README.md', 'package.json', 'src/app.js']));
const fixture = (kind) => {
  const totals = {output:0, totalTokens:100000, totalCost:0, inputCost:0, outputCost:0, cacheReadCost:0, cacheWriteCost:0, missingCostEntries:0,
    ...(kind === 'high' ? {input:20000, cacheRead:70000, cacheWrite:10000} : {input:99000, cacheRead:1000, cacheWrite:0})};
  const models = kind === 'empty' ? [] : [{provider:'demo', model: kind === 'high' ? 'high-cache' : 'low-cache', count:1, totals}];
  return new Function(base.replace("'sessions.usage': (p) => USAGE(p).result,", "'sessions.usage': (p) => { const r = USAGE(p).result; r.aggregates.byModel = " + JSON.stringify(models) + "; return r; },"));
};
const installed = H.installRealControlUi({repoRoot:root});
const server = await H.startRealUiServer({controlUiDir:installed.controlUiDir, repoRoot:root, runDir:installed.runDir});
const browser = await H.launchRealBrowser();
const lines = [];
try {
  for (const scene of ['home-chat','metre-board']) for (const theme of ['day','night']) for (const width of [1440,820]) for (const kind of ['high','low','empty']) {
    const {context, page, pageErrors} = await H.openRealScenePage(browser, server.origin, scene, theme, {initScript:fixture(kind)});
    try {
      await page.setViewportSize({width, height:900});
      if (scene === 'metre-board') {
        await page.evaluate(() => window.__pinkieMetreBoard.close());
        await page.waitForFunction(() => !document.querySelector('.pk-metre-board:not([hidden])'), null, {timeout:5000});
      }
      await page.evaluate(() => { const shell = document.querySelector('openclaw-app-shell'); const nav = [shell, shell?.context].find(x => typeof x?.navigate === 'function'); if (!nav) throw Error('原生路由不可用'); nav.navigate('usage'); });
      await page.waitForFunction(() => document.querySelector('openclaw-usage-page')?.usageResult?.aggregates?.byModel, null, {timeout:20000});
      // 原生页面先渲染空状态，网关响应到达后才更新缓存卡片。
      await page.waitForFunction((expected) => document.querySelector('.pk-cache')?.innerText.includes(expected),
        kind === 'empty' ? '暂无缓存用量数据' : kind + '-cache', {timeout:20000});
      await page.locator('.pk-cache').scrollIntoViewIfNeeded();
      await page.locator('.pk-cache').evaluate((card) => {
        const r = card.getBoundingClientRect();
        const x = Math.max(0, Math.min(innerWidth - 1, r.left + r.width / 2));
        const y = Math.max(0, Math.min(innerHeight - 1, r.top + Math.min(r.height / 2, 50)));
        if (!card.contains(document.elementFromPoint(x, y))) throw new Error('缓存卡片被其他界面遮挡');
      });
      const text = await page.locator('.pk-cache').innerText();
      if (!(kind === 'empty' ? text.includes('暂无缓存用量数据') : text.includes(kind + '-cache'))) throw new Error('缓存视图数据不匹配：' + text);
      if (pageErrors.length) throw new Error('页面脚本错误：' + pageErrors.join('; '));
      const name = `732-${scene}-${theme}-${width}-${kind}`, file = name + '.png';
      const buf = await page.screenshot({path:path.join(out,file)});
      lines.push({name,file,os:process.platform,browser:H.resolveRealEngine() || 'chromium',width,height:900,bytes:buf.length,sha256:crypto.createHash('sha256').update(buf).digest('hex')});
      console.log(name);
    } finally { await context.close(); }
  }
} finally {
  fs.appendFileSync(path.join(out,'shots.jsonl'), lines.map(x => JSON.stringify(x)+'\n').join(''));
  await browser.close(); await server.close(); installed.cleanup();
}
